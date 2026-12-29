//! GlobalBoost desktop: Tauri 2 shell.
//!
//! The WebView (ui/) can only call the commands registered below. Node RPC is
//! limited to `gbcore::rpc::ALLOWED_METHODS`; the optional Debug console is a
//! separate, opt-in command. The miner only runs `cpuminer*` builds with
//! validated arguments; no shell is ever involved. Links open only for
//! allow-listed GlobalBoost hosts and the user's explorer URLs.

mod applog;
mod coins;
mod bootstrap;
mod miner_rt;
mod minerpack;
mod node_rt;
mod ord_rt;
mod price;
mod sched;
mod settings;
mod winproc;

use gbcore::addr::Network;
use gbcore::cpu::Features;
use gbcore::miner::{self as gm, LaunchConfig, Source};
use gbcore::rpc::Chain;
use miner_rt::{MinerRt, StatsDto};
use node_rt::{NodeEndpoint, NodeRuntime};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use settings::{MinerForm, Settings};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;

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
    fn wallet(&self) -> Option<String> {
        Some(self.settings.lock().unwrap().wallet.clone()).filter(|w| !w.is_empty())
    }
    fn start_node(&self) -> Result<PathBuf, String> {
        let (args, chain, datadir) = {
            let s = self.settings.lock().unwrap();
            let (chain, datadir) = chain_and_datadir(&s);
            (s.node.to_args(), chain, datadir)
        };
        // A build with a blockchain bootstrap fills a fresh mainnet data folder first,
        // so the node only syncs what came after the snapshot. (No node lock held:
        // node_status reports the progress meanwhile.)
        if bootstrap::progress().is_some() {
            return Err(
                "The blockchain snapshot is still being unpacked; the node starts by itself when it's done.".into()
            );
        }
        if chain == Chain::Main {
            let _ = bootstrap::prepare(self.resource_dir.as_deref(), &datadir);
        }
        self.node.lock().unwrap().start(self.resource_dir.as_deref(), &args)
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
    settings_path: String,
}

#[tauri::command]
async fn app_info(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<AppInfo, String> {
    let state = state.inner().clone();
    blocking(move || app_info_now(&app, &state)).await
}

fn app_info_now(app: &tauri::AppHandle, state: &AppState) -> AppInfo {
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
        settings_path: state.settings_path.display().to_string(),
    }
}

// ───────────────────────────────────────────── optional miner package

