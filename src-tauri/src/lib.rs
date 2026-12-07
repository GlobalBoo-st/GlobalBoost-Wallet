//! GlobalBoost desktop: Tauri 2 shell.
//!
//! The WebView (ui/) can only call the commands registered below. Node RPC is
//! limited to `gbcore::rpc::ALLOWED_METHODS`; the miner can only run
//! `cpuminer*` builds with validated arguments; no shell is ever involved.

mod miner_rt;
mod node_rt;
mod settings;
mod winproc;

use gbcore::addr::Network;
use gbcore::cpu::Features;
use gbcore::miner::{self as gm, LaunchConfig, Source};
use gbcore::rpc::Chain;
use miner_rt::{MinerRt, StatsDto};
use node_rt::{NodeEndpoint, NodeRuntime};
use serde::Serialize;
use serde_json::{json, Value};
use settings::{MinerForm, Settings};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Manager, State};

#[derive(Clone)]
struct AppState {
    miner: MinerRt,
    node: Arc<Mutex<NodeRuntime>>,
    settings: Arc<Mutex<Settings>>,
    settings_path: PathBuf,
    cpu: Arc<Features>,
    resource_dir: Option<PathBuf>,
}

impl AppState {
    fn endpoint(&self) -> NodeEndpoint {
        self.node.lock().unwrap().ep.clone()
    }
    fn network(&self) -> Network {
        match self.endpoint().chain {
            Chain::Main => Network::Main,
            _ => Network::Test,
        }
    }
}

fn chain_and_datadir(s: &Settings) -> (Chain, PathBuf) {
    let chain = Chain::parse(&s.chain).unwrap_or(Chain::Main);
    let os = if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    };
    let datadir = if s.datadir.trim().is_empty() {
        gbcore::rpc::default_datadir(os, &|k| std::env::var(k).ok()).unwrap_or_else(|| PathBuf::from("."))
    } else {
        PathBuf::from(s.datadir.trim())
    };
    (chain, datadir)
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())
}

