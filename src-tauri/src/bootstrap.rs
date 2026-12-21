//! Unpacks the bundled blockchain bootstrap (resources/bootstrap/) into a fresh
//! mainnet data directory before the node's first start, so it only has to sync
//! the blocks made after the snapshot. Rules live in `gbcore::bootstrap`.

use gbcore::bootstrap as gb;
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// bootstrap.json, written by scripts/make-bootstrap.sh
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Manifest {
    pub chain: String,
    pub height: u64,
    pub hash: String,
    /// tip block time (unix seconds)
    pub time: u64,
    /// when the snapshot was made (ISO 8601)
    pub built: String,
    pub file: String,
    pub size: u64,
    pub sha256: String,
}

/// Progress of an unpack in progress, for node_status.
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub stage: &'static str, // "verify" | "unpack"
    pub done: u64,
    pub total: u64,
    pub height: u64,
}

pub static ACTIVE: Mutex<Option<Progress>> = Mutex::new(None);

pub fn progress() -> Option<Progress> {
    ACTIVE.lock().unwrap().clone()
}

fn set(p: Option<Progress>) {
    *ACTIVE.lock().unwrap() = p;
}

/// The bundled snapshot, if this build carries one.
pub fn bundled(resource_dir: Option<&Path>) -> Option<(PathBuf, Manifest)> {
    let dir = resource_dir?.join("bootstrap");
    let m: Manifest = serde_json::from_str(&std::fs::read_to_string(dir.join("bootstrap.json")).ok()?).ok()?;
    let zip = dir.join(if m.file.is_empty() { "GlobalBoost-bootstrap.zip" } else { m.file.as_str() });
    (zip.is_file() && m.chain == "main" && !m.sha256.is_empty()).then_some((zip, m))
}

/// Unpack the snapshot into `datadir` when it has no chain yet. Returns Ok(true)
/// when it unpacked, Ok(false) when it wasn't needed. Never touches wallets.
pub fn prepare(resource_dir: Option<&Path>, datadir: &Path) -> Result<bool, String> {
    let Some((zip, m)) = bundled(resource_dir) else { return Ok(false) };
    // one unpack at a time; a second caller waits, then finds the folder filled
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    if !gb::is_fresh(|rel| datadir.join(rel).exists()) {
        return Ok(false);
    }
    crate::applog::log(format!(
        "bootstrap: unpacking block {} snapshot ({} MB) into {}",
        m.height,
        m.size / 1_000_000,
        datadir.display()
    ));
    let r = unpack(&zip, &m, datadir);
    set(None);
    match &r {
        Ok(()) => crate::applog::log("bootstrap: done; the node syncs the rest".to_string()),
        Err(e) => crate::applog::log(format!("bootstrap: skipped ({e}); the node syncs from the start")),
    }
    r.map(|()| true)
}

fn unpack(zip_path: &Path, m: &Manifest, datadir: &Path) -> Result<(), String> {
    // 1. fingerprint check (streamed: the archive is large)
    let total = std::fs::metadata(zip_path).map_err(|e| e.to_string())?.len();
    set(Some(Progress { stage: "verify", done: 0, total, height: m.height }));
    let mut f = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut h = gbcore::sha256::Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    let mut done = 0u64;
    loop {
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
        done += n as u64;
        set(Some(Progress { stage: "verify", done, total, height: m.height }));
    }
    let got = gbcore::minerpack::hex(&h.finish());
    if !got.eq_ignore_ascii_case(m.sha256.trim()) {
        return Err(format!("snapshot fingerprint mismatch ({got})"));
    }

    // 2. unpack into a temporary folder, then move into place
    let tmp = datadir.join(".bootstrap-tmp");
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let file = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut z = zip::ZipArchive::new(std::io::BufReader::new(file)).map_err(|e| e.to_string())?;
    let unpacked_total: u64 = (0..z.len()).filter_map(|i| z.by_index_raw(i).ok().map(|e| e.size())).sum();
    let mut done = 0u64;
    set(Some(Progress { stage: "unpack", done, total: unpacked_total, height: m.height }));
    for i in 0..z.len() {
        let mut e = z.by_index(i).map_err(|e| e.to_string())?;
        if !e.is_file() {
            continue;
        }
        let Some(parts) = gb::entry_path(e.name()) else { continue };
        let mut dst = tmp.clone();
        for p in &parts {
            dst.push(p);
        }
        if let Some(parent) = dst.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out = std::fs::File::create(&dst).map_err(|e| format!("{}: {e}", dst.display()))?;
        loop {
            let n = e.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            out.write_all(&buf[..n]).map_err(|e| format!("{}: {e}", dst.display()))?;
            done += n as u64;
            set(Some(Progress { stage: "unpack", done, total: unpacked_total, height: m.height }));
        }
    }
    // still fresh? (nothing else may have started a node meanwhile)
    if !gb::is_fresh(|rel| datadir.join(rel).exists()) {
        let _ = std::fs::remove_dir_all(&tmp);
        return Err("the data folder got a chain meanwhile".into());
    }
    for d in gb::ALLOWED_DIRS {
        let from = tmp.join(d);
        if from.exists() {
            let to = datadir.join(d);
            // an empty blocks/ folder (no index) may exist from an earlier attempt
            if to.exists() {
                let _ = std::fs::remove_dir_all(&to);
            }
            std::fs::rename(&from, &to).map_err(|e| format!("moving {d}: {e}"))?;
        }
    }
    let _ = std::fs::remove_dir_all(&tmp);
    Ok(())
}