#[tauri::command]
async fn minerpack_status() -> Result<minerpack::Status, String> {
    blocking(minerpack::status).await
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct PackProgress {
    stage: &'static str,
    done: u64,
    total: Option<u64>,
}

/// Download the official cpuminer-opt package, verify it and install it.
#[tauri::command]
async fn minerpack_download(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<minerpack::Status, String> {
    if !cfg!(windows) {
        return Err(minerpack::UNSUPPORTED.into());
    }
    if state.miner.is_running() {
        return Err("Stop mining first.".into());
    }
    blocking(move || {
        use tauri::Emitter;
        let a = app.clone();
        let bytes = minerpack::download(move |done, total| {
            let _ = a.emit("minerpack:progress", PackProgress { stage: "download", done, total });
        })?;
        let _ = app.emit("minerpack:progress", PackProgress { stage: "install", done: 0, total: None });
        minerpack::install(&bytes)
    })
    .await?
}

/// Install from a zip the user downloaded themselves (must be the official file).
#[tauri::command]
async fn minerpack_install_file(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<minerpack::Status>, String> {
    if state.miner.is_running() {
        return Err("Stop mining first.".into());
    }
    blocking(move || {
        let Some(fp) = app
            .dialog()
            .file()
            .set_title("Choose cpuminer-opt-26.1-windows.zip")
            .add_filter("Zip archive", &["zip"])
            .blocking_pick_file()
        else {
            return Ok(None); // cancelled
        };
        let p = fp.into_path().map_err(|e| e.to_string())?;
        let meta = std::fs::metadata(&p).map_err(|e| format!("Can't read {}: {e}", p.display()))?;
        if meta.len() > gbcore::minerpack::MAX_BYTES as u64 {
            return Err("That file is far too large to be the miner package.".into());
        }
        let bytes = std::fs::read(&p).map_err(|e| format!("Can't read {}: {e}", p.display()))?;
        minerpack::install(&bytes).map(Some)
    })
    .await?
}

#[tauri::command]
async fn minerpack_remove(state: State<'_, AppState>) -> Result<minerpack::Status, String> {
    if state.miner.is_running() {
        return Err("Stop mining first.".into());
    }
    blocking(minerpack::remove).await?
}

/// Show the miner folder in Explorer (to add an antivirus exclusion for it).
#[tauri::command]
fn minerpack_open_folder(app: tauri::AppHandle) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let d = minerpack::dir().ok_or("No miner folder.")?;
    std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
    app.opener().open_path(d.display().to_string(), None::<&str>).map_err(|e| e.to_string())
}

/// Open Windows Security's protection history, where a quarantined file can be allowed.
#[tauri::command]
fn open_windows_security(app: tauri::AppHandle) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener().open_url("windowsdefender://threat/", None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
async fn settings_get(state: State<'_, AppState>) -> Result<Settings, String> {
    Ok(state.settings.lock().unwrap().clone())
}

#[tauri::command]
async fn settings_set(app: tauri::AppHandle, state: State<'_, AppState>, settings: Settings) -> Result<(), String> {
    let state = state.inner().clone();
    // Turning the RPC console on is confirmed in a native dialog, not by the page.
    let was_on = state.settings.lock().unwrap().console_enabled;
    if settings.console_enabled && !was_on {
        let ok = blocking(move || {
            use tauri_plugin_dialog::{MessageDialogButtons, MessageDialogKind};
            app.dialog()
                .message("The console sends commands straight to your node, including ones that reveal private keys or spend coins. Only turn it on if you know what you're doing, and never paste commands someone sent you.")
                .title("Turn on the RPC console?")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancel)
                .blocking_show()
        })
        .await?;
        if !ok {
            return Err("The console was left off.".into());
        }
    }
    blocking(move || settings_set_now(&state, settings)).await?
}

fn settings_set_now(state: &AppState, settings: Settings) -> Result<(), String> {
    // Save while holding the lock so concurrent saves can't interleave.
    let schedule_changed = {
        let mut cur = state.settings.lock().unwrap();
        settings.save(&state.settings_path).map_err(|e| format!("Could not save settings: {e}"))?;
        let changed = cur.schedule != settings.schedule;
        *cur = settings.clone();
        changed
    };
    if schedule_changed {
        // apply an edited schedule right away instead of at the next 15 s check
        let st = state.clone();
        std::thread::spawn(move || schedule_tick(&st));
    }
    let (chain, datadir) = chain_and_datadir(&settings);
    {
        let mut n = state.node.lock().unwrap();
        n.daemon_path = Some(settings.daemon_path.trim()).filter(|p| !p.is_empty()).map(PathBuf::from);
        // Switching network/datadir only applies while we don't own a running node.
        if !n.managed_running() {
            n.ep = NodeEndpoint { chain, datadir, app_auth: n.ep.app_auth.clone() };
        }
    }
    Ok(())
}

/// Qt: Options → Reset Options.
#[tauri::command]
async fn settings_reset(state: State<'_, AppState>) -> Result<Settings, String> {
    let state = state.inner().clone();
    blocking(move || settings_reset_now(&state)).await?
}

fn settings_reset_now(state: &AppState) -> Result<Settings, String> {
    let mut cur = state.settings.lock().unwrap();
    // Achievements, lifetime totals, payment requests and the open wallet survive a
    // reset; they aren't preferences.
    let mut fresh = Settings {
        wallet: cur.wallet.clone(),
        progress: cur.progress.clone(),
        requests: cur.requests.clone(),
        schedule: cur.schedule.clone(),
        first_run_done: true,
        quick_setup_done: true,
        ..Default::default()
    };
    fresh.wallet_opts.backups = cur.wallet_opts.backups.clone(); // backup history isn't a preference
    fresh.save(&state.settings_path).map_err(|e| e.to_string())?;
    *cur = fresh.clone();
    Ok(fresh)
}

/// Qt: Options → "Start GlobalBoost on system login".
#[tauri::command]
async fn set_autostart(app: tauri::AppHandle, enable: bool) -> Result<bool, String> {
    blocking(move || {
        use tauri_plugin_autostart::ManagerExt;
        let al = app.autolaunch();
        if enable {
            al.enable().map_err(|e| e.to_string())?;
        } else {
            al.disable().map_err(|e| e.to_string())?;
        }
        al.is_enabled().map_err(|e| e.to_string())
    })
    .await?
}

/// Open a web link in the default browser, only for GlobalBoost hosts and the
/// user's configured explorer URL hosts (https only).
#[tauri::command]
async fn open_link(app: tauri::AppHandle, state: State<'_, AppState>, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let host = https_host(&url).ok_or("Only https:// links can be opened.")?;
    const ALLOWED: [&str; 9] = [
        "globalboo.st",
        "zpool.ca", // "Check my pool balance" on the Mining page
        "globalboost.info",
        "boostr.live",
        "github.com",
        "fsnn.net",
        "freiexchange.com",
        "biconomy.com",
        "rustup.rs",
    ];
    let configured: Vec<String> =
        state.settings.lock().unwrap().display.tx_urls.lines().filter_map(https_host).collect();
    let ok = ALLOWED.iter().any(|d| host == *d || host.ends_with(&format!(".{d}"))) || configured.contains(&host);
    if !ok {
        return Err(format!("Links to {host} are not allowed."));
    }
    // open the normalised form, so what was checked is exactly what opens
    let clean = url::Url::parse(url.trim()).map_err(|e| e.to_string())?.to_string();
    app.opener().open_url(clean, None::<&str>).map_err(|e| e.to_string())
}

/// Host of an https URL, or None for anything else (other schemes, user:pass@,
/// IP-literal tricks). Parsed by the same rules a browser uses.
fn https_host(raw: &str) -> Option<String> {
    let u = url::Url::parse(raw.trim()).ok()?;
    if u.scheme() != "https" || !u.username().is_empty() || u.password().is_some() {
        return None;
    }
    let host = u.host_str()?.to_ascii_lowercase();
    if host.is_empty() || !host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-') {
        return None;
    }
    Some(host)
}

/// Save text (CSV exports) through a native Save dialog. Returns the path, or None if cancelled.
#[tauri::command]
async fn export_text(app: tauri::AppHandle, file_name: String, contents: String) -> Result<Option<String>, String> {
    blocking(move || {
        let ext = file_name.rsplit('.').next().unwrap_or("txt").to_string();
        let picked = app
            .dialog()
            .file()
            .set_file_name(&file_name)
            .add_filter(ext.to_uppercase(), &[ext.as_str()])
            .blocking_save_file();
        let Some(fp) = picked else { return Ok(None) };
        let path = fp.into_path().map_err(|e| e.to_string())?;
        std::fs::write(&path, contents).map_err(|e| format!("Could not write {}: {e}", path.display()))?;
        Ok(Some(path.display().to_string()))
    })
    .await?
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
    /// Wallet the UI talks to (settings.wallet, possibly just chosen by auto-load).
    wallet: String,
    /// Names of the wallets the node has loaded.
    loaded_wallets: Vec<String>,
    /// "loading <name>" while auto-load runs, or a note when there is nothing to load.
    wallet_note: Option<String>,
    /// Set when this app just created a wallet automatically (UI offers encrypt + backup).
    wallet_created: Option<String>,
    /// The node is running but still starting up; its own progress message.
    starting: Option<String>,
    /// A globalboostd is running but the app can't reach or log in to it.
    running_elsewhere: bool,
    /// Sync progress read from the node's debug.log (always; the UI uses it when RPC isn't available).
    log: Option<LogSync>,
    /// missing | stopped | launching | starting | no_access | syncing | ready
    phase: String,
    /// One plain sentence for the phase (the node's own words when it has them).
    detail: String,
    /// Seconds spent in this phase so far.
    phase_secs: u64,
    /// A globalboostd process is running.
    process: bool,
    /// The node's RPC port accepts connections.
    port_open: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LogSync {
    height: Option<u64>,
    headers: Option<u64>,
    progress: Option<f64>,
    tip_time: Option<i64>,
    tip_logged_at: Option<i64>,
    message: Option<String>,
    stopped: bool,
    loaded: bool,
}

/// Tail of `<chain dir>/debug.log` → sync progress (works without RPC access).
fn read_log_sync(ep: &NodeEndpoint) -> Option<LogSync> {
    use std::io::{Read, Seek, SeekFrom};
    let dir = gbcore::rpc::cookie_path(&ep.datadir, ep.chain).parent()?.to_path_buf();
    let mut f = std::fs::File::open(dir.join("debug.log")).ok()?;
    let len = f.metadata().ok()?.len();
    f.seek(SeekFrom::Start(len.saturating_sub(256 * 1024))).ok()?;
    let mut buf = Vec::new();
    f.read_to_end(&mut buf).ok()?;
    let s = gbcore::debuglog::parse_tail(&String::from_utf8_lossy(&buf));
    Some(LogSync {
        height: s.height,
        headers: s.headers,
        progress: s.progress,
        tip_time: s.tip_time,
        tip_logged_at: s.tip_logged_at,
        message: s.message,
        stopped: s.stopped,
        loaded: s.loaded,
    })
}

// ───────────────────────────────────────────── wallet auto-load
//
// Like the Qt wallet: when the node is up and no wallet is loaded, open the
// last-used wallet (settings.wallet), else the default wallet in the data
// directory, else the first wallet found there. Runs once per node session,
// so a wallet the user closes on purpose stays closed until the next start.

static AUTOLOAD: Mutex<AutoLoad> =
    Mutex::new(AutoLoad { done: false, busy: false, note: None, uptime: 0, created: None });

struct AutoLoad {
    done: bool,
    busy: bool,
    note: Option<String>,
    /// Node uptime at the last check: if it goes down, the node restarted.
    uptime: u64,
    created: Option<String>,
}

fn names(v: &Value, key: Option<&str>) -> Vec<String> {
    let arr = match key {
        Some(k) => v.get(k).and_then(Value::as_array),
        None => v.as_array(),
    };
    arr.map(|a| {
        a.iter()
            .filter_map(|x| {
                x.as_str().map(str::to_string).or_else(|| x.get("name").and_then(Value::as_str).map(str::to_string))
            })
            .collect()
    })
    .unwrap_or_default()
}

/// Pick which wallet to open: the one this app used last; else the wallet
/// changed most recently on disk (the one last used, e.g. by the Qt wallet);
/// else the default ("") wallet; else the first listed.
fn pick_wallet(
    last: &str,
    on_disk: &[String],
    modified: impl Fn(&str) -> Option<std::time::SystemTime>,
) -> Option<String> {
    if on_disk.iter().any(|w| w == last) {
        return Some(last.to_string());
    }
    if let Some(newest) = on_disk.iter().filter_map(|w| modified(w).map(|t| (t, w))).max_by_key(|(t, _)| *t) {
        return Some(newest.1.clone());
    }
    if on_disk.iter().any(|w| w.is_empty()) {
        return Some(String::new());
    }
    on_disk.first().cloned()
}

/// When a wallet's file last changed: `<walletdir>/<name>/wallet.dat`, the
/// named file itself, or `<walletdir>/wallet.dat` for the default wallet.
fn wallet_mtime(dir: &std::path::Path, name: &str) -> Option<std::time::SystemTime> {
    let p = if name.is_empty() { dir.join("wallet.dat") } else { dir.join(name) };
    let f = if p.is_dir() { p.join("wallet.dat") } else { p };
    std::fs::metadata(f).and_then(|m| m.modified()).ok()
}

/// An older default wallet (`wallet.dat` straight in the data folder, as GlobalBoost-Qt
/// made it) that the node no longer lists because a `wallets/` folder exists.
fn orphan_wallet(ep: &NodeEndpoint) -> Option<PathBuf> {
    let chain_dir = gbcore::rpc::cookie_path(&ep.datadir, ep.chain).parent().map(PathBuf::from)?;
    let wdir = wallets_dir(ep);
    let f = chain_dir.join("wallet.dat");
    (wdir != chain_dir && f.is_file()).then_some(f)
}

fn set_active_wallet(st: &AppState, name: &str) {
    let mut s = st.settings.lock().unwrap();
    if s.wallet != name {
        s.wallet = name.to_string();
        let _ = s.save(&st.settings_path);
    }
}

/// Called from node_status. Returns the loaded wallet names.
fn ensure_wallet(st: &AppState, ep: &NodeEndpoint) -> Vec<String> {
    if let Some(up) = ep.call("uptime", json!([]), None).ok().and_then(|v| v.as_u64()) {
        let mut a = AUTOLOAD.lock().unwrap();
        if up < a.uptime && !a.busy {
            a.done = false; // a new node session
        }
        a.uptime = up;
    }
    let loaded = ep.call("listwallets", json!([]), None).map(|v| names(&v, None)).unwrap_or_default();
    let last = st.settings.lock().unwrap().wallet.clone();
    if !loaded.is_empty() {
        // Talk to a wallet that is actually loaded: keep the chosen one, else use the first.
        // (Not while a rename has the wallet unloaded for a moment.)
        if !loaded.contains(&last) && !RENAMING.load(std::sync::atomic::Ordering::SeqCst) {
            set_active_wallet(st, &loaded[0]);
        }
        let mut a = AUTOLOAD.lock().unwrap();
        a.done = true;
        a.note = None;
        return loaded;
    }
    {
        let mut a = AUTOLOAD.lock().unwrap();
        if a.done || a.busy {
            return loaded;
        }
        a.busy = true;
    }
    let st2 = st.clone();
    let ep2 = ep.clone();
    std::thread::spawn(move || {
        let on_disk = match ep2.call("listwalletdir", json!([]), None) {
            Ok(v) => names(&v, Some("wallets")),
            Err(e) => {
                applog::log(format!("listwalletdir failed: {}", e.to_ui()));
                // Can't see the wallets folder yet: try again on a later poll rather
                // than creating a wallet the user may already have.
                let mut a = AUTOLOAD.lock().unwrap();
                a.busy = false;
                a.note = Some(format!("Waiting for the node to list wallets ({})", e.to_ui()));
                return;
            }
        };
        let (auto_create, new_name) = {
            let s = st2.settings.lock().unwrap();
            (s.wallet_opts.auto_create, s.wallet_opts.default_name.trim().to_string())
        };
        let wdir = wallets_dir(&ep2);
        let picked = pick_wallet(&last, &on_disk, |w| wallet_mtime(&wdir, w));
        applog::log(format!(
            "wallet auto-load: none loaded; last used {last:?}; on disk {on_disk:?}; picked {picked:?}"
        ));
        let orphan = orphan_wallet(&ep2);
        let note = match picked {
            None if orphan.is_some() => {
                applog::log(format!(
                    "wallet auto-load: found an older wallet at {}; not creating a new one",
                    orphan.as_ref().unwrap().display()
                ));
                Some("Found an older wallet (wallet.dat) in the data folder. Choose what to do with it in the setup or on the Wallets page.".to_string())
            }
            None if auto_create && gbcore::rpc::valid_wallet_name(&new_name) => {
                AUTOLOAD.lock().unwrap().note = Some(format!("Creating wallet “{new_name}”…"));
                // createwallet name disable_private_keys blank passphrase avoid_reuse descriptors load_on_startup
                match ep2.call_raw(
                    "createwallet",
                    json!([new_name, false, false, "", false, true, true]),
                    None,
                    Duration::from_secs(120),
                ) {
                    Ok(_) => {
                        applog::log(format!("createwallet {new_name:?}: ok"));
                        set_active_wallet(&st2, &new_name);
                        AUTOLOAD.lock().unwrap().created = Some(new_name.clone());
                        None
                    }
                    Err(e) => Some(format!("Couldn't create wallet “{new_name}”: {}", e.to_ui())),
                }
            }
            None => Some("No wallet found in the data directory.".to_string()),
            Some(name) => {
                AUTOLOAD.lock().unwrap().note =
                    Some(format!("Loading wallet “{}”…", if name.is_empty() { "default" } else { &name }));
                // load_on_startup = true, so the node opens it by itself next time.
                // Loading can rescan, so allow plenty of time.
                match ep2.call_raw("loadwallet", json!([name, true]), None, Duration::from_secs(600)) {
                    Ok(_) => {
                        applog::log(format!("loadwallet {name:?}: ok"));
                        set_active_wallet(&st2, &name);
                        None
                    }
                    Err(e) if e.to_ui().contains("already loaded") => {
                        set_active_wallet(&st2, &name);
                        None
                    }
                    Err(e) => {
                        applog::log(format!("loadwallet {name:?} failed: {}", e.to_ui()));
                        Some(format!("Couldn't open wallet “{name}”: {}", e.to_ui()))
                    }
                }
            }
        };
        let mut a = AUTOLOAD.lock().unwrap();
        a.busy = false;
        a.done = true;
        a.note = note;
    });
    loaded
}

/// Phase of the node, decided in one place so every screen says the same thing.
/// checking → (missing | stopped | launching | starting | no_access | syncing | ready)
fn node_phase(
    bc: &Result<Value, node_rt::RpcError>,
    port: bool,
    process: bool,
    managed: bool,
    daemon: bool,
    log: Option<&LogSync>,
) -> (&'static str, String) {
    use node_rt::RpcError;
    let log_msg = log.and_then(|l| if l.loaded { None } else { l.message.clone() });
    match bc {
        Ok(v) => {
            let ibd = v.get("initialblockdownload").and_then(Value::as_bool).unwrap_or(false);
            let (b, h) = (
                v.get("blocks").and_then(Value::as_u64).unwrap_or(0),
                v.get("headers").and_then(Value::as_u64).unwrap_or(0),
            );
            if ibd || h > b + 2 {
                ("syncing", "Downloading and checking blocks".into())
            } else {
                ("ready", "Synced and connected".into())
            }
        }
        Err(RpcError::Node { code: -28, message }) => ("starting", message.trim().to_string()),
        Err(RpcError::Offline(m))
            if port
                && (m.starts_with("authentication failed")
                    || m.starts_with("no cookie")
                    || m.starts_with("unreadable cookie")) =>
        {
            ("no_access", "The node is running, but the app can't sign in to it".into())
        }
        Err(_) if port => {
            ("starting", log_msg.unwrap_or_else(|| "The node is busy starting up and isn't answering yet".into()))
        }
        Err(_) if process || managed => (
            if managed && !process { "launching" } else { "starting" },
            log_msg.unwrap_or_else(|| "Starting up: reading settings and opening the database".into()),
        ),
        Err(_) if !daemon => ("missing", "globalboostd wasn't found. Set its location in Settings → Main.".into()),
        Err(_) => (
            "stopped",
            if log.is_some_and(|l| l.stopped) {
                "The node was shut down".into()
            } else {
                "The node isn't running".into()
            },
        ),
    }
}

/// Set while wallet_rename has a wallet unloaded.
static RENAMING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Forget auto-load state (node gone/stopped) but keep `busy`: an auto-load
/// thread may still be inside a long loadwallet/createwallet.
fn reset_autoload() {
    let mut a = AUTOLOAD.lock().unwrap();
    let busy = a.busy;
    *a = AutoLoad { done: false, busy, note: None, uptime: 0, created: None };
}

static PHASE: Mutex<Option<(&'static str, std::time::Instant)>> = Mutex::new(None);

#[tauri::command]
async fn node_status(state: State<'_, AppState>) -> Result<NodeStatus, String> {
    let st = state.inner().clone();
    blocking(move || {
        // Unpacking the bundled blockchain snapshot before the first start.
        if let Some(p) = bootstrap::progress() {
            let s = st.settings.lock().unwrap().clone();
            let (_, datadir) = chain_and_datadir(&s);
            let pct = if p.total > 0 { p.done as f64 * 100.0 / p.total as f64 } else { 0.0 };
            return NodeStatus {
                online: false,
                managed: true,
                chain: s.chain.clone(),
                datadir: datadir.display().to_string(),
                daemon_path: None,
                error: None,
                blockchain: json!({ "bootstrap": { "stage": p.stage, "done": p.done, "total": p.total, "height": p.height, "percent": pct } }),
                network: Value::Null,
                wallet: s.wallet.clone(),
                loaded_wallets: Vec::new(),
                wallet_note: None,
                wallet_created: None,
                starting: None,
                running_elsewhere: false,
                log: None,
                phase: "bootstrap".into(),
                detail: format!(
                    "{} the blockchain snapshot (up to block {}): {:.0}%",
                    if p.stage == "verify" { "Checking" } else { "Unpacking" },
                    p.height,
                    pct
                ),
                phase_secs: 0,
                process: false,
                port_open: false,
            };
        }
        // While the node is being stopped, node_stop holds the node lock: don't wait on it.
        if STOPPING.load(std::sync::atomic::Ordering::SeqCst) {
            let s = st.settings.lock().unwrap().clone();
            let (_, datadir) = chain_and_datadir(&s);
            return NodeStatus {
                online: false,
                managed: true,
                chain: s.chain.clone(),
                datadir: datadir.display().to_string(),
                daemon_path: None,
                error: None,
                blockchain: Value::Null,
                network: Value::Null,
                wallet: s.wallet.clone(),
                loaded_wallets: Vec::new(),
                wallet_note: None,
                wallet_created: None,
                starting: None,
                running_elsewhere: false,
                log: None,
                phase: "stopping".into(),
                detail: "Shutting down: saving the database. This can take up to a minute.".into(),
                phase_secs: 0,
                process: true,
                port_open: false,
            };
        }
        let (managed, daemon) = {
            let mut n = st.node.lock().unwrap();
            (n.managed_running(), n.locate_daemon(st.resource_dir.as_deref()))
        };
        let ep = st.endpoint();
        // Cheap checks first, so the answer is quick even when the node is busy.
        let process = !winproc::find_processes(&format!("globalboostd{}", winproc::EXE)).is_empty();
        let port = ep.port_open();
        let quick = Duration::from_secs(5);
        let bc = if port {
            ep.call_raw("getblockchaininfo", json!([]), None, quick)
        } else {
            Err(node_rt::RpcError::Offline("RPC port closed".into()))
        };
        let net = if bc.is_ok() {
            ep.call_raw("getnetworkinfo", json!([]), None, quick).unwrap_or(Value::Null)
        } else {
            Value::Null
        };
        let log = read_log_sync(&ep);
        let (phase, detail) = node_phase(&bc, port, process, managed, daemon.is_some(), log.as_ref());
        let phase_secs = {
            let mut p = PHASE.lock().unwrap();
            match *p {
                Some((ph, t)) if ph == phase => t.elapsed().as_secs(),
                _ => {
                    applog::log(format!(
                        "node phase: {phase} ({detail}); process {process}, port {port}, managed {managed}{}",
                        bc.as_ref().err().map(|e| format!(", rpc: {}", e.to_ui())).unwrap_or_default()
                    ));
                    *p = Some((phase, std::time::Instant::now()));
                    0
                }
            }
        };
        let loaded_wallets = if bc.is_ok() {
            ensure_wallet(&st, &ep)
        } else {
            if !matches!(phase, "starting" | "syncing") {
                // Node gone: auto-load again the next time it comes up.
                reset_autoload();
            }
            Vec::new()
        };
        // Read shared state in separate statements: a MutexGuard temporary lives
        // until the end of the whole struct expression, so locking the same
        // mutex twice inside `NodeStatus { … }` deadlocks this thread while it
        // holds the lock, which then froze every other caller, including the
        // window thread ("Not responding", spinning cursor, status never arriving).
        let (wallet, chain) = {
            let s = st.settings.lock().unwrap();
            (s.wallet.clone(), s.chain.clone())
        };
        let (wallet_note, wallet_created) = {
            let a = AUTOLOAD.lock().unwrap();
            (a.note.clone(), a.created.clone())
        };
        NodeStatus {
            wallet,
            loaded_wallets,
            wallet_note,
            wallet_created,
            online: bc.is_ok(),
            managed,
            chain,
            datadir: ep.datadir.display().to_string(),
            daemon_path: daemon.map(|d| d.display().to_string()),
            error: bc.as_ref().err().map(|e| e.to_ui()),
            running_elsewhere: phase == "no_access",
            starting: if matches!(phase, "starting" | "launching") { Some(detail.clone()) } else { None },
            phase: phase.to_string(),
            detail,
            phase_secs,
            process,
            port_open: port,
            log,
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
        if st.node.lock().unwrap().running_elsewhere() {
            return Ok(
                "The node is already running and still starting up. The app will connect when it's ready.".to_string()
            );
        }
        let r = st.start_node().map(|p| format!("Started {}", p.display()));
        applog::log(format!("node_start: {}", r.as_ref().map(String::as_str).unwrap_or_else(|e| e.as_str())));
        r
    })
    .await?
}

#[tauri::command]
async fn node_stop(state: State<'_, AppState>) -> Result<(), String> {
    let st = state.inner().clone();
    reset_autoload();
    blocking(move || {
        if st.miner.is_running() && st.settings.lock().unwrap().miner.preset == "solo" {
            st.miner.stop();
        }
        STOPPING.store(true, std::sync::atomic::Ordering::SeqCst);
        applog::log("node_stop: asking the node to shut down");
        let r = stop_node_unlocked(&st, Duration::from_secs(60));
        STOPPING.store(false, std::sync::atomic::Ordering::SeqCst);
        applog::log(format!("node_stop: {r:?}"));
        r
    })
    .await?
}

/// Set while node_stop waits for the node to exit.
static STOPPING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Ask the node to stop and wait for our child to exit *without* holding the
/// node lock, so every other command keeps answering meanwhile.
fn stop_node_unlocked(st: &AppState, wait: Duration) -> Result<(), String> {
    let (ep, child) = {
        let mut n = st.node.lock().unwrap();
        (n.ep.clone(), n.take_child())
    };
    let _ = ep.call_raw("stop", json!([]), None, Duration::from_secs(5));
    let Some(mut c) = child else { return Ok(()) };
    let deadline = std::time::Instant::now() + wait;
    loop {
        match c.try_wait() {
            Ok(Some(_)) => {
                // our node is gone: its session login goes with it
                st.node.lock().unwrap().ep.app_auth = None;
                return Ok(());
            }
            Ok(None) if std::time::Instant::now() < deadline => std::thread::sleep(Duration::from_millis(200)),
            _ => {
                // never hard-kill: it's still ours and still flushing
                st.node.lock().unwrap().restore_child(c);
                return Err("The node is still shutting down.".into());
            }
        }
    }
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
    let wallet = wallet.or_else(|| state.wallet());
    blocking(move || {
        let t0 = std::time::Instant::now();
        let r = ep.call(&method, params.unwrap_or_else(|| json!([])), wallet.as_deref()).map_err(|e| e.to_ui());
        let ms = t0.elapsed().as_millis();
        if ms > 3000 {
            applog::log(format!(
                "slow rpc {method} ({ms} ms){}",
                r.as_ref().err().map(|e| format!(": {e}")).unwrap_or_default()
            ));
        }
        r
    })
    .await?
}

/// Debug window console (Qt: Help → Debug window → Console). Off unless enabled in
/// Settings. Commands that reveal keys, move coins or stop the node need `confirmed`.
#[tauri::command]
async fn console_exec(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    line: String,
    confirmed: bool,
) -> Result<Value, String> {
    let _ = confirmed; // the page can't approve this itself: the native dialog below decides
    if !state.settings.lock().unwrap().console_enabled {
        return Err("The console is turned off. Enable it in Settings → Advanced.".into());
    }
    let (method, args) = gbcore::rpc::split_console(&line)?;
    if let Some(why) = gbcore::rpc::console_needs_confirm(&method, &args) {
        let (m, w) = (method.clone(), why.to_string());
        let ok = blocking(move || {
            use tauri_plugin_dialog::{MessageDialogButtons, MessageDialogKind};
            app.dialog()
                .message(format!("“{m}” {w}.\n\nOnly continue if you typed this yourself and know why. Never run commands someone sent you."))
                .title("Confirm console command")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancel)
                .blocking_show()
        })
        .await?;
        if !ok {
            return Err("Cancelled.".into());
        }
    }
    let params: Vec<Value> =
        args.iter().map(|a| serde_json::from_str::<Value>(a).unwrap_or_else(|_| Value::String(a.clone()))).collect();
    let ep = state.endpoint();
    let wallet = state.wallet();
    blocking(move || {
        ep.call_raw(&method, Value::Array(params), wallet.as_deref(), Duration::from_secs(120)).map_err(|e| e.to_ui())
    })
    .await?
}

// ───────────────────────────────────────────── wallet

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Recipient {
    address: String,
    amount: String,
    #[serde(default)]
    label: String,
    #[serde(default)]
    subtract_fee: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InputRef {
    txid: String,
    vout: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendRequest {
    recipients: Vec<Recipient>,
    /// Confirmation target in blocks (fee estimation), used when fee_rate is empty.
    #[serde(default)]
    conf_target: Option<u32>,
    /// Custom fee rate in sat/vB (decimal string), overrides conf_target.
    #[serde(default)]
    fee_rate: Option<String>,
    #[serde(default = "yes")]
    replaceable: bool,
    /// Go ahead even though the coins couldn't be checked for inscriptions (the person confirmed).
    #[serde(default)]
    allow_unchecked: bool,
    /// Coin control: spend exactly these inputs.
    #[serde(default)]
    inputs: Vec<InputRef>,
    #[serde(default)]
    change_address: Option<String>,
    /// Create an unsigned PSBT instead of sending.
    #[serde(default)]
    psbt_only: bool,
    #[serde(default)]
    passphrase: Option<String>,
    #[serde(default)]
    comment: Option<String>,
}
fn yes() -> bool {
    true
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SendResult {
    txid: Option<String>,
    psbt: Option<String>,
    complete: bool,
}

fn valid_address(ep: &NodeEndpoint, net: Network, a: &str) -> bool {
    ep.call("validateaddress", json!([a]), None)
        .ok()
        .and_then(|v| v.get("isvalid").and_then(Value::as_bool))
        .unwrap_or_else(|| gbcore::addr::is_valid(a, net))
}

/// Qt Send dialog: several recipients, labels, fee target or custom rate, RBF,
/// coin control, subtract-fee per recipient, or "Create Unsigned" PSBT.
#[tauri::command]
async fn wallet_send(state: State<'_, AppState>, request: SendRequest) -> Result<SendResult, String> {
    let ep = state.endpoint();
    let net = state.network();
    let wallet = state.wallet();
    let unlock_secs = state.settings.lock().unwrap().wallet_opts.unlock_seconds.clamp(10, 600);
    blocking(move || {
        let r = request;
        if r.recipients.is_empty() || r.recipients.len() > 100 {
            return Err("Add between 1 and 100 recipients.".to_string());
        }
        let mut outputs = Vec::new();
        let mut subtract = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for (i, rc) in r.recipients.iter().enumerate() {
            let a = rc.address.trim();
            if !valid_address(&ep, net, a) {
                return Err(format!("Recipient {}: not a valid GlobalBoost address.", i + 1));
            }
            if !seen.insert(a.to_string()) {
                return Err(format!("Recipient {}: duplicate address.", i + 1));
            }
            let units = gbcore::fmt::parse_amount(&rc.amount)
                .filter(|u| *u > 0)
                .ok_or(format!("Recipient {}: enter an amount greater than 0 with at most 8 decimals.", i + 1))?;
            let mut o = serde_json::Map::new();
            o.insert(a.to_string(), Value::String(gbcore::fmt::amount(units)));
            outputs.push(Value::Object(o));
            if rc.subtract_fee {
                subtract.push(json!(i));
            }
        }
        let mut options = serde_json::Map::new();
        options.insert("replaceable".into(), json!(r.replaceable));
        if !subtract.is_empty() {
            options.insert("subtract_fee_from_outputs".into(), Value::Array(subtract));
        }
        if !r.inputs.is_empty() {
            options.insert(
                "inputs".into(),
                json!(r.inputs.iter().map(|i| json!({"txid": i.txid, "vout": i.vout})).collect::<Vec<_>>()),
            );
            options.insert("add_inputs".into(), json!(false));
        }
        if let Some(c) = r.change_address.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
            if !valid_address(&ep, net, c) {
                return Err("Custom change address is not valid.".into());
            }
            options.insert("change_address".into(), json!(c));
        }
        if r.psbt_only {
            options.insert("psbt".into(), json!(true));
            options.insert("add_to_wallet".into(), json!(false));
        }
        let fee_rate = r.fee_rate.as_deref().map(str::trim).filter(|f| !f.is_empty());
        if let Some(f) = fee_rate {
            let ok = f.parse::<f64>().map(|v| v > 0.0 && v <= 10_000.0).unwrap_or(false);
            if !ok {
                return Err("Custom fee must be between 0 and 10000 sat/vB.".into());
            }
        }
        let conf = if fee_rate.is_some() { Value::Null } else { json!(r.conf_target.unwrap_or(6).clamp(1, 1008)) };
        let fee = fee_rate.map(|f| json!(f.parse::<f64>().unwrap_or(1.0))).unwrap_or(Value::Null);
        // With a confirmation target, name the estimate mode: GlobalBoost Core rejects "unset"
        // there ("Specify estimate_mode"). With an explicit fee rate it must stay "unset".
        let mode = if fee_rate.is_some() { "unset" } else { "economical" };
        let params = json!([outputs, conf, mode, fee, Value::Object(options)]);

        let w = wallet.as_deref();
        // Inscription-aware: never let a payment or fee spend a coin with an inscription or runes.
        let chosen: Vec<(String, u64)> = r.inputs.iter().map(|i| (i.txid.clone(), i.vout as u64)).collect();
        let held = coins::guard_send(&ep, w, &chosen, r.allow_unchecked)?;
        let unlocked = match r.passphrase.clone().filter(|p| !p.is_empty()).filter(|_| !r.psbt_only) {
            Some(p) => {
                ep.call("walletpassphrase", json!([p, unlock_secs]), w).map_err(|e| e.to_ui())?;
                true
            }
            None => false,
        };
        let res = ep.call("send", params, w);
        coins::release(&ep, w, held);
        if unlocked {
            let _ = ep.call("walletlock", json!([]), w);
        }
        let v = res.map_err(|e| e.to_ui())?;
        // Remember labels in the address book, like Qt does for send-to addresses.
        for rc in r.recipients.iter().filter(|rc| !rc.label.trim().is_empty()) {
            let _ = ep.call("setlabel", json!([rc.address.trim(), rc.label.trim()]), w);
        }
        let _ = r.comment; // comments are stored by Qt only; `send` has no comment field
        Ok(SendResult {
            txid: v.get("txid").and_then(Value::as_str).map(str::to_string),
            psbt: v.get("psbt").and_then(Value::as_str).map(str::to_string),
            complete: v.get("complete").and_then(Value::as_bool).unwrap_or(false),
        })
    })
    .await?
}

// ------------------------------------------------------------------ coins (inscription-aware)

/// Every coin in the main wallet with what it holds; coins with inscriptions or runes get locked.
#[tauri::command]
async fn wallet_coins(state: State<'_, AppState>) -> Result<Value, String> {
    let ep = state.endpoint();
    let wallet = state.wallet();
    blocking(move || coins::list(&ep, wallet.as_deref())).await?
}

/// Set a coin aside so payments never use it, or allow it again.
#[tauri::command]
async fn wallet_lock_coin(state: State<'_, AppState>, txid: String, vout: u64, locked: bool) -> Result<(), String> {
    let ep = state.endpoint();
    let wallet = state.wallet();
    blocking(move || coins::set_locked(&ep, wallet.as_deref(), &txid, vout, locked)).await?
}

/// Move one coin that holds inscriptions or runes, whole, to the inscriptions wallet.
#[tauri::command]
async fn wallet_move_coin(state: State<'_, AppState>, txid: String, vout: u64, passphrase: Option<String>) -> Result<Value, String> {
    let ep = state.endpoint();
    let wallet = state.wallet();
    let unlock_secs = state.settings.lock().unwrap().wallet_opts.unlock_seconds.clamp(10, 600);
    let ord = ord_for(&state)?;
    blocking(move || {
        let r = ord.wallet(&["receive"], None)?;
        let to = r["addresses"].get(0).or_else(|| r.get("address")).and_then(Value::as_str).map(str::to_string)
            .ok_or_else(|| "NOORD: Set up the inscriptions wallet first (on the Inscriptions page).".to_string())?;
        coins::move_to(&ep, wallet.as_deref(), &txid, vout, &to, passphrase, unlock_secs)
    })
    .await?
}

/// Can this wallet make Taproot addresses? "ready", "missing" (keys can be added) or "legacy".
#[tauri::command]
async fn wallet_taproot_status(state: State<'_, AppState>) -> Result<Value, String> {
    let ep = state.endpoint();
    let wallet = state.wallet();
    blocking(move || coins::taproot_status(&ep, wallet.as_deref())).await?
}

/// Add Taproot keys (from the same seed) to a wallet that lacks them; returns a new Taproot address.
#[tauri::command]
async fn wallet_add_taproot(state: State<'_, AppState>, passphrase: Option<String>) -> Result<String, String> {
    let ep = state.endpoint();
    let wallet = state.wallet();
    let unlock_secs = state.settings.lock().unwrap().wallet_opts.unlock_seconds.clamp(10, 600);
    blocking(move || coins::add_taproot(&ep, wallet.as_deref(), passphrase, unlock_secs)).await?
}

/// What a payment would cost, without sending or unlocking: the node funds it as an
/// unsigned PSBT (`walletcreatefundedpsbt`) and reports the exact fee for those inputs.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SendQuote {
    /// fee in BSTY (as the node formats it)
    fee: Value,
}

#[tauri::command]
async fn wallet_quote(state: State<'_, AppState>, request: SendRequest) -> Result<SendQuote, String> {
    let ep = state.endpoint();
    let net = state.network();
    let wallet = state.wallet();
    blocking(move || {
        let r = request;
        if r.recipients.is_empty() || r.recipients.len() > 100 {
            return Err("Add between 1 and 100 recipients.".to_string());
        }
        let mut outputs = Vec::new();
        let mut subtract = Vec::new();
        for (i, rc) in r.recipients.iter().enumerate() {
            let a = rc.address.trim();
            if !valid_address(&ep, net, a) {
                return Err(format!("Recipient {}: not a valid GlobalBoost address.", i + 1));
            }
            let units = gbcore::fmt::parse_amount(&rc.amount)
                .filter(|u| *u > 0)
                .ok_or(format!("Recipient {}: enter an amount greater than 0 with at most 8 decimals.", i + 1))?;
            let mut o = serde_json::Map::new();
            o.insert(a.to_string(), Value::String(gbcore::fmt::amount(units)));
            outputs.push(Value::Object(o));
            if rc.subtract_fee {
                subtract.push(json!(i));
            }
        }
        let mut options = serde_json::Map::new();
        options.insert("replaceable".into(), json!(r.replaceable));
        options.insert("lockUnspents".into(), json!(false));
        if !subtract.is_empty() {
            options.insert("subtractFeeFromOutputs".into(), Value::Array(subtract));
        }
        let inputs: Vec<Value> = r.inputs.iter().map(|i| json!({"txid": i.txid, "vout": i.vout})).collect();
        if !inputs.is_empty() {
            options.insert("add_inputs".into(), json!(false));
        }
        if let Some(c) = r.change_address.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
            options.insert("changeAddress".into(), json!(c));
        }
        match r.fee_rate.as_deref().map(str::trim).filter(|f| !f.is_empty()) {
            Some(f) => {
                let v = f
                    .parse::<f64>()
                    .ok()
                    .filter(|v| *v > 0.0 && *v <= 10_000.0)
                    .ok_or("Custom fee must be between 0 and 10000 sat/vB.")?;
                options.insert("fee_rate".into(), json!(v));
            }
            None => {
                options.insert("conf_target".into(), json!(r.conf_target.unwrap_or(6).clamp(1, 1008)));
            }
        }
        let w = wallet.as_deref();
        let v = ep
            .call("walletcreatefundedpsbt", json!([inputs, outputs, 0, Value::Object(options), false]), w)
            .map_err(|e| e.to_ui())?;
        // (an unsigned PSBT has no signatures yet, so its size would understate the real
        // one; the fee itself already allows for them, so only the fee is reported)
        let fee = v.get("fee").cloned().unwrap_or(Value::Null);
        Ok(SendQuote { fee })
    })
    .await?
}

/// Run one wallet RPC with a one-shot unlock (bump fee, sign message, sign PSBT…).
#[tauri::command]
async fn wallet_with_unlock(
    state: State<'_, AppState>,
    method: String,
    params: Value,
    passphrase: Option<String>,
) -> Result<Value, String> {
    if !matches!(method.as_str(), "bumpfee" | "signmessage" | "walletprocesspsbt" | "keypoolrefill" | "getnewaddress") {
        return Err(format!("{method} cannot be used with unlock."));
    }
    let ep = state.endpoint();
    let wallet = state.wallet();
    let secs = state.settings.lock().unwrap().wallet_opts.unlock_seconds.clamp(10, 600);
    blocking(move || {
        let w = wallet.as_deref();
        let unlocked = match passphrase.filter(|p| !p.is_empty()) {
            Some(p) => {
                ep.call("walletpassphrase", json!([p, secs]), w).map_err(|e| e.to_ui())?;
                true
            }
            None => false,
        };
        let res = ep.call(&method, params, w);
        if unlocked {
            let _ = ep.call("walletlock", json!([]), w);
        }
        res.map_err(|e| e.to_ui())
    })
    .await?
}

/// Existing wallets for the setup to offer: the wallets folder, whether each is open,
/// encrypted and locked, its balance, and an older wallet.dat the node doesn't list.
#[tauri::command]
async fn wallet_scan(state: State<'_, AppState>) -> Result<Value, String> {
    let ep = state.endpoint();
    let active = state.settings.lock().unwrap().wallet.clone();
    blocking(move || {
        let loaded = ep.call("listwallets", json!([]), None).map(|v| names(&v, None)).map_err(|e| e.to_ui())?;
        let on_disk =
            ep.call("listwalletdir", json!([]), None).map(|v| names(&v, Some("wallets"))).map_err(|e| e.to_ui())?;
        let mut all: Vec<String> = on_disk.clone();
        for w in &loaded {
            if !all.contains(w) {
                all.push(w.clone());
            }
        }
        let wdir = wallets_dir(&ep);
        let wallets: Vec<Value> = all
            .iter()
            .map(|w| {
                let open = loaded.contains(w);
                let mut o = json!({ "name": w, "open": open, "active": *w == active });
                if open {
                    if let Ok(i) = ep.call("getwalletinfo", json!([]), Some(w)) {
                        let until = i.get("unlocked_until").and_then(Value::as_i64);
                        o["encrypted"] = json!(until.is_some());
                        o["locked"] = json!(until == Some(0));
                        o["txcount"] = i.get("txcount").cloned().unwrap_or(Value::Null);
                        o["privateKeys"] = i.get("private_keys_enabled").cloned().unwrap_or(json!(true));
                    }
                    if let Ok(b) = ep.call("getbalances", json!([]), Some(w)) {
                        o["balance"] = b.pointer("/mine/trusted").cloned().unwrap_or(Value::Null);
                    }
                }
                if let Some(t) = wallet_mtime(&wdir, w) {
                    o["modified"] = json!(t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0));
                }
                o
            })
            .collect();
        let orphan = orphan_wallet(&ep).map(|p| {
            let modified = std::fs::metadata(&p)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs());
            json!({ "path": p.display().to_string(), "modified": modified })
        });
        Ok(json!({ "walletDir": wdir.display().to_string(), "wallets": wallets, "orphan": orphan }))
    })
    .await?
}

/// Delete a wallet: close it, then move its folder out of the wallets folder into
/// `deleted_wallets/` (so the node no longer sees it, but a mistake can still be undone
/// by moving it back). `confirm` must repeat the wallet's name.
#[tauri::command]
async fn wallet_delete(state: State<'_, AppState>, name: String, confirm: String) -> Result<Value, String> {
    let st = state.inner().clone();
    blocking(move || {
        struct Renaming;
        impl Drop for Renaming {
            fn drop(&mut self) {
                RENAMING.store(false, std::sync::atomic::Ordering::SeqCst);
            }
        }
        if name.is_empty() {
            return Err("The default wallet (wallet.dat in the data folder) can't be deleted here. Close the app and the node, then move the file yourself.".into());
        }
        if confirm.trim() != name {
            return Err("Type the wallet's name exactly to confirm.".into());
        }
        let ep = st.endpoint();
        let on_disk = ep.call("listwalletdir", json!([]), None).map(|v| names(&v, Some("wallets"))).map_err(|e| e.to_ui())?;
        if !on_disk.contains(&name) {
            return Err(format!("Wallet “{name}” wasn't found in the wallets folder."));
        }
        let dir = wallets_dir(&ep);
        let src = dir.join(&name);
        if !src.exists() {
            return Err(format!("Couldn't find “{name}” at {}. Wallets kept elsewhere (-walletdir) must be removed by hand.", src.display()));
        }
        RENAMING.store(true, std::sync::atomic::Ordering::SeqCst);
        let _renaming = Renaming;
        let loaded = ep.call("listwallets", json!([]), None).map(|v| names(&v, None)).unwrap_or_default();
        if loaded.contains(&name) {
            ep.call("unloadwallet", json!([name, false]), Some(&name)).map_err(|e| e.to_ui())?;
        }
        let chain_dir = gbcore::rpc::cookie_path(&ep.datadir, ep.chain).parent().map(PathBuf::from).unwrap_or(dir.clone());
        let bin = chain_dir.join("deleted_wallets");
        std::fs::create_dir_all(&bin).map_err(|e| format!("{}: {e}", bin.display()))?;
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let dst = bin.join(format!("{name}.deleted-{stamp}"));
        // The node may hold the files for a moment after unloading (Windows).
        let mut moved = Err(std::io::Error::other("not tried"));
        for _ in 0..20 {
            moved = std::fs::rename(&src, &dst);
            if moved.is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(300));
        }
        if let Err(e) = moved {
            if loaded.contains(&name) {
                let _ = ep.call_raw("loadwallet", json!([name, true]), None, Duration::from_secs(600));
            }
            return Err(format!("Couldn't move the wallet's files ({e}). Nothing was deleted."));
        }
        applog::log(format!("wallet {name:?} deleted: moved to {}", dst.display()));
        // pick another open wallet, if any
        let left: Vec<String> = loaded.into_iter().filter(|w| *w != name).collect();
        let active_was = st.settings.lock().unwrap().wallet.clone();
        if active_was == name {
            set_active_wallet(&st, left.first().map(String::as_str).unwrap_or(""));
        }
        Ok(json!({ "movedTo": dst.display().to_string(), "active": st.settings.lock().unwrap().wallet.clone() }))
    })
    .await?
}

