//! Inscription-aware coin management for the main (everyday) wallet, and Taproot receiving.
//!
//! The main wallet is a GlobalBoost Core wallet, which knows nothing about inscriptions: left
//! alone it could spend a coin that carries an inscription or runes as an ordinary payment or
//! as a fee. So every coin is checked against the inscriptions indexer (ord-api.globalboo.st,
//! the same one the inscriptions wallet uses), and any coin that holds inscriptions or runes is
//! locked in the node wallet (`lockunspent`, persistent where the node supports it). Locked
//! coins are never picked for payments. The person can also set plain coins aside, and move a
//! protected coin to the inscriptions wallet, where it belongs.

use crate::node_rt::{NodeEndpoint, RpcError};
use crate::ord_rt::API_URL;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;

const RPC_TIMEOUT: Duration = Duration::from_secs(60);
/// The move to the inscriptions wallet refuses unless every inscription sits at least this many
/// sats before the end of the coin, so the network fee can never take it.
const FEE_ROOM: u64 = 5_000;
/// Rough size of a 1-input, 1-output Taproot or SegWit transaction, for the fee check.
const MOVE_VBYTES: u64 = 150;

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout(Duration::from_secs(30))
        .build()
}

fn rpc(ep: &NodeEndpoint, w: Option<&str>, method: &str, params: Value) -> Result<Value, String> {
    ep.call_raw(method, params, w, RPC_TIMEOUT).map_err(|e| friendly(&e))
}

fn friendly(e: &RpcError) -> String {
    match e {
        RpcError::Node { code: -13, .. } => "LOCKED: Unlock the wallet first.".to_string(),
        RpcError::Node { code: -14, .. } => "PASSWORD: That passphrase isn\u{2019}t right.".to_string(),
        other => other.to_ui(),
    }
}

fn sats(v: &Value) -> u64 {
    v.as_f64().map(|b| (b * 100_000_000.0).round() as u64).unwrap_or(0)
}

fn amount(units: u64) -> String {
    format!("{}.{:08}", units / 100_000_000, units % 100_000_000)
}

/// What the indexer knows about one output.
#[derive(Default, Clone)]
pub struct Contents {
    pub inscriptions: Vec<String>,
    pub runes: Vec<String>,
    pub indexed: bool,
}

impl Contents {
    pub fn holds_assets(&self) -> bool {
        !self.inscriptions.is_empty() || !self.runes.is_empty()
    }
}

fn rune_names(v: &Value) -> Vec<String> {
    match v {
        // ord 0.18+: {"NAME": {"amount": .., "divisibility": .., "symbol": ..}}
        Value::Object(m) => m.keys().cloned().collect(),
        // older: [["NAME", {...}], ...] or ["NAME", ...]
        Value::Array(a) => a
            .iter()
            .filter_map(|x| x.get(0).and_then(Value::as_str).or_else(|| x.as_str()).map(str::to_string))
            .collect(),
        _ => Vec::new(),
    }
}

/// Ask the indexer about many outputs ("txid:vout"), 100 at a time.
pub fn contents(outpoints: &[String]) -> Result<HashMap<String, Contents>, String> {
    let mut out = HashMap::new();
    for chunk in outpoints.chunks(100) {
        let list: Vec<Value> = agent()
            .post(&format!("{API_URL}/outputs"))
            .set("Accept", "application/json")
            .send_json(json!(chunk))
            .map_err(|e| format!("OFFLINE: Can\u{2019}t check your coins for inscriptions right now ({e})."))?
            .into_json()
            .map_err(|e| format!("SERVER: The inscriptions server answered unexpectedly ({e})."))?;
        if list.len() != chunk.len() {
            return Err("SERVER: The inscriptions server answered unexpectedly.".to_string());
        }
        for (op, d) in chunk.iter().zip(list.iter()) {
            let inscriptions = d["inscriptions"]
                .as_array()
                .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
                .unwrap_or_default();
            out.insert(
                op.clone(),
                Contents { inscriptions, runes: rune_names(&d["runes"]), indexed: d["indexed"].as_bool().unwrap_or(true) },
            );
        }
    }
    Ok(out)
}

fn lock_outputs(ep: &NodeEndpoint, w: Option<&str>, outs: &[(String, u64)], lock: bool) -> Result<(), String> {
    let list: Vec<Value> = outs.iter().map(|(t, v)| json!({"txid": t, "vout": v})).collect();
    if lock {
        // persistent locks (GlobalBoost Core 23+) survive a restart; older nodes don't take the flag
        if rpc(ep, w, "lockunspent", json!([false, list, true])).is_ok() {
            return Ok(());
        }
        rpc(ep, w, "lockunspent", json!([false, list])).map(|_| ())
    } else {
        rpc(ep, w, "lockunspent", json!([true, list])).map(|_| ())
    }
}

