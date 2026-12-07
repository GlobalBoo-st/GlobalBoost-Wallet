//! Persisted UI/app settings (JSON in the app config dir). Never holds secrets:
//! the node's RPC credentials come from its cookie file at use time, and the
//! wallet passphrase is never stored.

use serde::{Deserialize, Serialize};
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
    pub animations: bool,
    pub console_visible: bool,
    pub miner: MinerForm,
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
            miner: MinerForm::default(),
        }
    }
}

impl Settings {
    pub fn load(path: &Path) -> Settings {
        std::fs::read_to_string(path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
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
        let tmp: PathBuf = path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(&copy)?)?;
        std::fs::rename(tmp, path)
    }
}