/// Bring an older `wallet.dat` from the data folder into the wallets folder as a named
/// wallet (a copy: the original stays where it is) and open it.
#[tauri::command]
async fn wallet_import_orphan(state: State<'_, AppState>, name: String) -> Result<String, String> {
    let st = state.inner().clone();
    blocking(move || {
        let ep = st.endpoint();
        let name = name.trim().to_string();
        if !gbcore::rpc::valid_wallet_name(&name) {
            return Err("Use 1–64 letters, digits, spaces, _ - or . for the name.".into());
        }
        let src = orphan_wallet(&ep).ok_or("No older wallet.dat was found in the data folder.")?;
        let dst_dir = wallets_dir(&ep).join(&name);
        if dst_dir.exists() {
            return Err(format!("A wallet called “{name}” already exists."));
        }
        std::fs::create_dir_all(&dst_dir).map_err(|e| format!("{}: {e}", dst_dir.display()))?;
        if let Err(e) = std::fs::copy(&src, dst_dir.join("wallet.dat")) {
            let _ = std::fs::remove_dir_all(&dst_dir);
            return Err(format!("Couldn't copy {}: {e}", src.display()));
        }
        applog::log(format!("imported older wallet {} as {name:?} (original kept)", src.display()));
        ep.call_raw("loadwallet", json!([name, true]), None, Duration::from_secs(600)).map_err(|e| e.to_ui())?;
        set_active_wallet(&st, &name);
        Ok(name)
    })
    .await?
}

