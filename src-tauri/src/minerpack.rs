//! Installs the optional miner package (official cpuminer-opt) into the app's
//! local data folder, from the official download or from a zip the user picked.
//! Rules (what's official, which files) live in `gbcore::minerpack`.

use gbcore::minerpack as mp;
use serde::Serialize;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

/// `<local app data>/miner` once the app has started.
static DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn init(dir: PathBuf) {
    let _ = DIR.set(dir);
}

pub fn dir() -> Option<&'static Path> {
    DIR.get().map(PathBuf::as_path)
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub installed: bool,
    pub version: Option<String>,
    pub dir: Option<String>,
    /// Files we expect but can't find (e.g. removed by antivirus).
    pub missing: Vec<String>,
    /// The official package is a Windows build; elsewhere the user picks their own cpuminer.
    pub supported: bool,
    pub official_version: &'static str,
    pub download_url: &'static str,
    pub sha256: &'static str,
}

fn installed_names(d: &Path) -> Vec<String> {
    std::fs::read_dir(d)
        .map(|rd| rd.flatten().filter_map(|e| e.file_name().into_string().ok()).collect())
        .unwrap_or_default()
}

pub fn status() -> Status {
    let d = dir();
    let names = d.map(installed_names).unwrap_or_default();
    let has_any_miner = names.iter().any(|n| n.to_ascii_lowercase().starts_with("cpuminer-"));
    let version = d.and_then(|d| std::fs::read_to_string(d.join("pack.txt")).ok()).map(|s| s.trim().to_string());
    let missing: Vec<String> =
        if version.is_some() { mp::missing(&names).into_iter().map(str::to_string).collect() } else { vec![] };
    Status {
        installed: has_any_miner && missing.is_empty(),
        version,
        dir: d.map(|d| d.display().to_string()),
        missing,
        supported: cfg!(windows),
        official_version: mp::VERSION,
        download_url: mp::URL,
        sha256: mp::SHA256,
    }
}

pub const UNSUPPORTED: &str = "The official cpuminer-opt package is a Windows build. On Linux and macOS, install cpuminer-opt yourself (your package manager, or build it from github.com/JayDDee/cpuminer-opt) and choose it under Miner build → Browse….";

/// Download the official archive, reporting (bytes so far, total if known).
pub fn download(progress: impl Fn(u64, Option<u64>)) -> Result<Vec<u8>, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(60))
        .redirects(5)
        .user_agent(concat!("GlobalBoost-Desktop/", env!("CARGO_PKG_VERSION")))
        .build();
    let resp = agent.get(mp::URL).call().map_err(|e| format!("Couldn't download the miner package: {e}"))?;
    let total = resp.header("Content-Length").and_then(|v| v.parse::<u64>().ok());
    let mut r = resp.into_reader().take(mp::MAX_BYTES as u64 + 1);
    let mut buf = Vec::with_capacity(total.unwrap_or(16 << 20) as usize);
    let mut chunk = [0u8; 64 * 1024];
    let mut last = std::time::Instant::now();
    loop {
        let n = r.read(&mut chunk).map_err(|e| format!("The download was interrupted: {e}"))?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        if last.elapsed() > Duration::from_millis(150) {
            progress(buf.len() as u64, total);
            last = std::time::Instant::now();
        }
    }
    progress(buf.len() as u64, total);
    Ok(buf)
}

/// Verify and unpack `bytes` into the miner folder (replacing an older install).
pub fn install(bytes: &[u8]) -> Result<Status, String> {
    if !cfg!(windows) {
        return Err(UNSUPPORTED.into());
    }
    mp::verify(bytes)?;
    let d = dir().ok_or("The app's data folder isn't available.")?;
    let parent = d.parent().ok_or("Bad miner folder.")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let stage = parent.join("miner.new");
    let _ = std::fs::remove_dir_all(&stage);
    std::fs::create_dir_all(&stage).map_err(|e| e.to_string())?;

    let mut zip =
        zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| format!("The package can't be opened: {e}"))?;
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(|e| e.to_string())?;
        if !f.is_file() {
            continue;
        }
        let Some(name) = mp::wanted_file(f.name()) else { continue };
        let mut out = std::fs::File::create(stage.join(&name)).map_err(|e| format!("Couldn't write {name}: {e}"))?;
        std::io::copy(&mut f, &mut out).map_err(|e| format!("Couldn't write {name}: {e}"))?;
        out.flush().map_err(|e| e.to_string())?;
    }
    std::fs::write(stage.join("pack.txt"), format!("{}\n", mp::VERSION)).map_err(|e| e.to_string())?;
    let miss = mp::missing(&installed_names(&stage));
    if !miss.is_empty() {
        let _ = std::fs::remove_dir_all(&stage);
        return Err(format!("The package is incomplete (missing {}).", miss.join(", ")));
    }
    // Swap in the new folder.
    let _ = std::fs::remove_dir_all(d);
    std::fs::rename(&stage, d).map_err(|e| format!("Couldn't finish installing the miner: {e}"))?;

    // Antivirus tools usually act within a second or two of the files appearing.
    std::thread::sleep(Duration::from_millis(2500));
    let st = status();
    if !st.installed {
        return Err(format!(
            "QUARANTINED:Your antivirus removed part of the miner ({}). See the note below to allow it.",
            if st.missing.is_empty() { "the miner programs".to_string() } else { st.missing.join(", ") }
        ));
    }
    crate::applog::log(format!("miner package installed: {} in {}", mp::VERSION, d.display()));
    Ok(st)
}

pub fn remove() -> Result<Status, String> {
    if let Some(d) = dir() {
        if d.exists() {
            std::fs::remove_dir_all(d).map_err(|e| format!("Couldn't remove the miner: {e}. Stop mining first."))?;
        }
    }
    Ok(status())
}
