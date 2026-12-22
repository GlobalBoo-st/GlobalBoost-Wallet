//! Persisted app settings (JSON in the app config dir). Never holds secrets:
//! the node's RPC credentials come from its cookie file at use time, and the
//! wallet passphrase is never stored.
//!
//! Covers everything in GlobalBoost-Qt's Options dialog (Main / Wallet /
//! Network / Window / Display) plus this app's own extras (sounds, mining).

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct MinerForm {
    pub preset: String,
    pub url: String,
    pub payout_address: String,
    pub login: String,
    pub password: String,
    pub algo: String,
    pub threads: u32,
    pub binary: String,
    pub extra_args: String,
    pub low_priority: bool,
}

impl Default for MinerForm {
    fn default() -> Self {
        let p = &gbcore::miner::PRESETS[0];
        MinerForm {
            preset: p.id.into(),
            url: p.url.into(),
            payout_address: String::new(),
            login: String::new(),
            password: p.password.into(),
            algo: "yescrypt".into(),
            threads: 0, // 0 = choose (cores - 1) in the UI
            binary: String::new(),
            extra_args: String::new(),
            low_priority: true,
        }
    }
}

/// Node options passed to globalboostd at start (Qt: Options → Main / Network / Wallet).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct NodeOptions {
    /// 0 = no pruning, else target MiB (min 550).
    pub prune_mb: u32,
    /// Database cache MiB (Core default 450).
    pub dbcache_mb: u32,
    /// Script verification threads (0 = auto, negative = leave N cores free).
    pub par: i32,
    pub listen: bool,
    pub upnp: bool,
    pub natpmp: bool,
    /// host:port of a SOCKS5 proxy (empty = none).
    pub proxy: String,
    /// Separate SOCKS5 proxy for Tor onion services (empty = none / same as proxy).
    pub onion: String,
    pub max_connections: u32,
    pub spend_zero_conf_change: bool,
    pub wallet_rbf: bool,
    /// External signer command (HWI), e.g. C:\tools\hwi.exe
    pub signer: String,
}

impl Default for NodeOptions {
    fn default() -> Self {
        NodeOptions {
            prune_mb: 0,
            dbcache_mb: 450,
            par: 0,
            listen: true,
            upnp: false,
            natpmp: false,
            proxy: String::new(),
            onion: String::new(),
            max_connections: 125,
            spend_zero_conf_change: true,
            wallet_rbf: true,
            signer: String::new(),
        }
    }
}

impl NodeOptions {
    /// Validated globalboostd arguments. Invalid values are dropped (the UI validates first).
    pub fn to_args(&self) -> Vec<String> {
        let mut a = Vec::new();
        if self.prune_mb >= 550 {
            a.push(format!("-prune={}", self.prune_mb));
        }
        if (4..=16384).contains(&self.dbcache_mb) {
            a.push(format!("-dbcache={}", self.dbcache_mb));
        }
        if (-16..=16).contains(&self.par) && self.par != 0 {
            a.push(format!("-par={}", self.par));
        }
        a.push(format!("-listen={}", u8::from(self.listen)));
        a.push(format!("-upnp={}", u8::from(self.upnp)));
        a.push(format!("-natpmp={}", u8::from(self.natpmp)));
        if is_host_port(&self.proxy) {
            a.push(format!("-proxy={}", self.proxy.trim()));
        }
        if is_host_port(&self.onion) {
            a.push(format!("-onion={}", self.onion.trim()));
        }
        if (1..=1000).contains(&self.max_connections) {
            a.push(format!("-maxconnections={}", self.max_connections));
        }
        a.push(format!("-spendzeroconfchange={}", u8::from(self.spend_zero_conf_change)));
        a.push(format!("-walletrbf={}", u8::from(self.wallet_rbf)));
        let signer = self.signer.trim();
        if !signer.is_empty() && !signer.contains('"') && Path::new(signer).is_absolute() {
            a.push(format!("-signer={signer}"));
        }
        a
    }
}