/// Qt: File → Backup Wallet… (native Save dialog, node writes the file).
#[tauri::command]
async fn wallet_backup(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<Option<String>, String> {
    let ep = state.endpoint();
    let wallet = state.wallet();
    let st = state.inner().clone();
    blocking(move || {
        let name = format!("{}-backup.dat", wallet.clone().unwrap_or_else(|| "wallet".into()));
        let Some(fp) =
            app.dialog().file().set_file_name(&name).add_filter("Wallet backup", &["dat"]).blocking_save_file()
        else {
            return Ok(None);
        };
        let path = fp.into_path().map_err(|e| e.to_string())?;
        ep.call_raw("backupwallet", json!([path.display().to_string()]), wallet.as_deref(), Duration::from_secs(120))
            .map_err(|e| e.to_ui())?;
        // remember when, for the security checklist on the Overview page
        {
            let mut s = st.settings.lock().unwrap();
            let key = s.wallet.clone();
            let now =
                std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            s.wallet_opts.backups.insert(key, now);
            let _ = s.save(&st.settings_path);
        }
        Ok(Some(path.display().to_string()))
    })
    .await?
}

/// Qt: File → Restore Wallet… (native Open dialog → restorewallet name path).
#[tauri::command]
async fn wallet_restore(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    name: String,
) -> Result<Option<Value>, String> {
    if !gbcore::rpc::valid_wallet_name(name.trim()) {
        return Err("Use 1–64 letters, digits, spaces, _ - or . for the wallet name.".into());
    }
    let ep = state.endpoint();
    blocking(move || {
        let Some(fp) = app.dialog().file().add_filter("Wallet backup", &["dat", "*"]).blocking_pick_file() else {
            return Ok(None);
        };
        let path = fp.into_path().map_err(|e| e.to_string())?;
        ep.call_raw("restorewallet", json!([name.trim(), path.display().to_string()]), None, Duration::from_secs(600))
            .map(Some)
            .map_err(|e| e.to_ui())
    })
    .await?
}

/// Qt: File → Load PSBT from file… Returns base64.
#[tauri::command]
async fn psbt_open_file(app: tauri::AppHandle) -> Result<Option<String>, String> {
    blocking(move || {
        let Some(fp) = app.dialog().file().add_filter("PSBT", &["psbt", "txt"]).blocking_pick_file() else {
            return Ok(None);
        };
        let path = fp.into_path().map_err(|e| e.to_string())?;
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        if bytes.len() > 10 * 1024 * 1024 {
            return Err("That file is too large to be a PSBT.".into());
        }
        // Binary PSBT starts with magic "psbt\xff"; otherwise treat as base64 text.
        if bytes.starts_with(b"psbt\xff") {
            Ok(Some(gbcore::rpc::base64(&bytes)))
        } else {
            Ok(Some(String::from_utf8_lossy(&bytes).trim().to_string()))
        }
    })
    .await?
}

// ---------------------------------------------------------------------------
// Inscriptions (bsty-ord). See ord_rt.rs.

/// File chosen for the next inscription (the page never sends a path).
static ORD_PICK: Mutex<Option<PathBuf>> = Mutex::new(None);

fn ord_for(state: &AppState) -> Result<ord_rt::Ord, String> {
    let bin = ord_rt::locate(state.resource_dir.as_deref())
        .ok_or("The inscriptions engine (bsty-ord) is missing from this install. Reinstall GlobalBoost.")?;
    let data_dir = state.settings_path.parent().map(|p| p.join("bsty-ord")).ok_or("No app data folder.")?;
    Ok(ord_rt::Ord { bin, data_dir, ep: state.endpoint() })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OrdStatus {
    engine: bool,
    mainnet: bool,
    node: bool,
    wallet_exists: bool,
    wallet: String,
    max_bytes: u64,
    postage_sats: u64,
    extensions: Vec<&'static str>,
}

/// What the Inscribe page needs to know before it shows a step.
#[tauri::command]
async fn ord_status(state: State<'_, AppState>) -> Result<OrdStatus, String> {
    let engine = ord_rt::locate(state.resource_dir.as_deref()).is_some();
    let ep = state.endpoint();
    let mainnet = matches!(ep.chain, Chain::Main | Chain::Regtest);
    blocking(move || {
        let dir = ep.call("listwalletdir", json!([]), None);
        let node = dir.is_ok();
        let wallet_exists = dir
            .ok()
            .and_then(|v| v.get("wallets").and_then(Value::as_array).cloned())
            .unwrap_or_default()
            .iter()
            .any(|w| w.get("name").and_then(Value::as_str) == Some(ord_rt::WALLET));
        OrdStatus {
            engine,
            mainnet,
            node,
            wallet_exists,
            wallet: ord_rt::WALLET.into(),
            max_bytes: ord_rt::MAX_BYTES,
            postage_sats: ord_rt::POSTAGE_SATS,
            extensions: ord_rt::EXTENSIONS.to_vec(),
        }
    })
    .await
}

/// Create the inscriptions wallet. Returns its 12-word recovery phrase, which is
/// shown once and never stored by the app.
#[tauri::command]
async fn ord_create(state: State<'_, AppState>) -> Result<Value, String> {
    let ord = ord_for(&state)?;
    blocking(move || {
        let v = ord.wallet(&["create"], None)?;
        let words = v.get("mnemonic").and_then(Value::as_str).ok_or("bsty-ord did not return a recovery phrase.")?;
        Ok(json!({ "mnemonic": words }))
    })
    .await?
}

/// Recreate the inscriptions wallet from its recovery phrase.
#[tauri::command]
async fn ord_restore(state: State<'_, AppState>, mnemonic: String) -> Result<(), String> {
    let words: Vec<&str> = mnemonic.split_whitespace().collect();
    if ![12, 15, 18, 21, 24].contains(&words.len()) || words.iter().any(|w| !w.chars().all(|c| c.is_ascii_lowercase())) {
        return Err("Enter the 12 (or 24) recovery words, separated by spaces.".into());
    }
    let ord = ord_for(&state)?;
    let phrase = words.join(" ");
    blocking(move || ord.wallet(&["restore", "--from", "mnemonic"], Some(&format!("{phrase}\n"))).map(|_| ())).await?
}

/// Read-only wallet queries: balance, a receive address, the inscriptions it holds.
#[tauri::command]
async fn ord_query(state: State<'_, AppState>, what: String) -> Result<Value, String> {
    let args: &[&str] = match what.as_str() {
        "balance" => &["balance"],
        "receive" => &["receive"],
        "inscriptions" => &["inscriptions"],
        _ => return Err("Unknown query.".into()),
    };
    let ord = ord_for(&state)?;
    blocking(move || ord.wallet(args, None)).await?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OrdPick {
    name: String,
    size: u64,
    media: String,
    /// data: URL for images, so the page can show a preview.
    preview: Option<String>,
}

/// Choose the file to inscribe (native picker). The path stays in the backend.
#[tauri::command]
async fn ord_pick_file(app: tauri::AppHandle) -> Result<Option<OrdPick>, String> {
    blocking(move || {
        let Some(fp) = app
            .dialog()
            .file()
            .set_title("Choose a file to inscribe")
            .add_filter("Inscribable files", ord_rt::EXTENSIONS)
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = fp.into_path().map_err(|e| e.to_string())?;
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
        let media = ord_rt::media_type(&ext).ok_or(format!(".{ext} files can't be inscribed. Choose an image, text, audio, video or other supported file."))?;
        let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
        if size == 0 {
            return Err("That file is empty.".into());
        }
        if size > ord_rt::MAX_BYTES {
            return Err(format!("That file is {} KB. The most one inscription can hold is 389 KB.", size.div_ceil(1000)));
        }
        let preview = if media.starts_with("image/") {
            std::fs::read(&path).ok().map(|b| format!("data:{media};base64,{}", gbcore::rpc::base64(&b)))
        } else {
            None
        };
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        *ORD_PICK.lock().unwrap() = Some(path);
        Ok(Some(OrdPick { name, size, media: media.into(), preview }))
    })
    .await?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InscribeRequest {
    /// "file" (the picked file) or "text".
    source: String,
    #[serde(default)]
    text: String,
    /// sat/vB
    fee_rate: f64,
    dry_run: bool,
}

/// Inscribe (or, with dry_run, only price) the picked file or the given text.
#[tauri::command]
async fn ord_inscribe(state: State<'_, AppState>, request: InscribeRequest) -> Result<Value, String> {
    let ord = ord_for(&state)?;
    if !(request.fee_rate.is_finite() && (1.0..=1000.0).contains(&request.fee_rate)) {
        return Err("Fee rate must be between 1 and 1000 sat/vB.".into());
    }
    let file = match request.source.as_str() {
        "file" => ORD_PICK.lock().unwrap().clone().ok_or("Choose a file first.")?,
        "text" => {
            let t = request.text.trim_end();
            if t.is_empty() {
                return Err("Type the text to inscribe.".into());
            }
            if t.len() as u64 > ord_rt::MAX_BYTES {
                return Err("That text is longer than 389 KB.".into());
            }
            let p = ord.data_dir.join("inscribe-text.txt");
            std::fs::create_dir_all(&ord.data_dir).map_err(|e| e.to_string())?;
            std::fs::write(&p, t.as_bytes()).map_err(|e| e.to_string())?;
            p
        }
        _ => return Err("Unknown source.".into()),
    };
    let fee = format!("{}", (request.fee_rate * 100.0).round() / 100.0);
    let path = file.to_string_lossy().into_owned();
    blocking(move || {
        let mut args = vec!["inscribe", "--fee-rate", fee.as_str(), "--file", path.as_str()];
        if request.dry_run {
            args.push("--dry-run");
        }
        let v = ord.wallet(&args, None)?;
        if !request.dry_run {
            applog::log(format!(
                "inscribed {}",
                v.pointer("/inscriptions/0/id").and_then(Value::as_str).unwrap_or("?")
            ));
        }
        Ok(v)
    })
    .await?
}

/// Send one inscription to an address.
#[tauri::command]
async fn ord_send(
    state: State<'_, AppState>,
    destination: String,
    inscription: String,
    fee_rate: f64,
) -> Result<Value, String> {
    let ord = ord_for(&state)?;
    let net = state.network();
    let dest = destination.trim().to_string();
    let id = inscription.trim().to_string();
    if !ord_rt::valid_id(&id) {
        return Err("Not an inscription ID.".into());
    }
    if !(1.0..=1000.0).contains(&fee_rate) {
        return Err("Fee rate must be between 1 and 1000 sat/vB.".into());
    }
    let ep = state.endpoint();
    blocking(move || {
        if !valid_address(&ep, net, &dest) {
            return Err("Not a valid GlobalBoost address.".to_string());
        }
        if !dest.starts_with("gb1p") && !dest.starts_with("gbrt1p") {
            return Err("Send inscriptions to a Taproot address (gb1p…), so the receiving wallet can see them.".into());
        }
        let fee = format!("{}", (fee_rate * 100.0).round() / 100.0);
        ord.wallet(&["send", "--fee-rate", &fee, &dest, &id], None)
    })
    .await?
}

/// Details for up to 60 inscriptions (number, type, size, height, time).
#[tauri::command]
async fn ord_details(ids: Vec<String>) -> Result<Vec<Value>, String> {
    if ids.len() > 60 || !ids.iter().all(|i| ord_rt::valid_id(i)) {
        return Err("Bad inscription list.".into());
    }
    blocking(move || {
        ids.iter()
            .map(|id| ord_rt::details(id).unwrap_or_else(|e| json!({ "id": id, "error": e })))
            .collect::<Vec<Value>>()
    })
    .await
}

/// A thumbnail for one inscription: image data, a text snippet, or just its type.
#[tauri::command]
async fn ord_thumb(id: String) -> Result<Value, String> {
    if !ord_rt::valid_id(&id) {
        return Err("Not an inscription ID.".into());
    }
    blocking(move || ord_rt::thumb(&id)).await?
}

/// Inscription-capable addresses to send to: Taproot (gb1p) entries in the address book.
#[tauri::command]
async fn ord_contacts(state: State<'_, AppState>) -> Result<Vec<Value>, String> {
    let ep = state.endpoint();
    let wallet = state.wallet();
    blocking(move || {
        let w = wallet.as_deref();
        let labels = ep.call("listlabels", json!(["send"]), w).unwrap_or(json!([]));
        let mut out = Vec::new();
        for l in labels.as_array().cloned().unwrap_or_default() {
            let Some(label) = l.as_str() else { continue };
            if let Ok(Value::Object(m)) = ep.call("getaddressesbylabel", json!([label]), w) {
                for a in m.keys().filter(|a| a.starts_with("gb1p") || a.starts_with("gbrt1p")) {
                    out.push(json!({ "label": label, "address": a }));
                }
            }
        }
        out
    })
    .await
}

/// Save a PSBT (base64) as a binary .psbt file.
#[tauri::command]
async fn psbt_save_file(app: tauri::AppHandle, psbt: String) -> Result<Option<String>, String> {
    let bytes = base64_decode(psbt.trim()).ok_or("Not a base64 PSBT.")?;
    if !bytes.starts_with(b"psbt\xff") {
        return Err("Not a PSBT.".into());
    }
    blocking(move || {
        let Some(fp) =
            app.dialog().file().set_file_name("transaction.psbt").add_filter("PSBT", &["psbt"]).blocking_save_file()
        else {
            return Ok(None);
        };
        let path = fp.into_path().map_err(|e| e.to_string())?;
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        Ok(Some(path.display().to_string()))
    })
    .await?
}

fn base64_decode(s: &str) -> Option<Vec<u8>> {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in s.bytes().filter(|c| !c.is_ascii_whitespace()) {
        if c == b'=' {
            break;
        }
        let v = T.iter().position(|&t| t == c)? as u32;
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Some(out)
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
async fn miner_snapshot(state: State<'_, AppState>) -> Result<Snapshot, String> {
    let st = state.inner().clone();
    blocking(move || {
        let (stats, log) = st.miner.snapshot();
        Snapshot { stats, log }
    })
    .await
}

#[tauri::command]
async fn miner_start(state: State<'_, AppState>, form: MinerForm) -> Result<(), String> {
    let st = state.inner().clone();
    blocking(move || {
        let r = start_miner(&st, &form, true);
        if r.is_ok() {
            sched::manual(st.settings.lock().unwrap().schedule.enabled);
        }
        r
    })
    .await?
}

/// The threads slider: save the new count and, if the miner is running, restart it
/// with that many threads (a manual change, so the schedule waits for its next window).
#[tauri::command]
async fn miner_set_threads(state: State<'_, AppState>, threads: u32) -> Result<bool, String> {
    let st = state.inner().clone();
    blocking(move || {
        let max = st.cpu.logical_cores.max(1) as u32;
        let threads = threads.clamp(1, max);
        let form = {
            let mut s = st.settings.lock().unwrap();
            s.miner.threads = threads;
            let _ = s.save(&st.settings_path);
            s.miner.clone()
        };
        let running = st.miner.is_running();
        if !running || st.miner.threads() == Some(threads) {
            return Ok(false);
        }
        applog::log(format!("threads slider: restarting the miner with {threads} threads"));
        st.miner.stop();
        let t0 = std::time::Instant::now();
        while st.miner.is_running() && t0.elapsed() < Duration::from_secs(8) {
            std::thread::sleep(Duration::from_millis(100));
        }
        start_miner(&st, &form, false)?;
        sched::manual(st.settings.lock().unwrap().schedule.enabled);
        Ok(true)
    })
    .await?
}

/// Validate and start the miner. `save` keeps the form as the user's settings
/// (the schedule starts it with other thread counts without saving them).
fn start_miner(st: &AppState, form: &MinerForm, save: bool) -> Result<(), String> {
    let (mut cfg, errs) = validate_form(st, form);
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
    if save {
        let mut s = st.settings.lock().unwrap();
        s.miner = form.clone();
        let _ = s.save(&st.settings_path);
    }
    st.miner.start(cfg, bin, form.low_priority)
}

/// One scheduler step: start, restart (other thread count) or stop the miner.
fn schedule_tick(st: &AppState) {
    // one tick at a time (the 15 s loop and a settings save can both call this)
    static TICK: Mutex<()> = Mutex::new(());
    let _one = TICK.lock().unwrap_or_else(|e| e.into_inner());
    let (sch, form) = {
        let s = st.settings.lock().unwrap();
        (s.schedule.clone(), s.miner.clone())
    };
    let windows = sch.windows();
    let state = st.miner.state();
    let paused = state == gm::State::Paused;
    let running = st.miner.is_running();
    match sched::decide(
        sch.enabled,
        &windows,
        sch.outside,
        sched::now_week_minute(),
        running,
        paused,
        st.miner.threads(),
        st.cpu.logical_cores.max(1) as u32,
    ) {
        sched::Action::Nothing => {}
        sched::Action::Stop => {
            applog::log("schedule: stopping the miner (outside its windows)".to_string());
            st.miner.stop();
            sched::record(None, true);
        }
        sched::Action::Start(threads) => {
            if running || paused {
                st.miner.stop();
                let t0 = std::time::Instant::now();
                while st.miner.is_running() && t0.elapsed() < Duration::from_secs(8) {
                    std::thread::sleep(Duration::from_millis(100));
                }
            }
            let f = MinerForm { threads: threads.min(st.cpu.logical_cores.max(1)), ..form };
            let r = start_miner(st, &f, false);
            applog::log(format!("schedule: start with {threads} threads → {r:?}"));
            sched::record(Some(r), false);
        }
    }
}

#[tauri::command]
async fn schedule_status(state: State<'_, AppState>) -> Result<sched::Status, String> {
    let st = state.inner().clone();
    blocking(move || {
        let sch = st.settings.lock().unwrap().schedule.clone();
        sched::status(sch.enabled, &sch.windows(), sch.outside, st.cpu.logical_cores.max(1) as u32)
    })
    .await
}

/// "Resume schedule now": drop the manual override and apply the schedule.
#[tauri::command]
async fn schedule_resume(state: State<'_, AppState>) -> Result<(), String> {
    let st = state.inner().clone();
    blocking(move || {
        sched::resume_schedule();
        schedule_tick(&st);
    })
    .await
}

#[tauri::command]
async fn miner_pause(state: State<'_, AppState>) -> Result<(), String> {
    let st = state.inner().clone();
    blocking(move || {
        sched::manual(st.settings.lock().unwrap().schedule.enabled);
        st.miner.pause()
    })
    .await
}
#[tauri::command]
async fn miner_resume(state: State<'_, AppState>) -> Result<(), String> {
    let st = state.inner().clone();
    blocking(move || {
        // Solo mining logs in with the node's cookie, which changes when the node
        // restarts: pick up the current one before resuming.
        let creds = st.endpoint().solo_credentials();
        sched::manual(st.settings.lock().unwrap().schedule.enabled);
        st.miner.resume_with(creds)
    })
    .await?
}
#[tauri::command]
async fn miner_stop(state: State<'_, AppState>) -> Result<(), String> {
    let st = state.inner().clone();
    blocking(move || {
        sched::manual(st.settings.lock().unwrap().schedule.enabled);
        st.miner.stop()
    })
    .await
}

// ───────────────────────────────────────────── window / tray

fn show_main(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    let show = MenuItem::with_id(app, "show", "Show GlobalBoost", true, None::<&str>)?;
    let mining = MenuItem::with_id(app, "mining", "Mining…", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &mining, &sep, &quit])?;
    let mut tb = TrayIconBuilder::with_id("main").tooltip("GlobalBoost").menu(&menu).show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        tb = tb.icon(icon.clone());
    }
    tb.on_menu_event(|app, e| match e.id.as_ref() {
        "show" => show_main(app),
        "mining" => {
            show_main(app);
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.eval("location.hash = 'mining'");
            }
        }
        "quit" => app.exit(0),
        _ => {}
    })
    .on_tray_icon_event(|tray, e| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
            show_main(tray.app_handle());
        }
    })
    .build(app)?;
    Ok(())
}

// ───────────────────────────────────────────── wallet rename
//
// Bitcoin-derived nodes have no rename RPC, so: unload the wallet, rename its
// folder in the wallets directory, load it under the new name. If loading
// fails, the folder is renamed back and the old wallet reloaded.

fn wallets_dir(ep: &NodeEndpoint) -> PathBuf {
    let chain_dir = gbcore::rpc::cookie_path(&ep.datadir, ep.chain).parent().map(PathBuf::from).unwrap_or_default();
    let w = chain_dir.join("wallets");
    if w.is_dir() {
        w
    } else {
        chain_dir
    }
}

#[tauri::command]
async fn wallet_rename(state: State<'_, AppState>, from: String, to: String) -> Result<String, String> {
    let st = state.inner().clone();
    blocking(move || {
        // Keep auto-load from switching wallets while this one is briefly unloaded.
        struct Renaming;
        impl Drop for Renaming {
            fn drop(&mut self) {
                RENAMING.store(false, std::sync::atomic::Ordering::SeqCst);
            }
        }
        RENAMING.store(true, std::sync::atomic::Ordering::SeqCst);
        let _renaming = Renaming;
        let to = to.trim().to_string();
        if from.is_empty() {
            return Err("The default wallet (wallet.dat in the data folder) can't be renamed. Create a new named wallet instead.".into());
        }
        if !gbcore::rpc::valid_wallet_name(&to) {
            return Err("Use 1–64 letters, digits, spaces, _ - or . for the name.".into());
        }
        if from == to {
            return Ok(to);
        }
        let ep = st.endpoint();
        let on_disk = ep.call("listwalletdir", json!([]), None).map(|v| names(&v, Some("wallets"))).map_err(|e| e.to_ui())?;
        if !on_disk.contains(&from) {
            return Err(format!("Wallet “{from}” wasn't found in the wallets folder."));
        }
        if on_disk.iter().any(|w| w.eq_ignore_ascii_case(&to)) {
            return Err(format!("A wallet called “{to}” already exists."));
        }
        let dir = wallets_dir(&ep);
        let (src, dst) = (dir.join(&from), dir.join(&to));
        if !src.is_dir() {
            return Err(format!(
                "Couldn't find the folder for “{from}” at {}. Wallets kept elsewhere (-walletdir) must be renamed by hand.",
                src.display()
            ));
        }
        if dst.exists() {
            return Err(format!("{} already exists.", dst.display()));
        }
        let was_loaded = ep.call("listwallets", json!([]), None).map(|v| names(&v, None)).unwrap_or_default().contains(&from);
        if was_loaded {
            ep.call("unloadwallet", json!([from, false]), None).map_err(|e| e.to_ui())?;
        }
        // The node may hold the files for a moment after unloading (Windows).
        let mut moved = Err(std::io::Error::other("not tried"));
        for _ in 0..20 {
            moved = std::fs::rename(&src, &dst);
            if moved.is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(300));
        }
        if let Err(e) = moved {
            if was_loaded {
                let _ = ep.call_raw("loadwallet", json!([from, true]), None, Duration::from_secs(600));
            }
            return Err(format!("Couldn't rename the wallet folder: {e}"));
        }
        if let Err(e) = ep.call_raw("loadwallet", json!([to, true]), None, Duration::from_secs(600)) {
            if let Err(back) = std::fs::rename(&dst, &src) {
                return Err(format!(
                    "The renamed wallet didn't open ({}), and the folder couldn't be renamed back ({back}). It is now at {}; open it from the Wallets page.",
                    e.to_ui(),
                    dst.display()
                ));
            }
            let _ = ep.call_raw("loadwallet", json!([from, true]), None, Duration::from_secs(600));
            return Err(format!("The renamed wallet didn't open, so the old name was restored: {}", e.to_ui()));
        }
        {
            let mut s = st.settings.lock().unwrap();
            if s.wallet == from {
                s.wallet = to.clone();
            }
            for r in s.requests.iter_mut().filter(|r| r.wallet == from) {
                r.wallet = to.clone();
            }
            let _ = s.save(&st.settings_path);
        }
        Ok(to)
    })
    .await?
}

