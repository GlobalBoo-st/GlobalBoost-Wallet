//! Chain stats straight from the public GlobalBoost explorer (Iquidus API), for when the wallet
//! server can't provide them. XXplorer (xxplorer.globalboo.st) documents this same API, served by
//! xplorer.globalboo.st; explorer.globalboo.st is a mirror. The raw numbers go to the UI, which
//! turns them into the same shape as the server's /api/wallet/chain.

use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const EXPLORERS: [&str; 2] = ["https://xplorer.globalboo.st", "https://explorer.globalboo.st"];
const DAY_BLOCKS: u64 = 137; // ~24h of ~630-second blocks
const SAMPLES: u64 = 30; // hash rate history points, one per ~day
const THREADS: usize = 10;

static CACHE: Mutex<Option<(Instant, Value)>> = Mutex::new(None);

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .max_idle_connections_per_host(THREADS)
        .user_agent("GlobalBoost-Wallet-Android")
        .build()
}

fn text(agent: &ureq::Agent, url: &str) -> Result<String, String> {
    let body = agent.get(url).call().map_err(|err| err.to_string())?.into_string().map_err(|err| err.to_string())?;
    Ok(body.trim().trim_matches('"').to_string())
}

fn json_at(agent: &ureq::Agent, url: &str) -> Result<Value, String> {
    serde_json::from_str(&text(agent, url)?).map_err(|err| err.to_string())
}

/// Numbers arrive as JSON numbers or as strings ("0.336...").
fn num(v: &Value) -> Option<f64> {
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.trim().parse::<f64>().ok()))
}

fn block_at(agent: &ureq::Agent, base: &str, height: u64) -> Option<Value> {
    let hash = text(agent, &format!("{base}/api/getblockhash?index={height}")).ok()?;
    if hash.len() != 64 {
        return None;
    }
    let b = json_at(agent, &format!("{base}/api/getblock?hash={hash}")).ok()?;
    let ntx = b["nTx"].as_u64().or_else(|| b["tx"].as_array().map(|a| a.len() as u64)).unwrap_or(0);
    let coinbase = b["tx"].as_array().and_then(|a| a.first()).and_then(|t| t.as_str()).map(str::to_string);
    Some(json!({
        "height": height,
        "time": b["time"].as_u64(),
        "txs": ntx,
        "size": b["size"].as_u64(),
        "difficulty": num(&b["difficulty"]),
        "coinbase": coinbase,
    }))
}

/// Read many blocks in parallel, a few connections at a time.
fn blocks(agent: &ureq::Agent, base: &str, heights: &[u64]) -> Vec<Value> {
    let chunk = heights.len().div_ceil(THREADS).max(1);
    let mut out: Vec<Value> = std::thread::scope(|s| {
        let handles: Vec<_> = heights
            .chunks(chunk)
            .map(|part| {
                let agent = agent.clone();
                s.spawn(move || part.iter().filter_map(|h| block_at(&agent, base, *h)).collect::<Vec<_>>())
            })
            .collect();
        handles.into_iter().flat_map(|h| h.join().unwrap_or_default()).collect()
    });
    out.sort_by_key(|b| std::cmp::Reverse(b["height"].as_u64().unwrap_or(0)));
    out
}

/// The block reward: the coinbase of an empty block pays exactly the subsidy.
fn subsidy(agent: &ureq::Agent, base: &str, recent: &[Value]) -> Option<u64> {
    let empty = recent.iter().find(|b| b["txs"].as_u64() == Some(1))?;
    let txid = empty["coinbase"].as_str()?;
    let tx = json_at(agent, &format!("{base}/api/getrawtransaction?txid={txid}&decrypt=1")).ok()?;
    let total: f64 = tx["vout"].as_array()?.iter().filter_map(|o| num(&o["value"])).sum();
    Some((total * 100_000_000.0).round() as u64)
}

fn collect(base: &str) -> Result<Value, String> {
    let agent = agent();
    let mining = json_at(&agent, &format!("{base}/api/getmininginfo"))?;
    let tip = mining["blocks"].as_u64().ok_or("the explorer didn't give a block height")?;
    let summary = json_at(&agent, &format!("{base}/ext/summary")).ok().map(|v| v["data"][0].clone());
    let distribution = json_at(&agent, &format!("{base}/ext/getdistribution")).ok();
    // Peer software versions only; the explorer's peer addresses aren't needed here.
    let versions: Vec<Value> = json_at(&agent, &format!("{base}/ext/connections"))
        .ok()
        .and_then(|v| v.as_array().or_else(|| v["data"].as_array()).cloned())
        .unwrap_or_default()
        .iter()
        .map(|p| json!({ "version": p["version"].as_str().unwrap_or("").trim_matches('/'), "protocol": p["protocol"].clone() }))
        .collect();
    // The last day of blocks, plus one block a day for the month before (hash rate history)
    let mut heights: Vec<u64> = (0..DAY_BLOCKS.min(tip)).map(|i| tip - i).collect();
    heights.extend((1..=SAMPLES).filter_map(|k| tip.checked_sub(k * DAY_BLOCKS)).filter(|h| *h > 0));
    let all = blocks(&agent, base, &heights);
    let recent: Vec<Value> = all.iter().filter(|b| b["height"].as_u64().unwrap_or(0) + DAY_BLOCKS > tip).cloned().collect();
    let samples: Vec<Value> = all.iter().filter(|b| (tip - b["height"].as_u64().unwrap_or(0)) % DAY_BLOCKS == 0).cloned().collect();
    Ok(json!({
        "source": base,
        "tip": tip,
        "mining": mining,
        "summary": summary,
        "distribution": distribution,
        "versions": versions,
        "recent": recent,
        "samples": samples,
        "subsidy": subsidy(&agent, base, &recent),
        "time": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0),
    }))
}

/// Explorer stats, cached for 4 minutes. Tries each explorer in turn.
pub fn stats() -> Result<Value, String> {
    if let Some((at, v)) = CACHE.lock().map_err(|err| err.to_string())?.as_ref() {
        if at.elapsed() < Duration::from_secs(240) {
            return Ok(v.clone());
        }
    }
    let mut last = String::new();
    for base in EXPLORERS {
        match collect(base) {
            Ok(v) => {
                *CACHE.lock().map_err(|err| err.to_string())? = Some((Instant::now(), v.clone()));
                return Ok(v);
            }
            Err(err) => last = err,
        }
    }
    Err(format!("Couldn\u{2019}t reach the GlobalBoost explorer ({last})."))
}