/// "host:port" / "[v6]:port" with a sane host and port.
pub fn is_host_port(s: &str) -> bool {
    let s = s.trim();
    if s.is_empty() || s.len() > 260 || s.chars().any(|c| c.is_whitespace() || c == '"') {
        return false;
    }
    let (host, port) = match s.rsplit_once(':') {
        Some(x) => x,
        None => return false,
    };
    !host.is_empty() && port.parse::<u16>().map(|p| p > 0).unwrap_or(false)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct WindowOptions {
    pub minimize_to_tray: bool,
    pub minimize_on_close: bool,
    pub start_on_login: bool,
    pub start_minimized: bool,
    /// Last window size and place (physical pixels), restored if still on a screen.
    pub geometry: Option<WinGeom>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct WinGeom {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

impl Default for WindowOptions {
    fn default() -> Self {
        WindowOptions {
            minimize_to_tray: false,
            minimize_on_close: false,
            start_on_login: false,
            start_minimized: false,
            geometry: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct DisplayOptions {
    /// "BSTY" | "mBSTY" | "uBSTY" | "sat"
    pub unit: String,
    /// 1.0 / 1.12 / 1.25 / 1.4
    pub text_scale: f64,
    /// Qt "Mask values" (Ctrl+H)
    pub hide_balances: bool,
    /// Qt "Third-party transaction URLs": one per line, %s = txid
    pub tx_urls: String,
    pub animations: bool,
    pub sound_on_reward: bool,
    pub sound_on_share: bool,
    pub volume: f64,
    /// Price ticker in the title bar (contacts FreiExchange and Biconomy).
    pub show_ticker: bool,
    /// Sidebar shrunk to an icon rail.
    pub sidebar_collapsed: bool,
    /// Neon spark that travels around the window edge.
    pub border_spark: bool,
    /// Rocket intro when the app starts.
    pub intro: bool,
}

impl Default for DisplayOptions {
    fn default() -> Self {
        DisplayOptions {
            unit: "BSTY".into(),
            text_scale: 1.12,
            hide_balances: false,
            tx_urls: "https://bstyexplorer.globalboost.info/tx/%s\nhttps://xxplorer.globalboo.st/tx/%s".into(),
            animations: true,
            sound_on_reward: true,
            sound_on_share: false,
            volume: 0.7,
            show_ticker: true,
            sidebar_collapsed: false,
            border_spark: true,
            intro: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct WalletOptions {
    /// Qt "Enable coin control features"
    pub coin_control: bool,
    /// Qt "Enable PSBT controls"
    pub psbt_controls: bool,
    /// Lock the wallet again this many seconds after an unlock for sending.
    pub unlock_seconds: u32,
    /// Default confirmation target for fee estimation.
    pub conf_target: u32,
    /// Create a wallet automatically when the node has none at all.
    pub auto_create: bool,
    /// Name for that wallet (and the default in "Create wallet").
    pub default_name: String,
    /// When each wallet was last backed up from this app (wallet name → unix seconds),
    /// for the security checklist.
    pub backups: std::collections::BTreeMap<String, u64>,
}

impl Default for WalletOptions {
    fn default() -> Self {
        WalletOptions {
            coin_control: false,
            psbt_controls: false,
            unlock_seconds: 60,
            conf_target: 6,
            auto_create: true,
            default_name: "BSTY_Wallet".into(),
            backups: Default::default(),
        }
    }
}

/// A saved payment request (Qt: Receive → Requested payments history).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PaymentRequest {
    pub wallet: String,
    pub address: String,
    pub amount: String,
    pub label: String,
    pub message: String,
    pub created: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// "main" | "test" | "signet" | "regtest"
    pub chain: String,
    /// Empty = default (%APPDATA%\GlobalBoost …)
    pub datadir: String,
    /// Empty = bundled daemon, then an installed GlobalBoost Core.
    pub daemon_path: String,
    /// Start globalboostd automatically when the app opens (if not already running).
    pub auto_start_node: bool,
    /// Ask a node this app started to shut down when the app quits.
    pub stop_node_on_exit: bool,
    pub wallet: String,
    /// Kept for older settings files; mirrors display.animations.
    pub animations: bool,
    pub console_visible: bool,
    /// Debug window RPC console (off by default; it can run any node command).
    pub console_enabled: bool,
    pub first_run_done: bool,
    /// The first-run mining questions were answered.
    pub quick_setup_done: bool,
    /// "Mine BSTY automatically": start the miner whenever the app opens.
    pub auto_mine: bool,
    pub node: NodeOptions,
    pub window: WindowOptions,
    pub display: DisplayOptions,
    pub wallet_opts: WalletOptions,
    pub requests: Vec<PaymentRequest>,
    pub miner: MinerForm,
    pub progress: Progress,
    /// Mining schedule: weekly windows with their own thread counts.
    pub schedule: Schedule,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Schedule {
    pub enabled: bool,
    /// Threads outside every window (0 = miner stopped).
    pub outside: u32,
    pub windows: Vec<ScheduleWindow>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ScheduleWindow {
    pub id: String,
    pub name: String,
    /// 0 = Sunday … 6 = Saturday (days the window starts on)
    pub days: Vec<u8>,
    /// "HH:MM"; an end at or before the start runs past midnight
    pub start: String,
    pub end: String,
    pub threads: u32,
    pub enabled: bool,
}

impl Default for ScheduleWindow {
    fn default() -> Self {
        ScheduleWindow {
            id: String::new(),
            name: String::new(),
            days: vec![],
            start: "22:00".into(),
            end: "07:00".into(),
            threads: 1,
            enabled: true,
        }
    }
}

impl Schedule {
    /// Windows the scheduler can use (bad times are skipped).
    pub fn windows(&self) -> Vec<gbcore::schedule::Window> {
        use gbcore::schedule::{parse_hhmm, Window, DAY};
        self.windows
            .iter()
            .filter_map(|w| {
                let (start, end) = (parse_hhmm(&w.start)?, parse_hhmm(&w.end)?);
                // start == end would read as 24 hours: the editor never makes one, so skip it
                (start < DAY && start != end).then(|| Window {
                    id: w.id.clone(),
                    name: w.name.clone(),
                    days: w.days.iter().copied().filter(|d| *d < 7).collect(),
                    start,
                    end,
                    threads: w.threads,
                    enabled: w.enabled,
                })
            })
            .collect()
    }
}

/// Lifetime mining totals and unlocked achievements (id → unix time).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Progress {
    pub shares: u64,
    pub blocks: u64,
    pub mining_seconds: u64,
    /// Total hashes computed (hashrate × time), an f64 because it grows fast.
    pub hashes: f64,
    pub achievements: BTreeMap<String, u64>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            chain: "main".into(),
            datadir: String::new(),
            daemon_path: String::new(),
            auto_start_node: true,
            stop_node_on_exit: true,
            wallet: String::new(),
            animations: true,
            console_visible: false,
            console_enabled: false,
            first_run_done: false,
            quick_setup_done: false,
            auto_mine: false,
            node: NodeOptions::default(),
            window: WindowOptions::default(),
            display: DisplayOptions::default(),
            wallet_opts: WalletOptions::default(),
            requests: Vec::new(),
            progress: Progress::default(),
            schedule: Schedule::default(),
            miner: MinerForm::default(),
        }
    }
}

impl Settings {
    /// Load settings. A file that exists but can't be parsed is kept aside as
    /// `settings.json.bad` (never silently overwritten) and defaults are used.
    pub fn load(path: &Path) -> Settings {
        let Ok(text) = std::fs::read_to_string(path) else { return Settings::default() };
        match serde_json::from_str(&text) {
            Ok(s) => s,
            Err(_) => {
                let _ = std::fs::rename(path, path.with_extension("json.bad"));
                Settings::default()
            }
        }
    }

    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let mut copy = self.clone();
        // Solo mode credentials are never stored (they come from the cookie).
        if copy.miner.preset == "solo" {
            copy.miner.login.clear();
            copy.miner.password.clear();
        }
        copy.requests.truncate(500);
        // Write a unique temp file, flush it to disk, then swap it in, so a crash or
        // power cut leaves either the old or the new file, never a half-written one.
        use std::io::Write;
        static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let tmp: PathBuf = path.with_extension(format!("json.{}.{n}.tmp", std::process::id()));
        {
            let mut f = std::fs::File::create(&tmp)?;
            f.write_all(&serde_json::to_vec_pretty(&copy)?)?;
            f.sync_all()?;
        }
        std::fs::rename(&tmp, path).inspect_err(|_| {
            let _ = std::fs::remove_file(&tmp);
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn node_args() {
        let o = NodeOptions { prune_mb: 1000, proxy: "127.0.0.1:9050".into(), par: -2, ..Default::default() };
        let a = o.to_args();
        assert!(a.contains(&"-prune=1000".to_string()));
        assert!(a.contains(&"-proxy=127.0.0.1:9050".to_string()));
        assert!(a.contains(&"-par=-2".to_string()));
        let bad =
            NodeOptions { prune_mb: 100, proxy: "x y:1".into(), signer: "relative.exe".into(), ..Default::default() };
        let b = bad.to_args();
        assert!(!b.iter().any(|s| s.starts_with("-prune") || s.starts_with("-proxy") || s.starts_with("-signer")));
        assert!(Settings::default().display.tx_urls.contains("%s"));
    }
}