/// Every coin in the wallet, what it holds, and whether it's locked. Coins that hold
/// inscriptions or runes and aren't locked yet are locked now.
pub fn list(ep: &NodeEndpoint, w: Option<&str>) -> Result<Value, String> {
    let mut rows: Vec<serde_json::Map<String, Value>> = Vec::new();
    let unspent = rpc(ep, w, "listunspent", json!([0, 9_999_999, [], true]))?;
    for u in unspent.as_array().cloned().unwrap_or_default() {
        let mut r = serde_json::Map::new();
        r.insert("txid".into(), u["txid"].clone());
        r.insert("vout".into(), u["vout"].clone());
        r.insert("value".into(), json!(sats(&u["amount"])));
        r.insert("address".into(), u["address"].clone());
        r.insert("label".into(), u.get("label").cloned().unwrap_or(json!("")));
        r.insert("confirmations".into(), u["confirmations"].clone());
        r.insert("safe".into(), u.get("safe").cloned().unwrap_or(json!(true)));
        r.insert("locked".into(), json!(false));
        rows.push(r);
    }
    let locked = rpc(ep, w, "listlockunspent", json!([]))?;
    for l in locked.as_array().cloned().unwrap_or_default() {
        let (Some(txid), Some(vout)) = (l["txid"].as_str(), l["vout"].as_u64()) else { continue };
        let Ok(o) = rpc(ep, w, "gettxout", json!([txid, vout, true])) else { continue };
        if o.is_null() {
            continue; // spent (a lock can outlive its coin)
        }
        let address = o["scriptPubKey"]["address"].clone();
        let label = address
            .as_str()
            .and_then(|a| rpc(ep, w, "getaddressinfo", json!([a])).ok())
            .and_then(|i| i["labels"].get(0).cloned())
            .unwrap_or(json!(""));
        let mut r = serde_json::Map::new();
        r.insert("txid".into(), json!(txid));
        r.insert("vout".into(), json!(vout));
        r.insert("value".into(), json!(sats(&o["value"])));
        r.insert("address".into(), address);
        r.insert("label".into(), label);
        r.insert("confirmations".into(), o["confirmations"].clone());
        r.insert("safe".into(), json!(true));
        r.insert("locked".into(), json!(true));
        rows.push(r);
    }
    let ops: Vec<String> = rows
        .iter()
        .map(|r| format!("{}:{}", r["txid"].as_str().unwrap_or(""), r["vout"].as_u64().unwrap_or(0)))
        .collect();
    let (found, error) = match contents(&ops) {
        Ok(m) => (Some(m), None),
        Err(e) => (None, Some(e)),
    };
    let mut protect = Vec::new();
    for (r, op) in rows.iter_mut().zip(ops.iter()) {
        let c = found.as_ref().map(|m| m.get(op).cloned().unwrap_or_default());
        let checked = c.as_ref().map_or(false, |c| c.indexed);
        let holds = c.as_ref().map_or(false, Contents::holds_assets);
        r.insert("checked".into(), json!(checked));
        r.insert("inscriptions".into(), json!(c.as_ref().map(|c| c.inscriptions.clone()).unwrap_or_default()));
        r.insert("runes".into(), json!(c.as_ref().map(|c| c.runes.clone()).unwrap_or_default()));
        if holds && r["locked"] == json!(false) {
            protect.push((r["txid"].as_str().unwrap_or("").to_string(), r["vout"].as_u64().unwrap_or(0)));
            r.insert("locked".into(), json!(true));
            r.insert("protectedNow".into(), json!(true));
        }
    }
    if !protect.is_empty() {
        lock_outputs(ep, w, &protect, true)?;
    }
    rows.sort_by_key(|r| std::cmp::Reverse(r["value"].as_u64().unwrap_or(0)));
    Ok(json!({ "coins": rows, "checked": found.is_some(), "error": error, "protectedNow": protect.len() }))
}

/// Set a coin aside (locked) or allow it to be spent again.
pub fn set_locked(ep: &NodeEndpoint, w: Option<&str>, txid: &str, vout: u64, lock: bool) -> Result<(), String> {
    if txid.len() != 64 || !txid.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Not a coin.".into());
    }
    lock_outputs(ep, w, &[(txid.to_string(), vout)], lock)
}

