//! Small diagnostic log: `<app log dir>/app.log` (Windows:
//! %LOCALAPPDATA%\st.globalboo.desktop\logs\app.log). Records start-up, node
//! reachability changes, wallet auto-load decisions, slow calls and UI errors,
//! so a "Not responding" or "no wallet" report can be traced. No secrets:
//! never passphrases, cookies, keys or addresses' private data.

use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

static LOG: Mutex<Option<PathBuf>> = Mutex::new(None);
const MAX_BYTES: u64 = 1_000_000;

pub fn init(dir: PathBuf) {
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("app.log");
    // keep one previous file when it grows large
    if std::fs::metadata(&path).map(|m| m.len() > MAX_BYTES).unwrap_or(false) {
        let _ = std::fs::rename(&path, dir.join("app.old.log"));
    }
    *LOG.lock().unwrap() = Some(path);
}

pub fn path() -> Option<PathBuf> {
    LOG.lock().unwrap().clone()
}

fn stamp() -> String {
    let s = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let (days, rem) = (s / 86_400, s % 86_400);
    // civil date from days since 1970-01-01 (UTC)
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

pub fn log(msg: impl AsRef<str>) {
    let Some(path) = path() else { return };
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{} {}", stamp(), msg.as_ref().replace(['\r', '\n'], " "));
    }
}

/// Last `n` lines, for "Copy diagnostics".
pub fn tail(n: usize) -> String {
    let Some(path) = path() else { return String::new() };
    let text = std::fs::read_to_string(path).unwrap_or_default();
    let lines: Vec<&str> = text.lines().collect();
    lines[lines.len().saturating_sub(n)..].join("\n")
}

#[cfg(test)]
mod tests {
    #[test]
    fn stamp_format() {
        let s = super::stamp();
        assert_eq!(s.len(), 20);
        assert!(s.starts_with("20") && s.ends_with('Z'));
    }
}
