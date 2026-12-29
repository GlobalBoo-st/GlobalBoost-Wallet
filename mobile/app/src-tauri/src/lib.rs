//! GlobalBoost Wallet for Android: the backend behind the phone UI.
//!
//! The recovery phrase is stored encrypted (scrypt + ChaCha20-Poly1305) with the
//! password chosen at setup, in the app's private data folder. While the app is
//! unlocked the derived wallet keys are held in memory only.

#[path = "../../../../src-tauri/src/price.rs"]
mod price;

mod explorer;
use bitcoin::Network;
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};
use gbwallet::{api::DEFAULT_SERVER, parse_bsty, Api, Chain, State, Wallet};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, State as TState};

const NETWORK: Network = Network::Bitcoin;
const FILE: &str = "wallet.json";

#[derive(Serialize, Deserialize, Clone)]
struct Sealed {
    salt: String,
    nonce: String,
    data: String,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct Stored {
    #[serde(default)]
    words: Option<Sealed>,
    #[serde(default)]
    server: Option<String>,
    /// Receive addresses handed out so far (shown, maybe not used yet).
    #[serde(default)]
    receive_next: u32,
    /// Coins the person set aside ("txid:vout"): never used for payments.
    #[serde(default)]
    locked: Vec<String>,
    #[serde(default)]
    cache: Option<State>,
    #[serde(default)]
    currency: Option<String>,
    /// Next reveal key index for inscriptions (never reused).
    #[serde(default)]
    reveal_next: u32,
    /// An inscription whose commit went out but whose reveal still has to be sent.
    #[serde(default)]
    pending_reveal: Option<PendingReveal>,
    /// Saved people to pay, by name. Removed with the wallet.
    #[serde(default)]
    contacts: Vec<Contact>,
    /// Inscription IDs the user hid from the gallery (spam).
    #[serde(default)]
    hidden: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone)]