fn inscription_offset(id: &str) -> Result<u64, String> {
    let j: Value = agent()
        .get(&format!("{API_URL}/inscription/{id}"))
        .set("Accept", "application/json")
        .call()
        .map_err(|e| format!("OFFLINE: Couldn\u{2019}t look up an inscription in this coin ({e})."))?
        .into_json()
        .map_err(|e| e.to_string())?;
    j["satpoint"]
        .as_str()
        .and_then(|s| s.rsplit(':').next())
        .and_then(|o| o.parse::<u64>().ok())
        .ok_or_else(|| "SERVER: Couldn\u{2019}t tell where the inscription sits in this coin.".to_string())
}

/// Send one protected coin, whole, to the inscriptions wallet. The fee comes out of the coin
/// itself, so the check below makes sure it can't reach any inscription in it.
pub fn move_to(
    ep: &NodeEndpoint,
    w: Option<&str>,
    txid: &str,
    vout: u64,
    to: &str,
    passphrase: Option<String>,
    unlock_secs: u32,
) -> Result<Value, String> {
    let o = rpc(ep, w, "gettxout", json!([txid, vout, true]))?;
    if o.is_null() {
        return Err("SPENT: That coin was already spent.".into());
    }
    let value = sats(&o["value"]);
    let op = format!("{txid}:{vout}");
    let c = contents(&[op.clone()])?.remove(&op).unwrap_or_default();
    if !c.holds_assets() {
        return Err("PLAIN: This coin holds no inscriptions or runes, so it can stay here.".into());
    }
    let mut last = 0u64;
    for id in &c.inscriptions {
        last = last.max(inscription_offset(id)?);
    }
    let room = value.saturating_sub(last + 1);
    if room < FEE_ROOM {
        return Err("TIGHT: An inscription sits too close to the end of this coin to move it safely this way. It stays protected here. Ask for help before moving it.".into());
    }
    // Fee rate: the node's estimate, at least 1 sat/vB, and never so high it could reach the inscription.
    let est = rpc(ep, w, "estimatesmartfee", json!([6, "economical"])).ok();
    let rate = est
        .and_then(|e| e["feerate"].as_f64())
        .map(|btc_kvb| (btc_kvb * 100_000.0).ceil() as u64)
        .unwrap_or(1)
        .max(1);
    if rate * MOVE_VBYTES * 2 > room {
        return Err("TIGHT: Network fees are too high right now to move this coin safely. Try again later.".into());
    }
    let out = vec![(txid.to_string(), vout)];
    lock_outputs(ep, w, &out, false)?;
    let unlocked = match passphrase.filter(|p| !p.is_empty()) {
        Some(p) => match rpc(ep, w, "walletpassphrase", json!([p, unlock_secs])) {
            Ok(_) => true,
            Err(e) => {
                let _ = lock_outputs(ep, w, &out, true);
                return Err(e);
            }
        },
        None => false,
    };
    let mut send_to = serde_json::Map::new();
    send_to.insert(to.to_string(), json!(amount(value)));
    let options = json!({
        "inputs": [{"txid": txid, "vout": vout}],
        "add_inputs": false,
        "subtract_fee_from_outputs": [0],
        "replaceable": true,
    });
    let res = rpc(ep, w, "send", json!([[Value::Object(send_to)], Value::Null, "unset", rate, options]));
    if unlocked {
        let _ = rpc(ep, w, "walletlock", json!([]));
    }
    match res {
        Ok(v) if v["complete"].as_bool().unwrap_or(false) => Ok(json!({ "txid": v["txid"], "feeRate": rate })),
        Ok(_) => {
            let _ = lock_outputs(ep, w, &out, true);
            Err("LOCKED: Unlock the wallet first.".into())
        }
        Err(e) => {
            let _ = lock_outputs(ep, w, &out, true);
            Err(e)
        }
    }
}

/// Whether this wallet can make Taproot addresses, and why not if it can't.
pub fn taproot_status(ep: &NodeEndpoint, w: Option<&str>) -> Result<Value, String> {
    let info = rpc(ep, w, "getwalletinfo", json!([]))?;
    let descriptors = info["descriptors"].as_bool().unwrap_or(false);
    let encrypted = info.get("unlocked_until").is_some();
    if !descriptors {
        return Ok(json!({ "state": "legacy", "encrypted": encrypted }));
    }
    let has = rpc(ep, w, "listdescriptors", json!([]))
        .ok()
        .and_then(|d| d["descriptors"].as_array().cloned())
        .map(|a| a.iter().any(|d| d["desc"].as_str().map_or(false, |s| s.starts_with("tr(")) && d["active"].as_bool().unwrap_or(false)))
        .unwrap_or(false);
    Ok(json!({ "state": if has { "ready" } else { "missing" }, "encrypted": encrypted }))
}

