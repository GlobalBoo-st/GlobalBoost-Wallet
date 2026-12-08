//! Market price aggregation for the wallet's price ticker.
//!
//! The Tauri shell fetches raw tickers (FreiExchange, Biconomy) and turns each
//! market into a [`Market`]. This module converts every market to USD and
//! combines them into a 24-hour summary: a volume-weighted average price and
//! the total traded volume. It has no I/O so it can be unit-tested anywhere.

/// One BSTY market on one exchange, in that market's quote currency.
#[derive(Debug, Clone, PartialEq)]
pub struct Market {
    pub exchange: String,
    /// e.g. "BSTY/BTC"
    pub pair: String,
    /// Quote currency symbol, e.g. "BTC", "LTC", "USDT".
    pub quote: String,
    pub last: f64,
    pub bid: Option<f64>,
    pub ask: Option<f64>,
    pub high: Option<f64>,
    pub low: Option<f64>,
    /// 24 h change in percent (e.g. -2.5)
    pub change_pct: Option<f64>,
    /// 24 h volume in BSTY
    pub volume_bsty: f64,
    /// 24 h volume in the quote currency, if the exchange reports it
    pub volume_quote: Option<f64>,
    /// The exchange's own 24 h average price, in quote currency, if reported
    pub average: Option<f64>,
    /// USD value of one unit of the quote currency (1.0 for USDT); None if unknown
    pub quote_usd: Option<f64>,
}

impl Market {
    /// Last price in USD, if the quote currency's USD value is known.
    pub fn last_usd(&self) -> Option<f64> {
        self.quote_usd.map(|q| self.last * q).filter(|v| v.is_finite() && *v > 0.0)
    }

    /// 24 h traded value in USD: the quote volume when reported, otherwise BSTY volume × last.
    pub fn volume_usd(&self) -> Option<f64> {
        let q = self.quote_usd?;
        let quote_vol = self.volume_quote.filter(|v| *v > 0.0).unwrap_or(self.volume_bsty * self.last);
        Some(quote_vol * q).filter(|v| v.is_finite())
    }

    /// Average price paid over 24 h in USD (quote volume ÷ BSTY volume), else the
    /// exchange's reported average, else the last price.
    pub fn avg_usd(&self) -> Option<f64> {
        let q = self.quote_usd?;
        let avg = match self.volume_quote {
            Some(vq) if vq > 0.0 && self.volume_bsty > 0.0 => vq / self.volume_bsty,
            _ => self.average.filter(|a| *a > 0.0).unwrap_or(self.last),
        };
        Some(avg * q).filter(|v| v.is_finite() && *v > 0.0)
    }
}

/// Combined view across all markets that could be valued in USD.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Summary {
    /// Volume-weighted 24 h average price in USD (falls back to a plain mean of
    /// last prices when there was no volume at all).
    pub avg_usd: Option<f64>,
    /// Volume-weighted last price in USD: the "current price" headline.
    pub last_usd: Option<f64>,
    pub volume_bsty: f64,
    pub volume_usd: f64,
    /// Markets that contributed to the USD figures.
    pub markets_used: usize,
}

pub fn summarize(markets: &[Market]) -> Summary {
    let mut s = Summary::default();
    let (mut w, mut wavg, mut wlast) = (0.0, 0.0, 0.0);
    let mut lasts = Vec::new();
    for m in markets {
        s.volume_bsty += m.volume_bsty.max(0.0);
        let (Some(last), Some(avg)) = (m.last_usd(), m.avg_usd()) else { continue };
        s.markets_used += 1;
        lasts.push(last);
        let vol = m.volume_bsty.max(0.0);
        s.volume_usd += m.volume_usd().unwrap_or(0.0);
        w += vol;
        wavg += avg * vol;
        wlast += last * vol;
    }
    if w > 0.0 {
        s.avg_usd = Some(wavg / w);
        s.last_usd = Some(wlast / w);
    } else if !lasts.is_empty() {
        let mean = lasts.iter().sum::<f64>() / lasts.len() as f64;
        s.avg_usd = Some(mean);
        s.last_usd = Some(mean);
    }
    s
}

/// Lenient number parsing for exchange JSON, which mixes "0.1" strings and numbers.
pub fn parse_num(s: &str) -> Option<f64> {
    let t = s.trim().trim_end_matches('%');
    t.parse::<f64>().ok().filter(|v| v.is_finite())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn m(ex: &str, quote: &str, last: f64, vol: f64, vq: Option<f64>, qusd: Option<f64>) -> Market {
        Market {
            exchange: ex.into(),
            pair: format!("BSTY/{quote}"),
            quote: quote.into(),
            last,
            bid: None,
            ask: None,
            high: None,
            low: None,
            change_pct: None,
            volume_bsty: vol,
            volume_quote: vq,
            average: None,
            quote_usd: qusd,
        }
    }

    #[test]
    fn usd_conversion() {
        let a = m("Frei", "BTC", 0.000_000_36, 6595.0, Some(0.002_394), Some(52_000.0));
        assert!((a.last_usd().unwrap() - 0.01872).abs() < 1e-6);
        // average from quote volume / base volume
        let avg = a.avg_usd().unwrap();
        assert!((avg - 0.002_394 / 6595.0 * 52_000.0).abs() < 1e-9);
        assert!((a.volume_usd().unwrap() - 0.002_394 * 52_000.0).abs() < 1e-9);
        let u = m("Bico", "USDT", 0.01875, 4333.0, None, Some(1.0));
        assert!((u.volume_usd().unwrap() - 4333.0 * 0.01875).abs() < 1e-9);
        assert_eq!(m("X", "LTC", 0.0004, 10.0, None, None).last_usd(), None);
    }

    #[test]
    fn vwap_summary() {
        let ms = [
            m("A", "USDT", 0.02, 1000.0, Some(20.0), Some(1.0)),
            m("B", "USDT", 0.01, 3000.0, Some(30.0), Some(1.0)),
            m("C", "LTC", 0.0004, 50.0, None, None), // no LTC price: counted in BSTY volume only
        ];
        let s = summarize(&ms);
        assert_eq!(s.markets_used, 2);
        assert!((s.volume_bsty - 4050.0).abs() < 1e-9);
        assert!((s.volume_usd - 50.0).abs() < 1e-9);
        assert!((s.avg_usd.unwrap() - 50.0 / 4000.0).abs() < 1e-12);
        assert!((s.last_usd.unwrap() - (0.02 * 1000.0 + 0.01 * 3000.0) / 4000.0).abs() < 1e-12);
    }

    #[test]
    fn no_volume_falls_back_to_mean() {
        let ms = [m("A", "USDT", 0.02, 0.0, None, Some(1.0)), m("B", "USDT", 0.04, 0.0, None, Some(1.0))];
        let s = summarize(&ms);
        assert!((s.last_usd.unwrap() - 0.03).abs() < 1e-12);
        assert_eq!(summarize(&[]).avg_usd, None);
    }

    #[test]
    fn numbers() {
        assert_eq!(parse_num(" 0.0185 "), Some(0.0185));
        assert_eq!(parse_num("-20.97%"), Some(-20.97));
        assert_eq!(parse_num("abc"), None);
        assert_eq!(parse_num("NaN"), None);
    }
}
