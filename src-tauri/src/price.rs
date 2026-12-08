//! Live BSTY price from FreiExchange and Biconomy (public, key-less endpoints).
//!
//! * FreiExchange: `GET https://api.freiexchange.com/public/ticker/BSTY`
//!   → `{ "BSTY_BTC": [ { last, high, low, percent_change_24h, volume24h,
//!        volume24h_btc, highestBuy, lowestSell, average24h } ], "BSTY_LTC": [...] }`
//! * Biconomy: `GET https://www.biconomy.com/api/v1/tickers`
//!   → `{ "ticker": [ { symbol: "BSTY_USDT", last, buy, sell, high, low, change, vol, deal }, ... ] }`
//!   The same list gives BTC_USDT and LTC_USDT, which value the Frei markets in USD.
//!
//! Only these two hosts are contacted, over TLS, with no cookies or identifiers.

use gbcore::price::{parse_num, summarize, Market};
use serde::Serialize;
use serde_json::Value;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const FREI_URL: &str = "https://api.freiexchange.com/public/ticker/BSTY";
const BICONOMY_URL: &str = "https://www.biconomy.com/api/v1/tickers";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketOut {
    pub exchange: String,
    pub pair: String,
    pub quote: String,
    pub last: f64,
    pub last_usd: Option<f64>,
    pub bid: Option<f64>,
    pub ask: Option<f64>,
    pub high: Option<f64>,
    pub low: Option<f64>,
    pub change_pct: Option<f64>,
    pub volume_bsty: f64,
    pub volume_usd: Option<f64>,
    pub avg_usd: Option<f64>,
    pub url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ticker {
    pub updated: u64,
    pub last_usd: Option<f64>,
    pub avg_usd: Option<f64>,
    pub volume_bsty: f64,
    pub volume_usd: f64,
    pub btc_usd: Option<f64>,
    pub ltc_usd: Option<f64>,
    pub markets: Vec<MarketOut>,
    pub errors: Vec<String>,
}

fn num(v: Option<&Value>) -> Option<f64> {
    match v? {
        Value::Number(n) => n.as_f64().filter(|x| x.is_finite()),
        Value::String(s) => parse_num(s),
        _ => None,
    }
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(12))
        .user_agent(concat!("GlobalBoost-Desktop/", env!("CARGO_PKG_VERSION")))
        .build()
}

fn get_json(url: &str) -> Result<Value, String> {
    agent().get(url).call().map_err(|e| e.to_string())?.into_json::<Value>().map_err(|e| e.to_string())
}

/// Biconomy markets: BSTY_USDT plus the BTC and LTC USD prices.
fn biconomy(v: &Value) -> (Option<Market>, Option<f64>, Option<f64>) {
    let list = v.get("ticker").and_then(Value::as_array).cloned().unwrap_or_default();
    let find = |sym: &str| {
        list.iter().find(|t| t.get("symbol").and_then(Value::as_str).is_some_and(|s| s.eq_ignore_ascii_case(sym)))
    };
    let btc = find("BTC_USDT").and_then(|t| num(t.get("last")));
    let ltc = find("LTC_USDT").and_then(|t| num(t.get("last")));
    let bsty = find("BSTY_USDT").and_then(|t| {
        let last = num(t.get("last"))?;
        Some(Market {
            exchange: "Biconomy".into(),
            pair: "BSTY/USDT".into(),
            quote: "USDT".into(),
            last,
            bid: num(t.get("buy")).filter(|x| *x > 0.0),
            ask: num(t.get("sell")).filter(|x| *x > 0.0),
            high: num(t.get("high")),
            low: num(t.get("low")),
            // Already in percent (e.g. -0.63).
            change_pct: num(t.get("change")),
            volume_bsty: num(t.get("vol")).unwrap_or(0.0),
            volume_quote: num(t.get("deal")),
            average: None,
            quote_usd: Some(1.0),
        })
    });
    (bsty, btc, ltc)
}

/// FreiExchange markets (BSTY_BTC, BSTY_LTC, any other BSTY_* pair).
fn frei(v: &Value) -> Vec<Market> {
    let Some(obj) = v.as_object() else { return Vec::new() };
    let mut out = Vec::new();
    for (key, val) in obj {
        let Some(quote) = key.strip_prefix("BSTY_") else { continue };
        let t = match val {
            Value::Array(a) => a.first().cloned().unwrap_or(Value::Null),
            other => other.clone(),
        };
        let Some(last) = num(t.get("last")) else { continue };
        let qv = format!("volume24h_{}", quote.to_ascii_lowercase());
        out.push(Market {
            exchange: "FreiExchange".into(),
            pair: format!("BSTY/{quote}"),
            quote: quote.to_string(),
            last,
            bid: num(t.get("highestBuy")).filter(|x| *x > 0.0),
            ask: num(t.get("lowestSell")).filter(|x| *x > 0.0),
            high: num(t.get("high")),
            low: num(t.get("low")),
            change_pct: num(t.get("percent_change_24h")),
            volume_bsty: num(t.get("volume24h")).unwrap_or(0.0),
            volume_quote: num(t.get(qv.as_str())),
            average: num(t.get("average24h")),
            quote_usd: None,
        });
    }
    out.sort_by(|a, b| a.pair.cmp(&b.pair));
    out
}