// ───────────────────────────────────────────── app RPC login

/// A fresh RPC user/password for this app run, kept in memory only. It's given
/// to nodes the app starts (`-rpcauth`) and used only while such a node runs, so
/// the app can still reach its node if the `.cookie` disappears. Nothing is
/// stored on disk (an older build's rpc-login.json is removed).
fn session_auth(dir: &std::path::Path) -> Option<(String, String)> {
    let _ = std::fs::remove_file(dir.join("rpc-login.json"));
    let mut raw = [0u8; 32];
    getrandom::getrandom(&mut raw).ok()?;
    Some(("gbdesktop".to_string(), gbcore::rpc::hex(&raw)))
}

/// A node is running that the app can't log in to (no/stale cookie): ask it to
/// stop, and if it won't, end it (the user confirmed in the UI), then start a
/// fresh node this app manages.
#[tauri::command]
async fn node_force_restart(state: State<'_, AppState>) -> Result<String, String> {
    let st = state.inner().clone();
    blocking(move || {
        let exe = format!("globalboostd{}", winproc::EXE);
        let ep = st.endpoint();
        // Exactly this chain's node: the process listening on its RPC port. If the
        // port isn't open, only a single globalboostd in this Windows session
        // qualifies; with several we can't tell which one is ours, so we don't guess.
        let target: Option<u32> = ep.port_owner().or_else(|| {
            let p = winproc::find_processes(&exe);
            if p.len() == 1 { Some(p[0]) } else { None }
        });
        let _ = ep.call_raw("stop", json!([]), None, Duration::from_secs(5));
        let gone = |secs: u64| {
            let end = std::time::Instant::now() + Duration::from_secs(secs);
            while std::time::Instant::now() < end {
                let alive = target.is_some_and(|t| winproc::find_processes(&exe).contains(&t));
                if !alive && !ep.port_open() {
                    return true;
                }
                std::thread::sleep(Duration::from_millis(500));
            }
            false
        };
        let mut how = "stopped";
        if !gone(20) {
            let Some(pid) = target else {
                return Err("Several GlobalBoost nodes are running, so the app can't tell which one is yours. Close GlobalBoost Core or end globalboostd.exe in Task Manager, then press Start node.".into());
            };
            applog::log(format!("force restart: ending globalboostd pid {pid}"));
            winproc::terminate(pid);
            how = "ended";
            if !gone(15) {
                return Err("The running node didn't close. Restart the computer, then open GlobalBoost again.".into());
            }
        }
        // Old cookie belongs to the dead node; the new one writes a fresh file.
        let r = st.start_node().map(|p| format!("Previous node {how}; started {}", p.display()));
        applog::log(format!("force restart: {r:?}"));
        r
    })
    .await?
}

