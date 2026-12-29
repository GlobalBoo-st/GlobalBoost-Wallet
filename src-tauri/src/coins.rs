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
    raw(ep, w, method, params).map_err(|e| friendly(&e))
}

/// Like NodeEndpoint::call: with several wallets open, the default wallet ("") must be named.
fn raw(ep: &NodeEndpoint, w: Option<&str>, method: &str, params: Value) -> Result<Value, RpcError> {
    let r = ep.call_raw(method, params.clone(), w, RPC_TIMEOUT);
    if w.is_none() {
        if let Err(e) = &r {
            if e.to_ui().contains("Wallet file not specified") {
                return ep.call_raw(method, params, Some(""), RPC_TIMEOUT);
            }
        }
    }
    r
}

fn valid_txid(txid: &str) -> bool {
    txid.len() == 64 && txid.bytes().all(|b| b.is_ascii_hexdigit())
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

/// What the indexer knows about one output. `known` is false unless the indexer has indexed the
/// output and said what it holds: anything else is treated as "not checked", never as "plain".
#[derive(Default, Clone)]
pub struct Contents {
    pub inscriptions: Vec<String>,
    pub runes: Vec<String>,
    pub known: bool,
}

impl Contents {
    pub fn holds_assets(&self) -> bool {
        !self.inscriptions.is_empty() || !self.runes.is_empty()
    }
    /// Checked by the indexer and holds nothing but BSTY.
    pub fn plain(&self) -> bool {
        self.known && !self.holds_assets()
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

fn parse_output(d: &Value) -> Contents {
    // A missing "indexed" or "inscriptions" field means the indexer didn't say: not checked.
    // (Runes activate on BSTY at block 625,000; until then, and on indexers without the runes
    // index, "runes" is empty or null, which means none.)
    let indexed = d["indexed"].as_bool().unwrap_or(false);
    let Some(list) = d["inscriptions"].as_array() else { return Contents::default() };
    let inscriptions = list.iter().filter_map(|x| x.as_str().map(str::to_string)).collect();
    Contents { inscriptions, runes: rune_names(&d["runes"]), known: indexed }
}

fn post_outputs(chunk: &[String]) -> Result<Vec<Value>, ureq::Error> {
    agent()
        .post(&format!("{API_URL}/outputs"))
        .set("Accept", "application/json")
        .send_json(json!(chunk))?
        .into_json::<Vec<Value>>()
        .map_err(|e| ureq::Error::from(e))
}

/// Ask the indexer about many outputs ("txid:vout"), 100 at a time. If a batch is refused (the
/// indexer rejects a whole batch when one output is unknown to it, e.g. a local unconfirmed
/// one), each output is asked about on its own and the ones it can't answer stay "not checked".
pub fn contents(outpoints: &[String]) -> Result<HashMap<String, Contents>, String> {
    let offline = |e: &dyn std::fmt::Display| format!("OFFLINE: Can\u{2019}t check your coins for inscriptions right now ({e}).");
    let mut out = HashMap::new();
    for chunk in outpoints.chunks(100) {
        match post_outputs(chunk) {
            Ok(list) if list.len() == chunk.len() => {
                for (op, d) in chunk.iter().zip(list.iter()) {
                    out.insert(op.clone(), parse_output(d));
                }
            }
            Err(ureq::Error::Transport(t)) => return Err(offline(&t)),
            _ => {
                for op in chunk {
                    match post_outputs(std::slice::from_ref(op)) {
                        Ok(list) if list.len() == 1 => {
                            out.insert(op.clone(), parse_output(&list[0]));
                        }
                        Err(ureq::Error::Transport(t)) => return Err(offline(&t)),
                        _ => {
                            out.insert(op.clone(), Contents::default());
                        }
                    }
                }
            }
        }
    }
    Ok(out)
}

fn lock_one(ep: &NodeEndpoint, w: Option<&str>, txid: &str, vout: u64, lock: bool, persistent: bool) -> Result<(), String> {
    let list = json!([{"txid": txid, "vout": vout}]);
    if !lock {
        return rpc(ep, w, "lockunspent", json!([true, list])).map(|_| ());
    }
    if !persistent {
        return rpc(ep, w, "lockunspent", json!([false, list])).map(|_| ());
    }
    match raw(ep, w, "lockunspent", json!([false, list.clone(), true])) {
        Ok(_) => Ok(()),
        // only a node too old for persistent locks gets a plain (until-restart) lock
        Err(RpcError::Node { code: -1, .. }) | Err(RpcError::Node { code: -8, .. }) => {
            rpc(ep, w, "lockunspent", json!([false, list])).map(|_| ())
        }
        Err(e) => Err(friendly(&e)),
    }
}

/// Lock or unlock coins one at a time, so one coin that was just spent (or is already in the
/// wanted state) can't stop the others. Returns the coins that couldn't be changed.
fn lock_outputs(ep: &NodeEndpoint, w: Option<&str>, outs: &[(String, u64)], lock: bool, persistent: bool) -> Vec<(String, u64)> {
    let already: std::collections::HashSet<(String, u64)> = rpc(ep, w, "listlockunspent", json!([]))
        .ok()
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
        .iter()
        .filter_map(|l| Some((l["txid"].as_str()?.to_string(), l["vout"].as_u64()?)))
        .collect();
    outs.iter()
        .filter(|o| already.contains(*o) != lock) // skip ones already locked (or already unlocked)
        .filter(|(t, v)| lock_one(ep, w, t, *v, lock, persistent).is_err())
        .cloned()
        .collect()
}

/// One coin in the wallet, as the node and the indexer see it.
struct Row {
    m: serde_json::Map<String, Value>,
    txid: String,
    vout: u64,
    locked: bool,
    confirmations: u64,
    safe: bool,
    c: Contents,
}

/// Read every coin (unlocked and locked) and ask the indexer what each holds. Coins holding
/// inscriptions or runes that aren't locked yet get a persistent lock now.
fn check(ep: &NodeEndpoint, w: Option<&str>) -> Result<(Vec<Row>, Option<String>, usize), String> {
    let mut rows: Vec<Row> = Vec::new();
    let unspent = rpc(ep, w, "listunspent", json!([0, 9_999_999, [], true]))?;
    for u in unspent.as_array().cloned().unwrap_or_default() {
        let (Some(txid), Some(vout)) = (u["txid"].as_str(), u["vout"].as_u64()) else { continue };
        let mut m = serde_json::Map::new();
        m.insert("value".into(), json!(sats(&u["amount"])));
        m.insert("address".into(), u["address"].clone());
        m.insert("label".into(), u.get("label").cloned().unwrap_or(json!("")));
        rows.push(Row {
            m,
            txid: txid.to_string(),
            vout,
            locked: false,
            confirmations: u["confirmations"].as_u64().unwrap_or(0),
            safe: u.get("safe").and_then(Value::as_bool).unwrap_or(true),
            c: Contents::default(),
        });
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
        let mut m = serde_json::Map::new();
        m.insert("value".into(), json!(sats(&o["value"])));
        m.insert("address".into(), address);
        m.insert("label".into(), label);
        rows.push(Row { m, txid: txid.to_string(), vout, locked: true, confirmations: o["confirmations"].as_u64().unwrap_or(0), safe: true, c: Contents::default() });
    }
    let ops: Vec<String> = rows.iter().map(|r| format!("{}:{}", r.txid, r.vout)).collect();
    let (found, error) = match contents(&ops) {
        Ok(m) => (Some(m), None),
        Err(e) => (None, Some(e)),
    };
    let mut protect = Vec::new();
    if let Some(m) = &found {
        for (r, op) in rows.iter_mut().zip(ops.iter()) {
            r.c = m.get(op).cloned().unwrap_or_default();
            if r.c.holds_assets() && !r.locked {
                protect.push((r.txid.clone(), r.vout));
            }
        }
    }
    let failed = lock_outputs(ep, w, &protect, true, true);
    let mut newly = 0;
    for r in rows.iter_mut() {
        if protect.contains(&(r.txid.clone(), r.vout)) && !failed.contains(&(r.txid.clone(), r.vout)) {
            r.locked = true;
            r.m.insert("protectedNow".into(), json!(true));
            newly += 1;
        }
    }
    Ok((rows, error, newly))
}

/// Every coin in the wallet, what it holds, and whether it's locked.
pub fn list(ep: &NodeEndpoint, w: Option<&str>) -> Result<Value, String> {
    let (mut rows, error, newly) = check(ep, w)?;
    rows.sort_by_key(|r| std::cmp::Reverse(r.m["value"].as_u64().unwrap_or(0)));
    let coins: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let mut m = r.m;
            m.insert("txid".into(), json!(r.txid));
            m.insert("vout".into(), json!(r.vout));
            m.insert("confirmations".into(), json!(r.confirmations));
            m.insert("safe".into(), json!(r.safe));
            m.insert("locked".into(), json!(r.locked));
            m.insert("checked".into(), json!(r.c.known));
            m.insert("inscriptions".into(), json!(r.c.inscriptions));
            m.insert("runes".into(), json!(r.c.runes));
            Value::Object(m)
        })
        .collect();
    Ok(json!({ "coins": coins, "checked": error.is_none(), "error": error, "protectedNow": newly }))
}

/// Coins kept out of one automatic-selection send; unlocked again by `release`.
pub struct Held(Vec<(String, u64)>);

/// Run before every send. Coins with inscriptions or runes are locked for good (by `check`).
/// - Coins picked by hand must be plain, checked and not set aside.
/// - With automatic selection, confirmed coins the indexer couldn't vouch for (it's behind,
///   or the coin is new to it) are locked just for this send. The wallet's own unconfirmed
///   change is fine: this wallet never spends protected coins, so its change is plain.
/// - If the indexer can't be reached at all, the send stops unless `allow_unchecked`.
pub fn guard_send(ep: &NodeEndpoint, w: Option<&str>, inputs: &[(String, u64)], allow_unchecked: bool) -> Result<Held, String> {
    let (rows, error, _) = check(ep, w)?;
    if error.is_some() && !allow_unchecked {
        return Err("UNCHECKED: Can\u{2019}t check your coins for inscriptions right now, so this send could spend one by accident.".into());
    }
    if !inputs.is_empty() {
        for (t, v) in inputs {
            let Some(r) = rows.iter().find(|r| &r.txid == t && r.vout == *v) else {
                return Err("One of the chosen coins isn\u{2019}t in this wallet any more.".into());
            };
            if r.c.holds_assets() {
                return Err("One of the chosen coins holds an inscription or runes. Move it to your inscriptions wallet from the Coins page instead.".into());
            }
            if r.locked {
                return Err("One of the chosen coins is set aside. Allow spending it on the Coins page first.".into());
            }
            if !r.c.known && error.is_none() && r.confirmations > 0 && !allow_unchecked {
                return Err("UNCHECKED: One of the chosen coins hasn\u{2019}t been checked for inscriptions yet.".into());
            }
        }
        return Ok(Held(Vec::new()));
    }
    if error.is_some() {
        return Ok(Held(Vec::new())); // allowed unchecked: the person chose to go ahead
    }
    let hold: Vec<(String, u64)> = rows
        .iter()
        .filter(|r| !r.locked && r.safe && r.confirmations > 0 && !r.c.known)
        .map(|r| (r.txid.clone(), r.vout))
        .collect();
    let failed = lock_outputs(ep, w, &hold, true, false);
    Ok(Held(hold.into_iter().filter(|o| !failed.contains(o)).collect()))
}

/// Undo the send-only locks from `guard_send`.
pub fn release(ep: &NodeEndpoint, w: Option<&str>, held: Held) {
    if !held.0.is_empty() {
        let _ = lock_outputs(ep, w, &held.0, false, false);
    }
}

/// Set a coin aside (locked) or allow it to be spent again. A coin is only unlocked when the
/// indexer confirms it holds nothing but BSTY.
pub fn set_locked(ep: &NodeEndpoint, w: Option<&str>, txid: &str, vout: u64, lock: bool) -> Result<(), String> {
    if !valid_txid(txid) {
        return Err("Not a coin.".into());
    }
    if !lock {
        let op = format!("{txid}:{vout}");
        let c = contents(&[op.clone()])?.remove(&op).unwrap_or_default();
        if c.holds_assets() {
            return Err("This coin holds an inscription or runes, so it stays protected.".into());
        }
        if !c.known {
            return Err("UNCHECKED: This coin hasn\u{2019}t been checked for inscriptions yet, so it stays set aside for now.".into());
        }
    }
    match lock_outputs(ep, w, &[(txid.to_string(), vout)], lock, true).is_empty() {
        true => Ok(()),
        false => Err(if lock { "Couldn\u{2019}t set this coin aside." } else { "Couldn\u{2019}t allow spending this coin." }.into()),
    }
}

/// Where an inscription sits within `op` ("txid:vout"): its offset in sats.
fn inscription_offset(id: &str, op: &str) -> Result<u64, String> {
    if !crate::ord_rt::valid_id(id) {
        return Err("SERVER: The inscriptions server gave an unexpected inscription.".into());
    }
    let j: Value = agent()
        .get(&format!("{API_URL}/inscription/{id}"))
        .set("Accept", "application/json")
        .call()
        .map_err(|e| format!("OFFLINE: Couldn\u{2019}t look up an inscription in this coin ({e})."))?
        .into_json()
        .map_err(|e| e.to_string())?;
    let sp = j["satpoint"].as_str().unwrap_or("");
    let rest = sp
        .strip_prefix(&format!("{op}:"))
        .ok_or_else(|| "SERVER: The inscriptions server isn\u{2019}t up to date about this coin. Try again in a few minutes.".to_string())?;
    rest.parse::<u64>().map_err(|_| "SERVER: Couldn\u{2019}t tell where the inscription sits in this coin.".to_string())
}

/// Send one protected coin, whole, to the inscriptions wallet. The fee comes out of the coin
/// itself, so the check below makes sure it can't reach any inscription in it. The coin stays
/// locked: locks only keep coins out of automatic selection, and this spends it by name. The
/// transaction can't be fee-bumped, since a bump would add an input and change, and could
/// move the inscription into the change or the fee.
pub fn move_to(
    ep: &NodeEndpoint,
    w: Option<&str>,
    txid: &str,
    vout: u64,
    to: &str,
    passphrase: Option<String>,
    unlock_secs: u32,
) -> Result<Value, String> {
    if !valid_txid(txid) {
        return Err("Not a coin.".into());
    }
    let o = rpc(ep, w, "gettxout", json!([txid, vout, true]))?;
    if o.is_null() {
        return Err("SPENT: That coin was already spent.".into());
    }
    let value = sats(&o["value"]);
    let op = format!("{txid}:{vout}");
    let c = contents(&[op.clone()])?.remove(&op).unwrap_or_default();
    if !c.known {
        return Err("SERVER: The inscriptions server hasn\u{2019}t indexed this coin yet. Try again in a few minutes.".into());
    }
    if !c.holds_assets() {
        return Err("PLAIN: This coin holds no inscriptions or runes, so it can stay here.".into());
    }
    let mut last = 0u64;
    for id in &c.inscriptions {
        last = last.max(inscription_offset(id, &op)?);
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
    // keep it locked even if a lock went missing (non-persistent locks don't survive a restart)
    let _ = lock_outputs(ep, w, &[(txid.to_string(), vout)], true, true);
    let unlocked = match passphrase.filter(|p| !p.is_empty()) {
        Some(p) => {
            rpc(ep, w, "walletpassphrase", json!([p, unlock_secs]))?;
            true
        }
        None => false,
    };
    let mut send_to = serde_json::Map::new();
    send_to.insert(to.to_string(), json!(amount(value)));
    let options = json!({
        "inputs": [{"txid": txid, "vout": vout}],
        "add_inputs": false,
        "subtract_fee_from_outputs": [0],
        "replaceable": false,
    });
    let params = json!([[Value::Object(send_to)], Value::Null, "unset", rate, options]);
    let mut res = rpc(ep, w, "send", params.clone());
    // If this node won't spend a locked coin even by name, unlock it just for this send.
    if matches!(&res, Err(e) if e.to_ascii_lowercase().contains("lock") && !e.starts_with("LOCKED")) {
        let out = [(txid.to_string(), vout)];
        let _ = lock_outputs(ep, w, &out, false, false);
        res = rpc(ep, w, "send", params);
        if res.is_err() {
            let _ = lock_outputs(ep, w, &out, true, true);
        }
    }
    if unlocked {
        let _ = rpc(ep, w, "walletlock", json!([]));
    }
    let v = res?;
    if !v["complete"].as_bool().unwrap_or(false) {
        return Err("LOCKED: Unlock the wallet first.".into());
    }
    Ok(json!({ "txid": v["txid"], "feeRate": rate }))
}

/// Whether this wallet can make Taproot addresses, and why not if it can't.
pub fn taproot_status(ep: &NodeEndpoint, w: Option<&str>) -> Result<Value, String> {
    let info = rpc(ep, w, "getwalletinfo", json!([]))?;
    let descriptors = info["descriptors"].as_bool().unwrap_or(false);
    let encrypted = info.get("unlocked_until").is_some();
    if !descriptors {
        return Ok(json!({ "state": "legacy", "encrypted": encrypted }));
    }
    let d = rpc(ep, w, "listdescriptors", json!([]))?;
    let has = d["descriptors"]
        .as_array()
        .map(|a| {
            a.iter().any(|d| {
                d["desc"].as_str().map_or(false, |s| s.starts_with("tr("))
                    && d["active"].as_bool().unwrap_or(false)
                    && !d["internal"].as_bool().unwrap_or(false)
            })
        })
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
                let d = raw(ep, w, "listdescriptors", json!([true])).map_err(|e| match e {
                    RpcError::Node { code: -13, .. } => "LOCKED: Unlock the wallet first.".to_string(),
                    _ => "Couldn\u{2019}t read this wallet\u{2019}s keys.".to_string(),
                })?;
                let mut imports = Vec::new();
                for x in d["descriptors"].as_array().cloned().unwrap_or_default() {
                    if !x["active"].as_bool().unwrap_or(false) {
                        continue;
                    }
                    let Some(tr) = x["desc"].as_str().and_then(tr_from_wpkh) else { continue };
                    // errors from calls that carry private descriptors are never passed on as-is
                    let info = raw(ep, w, "getdescriptorinfo", json!([tr])).map_err(|_| "Couldn\u{2019}t prepare the Taproot keys.".to_string())?;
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
                let r = raw(ep, w, "importdescriptors", Value::Array(imports)).map_err(|e| match e {
                    RpcError::Node { code: -13, .. } => "LOCKED: Unlock the wallet first.".to_string(),
                    _ => "The node couldn\u{2019}t add Taproot keys.".to_string(),
                })?;
                let ok = r.as_array().map_or(false, |a| a.iter().all(|i| i["success"].as_bool().unwrap_or(false)));
                if ok {
                    Ok(())
                } else {
                    Err("The node couldn\u{2019}t add Taproot keys.".to_string())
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
    fn indexer_answers_fail_closed() {
        let plain = parse_output(&json!({"indexed": true, "inscriptions": [], "runes": {}}));
        assert!(plain.plain());
        let ins = parse_output(&json!({"indexed": true, "inscriptions": ["ab".repeat(32) + "i0"], "runes": {}}));
        assert!(ins.holds_assets() && !ins.plain());
        // not indexed yet, no "indexed" field, or no inscriptions list: not checked, never "plain"
        assert!(!parse_output(&json!({"indexed": false, "inscriptions": [], "runes": {}})).plain());
        assert!(!parse_output(&json!({"inscriptions": [], "runes": {}})).plain());
        assert!(!parse_output(&json!({"indexed": true, "inscriptions": null})).plain());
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