// ───────────────────────────────────────────── app / settings

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VariantDto {
    stem: String,
    supported: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PresetDto {
    id: &'static str,
    name: &'static str,
    url: &'static str,
    password: &'static str,
    login_placeholder: &'static str,
    hint: &'static str,
    login_is_payout_address: bool,
    solo: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    platform: &'static str,
    cpu_brand: String,
    cpu_summary: String,
    cores: u32,
    bundle_dir: Option<String>,
    variants: Vec<VariantDto>,
    auto_variant: Option<String>,
    presets: Vec<PresetDto>,
}

#[tauri::command]
fn app_info(app: tauri::AppHandle, state: State<'_, AppState>) -> AppInfo {
    let bundle = miner_rt::find_bundle(state.resource_dir.as_deref());
    let stems = bundle.as_ref().map(|b| b.1.clone()).unwrap_or_default();
    AppInfo {
        version: app.package_info().version.to_string(),
        platform: std::env::consts::OS,
        cpu_brand: state.cpu.brand.clone(),
        cpu_summary: state.cpu.summary(),
        cores: state.cpu.logical_cores,
        bundle_dir: bundle.as_ref().map(|b| b.0.display().to_string()),
        auto_variant: gbcore::cpu::select(&state.cpu, &stems).map(str::to_string),
        variants: stems
            .iter()
            .map(|s| VariantDto { supported: gbcore::cpu::runs_on(&state.cpu, s), stem: s.clone() })
            .collect(),
        presets: gm::PRESETS
            .iter()
            .map(|p| PresetDto {
                id: p.id,
                name: p.name,
                url: p.url,
                password: p.password,
                login_placeholder: p.login_placeholder,
                hint: p.hint,
                login_is_payout_address: p.login_is_payout_address,
                solo: p.source == Source::SoloRpc,
            })
            .collect(),
    }
}

#[tauri::command]
fn settings_get(state: State<'_, AppState>) -> Settings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
fn settings_set(state: State<'_, AppState>, settings: Settings) -> Result<(), String> {
    settings.save(&state.settings_path).map_err(|e| format!("Could not save settings: {e}"))?;
    let (chain, datadir) = chain_and_datadir(&settings);
    {
        let mut n = state.node.lock().unwrap();
        n.daemon_path = Some(settings.daemon_path.trim()).filter(|p| !p.is_empty()).map(PathBuf::from);
        // Switching network/datadir only applies while we don't own a running node.
        if !n.managed_running() {
            n.ep = NodeEndpoint { chain, datadir };
        }
    }
    *state.settings.lock().unwrap() = settings;
    Ok(())
}

// ───────────────────────────────────────────── node

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NodeStatus {
    online: bool,
    managed: bool,
    chain: String,
    datadir: String,
    daemon_path: Option<String>,
    error: Option<String>,
    blockchain: Value,
    network: Value,
}

#[tauri::command]
async fn node_status(state: State<'_, AppState>) -> Result<NodeStatus, String> {
    let st = state.inner().clone();
    blocking(move || {
        let (managed, daemon) = {
            let mut n = st.node.lock().unwrap();
            (n.managed_running(), n.locate_daemon(st.resource_dir.as_deref()))
        };
        let ep = st.endpoint();
        let bc = ep.call("getblockchaininfo", json!([]), None);
        let net = ep.call("getnetworkinfo", json!([]), None).unwrap_or(Value::Null);
        NodeStatus {
            online: bc.is_ok(),
            managed,
            chain: st.settings.lock().unwrap().chain.clone(),
            datadir: ep.datadir.display().to_string(),
            daemon_path: daemon.map(|d| d.display().to_string()),
            error: bc.as_ref().err().map(|e| e.to_ui()),
            blockchain: bc.unwrap_or(Value::Null),
            network: net,
        }
    })
    .await
}

#[tauri::command]
async fn node_start(state: State<'_, AppState>) -> Result<String, String> {
    let st = state.inner().clone();
    blocking(move || {
        if st.endpoint().call("uptime", json!([]), None).is_ok() {
            return Ok("A node is already running; using it.".to_string());
        }
        let mut n = st.node.lock().unwrap();
        n.start(st.resource_dir.as_deref()).map(|p| format!("Started {}", p.display()))
    })
    .await?
}

#[tauri::command]
async fn node_stop(state: State<'_, AppState>) -> Result<(), String> {
    let st = state.inner().clone();
    blocking(move || {
        if st.miner.is_running() && st.settings.lock().unwrap().miner.preset == "solo" {
            st.miner.stop();
        }
        st.node.lock().unwrap().stop(Duration::from_secs(60))
    })
    .await?
}

/// Generic, allow-listed RPC for the UI.
#[tauri::command]
async fn rpc(
    state: State<'_, AppState>,
    method: String,
    params: Option<Value>,
    wallet: Option<String>,
) -> Result<Value, String> {
    let ep = state.endpoint();
    let wallet = wallet.or_else(|| Some(state.settings.lock().unwrap().wallet.clone()).filter(|w| !w.is_empty()));
    blocking(move || ep.call(&method, params.unwrap_or_else(|| json!([])), wallet.as_deref()).map_err(|e| e.to_ui()))
        .await?
}

/// Send with optional one-shot unlock. Amount is a decimal string, parsed exactly.
#[tauri::command]
async fn wallet_send(
    state: State<'_, AppState>,
    address: String,
    amount: String,
    subtract_fee: bool,
    passphrase: Option<String>,
    comment: Option<String>,
) -> Result<String, String> {
    let units = gbcore::fmt::parse_amount(&amount)
        .filter(|u| *u > 0)
        .ok_or("Enter an amount greater than 0 with at most 8 decimals.")?;
    let ep = state.endpoint();
    let net = state.network();
    let wallet = Some(state.settings.lock().unwrap().wallet.clone()).filter(|w| !w.is_empty());
    blocking(move || {
        let address = address.trim().to_string();
        let ok = ep
            .call("validateaddress", json!([address]), None)
            .ok()
            .and_then(|v| v.get("isvalid").and_then(Value::as_bool))
            .unwrap_or_else(|| gbcore::addr::is_valid(&address, net));
        if !ok {
            return Err("Not a valid GlobalBoost address.".to_string());
        }
        let w = wallet.as_deref();
        let unlocked = match passphrase.filter(|p| !p.is_empty()) {
            Some(p) => {
                ep.call("walletpassphrase", json!([p, 60]), w).map_err(|e| e.to_ui())?;
                true
            }
            None => false,
        };
        let amt = gbcore::fmt::amount(units); // exact decimal string; Core accepts strings
        let res = ep.call("sendtoaddress", json!([address, amt, comment.unwrap_or_default(), "", subtract_fee]), w);
        if unlocked {
            let _ = ep.call("walletlock", json!([]), w);
        }
        res.map(|v| v.as_str().unwrap_or_default().to_string()).map_err(|e| e.to_ui())
    })
    .await?
}

// ───────────────────────────────────────────── miner

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FieldErrorDto {
    field: &'static str,
    message: String,
}

#[derive(Serialize)]
struct Snapshot {
    stats: StatsDto,
    log: Vec<String>,
}

fn form_to_config(f: &MinerForm, cores: u32) -> LaunchConfig {
    let p = gm::PRESETS.iter().find(|p| p.id == f.preset).unwrap_or(&gm::PRESETS[3]);
    LaunchConfig {
        source: p.source,
        algo: f.algo.trim().to_string(),
        url: f.url.trim().to_string(),
        payout_address: f.payout_address.trim().to_string(),
        login: f.login.trim().to_string(),
        password: f.password.trim().to_string(),
        login_is_payout_address: p.login_is_payout_address,
        threads: if f.threads == 0 { cores.saturating_sub(1).max(1) } else { f.threads },
        extra_args: f.extra_args.clone(),
    }
}

fn validate_form(st: &AppState, form: &MinerForm) -> (LaunchConfig, Vec<FieldErrorDto>) {
    let cfg = form_to_config(form, st.cpu.logical_cores);
    let ep = st.endpoint();
    let node_check = |a: &str| -> Option<bool> {
        ep.call("validateaddress", json!([a]), None).ok().and_then(|v| v.get("isvalid").and_then(Value::as_bool))
    };
    let mut errs: Vec<FieldErrorDto> = gm::validate(&cfg, st.cpu.logical_cores, st.network(), &node_check)
        .into_iter()
        .map(|e| FieldErrorDto { field: e.field, message: e.message })
        .collect();
    if let Err(e) = miner_rt::resolve_binary(form.binary.trim(), &st.cpu, st.resource_dir.as_deref()) {
        errs.push(FieldErrorDto { field: "binary", message: e });
    }
    (cfg, errs)
}

#[tauri::command]
async fn miner_validate(state: State<'_, AppState>, form: MinerForm) -> Result<Vec<FieldErrorDto>, String> {
    let st = state.inner().clone();
    blocking(move || validate_form(&st, &form).1).await
}

#[tauri::command]
fn miner_snapshot(state: State<'_, AppState>) -> Snapshot {
    let (stats, log) = state.miner.snapshot();
    Snapshot { stats, log }
}

#[tauri::command]
async fn miner_start(state: State<'_, AppState>, form: MinerForm) -> Result<(), String> {
    let st = state.inner().clone();
    blocking(move || {
        let (mut cfg, errs) = validate_form(&st, &form);
        if let Some(e) = errs.first() {
            return Err(e.message.clone());
        }
        if cfg.source == Source::SoloRpc {
            let (u, p) = st.endpoint().solo_credentials().ok_or(
                "Solo mining needs this app's node running (no RPC cookie found). Start the node on the Node page.",
            )?;
            cfg.login = u;
            cfg.password = p;
            cfg.url = format!("http://127.0.0.1:{}", st.endpoint().chain.rpc_port());
        }
        let bin = miner_rt::resolve_binary(form.binary.trim(), &st.cpu, st.resource_dir.as_deref())?;
        {
            let mut s = st.settings.lock().unwrap();
            s.miner = form.clone();
            let _ = s.save(&st.settings_path);
        }
        st.miner.start(cfg, bin, form.low_priority)
    })
    .await?
}

#[tauri::command]
fn miner_pause(state: State<'_, AppState>) {
    state.miner.pause();
}
#[tauri::command]
fn miner_resume(state: State<'_, AppState>) -> Result<(), String> {
    state.miner.resume()
}
#[tauri::command]
fn miner_stop(state: State<'_, AppState>) {
    state.miner.stop();
}

// ───────────────────────────────────────────── run

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let settings_path = app.path().app_config_dir()?.join("settings.json");
            let settings = Settings::load(&settings_path);
            let (chain, datadir) = chain_and_datadir(&settings);
            let daemon = Some(settings.daemon_path.trim()).filter(|p| !p.is_empty()).map(PathBuf::from);
            let auto_start = settings.auto_start_node;
            let state = AppState {
                miner: MinerRt::new(app.handle().clone()),
                node: Arc::new(Mutex::new(NodeRuntime::new(chain, datadir, daemon))),
                settings: Arc::new(Mutex::new(settings)),
                settings_path,
                cpu: Arc::new(gbcore::cpu::detect()),
                resource_dir: app.path().resource_dir().ok(),
            };
            if auto_start {
                let st = state.clone();
                std::thread::spawn(move || {
                    if st.endpoint().call("uptime", json!([]), None).is_err() {
                        let _ = st.node.lock().unwrap().start(st.resource_dir.as_deref());
                    }
                });
            }
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            settings_get,
            settings_set,
            node_status,
            node_start,
            node_stop,
            rpc,
            wallet_send,
            miner_validate,
            miner_snapshot,
            miner_start,
            miner_pause,
            miner_resume,
            miner_stop,
        ])
        .build(tauri::generate_context!())
        .expect("error while building GlobalBoost")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(st) = app.try_state::<AppState>() {
                    st.miner.shutdown();
                    let stop_node = st.settings.lock().unwrap().stop_node_on_exit;
                    let mut n = st.node.lock().unwrap();
                    if stop_node && n.managed_running() {
                        let _ = n.stop(Duration::from_secs(30));
                    }
                }
            }
        });
}