// ───────────────────────────────────────────── window size & place

/// Latest normal (not minimized/maximized) geometry, kept in memory by window
/// events and written to settings on exit, so the window thread never waits.
static GEOM: Mutex<Option<settings::WinGeom>> = Mutex::new(None);
static WIN_MIN_ON_CLOSE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static WIN_MIN_TO_TRAY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// A sensible first size: 1440×920 logical pixels, but never more than ~90 % of
/// the screen it opens on, centred.
fn fit_to_screen(w: &tauri::WebviewWindow) {
    let Some(m) = w.current_monitor().ok().flatten().or_else(|| w.primary_monitor().ok().flatten()) else { return };
    let (sz, pos, scale) = (m.size(), m.position(), m.scale_factor());
    let want_w = ((1440.0 * scale) as u32).min((sz.width as f64 * 0.9) as u32);
    let want_h = ((920.0 * scale) as u32).min((sz.height as f64 * 0.88) as u32);
    let min_w = (1000.0 * scale) as u32;
    let min_h = (680.0 * scale) as u32;
    let (ww, hh) = (want_w.max(min_w.min(sz.width)), want_h.max(min_h.min(sz.height)));
    let _ = w.set_size(tauri::PhysicalSize::new(ww, hh));
    let x = pos.x + (sz.width as i32 - ww as i32) / 2;
    let y = pos.y + (sz.height as i32 - hh as i32) / 2;
    let _ = w.set_position(tauri::PhysicalPosition::new(x, y.max(pos.y)));
}