struct Contact {
    name: String,
    address: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct PendingReveal {
    plan: gbwallet::inscribe::InscriptionPlan,
    body_b64: String,
    commit_txid: String,
    inscription_id: String,
    error: String,
}

struct Session {
    wallet: Wallet,
}

struct App {
    dir: PathBuf,
    stored: Mutex<Stored>,
    session: Mutex<Option<Session>>,
    pending_words: Mutex<Option<String>>,
}

impl App {
    fn path(&self) -> PathBuf {
        self.dir.join(FILE)
    }
    fn save(&self, s: &Stored) -> Result<(), String> {
        std::fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let tmp = self.dir.join("wallet.json.tmp");
        std::fs::write(&tmp, serde_json::to_vec(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, self.path()).map_err(|e| e.to_string())
    }
    fn server(&self) -> String {
        self.stored.lock().unwrap().server.clone().unwrap_or_else(|| DEFAULT_SERVER.to_string())
    }
    fn api(&self) -> Api {
        Api::new(&self.server())
    }
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn unhex(s: &str) -> Result<Vec<u8>, String> {
    if s.len() % 2 != 0 {
        return Err("bad data".into());
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).map_err(|_| "bad data".to_string())).collect()
}

fn derive_key(password: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    let mut key = [0u8; 32];
    let params = scrypt::Params::new(15, 8, 1, 32).map_err(|e| e.to_string())?;
    scrypt::scrypt(password.as_bytes(), salt, &params, &mut key).map_err(|e| e.to_string())?;
    Ok(key)
}

fn seal(words: &str, password: &str) -> Result<Sealed, String> {
    let mut salt = [0u8; 16];
    let mut nonce = [0u8; 12];
    getrandom::getrandom(&mut salt).map_err(|e| e.to_string())?;
    getrandom::getrandom(&mut nonce).map_err(|e| e.to_string())?;
    let key = derive_key(password, &salt)?;
    let cipher = ChaCha20Poly1305::new(Key::from_slice(&key));
    let data = cipher.encrypt(Nonce::from_slice(&nonce), words.as_bytes()).map_err(|_| "encryption failed".to_string())?;
    Ok(Sealed { salt: hex(&salt), nonce: hex(&nonce), data: hex(&data) })
}

fn open(s: &Sealed, password: &str) -> Result<String, String> {
    let key = derive_key(password, &unhex(&s.salt)?)?;
    let cipher = ChaCha20Poly1305::new(Key::from_slice(&key));
    let plain = cipher
        .decrypt(Nonce::from_slice(&unhex(&s.nonce)?), unhex(&s.data)?.as_ref())
        .map_err(|_| "PASSWORD: That password isn't right.".to_string())?;
    String::from_utf8(plain).map_err(|_| "bad data".into())
}

fn e<E: std::fmt::Display>(err: E) -> String {
    err.to_string()
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(e)
}

// ------------------------------------------------------------------ commands

#[tauri::command]
fn status(app: TState<'_, App>) -> Value {
    let st = app.stored.lock().unwrap();
    json!({
        "exists": st.words.is_some(),
        "unlocked": app.session.lock().unwrap().is_some(),
        "server": st.server.clone().unwrap_or_else(|| DEFAULT_SERVER.into()),
        "currency": st.currency.clone().unwrap_or_else(|| "USD".into()),
        "cache": st.cache.as_ref().map(|c| summary(c, &st.locked)),
        "pendingReveal": st.pending_reveal.as_ref().map(|p| json!({ "id": p.inscription_id, "error": p.error })),
        "version": env!("CARGO_PKG_VERSION"),
    })
}

/// Make a new recovery phrase (kept in memory until the backup is checked).
#[tauri::command]
fn new_words(app: TState<'_, App>) -> Result<String, String> {
    if app.stored.lock().unwrap().words.is_some() {
        return Err("A wallet already exists on this phone.".into());
    }
    let w = gbwallet::new_mnemonic().map_err(e)?;
    *app.pending_words.lock().unwrap() = Some(w.clone());
    Ok(w)
}

/// Use an existing recovery phrase instead of a new one (kept in memory until the
/// password is set). Only 12-word phrases, the kind this wallet makes.
#[tauri::command]
fn restore_words(app: TState<'_, App>, words: String) -> Result<(), String> {
    if app.stored.lock().unwrap().words.is_some() {
        return Err("A wallet already exists on this phone.".into());
    }
    let w = gbwallet::check_mnemonic(&words).map_err(e)?;
    if w.split(' ').count() != 12 {
        return Err("WORDS: Enter the 12 words of your recovery phrase.".into());
    }
    *app.pending_words.lock().unwrap() = Some(w);
    Ok(())
}

/// Save the new wallet, encrypted with the password, and unlock it.
#[tauri::command]
async fn create_wallet(app: TState<'_, App>, password: String) -> Result<(), String> {
    if password.chars().count() < 8 {
        return Err("PASSWORD: Use at least 8 characters.".into());
    }
    let words = app.pending_words.lock().unwrap().clone().ok_or("Start again: no recovery words were made.")?;
    let (sealed, wallet) = blocking(move || -> Result<_, String> {
        Ok((seal(&words, &password)?, Wallet::from_mnemonic(&words, NETWORK).map_err(e)?))
    })
    .await??;
    let mut st = app.stored.lock().unwrap().clone();
    st.words = Some(sealed);
    st.receive_next = 0;
    st.cache = None;
    app.save(&st)?;
    *app.stored.lock().unwrap() = st;
    *app.pending_words.lock().unwrap() = None;
    *app.session.lock().unwrap() = Some(Session { wallet });
    Ok(())
}

#[tauri::command]
async fn unlock(app: TState<'_, App>, password: String) -> Result<(), String> {
    let sealed = app.stored.lock().unwrap().words.clone().ok_or("No wallet on this phone yet.")?;
    let wallet = blocking(move || -> Result<Wallet, String> {
        let words = open(&sealed, &password)?;
        Wallet::from_mnemonic(&words, NETWORK).map_err(e)
    })
    .await??;
    *app.session.lock().unwrap() = Some(Session { wallet });
    Ok(())
}

#[tauri::command]
fn lock(app: TState<'_, App>) {
    *app.session.lock().unwrap() = None;
}

/// Show the recovery words again (needs the password).
#[tauri::command]
async fn reveal_words(app: TState<'_, App>, password: String) -> Result<String, String> {
    let sealed = app.stored.lock().unwrap().words.clone().ok_or("No wallet on this phone yet.")?;
    blocking(move || open(&sealed, &password)).await?
}

/// Remove the wallet from this phone (needs the password).
#[tauri::command]
async fn delete_wallet(app: TState<'_, App>, password: String) -> Result<(), String> {
    let sealed = app.stored.lock().unwrap().words.clone().ok_or("No wallet on this phone.")?;
    blocking(move || open(&sealed, &password)).await??;
    let st = Stored { server: app.stored.lock().unwrap().server.clone(), ..Default::default() };
    app.save(&st)?;
    *app.stored.lock().unwrap() = st;
    *app.session.lock().unwrap() = None;
    Ok(())
}

/// The coins set aside, for the wallet core's planning (it never spends them in any flow).
fn locks(a: &App) -> std::collections::BTreeSet<String> {
    a.stored.lock().unwrap().locked.iter().cloned().collect()
}

fn summary(s: &State, locked: &[String]) -> Value {
    let inscriptions: Vec<Value> = s
        .utxos
        .iter()
        .filter_map(|u| {
            u.inscriptions.as_ref().filter(|v| !v.is_empty()).map(|v| {
                v.iter()
                    .map(|id| json!({ "id": id, "outpoint": u.outpoint(), "value": u.value, "confirmations": u.confirmations, "vault": u.vault, "onOutput": v.len() }))
                    .collect::<Vec<_>>()
            })
        })
        .flatten()
        .collect();
    // Coins set aside aren't available to send: report them separately.
    let held: u64 = s
        .utxos
        .iter()
        .filter(|u| locked.contains(&u.outpoint()) && !u.vault && !u.holds_assets() && u.confirmations > 0 && u.inscriptions.is_some())
        .map(|u| u.value)
        .sum();
    let mut balance = serde_json::to_value(&s.balance).unwrap_or(Value::Null);
    if let Some(sp) = balance.get("spendable").and_then(Value::as_u64) {
        balance["spendable"] = json!(sp.saturating_sub(held));
        balance["held"] = json!(held);
    }
    json!({
        "balance": balance,
        "history": s.history,
        "inscriptions": inscriptions,
        "tip": s.tip,
        "historyFrom": s.history_from,
        "syncedAt": s.synced_at,
    })
}

fn with_wallet<T>(app: &App, f: impl FnOnce(&Wallet) -> Result<T, String>) -> Result<T, String> {
    let g = app.session.lock().unwrap();
    let s = g.as_ref().ok_or("LOCKED: Unlock the wallet first.")?;
    f(&s.wallet)
}

/// Refresh balance, history and inscriptions from the server.
#[tauri::command]
async fn sync(app: tauri::AppHandle) -> Result<Value, String> {
    blocking(move || {
        let a = app.state::<App>();
        let api = a.api();
        let state = with_wallet(&a, |w| w.sync(&api).map_err(e))?;
        let mut guard = a.stored.lock().unwrap();
        let mut st = guard.clone();
        let used_next = state.used_receive.map_or(0, |u| u + 1);
        st.receive_next = st.receive_next.max(used_next);
        // forget set-aside coins that this fresh sync shows were spent
        let live: std::collections::HashSet<String> = state.utxos.iter().map(|u| u.outpoint()).collect();
        st.locked.retain(|o| live.contains(o));
        st.cache = Some(state.clone());
        let _ = a.save(&st);
        let locked = st.locked.clone();
        *guard = st;
        drop(guard);
        Ok(summary(&state, &locked))
    })
    .await?
}

/// The receive address to show: the first unused one, or a fresh one when asked.
#[tauri::command]
fn receive_address(app: TState<'_, App>, fresh: bool) -> Result<String, String> {
    let mut st = app.stored.lock().unwrap().clone();
    let used_next = st.cache.as_ref().and_then(|c| c.used_receive).map_or(0, |u| u + 1);
    let mut idx = st.receive_next.max(used_next);
    if fresh {
        // stay inside the gap limit so a restore still finds every address
        idx = (idx + 1).min(used_next + gbwallet::GAP - 1);
    }
    st.receive_next = idx;
    let addr = with_wallet(&app, |w| w.address(Chain::Receive, idx).map(|a| a.to_string()).map_err(e))?;
    app.save(&st)?;
    *app.stored.lock().unwrap() = st;
    Ok(addr)
}

#[tauri::command]
async fn fees(app: tauri::AppHandle) -> Result<Value, String> {
    blocking(move || {
        let info = app.state::<App>().api().info().map_err(e)?;
        Ok(json!({ "economy": info.fees.economy, "normal": info.fees.normal, "fast": info.fees.fast, "tip": info.tip }))
    })
    .await?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendReq {
    to: String,
    /// BSTY, or "max"
    amount: String,
    fee_rate: f64,
}

fn plan(a: &App, w: &Wallet, r: &SendReq, fresh: bool) -> Result<(State, gbwallet::SendPlan), String> {
    let state = if fresh {
        w.sync(&a.api()).map_err(e)?
    } else {
        a.stored.lock().unwrap().cache.clone().ok_or("SYNC: Refresh first.")?
    };
    // Coins set aside never pay (the core also keeps out coins with inscriptions or runes).
    let mut state = state;
    state.locked = locks(a);
    let amount = if r.amount.trim().eq_ignore_ascii_case("max") { None } else { Some(parse_bsty(&r.amount).map_err(e)?) };
    let p = w.plan_send(&state, &r.to, amount, r.fee_rate).map_err(e)?;
    Ok((state, p))
}

/// Work out the fee and total for a payment (no signing).
#[tauri::command]
async fn preview_send(app: tauri::AppHandle, request: SendReq) -> Result<Value, String> {
    blocking(move || {
        let a = app.state::<App>();
        with_wallet(&a, |w| {
            let (_, p) = plan(&a, w, &request, false)?;
            Ok(json!({ "to": p.to, "amount": p.amount, "fee": p.fee, "change": p.change, "total": p.amount + p.fee, "inputs": p.inputs.len() }))
        })
    })
    .await?
}

/// Sign and broadcast a payment (re-checked against a fresh sync first).
#[tauri::command]
async fn send(app: tauri::AppHandle, request: SendReq) -> Result<Value, String> {
    blocking(move || {
        let a = app.state::<App>();
        let (txid, hex, amount, fee) = with_wallet(&a, |w| {
            let (state, p) = plan(&a, w, &request, true)?;
            let (txid, hex) = w.sign(&state, &p).map_err(e)?;
            Ok((txid, hex, p.amount, p.fee))
        })?;
        let sent = a.api().broadcast(&hex).map_err(e)?;
        Ok(json!({ "txid": sent, "localTxid": txid, "amount": amount, "fee": fee }))
    })
    .await?
}

/// Every coin from the last refresh, what it holds, whether it can pay (the wallet core's rule)
/// and whether it's set aside. Needs the wallet unlocked.
#[tauri::command]
fn coins(app: TState<'_, App>) -> Result<Value, String> {
    let cache = app.stored.lock().unwrap().cache.clone().ok_or("SYNC: Refresh first.")?;
    let locked = locks(&app);
    let change = with_wallet(&app, |w| w.change_set(&cache).map_err(e))?;
    let mut list: Vec<Value> = cache
        .utxos
        .iter()
        .map(|u| {
            json!({
                "outpoint": u.outpoint(),
                "value": u.value,
                "address": u.address,
                "confirmations": u.confirmations,
                "inscriptions": u.inscriptions,
                "runes": u.has_runes,
                "vault": u.vault,
                "change": change.contains(&u.address),
                "spendable": gbwallet::coin_spendable(u, &change),
                "locked": locked.contains(&u.outpoint()),
            })
        })
        .collect();
    list.sort_by_key(|c| std::cmp::Reverse(c["value"].as_u64().unwrap_or(0)));
    Ok(Value::Array(list))
}

/// Set a plain coin in the payment wallet aside (never used to pay or as a fee), or allow it
/// again. Needs the wallet unlocked.
#[tauri::command]
fn lock_coin(app: TState<'_, App>, outpoint: String, locked: bool) -> Result<(), String> {
    if app.session.lock().unwrap().is_none() {
        return Err("LOCKED: Unlock the wallet first.".into());
    }
    let mut guard = app.stored.lock().unwrap();
    if locked {
        let ok = guard
            .cache
            .as_ref()
            .and_then(|c| c.utxos.iter().find(|u| u.outpoint() == outpoint))
            .map_or(false, |u| !u.vault && !u.holds_assets());
        if !ok {
            return Err("Only plain coins in your payment wallet can be set aside.".into());
        }
    }
    let mut st = guard.clone();
    st.locked.retain(|o| o != &outpoint);
    if locked {
        st.locked.push(outpoint);
    }
    app.save(&st)?;
    *guard = st;
    Ok(())
}

/// Check an address the user typed (for instant feedback).
#[tauri::command]
fn check_address(app: TState<'_, App>, address: String) -> Result<Value, String> {
    with_wallet(&app, |w| {
        let a = w.parse_address(&address).map_err(e)?;
        let s = a.to_string();
        Ok(json!({ "address": s, "taproot": s.starts_with("gb1p") }))
    })
}

#[tauri::command]
fn contacts(app: TState<'_, App>) -> Value {
    let st = app.stored.lock().unwrap();
    json!(st.contacts.iter().map(|c| json!({ "name": c.name, "address": c.address })).collect::<Vec<_>>())
}

/// Add a contact, or change one (`replace` = the address it had before).
#[tauri::command]
fn save_contact(app: TState<'_, App>, name: String, address: String, replace: Option<String>) -> Result<Value, String> {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return Err("NAME: Enter a name.".into());
    }
    if name.chars().count() > 40 {
        return Err("NAME: Use 40 characters or fewer.".into());
    }
    let address = with_wallet(&app, |w| w.parse_address(&address).map(|a| a.to_string()).map_err(e))?;
    let mut st = app.stored.lock().unwrap().clone();
    let old = replace.unwrap_or_else(|| address.clone());
    if st.contacts.iter().any(|c| c.address == address && c.address != old) {
        return Err("ADDRESS: That address is already saved as another contact.".into());
    }
    if st.contacts.iter().any(|c| c.name.to_lowercase() == name.to_lowercase() && c.address != old) {
        return Err("NAME: You already have a contact with that name.".into());
    }
    st.contacts.retain(|c| c.address != old);
    st.contacts.push(Contact { name, address });
    st.contacts.sort_by_key(|c| c.name.to_lowercase());
    app.save(&st)?;
    *app.stored.lock().unwrap() = st;
    Ok(contacts(app))
}

#[tauri::command]
fn delete_contact(app: TState<'_, App>, address: String) -> Result<Value, String> {
    let mut st = app.stored.lock().unwrap().clone();
    st.contacts.retain(|c| c.address != address);
    app.save(&st)?;
    *app.stored.lock().unwrap() = st;
    Ok(contacts(app))
}

/// Chain, mining and network stats plus the node's peers, from the wallet server's /api/wallet/chain.
#[tauri::command]
async fn chain_info(app: tauri::AppHandle) -> Result<Value, String> {
    blocking(move || {
        let url = format!("{}/api/wallet/chain", app.state::<App>().server());
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(std::time::Duration::from_secs(10))
            .timeout(std::time::Duration::from_secs(30))
            .build();
        match agent.get(&url).call() {
            Ok(r) => r.into_json::<Value>().map_err(e),
            Err(ureq::Error::Status(404, _)) => Err("This wallet server doesn\u{2019}t share network stats yet.".to_string()),
            Err(ureq::Error::Status(code, _)) => Err(format!("The wallet server couldn\u{2019}t get network stats right now (HTTP {code}).")),
            Err(_) => Err("Couldn\u{2019}t reach the wallet server. Check your connection.".to_string()),
        }
    })
    .await?
}

/// Chain stats straight from the public explorer, for when the wallet server can't provide them.
#[tauri::command]
async fn explorer_stats() -> Result<Value, String> {
    blocking(explorer::stats).await?
}

#[tauri::command]
async fn ticker() -> Result<Value, String> {
    blocking(|| serde_json::to_value(price::fetch()).map_err(e)).await?
}

#[tauri::command]
fn set_server(app: TState<'_, App>, url: String) -> Result<(), String> {
    let url = url.trim().trim_end_matches('/').to_string();
    if !(url.is_empty() || url.starts_with("https://") || url.starts_with("http://127.0.0.1") || url.starts_with("http://10.0.2.2")) {
        return Err("Use an https:// address.".into());
    }
    let mut st = app.stored.lock().unwrap().clone();
    st.server = if url.is_empty() || url == DEFAULT_SERVER { None } else { Some(url) };
    app.save(&st)?;
    *app.stored.lock().unwrap() = st;
    Ok(())
}

// ------------------------------------------------------------------ inscriptions

static THUMBS: Mutex<Option<std::collections::HashMap<String, Value>>> = Mutex::new(None);

/// Details for up to 60 inscriptions (number, type, size, block, time).
#[tauri::command]
async fn ins_details(ids: Vec<String>) -> Result<Vec<Value>, String> {
    if ids.len() > 60 || !ids.iter().all(|i| gbwallet::content::valid_id(i)) {
        return Err("Bad inscription list.".into());
    }
    blocking(move || {
        ids.iter()
            .map(|id| gbwallet::content::details(gbwallet::content::API_URL, id).unwrap_or_else(|err| json!({ "id": id, "error": err.to_string() })))
            .collect::<Vec<Value>>()
    })
    .await
}

/// A preview of one inscription (image data, a text snippet, or its type).
#[tauri::command]
async fn ins_thumb(app: tauri::AppHandle, id: String) -> Result<Value, String> {
    if let Some(v) = THUMBS.lock().unwrap().as_ref().and_then(|m| m.get(&id).cloned()) {
        return Ok(v);
    }
    let site = app.state::<App>().server();
    let v = blocking(move || gbwallet::content::thumb(&site, &id).map(|v| (id, v)).map_err(e)).await??;
    let mut g = THUMBS.lock().unwrap();
    let m = g.get_or_insert_with(Default::default);
    if m.len() > 300 {
        m.clear();
    }
    m.insert(v.0, v.1.clone());
    Ok(v.1)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InsSendReq {
    /// One inscription, or several in `ids` (sent together in one transaction).
    #[serde(default)]
    id: String,
    #[serde(default)]
    ids: Vec<String>,
    to: String,
    fee_rate: f64,
}

type Planned = (State, Vec<gbwallet::Utxo>, Vec<bitcoin::TxOut>, u64);

fn cached_or_fresh(a: &App, w: &Wallet, fresh: bool) -> Result<State, String> {
    let mut state = if fresh {
        w.sync(&a.api()).map_err(e)?
    } else {
        a.stored.lock().unwrap().cache.clone().ok_or_else(|| "SYNC: Refresh first.".to_string())?
    };
    state.locked = locks(a);
    Ok(state)
}

fn plan_ins(a: &App, w: &Wallet, r: &InsSendReq, fresh: bool) -> Result<Planned, String> {
    let state = cached_or_fresh(a, w, fresh)?;
    let ids: Vec<&String> = if r.ids.is_empty() { vec![&r.id] } else { r.ids.iter().collect() };
    let mut ops = Vec::new();
    for id in ids {
        let utxo = state
            .utxos
            .iter()
            .find(|u| u.inscriptions.as_ref().map_or(false, |v| v.contains(id)))
            .ok_or("That inscription isn't in this wallet any more.")?;
        ops.push(utxo.outpoint());
    }
    let (inputs, outputs, fee) = w.plan_send_inscriptions(&state, &ops, &r.to, r.fee_rate).map_err(e)?;
    Ok((state, inputs, outputs, fee))
}

/// The fee for sending one inscription (no signing).
#[tauri::command]
async fn preview_send_inscription(app: tauri::AppHandle, request: InsSendReq) -> Result<Value, String> {
    blocking(move || {
        let a = app.state::<App>();
        with_wallet(&a, |w| {
            let addr = w.parse_address(&request.to).map_err(e)?.to_string();
            let (state, inputs, outputs, fee) = plan_ins(&a, w, &request, false)?;
            // inscriptions that move along because they share an output with a chosen one
            let chosen: Vec<&String> = if request.ids.is_empty() { vec![&request.id] } else { request.ids.iter().collect() };
            let moved: Vec<String> = inputs
                .iter()
                .filter_map(|u| state.utxos.iter().find(|s| s.outpoint() == u.outpoint()).and_then(|s| s.inscriptions.clone()))
                .flatten()
                .collect();
            let extra: Vec<&String> = moved.iter().filter(|m| !chosen.iter().any(|c| c == m)).collect();
            let dest_spk = w.parse_address(&addr).map_err(e)?.script_pubkey();
            let postage: u64 = outputs.iter().filter(|o| o.script_pubkey == dest_spk).map(|o| o.value.to_sat()).sum();
            Ok(json!({ "to": addr, "fee": fee, "postage": postage, "taproot": addr.starts_with("gb1p"), "count": moved.len(), "alsoMoves": extra }))
        })
    })
    .await?
}

/// Sign and broadcast an inscription transfer (re-checked against a fresh sync).
#[tauri::command]
async fn send_inscription(app: tauri::AppHandle, request: InsSendReq) -> Result<Value, String> {
    blocking(move || {
        let a = app.state::<App>();
        let (hex, fee) = with_wallet(&a, |w| {
            let (state, inputs, outputs, fee) = plan_ins(&a, w, &request, true)?;
            let (_, hex) = w.sign_inputs(&state, &inputs, outputs).map_err(e)?;
            Ok((hex, fee))
        })?;
        let txid = a.api().broadcast(&hex).map_err(e)?;
        Ok(json!({ "txid": txid, "fee": fee }))
    })
    .await?
}

// ------------------------------------------------------------------ the inscription vault

/// The address that receives inscriptions, BRC-20 and runes.
#[tauri::command]
fn vault_address(app: TState<'_, App>) -> Result<String, String> {
    with_wallet(&app, |w| w.vault_address().map(|a| a.to_string()).map_err(e))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VaultReq {
    /// "move": inscriptions in the payment wallet → vault. "sweep": plain BSTY in the vault → payment wallet.
    kind: String,
    fee_rate: f64,
}

fn plan_vault(a: &App, w: &Wallet, r: &VaultReq, fresh: bool) -> Result<Planned, String> {
    let state = cached_or_fresh(a, w, fresh)?;
    let (inputs, outputs, fee) = match r.kind.as_str() {
        "move" => w.plan_move_to_vault(&state, r.fee_rate),
        "sweep" => w.plan_vault_sweep(&state, r.fee_rate),
        _ => return Err("Unknown vault action.".into()),
    }
    .map_err(e)?;
    Ok((state, inputs, outputs, fee))
}

#[tauri::command]
async fn preview_vault(app: tauri::AppHandle, request: VaultReq) -> Result<Value, String> {
    blocking(move || {
        let a = app.state::<App>();
        with_wallet(&a, |w| {
            let (_, inputs, outputs, fee) = plan_vault(&a, w, &request, false)?;
            let moved = if request.kind == "move" { inputs.iter().filter(|u| u.holds_assets()).count() } else { inputs.len() };
            let inscriptions: usize = inputs.iter().filter_map(|u| u.inscriptions.as_ref()).map(|v| v.len()).sum();
            Ok(json!({ "fee": fee, "outputs": moved, "inscriptions": inscriptions, "amount": outputs.first().map(|o| o.value.to_sat()).unwrap_or(0) }))
        })
    })
    .await?
}

#[tauri::command]
async fn vault_move(app: tauri::AppHandle, request: VaultReq) -> Result<Value, String> {
    blocking(move || {
        let a = app.state::<App>();
        let (hex, fee) = with_wallet(&a, |w| {
            let (state, inputs, outputs, fee) = plan_vault(&a, w, &request, true)?;
            let (_, hex) = w.sign_inputs(&state, &inputs, outputs).map_err(e)?;
            Ok((hex, fee))
        })?;
        let txid = a.api().broadcast(&hex).map_err(e)?;
        Ok(json!({ "txid": txid, "fee": fee }))
    })
    .await?
}

#[tauri::command]
fn hidden(app: TState<'_, App>) -> Vec<String> {
    app.stored.lock().unwrap().hidden.clone()
}

/// Hide an inscription from the gallery, or show it again.
#[tauri::command]
fn set_hidden(app: TState<'_, App>, id: String, hide: bool) -> Result<Vec<String>, String> {
    if !gbwallet::content::valid_id(&id) {
        return Err("Not an inscription ID.".into());
    }
    let mut st = app.stored.lock().unwrap().clone();
    st.hidden.retain(|h| h != &id);
    if hide {
        st.hidden.push(id);
    }
    app.save(&st)?;
    let list = st.hidden.clone();
    *app.stored.lock().unwrap() = st;
    Ok(list)
}

// ------------------------------------------------------------------ inscribing

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InscribeReq {
    content_type: String,
    /// The file or text, base64.
    data: String,
    fee_rate: f64,
}

/// Work out the full cost of an inscription (no signing).
#[tauri::command]
async fn inscribe_preview(app: tauri::AppHandle, request: InscribeReq) -> Result<Value, String> {
    blocking(move || {
        let a = app.state::<App>();
        let body = gbwallet::content::base64_decode(&request.data).map_err(e)?;
        let (mut state, index) = {
            let st = a.stored.lock().unwrap();
            (st.cache.clone().ok_or("SYNC: Refresh first.")?, st.reveal_next)
        };
        state.locked = locks(&a);
        with_wallet(&a, |w| {
            let p = w.plan_inscription(&state, &request.content_type, &body, request.fee_rate, index).map_err(e)?;
            Ok(json!({ "commitFee": p.commit.fee, "revealFee": p.reveal_fee, "postage": p.postage, "total": p.total, "size": p.size, "contentType": p.content_type }))
        })
    })
    .await?
}

fn bump_reveal(a: &App) -> Result<u32, String> {
    let mut st = a.stored.lock().unwrap().clone();
    let i = st.reveal_next;
    st.reveal_next += 1;
    a.save(&st)?;
    *a.stored.lock().unwrap() = st;
    Ok(i)
}

/// Inscribe: sign the commit and reveal, then send the commit and the reveal.
#[tauri::command]
async fn inscribe(app: tauri::AppHandle, request: InscribeReq) -> Result<Value, String> {
    blocking(move || {
        let a = app.state::<App>();
        if a.stored.lock().unwrap().pending_reveal.is_some() {
            return Err("Finish the inscription that's already in progress first.".to_string());
        }
        let body = gbwallet::content::base64_decode(&request.data).map_err(e)?;
        let api = a.api();
        let (plan, signed) = with_wallet(&a, |w| {
            let mut state = w.sync(&api).map_err(e)?;
            state.locked = locks(&a);
            let index = bump_reveal(&a)?;
            let plan = w.plan_inscription(&state, &request.content_type, &body, request.fee_rate, index).map_err(e)?;
            let signed = w.sign_inscription(&state, &plan, &body).map_err(e)?;
            Ok((plan, signed))
        })?;
        api.broadcast(&signed.commit_hex).map_err(e)?;
        // From here the commit is out: if the reveal fails, keep what's needed to finish it.
        if let Err(err) = api.broadcast(&signed.reveal_hex) {
            let mut st = a.stored.lock().unwrap().clone();
            st.pending_reveal = Some(PendingReveal {
                plan: plan.clone(),
                body_b64: request.data.clone(),
                commit_txid: signed.commit_txid.clone(),
                inscription_id: signed.inscription_id.clone(),
                error: err.to_string(),
            });
            a.save(&st)?;
            *a.stored.lock().unwrap() = st;
            return Err(format!("REVEAL: The first transaction went out but the second didn't ({err}). Your BSTY is safe: tap Finish inscribing to try again."));
        }
        Ok(json!({ "id": signed.inscription_id, "commit": signed.commit_txid, "reveal": signed.reveal_txid, "total": plan.total }))
    })
    .await?
}

/// Retry the reveal of an inscription whose commit already went out.
#[tauri::command]
async fn finish_inscription(app: tauri::AppHandle) -> Result<Value, String> {
    blocking(move || {
        let a = app.state::<App>();
        let p = a.stored.lock().unwrap().pending_reveal.clone().ok_or("Nothing to finish.")?;
        let body = gbwallet::content::base64_decode(&p.body_b64).map_err(e)?;
        let (_, hex) = with_wallet(&a, |w| w.resign_reveal(&p.plan, &body, &p.commit_txid).map_err(e))?;
        let api = a.api();
        let result = api.broadcast(&hex);
        let mut st = a.stored.lock().unwrap().clone();
        match result {
            Ok(txid) => {
                st.pending_reveal = None;
                a.save(&st)?;
                *a.stored.lock().unwrap() = st;
                Ok(json!({ "id": format!("{txid}i0"), "reveal": txid }))
            }
            Err(err) => {
                let text = err.to_string();
                // already in the mempool or mined: done
                if text.contains("already") || text.contains("txn-already-known") {
                    st.pending_reveal = None;
                    a.save(&st)?;
                    *a.stored.lock().unwrap() = st;
                    return Ok(json!({ "id": p.inscription_id }));
                }
                if let Some(pr) = st.pending_reveal.as_mut() {
                    pr.error = text.clone();
                }
                a.save(&st)?;
                *a.stored.lock().unwrap() = st;
                Err(format!("REVEAL: {text}"))
            }
        }
    })
    .await?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_opener::init());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    builder
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            let stored = std::fs::read(dir.join(FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
            app.manage(App { dir, stored: Mutex::new(stored), session: Mutex::new(None), pending_words: Mutex::new(None) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            status,
            new_words,
            restore_words,
            create_wallet,
            unlock,
            lock,
            reveal_words,
            delete_wallet,
            sync,
            receive_address,
            fees,
            chain_info,
            coins,
            lock_coin,
            explorer_stats,
            preview_send,
            send,
            check_address,
            ticker,
            contacts,
            save_contact,
            delete_contact,
            vault_address,
            preview_vault,
            vault_move,
            hidden,
            set_hidden,
            set_server,
            ins_details,
            ins_thumb,
            preview_send_inscription,
            send_inscription,
            inscribe_preview,
            inscribe,
            finish_inscription,
        ])
        .run(tauri::generate_context!())
        .expect("error while running GlobalBoost");
}