fn market_url(m: &Market) -> String {
    match m.exchange.as_str() {
        "Biconomy" => "https://www.biconomy.com/exchange/BSTY_USDT".into(),
        _ => format!("https://freiexchange.com/market/BSTY/{}", m.quote),
    }
}

pub fn fetch() -> Ticker {
    let mut errors = Vec::new();
    // Both requests in parallel.
    let fh = std::thread::spawn(|| get_json(FREI_URL));
    let bico = get_json(BICONOMY_URL);
    let fr = fh.join().unwrap_or_else(|_| Err("thread panicked".into()));

    let (bsty_usdt, btc_usd, ltc_usd) = match &bico {
        Ok(v) => biconomy(v),
        Err(e) => {
            errors.push(format!("Biconomy: {e}"));
            (None, None, None)
        }
    };
    let mut markets: Vec<Market> = match &fr {
        Ok(v) => frei(v),
        Err(e) => {
            errors.push(format!("FreiExchange: {e}"));
            Vec::new()
        }
    };
    if fr.is_ok() && markets.is_empty() {
        errors.push("FreiExchange: no BSTY markets in the response".into());
    }
    for m in &mut markets {
        m.quote_usd = match m.quote.as_str() {
            "BTC" => btc_usd,
            "LTC" => ltc_usd,
            "USDT" | "USD" | "USDC" => Some(1.0),
            _ => None,
        };
    }
    match bsty_usdt {
        Some(b) => markets.insert(0, b),
        None if bico.is_ok() => errors.push("Biconomy: BSTY_USDT not listed".into()),
        None => {}
    }

    let s = summarize(&markets);
    Ticker {
        updated: SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0),
        last_usd: s.last_usd,
        avg_usd: s.avg_usd,
        volume_bsty: s.volume_bsty,
        volume_usd: s.volume_usd,
        btc_usd,
        ltc_usd,
        markets: markets
            .iter()
            .map(|m| MarketOut {
                exchange: m.exchange.clone(),
                pair: m.pair.clone(),
                quote: m.quote.clone(),
                last: m.last,
                last_usd: m.last_usd(),
                bid: m.bid,
                ask: m.ask,
                high: m.high,
                low: m.low,
                change_pct: m.change_pct,
                volume_bsty: m.volume_bsty,
                volume_usd: m.volume_usd(),
                avg_usd: m.avg_usd(),
                url: market_url(m),
            })
            .collect(),
        errors,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_both_formats() {
        let f: Value = serde_json::from_str(
            r#"{"BSTY_BTC":[{"marketid":"1","last":"0.00000036","high":"0.00000037","low":"0.00000036","percent_change_24h":"0.00","volume24h":"6595.165362","volume24h_btc":"0.00239407","highestBuy":"0.00000035","lowestSell":"0.00000037","average24h":"0.00000036"}],
                "BSTY_LTC":[{"last":0.000418,"volume24h":229.75,"volume24h_ltc":0.117}]}"#,
        )
        .unwrap();
        let ms = frei(&f);
        assert_eq!(ms.len(), 2);
        assert_eq!(ms[0].pair, "BSTY/BTC");
        assert_eq!(ms[0].volume_quote, Some(0.00239407));
        assert_eq!(ms[1].volume_quote, Some(0.117));

        let b: Value = serde_json::from_str(
            r#"{"ticker":[{"symbol":"BTC_USDT","last":"60000"},{"symbol":"LTC_USDT","last":"80"},
                {"symbol":"BSTY_USDT","buy":"0.0185","change":"0","deal":"82.04","high":"0.01997","last":"0.01875","low":"0.01875","sell":"0.0191","vol":"4333.052"}]}"#,
        )
        .unwrap();
        let (m, btc, ltc) = biconomy(&b);
        let m = m.unwrap();
        assert_eq!((btc, ltc), (Some(60000.0), Some(80.0)));
        assert_eq!(m.volume_bsty, 4333.052);
        assert_eq!(m.change_pct, Some(0.0));
    }
}