fn tr_from_wpkh(desc: &str) -> Option<String> {
    let body = desc.split('#').next()?;
    let inner = body.strip_prefix("wpkh(")?;
    // Only "wpkh(<master xprv>/84h/...)": with an origin ("[fp/84h/..]xprv"), the key is already
    // derived at the SegWit path and relabelling it would point at the wrong keys.
    if inner.starts_with('[') {
        return None;
    }
    let swapped = if inner.contains("/84h/") {
        inner.replacen("/84h/", "/86h/", 1)
    } else if inner.contains("/84'/") {
        inner.replacen("/84'/", "/86'/", 1)
    } else {
        return None;
    };
    Some(format!("tr({swapped}"))
}

/// Add Taproot (BIP86) keys to a descriptor wallet that doesn't have them, from the same
/// seed as its SegWit keys. The private descriptors never leave this function.
pub fn add_taproot(ep: &NodeEndpoint, w: Option<&str>, passphrase: Option<String>, unlock_secs: u32) -> Result<String, String> {
    let st = taproot_status(ep, w)?;
    match st["state"].as_str() {
        Some("legacy") => return Err("LEGACY: This wallet is an older kind that can\u{2019}t hold Taproot addresses.".into()),
        Some("ready") => {}
        _ => {
            let unlocked = match passphrase.filter(|p| !p.is_empty()) {
                Some(p) => {
                    rpc(ep, w, "walletpassphrase", json!([p, unlock_secs]))?;
                    true
                }
                None => false,
            };
            let result = (|| {
                let d = rpc(ep, w, "listdescriptors", json!([true]))?;
                let mut imports = Vec::new();
                for x in d["descriptors"].as_array().cloned().unwrap_or_default() {
                    if !x["active"].as_bool().unwrap_or(false) {
                        continue;
                    }
                    let Some(tr) = x["desc"].as_str().and_then(tr_from_wpkh) else { continue };
                    let info = rpc(ep, w, "getdescriptorinfo", json!([tr]))?;
                    let sum = info["checksum"].as_str().ok_or("Couldn\u{2019}t prepare the Taproot keys.")?.to_string();
                    imports.push(json!({
                        "desc": format!("{tr}#{sum}"),
                        "active": true,
                        "internal": x["internal"].as_bool().unwrap_or(false),
                        "timestamp": "now",
                        "range": [0, 999],
                    }));
                }
                if imports.is_empty() {
                    return Err("UNSUPPORTED: This wallet\u{2019}s keys aren\u{2019}t in a form Taproot keys can be added to.".to_string());
                }
                let r = rpc(ep, w, "importdescriptors", Value::Array(imports))?;
                let ok = r.as_array().map_or(false, |a| a.iter().all(|i| i["success"].as_bool().unwrap_or(false)));
                if ok {
                    Ok(())
                } else {
                    Err(format!(
                        "The node couldn\u{2019}t add Taproot keys: {}",
                        r.as_array()
                            .and_then(|a| a.iter().find_map(|i| i["error"]["message"].as_str().map(str::to_string)))
                            .unwrap_or_default()
                    ))
                }
            })();
            if unlocked {
                let _ = rpc(ep, w, "walletlock", json!([]));
            }
            result?;
        }
    }
    rpc(ep, w, "getnewaddress", json!(["", "bech32m"])).and_then(|a| a.as_str().map(str::to_string).ok_or_else(|| "No address.".to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn taproot_descriptor_from_segwit() {
        assert_eq!(tr_from_wpkh("wpkh(xprvA/84h/0h/0h/0/*)#abcd1234").as_deref(), Some("tr(xprvA/86h/0h/0h/0/*)"));
        assert_eq!(tr_from_wpkh("wpkh(xprvB/84'/0'/0'/1/*)").as_deref(), Some("tr(xprvB/86'/0'/0'/1/*)"));
        assert_eq!(tr_from_wpkh("wpkh([d34db33f/84'/0'/0']xprvB/0/*)"), None);
        assert_eq!(tr_from_wpkh("pkh(xprvA/44h/0h/0h/0/*)"), None);
        assert_eq!(tr_from_wpkh("wpkh(xprvA/0/*)"), None);
    }

    #[test]
    fn amounts() {
        assert_eq!(amount(1_000_000_001), "10.00000001");
        assert_eq!(sats(&json!(0.0001)), 10_000);
    }

    #[test]
    fn runes_both_shapes() {
        assert_eq!(rune_names(&json!({"UNCOMMON•GOODS": {"amount": 1}})), vec!["UNCOMMON•GOODS"]);
        assert_eq!(rune_names(&json!([["DOG•GO", {"amount": 2}]])), vec!["DOG•GO"]);
        assert!(rune_names(&json!(null)).is_empty());
    }
}