/// Restore the saved geometry if its title bar is still on one of the screens;
/// otherwise fit to the current screen.
fn restore_geometry(w: &tauri::WebviewWindow, g: Option<settings::WinGeom>) {
    let monitors = w.available_monitors().unwrap_or_default();
    let visible = g.filter(|g| g.width >= 600 && g.height >= 400).filter(|g| {
        monitors.iter().any(|m| {
            let (p, s) = (m.position(), m.size());
            // the top-left 200×40 px (title bar) must be on this screen
            let (r, b) = (p.x.saturating_add(s.width as i32), p.y.saturating_add(s.height as i32));
            g.x >= p.x && g.x.saturating_add(200) <= r && g.y >= p.y && g.y.saturating_add(40) <= b
        })
    });
    match visible {
        Some(g) => {
            // never larger than the screen it's on
            let m = monitors.iter().find(|m| {
                let (p, s) = (m.position(), m.size());
                g.x >= p.x - 50 && g.x < p.x + s.width as i32 && g.y >= p.y - 50 && g.y < p.y + s.height as i32
            });
            let (mw, mh) = m.map(|m| (m.size().width, m.size().height)).unwrap_or((g.width, g.height));
            let _ = w.set_size(tauri::PhysicalSize::new(g.width.min(mw), g.height.min(mh)));
            let _ = w.set_position(tauri::PhysicalPosition::new(g.x, g.y));
            *GEOM.lock().unwrap() = Some(settings::WinGeom { maximized: false, ..g });
            if g.maximized {
                let _ = w.maximize();
            }
        }
        None => fit_to_screen(w),
    }
}

/// Window moved/resized: remember the normal geometry (never blocks).
fn track_geometry(window: &tauri::Window) {
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    let Ok(mut g) = GEOM.try_lock() else { return };
    if maximized {
        if let Some(prev) = g.as_mut() {
            prev.maximized = true;
        }
        return;
    }
    if let (Ok(p), Ok(s)) = (window.outer_position(), window.outer_size()) {
        if p.x > -10_000 && p.y > -10_000 {
            *g = Some(settings::WinGeom { x: p.x, y: p.y, width: s.width, height: s.height, maximized: false });
        }
    }
}

// ───────────────────────────────────────────── diagnostics

/// UI errors (window.onerror) go to app.log.
#[tauri::command]
async fn app_log(msg: String) -> Result<(), String> {
    applog::log(format!("ui: {}", msg.chars().take(500).collect::<String>()));
    Ok(())
}

/// For "Copy diagnostics" on the Node page: app version, paths and the last log lines.
#[tauri::command]
async fn diagnostics(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<String, String> {
    let st = state.inner().clone();
    blocking(move || {
        let ep = st.endpoint();
        let s = st.settings.lock().unwrap().clone();
        format!(
            "GlobalBoost Desktop {}\nOS {} {}\ndatadir {}\nchain {:?}\nactive wallet {:?}\napp log {}\n\n{}",
            app.package_info().version,
            std::env::consts::OS,
            std::env::consts::ARCH,
            ep.datadir.display(),
            ep.chain,
            s.wallet,
            applog::path().map(|p| p.display().to_string()).unwrap_or_default(),
            applog::tail(150)
        )
    })
    .await
}

// ───────────────────────────────────────────── price ticker

static PRICE_CACHE: Mutex<Option<(std::time::Instant, price::Ticker)>> = Mutex::new(None);

/// Current BSTY price from FreiExchange and Biconomy, cached for 45 s.
#[tauri::command]
async fn price_ticker(state: State<'_, AppState>, force: Option<bool>) -> Result<price::Ticker, String> {
    if !state.settings.lock().unwrap().display.show_ticker {
        return Err("The price ticker is turned off in Settings → Display.".into());
    }
    if !force.unwrap_or(false) {
        if let Some((at, t)) = PRICE_CACHE.lock().unwrap().as_ref() {
            if at.elapsed() < Duration::from_secs(45) {
                return Ok(t.clone());
            }
        }
    }
    let t = tauri::async_runtime::spawn_blocking(price::fetch).await.map_err(|e| e.to_string())?;
    if t.markets.is_empty() {
        return Err(t.errors.join("; "));
    }
    *PRICE_CACHE.lock().unwrap() = Some((std::time::Instant::now(), t.clone()));
    Ok(t)
}

// ───────────────────────────────────────────── run

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .setup(|app| {
            if let Ok(d) = app.path().app_log_dir() {
                applog::init(d);
            }
            applog::log(format!(
                "---- GlobalBoost Desktop {} starting ({})",
                app.package_info().version,
                std::env::consts::OS
            ));
            let settings_path = app.path().app_config_dir()?.join("settings.json");
            let app_auth = session_auth(&app.path().app_config_dir()?);
            let settings = Settings::load(&settings_path);
            let (chain, datadir) = chain_and_datadir(&settings);
            let daemon = Some(settings.daemon_path.trim()).filter(|p| !p.is_empty()).map(PathBuf::from);
            let auto_start = settings.auto_start_node;
            applog::log(format!(
                "chain {:?}, datadir {}, wallet {:?}, auto-start node {auto_start}",
                chain,
                datadir.display(),
                settings.wallet
            ));
            let start_hidden = settings.window.start_minimized || std::env::args().any(|a| a == "--minimized");
            let geometry = settings.window.geometry;
            let state = AppState {
                miner: MinerRt::new(app.handle().clone()),
                node: Arc::new(Mutex::new(NodeRuntime::new(chain, datadir, daemon, app_auth))),
                settings: Arc::new(Mutex::new(settings)),
                settings_path,
                cpu: Arc::new(gbcore::cpu::detect()),
                resource_dir: app.path().resource_dir().ok(),
            };
            {
                // Mining schedule: check every 15 s (a settings change applies within that).
                let st = state.clone();
                std::thread::spawn(move || loop {
                    std::thread::sleep(Duration::from_secs(15));
                    schedule_tick(&st);
                });
            }
            // The optional miner package lives in the per-user app data folder.
            if let Ok(d) = app.path().app_local_data_dir() {
                minerpack::init(d.join("miner"));
            }
            if auto_start {
                let st = state.clone();
                std::thread::spawn(move || {
                    // Any answer, even -28 "Loading block index…", means a node is already up.
                    match st.endpoint().call("uptime", json!([]), None) {
                        Err(node_rt::RpcError::Offline(why)) => {
                            applog::log(format!("no node answering ({why}); starting globalboostd"));
                            let r = st.start_node();
                            applog::log(format!("auto-start node: {:?}", r.map(|p| p.display().to_string())));
                        }
                        other => applog::log(format!(
                            "node already running: {:?}",
                            other.map(|_| "ok").map_err(|e| e.to_ui())
                        )),
                    }
                });
            }
            app.manage(state);
            if let Err(e) = build_tray(app) {
                eprintln!("tray unavailable: {e}");
            }
            if let Some(w) = app.get_webview_window("main") {
                // Size and place the window for this screen before showing it.
                restore_geometry(&w, geometry);
                if !start_hidden {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)) {
                track_geometry(window);
            }
            let Some(st) = window.app_handle().try_state::<AppState>() else { return };
            // This runs on the window thread: never wait for a lock here. Fall back to
            // the last known options if settings are busy.
            let opts = match st.settings.try_lock() {
                Ok(s) => {
                    WIN_MIN_ON_CLOSE.store(s.window.minimize_on_close, std::sync::atomic::Ordering::Relaxed);
                    WIN_MIN_TO_TRAY.store(s.window.minimize_to_tray, std::sync::atomic::Ordering::Relaxed);
                    s.window.clone()
                }
                Err(_) => settings::WindowOptions {
                    minimize_on_close: WIN_MIN_ON_CLOSE.load(std::sync::atomic::Ordering::Relaxed),
                    minimize_to_tray: WIN_MIN_TO_TRAY.load(std::sync::atomic::Ordering::Relaxed),
                    ..Default::default()
                },
            };
            match event {
                // Qt: "Minimize instead of exit when the window is closed"
                tauri::WindowEvent::CloseRequested { api, .. } if opts.minimize_on_close => {
                    api.prevent_close();
                    let _ = window.hide();
                }
                // Qt: "Show only a tray icon after minimizing the window"
                tauri::WindowEvent::Resized(_) if opts.minimize_to_tray => {
                    if window.is_minimized().unwrap_or(false) {
                        let _ = window.hide();
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            schedule_status,
            schedule_resume,
            minerpack_status,
            minerpack_download,
            minerpack_install_file,
            minerpack_remove,
            minerpack_open_folder,
            open_windows_security,
            settings_get,
            settings_set,
            settings_reset,
            set_autostart,
            open_link,
            export_text,
            node_status,
            node_start,
            node_stop,
            rpc,
            console_exec,
            wallet_send,
            wallet_with_unlock,
            wallet_backup,
            wallet_restore,
            psbt_open_file,
            psbt_save_file,
            miner_validate,
            miner_snapshot,
            miner_start,
            miner_set_threads,
            miner_pause,
            miner_resume,
            miner_stop,
            price_ticker,
            wallet_rename,
            wallet_scan,
            wallet_import_orphan,
            wallet_quote,
            wallet_delete,
            app_log,
            diagnostics,
            node_force_restart,
            ord_status,
            ord_create,
            ord_restore,
            wallet_coins,
            wallet_lock_coin,
            wallet_move_coin,
            wallet_taproot_status,
            wallet_add_taproot,
            ord_query,
            ord_pick_file,
            ord_inscribe,
            ord_send,
            ord_details,
            ord_thumb,
            ord_contacts,
        ])
        .build(tauri::generate_context!())
        .expect("error while building GlobalBoost")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                applog::log("exit");
                if let Some(st) = app.try_state::<AppState>() {
                    // remember where the window was
                    if let (Some(g), Ok(mut s)) = (*GEOM.lock().unwrap(), st.settings.try_lock()) {
                        s.window.geometry = Some(g);
                        let _ = s.save(&st.settings_path);
                    }
                    st.miner.shutdown();
                    let stop_node = st.settings.lock().unwrap().stop_node_on_exit;
                    // Ask the node to shut down and return at once: it finishes flushing
                    // by itself. Waiting here froze the window ("Not responding").
                    let owned = st.node.try_lock().map(|mut n| n.managed_running()).unwrap_or(false);
                    if stop_node && owned {
                        let _ = st.endpoint().call_raw("stop", json!([]), None, Duration::from_secs(3));
                    }
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hosts_and_b64() {
        assert_eq!(https_host("https://xxplorer.globalboo.st/tx/abc").as_deref(), Some("xxplorer.globalboo.st"));
        assert_eq!(https_host("https://boostr.live").as_deref(), Some("boostr.live"));
        assert_eq!(https_host("http://boostr.live"), None);
        assert_eq!(https_host("https://evil.com@globalboo.st/"), None);
        assert_eq!(base64_decode("cHNidP8=").unwrap(), b"psbt\xff");
    }
    #[test]
    fn phases() {
        use node_rt::RpcError::{Node, Offline};
        let ready = Ok(json!({"blocks": 10, "headers": 10, "initialblockdownload": false}));
        assert_eq!(node_phase(&ready, true, true, false, true, None).0, "ready");
        let sync = Ok(json!({"blocks": 10, "headers": 900, "initialblockdownload": true}));
        assert_eq!(node_phase(&sync, true, true, false, true, None).0, "syncing");
        let warm = Err(Node { code: -28, message: "Loading block index…".into() });
        assert_eq!(node_phase(&warm, true, true, false, true, None), ("starting", "Loading block index…".to_string()));
        let auth = Err(Offline("authentication failed (stale cookie?)".into()));
        assert_eq!(node_phase(&auth, true, true, false, true, None).0, "no_access");
        let closed = || Err(Offline("RPC port closed".into()));
        // process up, port not open yet: starting, never "offline"
        assert_eq!(node_phase(&closed(), false, true, false, true, None).0, "starting");
        assert_eq!(node_phase(&closed(), false, false, true, true, None).0, "launching");
        assert_eq!(node_phase(&closed(), false, false, false, true, None).0, "stopped");
        assert_eq!(node_phase(&closed(), false, false, false, false, None).0, "missing");
        let busy = Err(Offline("timed out reading response".into()));
        assert_eq!(node_phase(&busy, true, true, false, true, None).0, "starting");
    }

    #[test]
    fn wallet_choice() {
        let disk = vec!["".to_string(), "cold".to_string(), "main".to_string()];
        let none = |_: &str| None;
        assert_eq!(pick_wallet("main", &disk, none).as_deref(), Some("main"));
        assert_eq!(pick_wallet("gone", &disk, none).as_deref(), Some(""));
        assert_eq!(pick_wallet("", &["cold".to_string()], none).as_deref(), Some("cold"));
        assert_eq!(pick_wallet("x", &[], none), None);
        let t = std::time::SystemTime::UNIX_EPOCH;
        let newest = |w: &str| Some(t + std::time::Duration::from_secs(if w == "cold" { 200 } else { 100 }));
        assert_eq!(pick_wallet("gone", &disk, newest).as_deref(), Some("cold"));
        assert_eq!(pick_wallet("main", &disk, newest).as_deref(), Some("main"));
        let v = json!({"wallets": [{"name": ""}, {"name": "cold"}]});
        assert_eq!(names(&v, Some("wallets")), vec!["".to_string(), "cold".to_string()]);
        assert_eq!(names(&json!(["a", "b"]), None), vec!["a".to_string(), "b".to_string()]);
    }
}
