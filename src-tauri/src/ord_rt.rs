//! Inscriptions: runs the bundled `bsty-ord` (BSTY Ordinals) wallet against this
//! app's node. bsty-ord keeps its keys in a separate node wallet called
//! "inscriptions", so inscriptions never sit next to everyday coins. It reads
//! which outputs hold inscriptions from the public indexer at
//! ord-api.globalboo.st (bsty-ord's built-in default on mainnet).
//!
//! The node login is passed in environment variables, never on the command line.

use crate::node_rt::NodeEndpoint;
use crate::winproc;
use gbcore::rpc::Chain;
use serde_json::Value;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;

/// Node wallet that holds inscriptions and the BSTY that pays for them.
pub const WALLET: &str = "inscriptions";
/// Largest file one standard reveal transaction can carry.
pub const MAX_BYTES: u64 = 389_000;
/// Sats that travel with each inscription (bsty-ord's default postage).
pub const POSTAGE_SATS: u64 = 10_000;

/// File extensions bsty-ord can inscribe (its media table).
pub const EXTENSIONS: &[&str] = &[
    "apng", "asc", "avif", "bin", "binpb", "cbor", "css", "flac", "gif", "glb", "gltf", "html", "jpeg", "jpg", "js",
    "json", "jxl", "md", "mjs", "mp3", "mp4", "opus", "otf", "pdf", "png", "py", "stl", "svg", "torrent", "ttf", "txt",
    "wav", "webm", "webp", "woff", "woff2", "yaml", "yml",
];

/// One bsty-ord command at a time (a balance poll must not race an inscribe).
static RUN: Mutex<()> = Mutex::new(());

pub fn locate(resource_dir: Option<&Path>) -> Option<PathBuf> {
    let name = format!("bsty-ord{}", winproc::EXE);
    let mut c: Vec<PathBuf> = Vec::new();
    if let Some(r) = resource_dir {
        c.push(r.join("daemon").join(&name));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            c.push(d.join(&name)); // Linux/macOS sidecar
            c.push(d.join("daemon").join(&name));
        }
    }
    c.into_iter().find(|p| p.is_file())
}

pub fn media_type(ext: &str) -> Option<&'static str> {
    Some(match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "apng" => "image/apng",
        "svg" => "image/svg+xml",
        "jxl" => "image/jxl",
        "txt" => "text/plain",
        "md" => "text/markdown",
        "html" => "text/html",
        "css" => "text/css",
        "js" | "mjs" => "text/javascript",
        "json" => "application/json",
        "yaml" | "yml" => "application/yaml",
        "pdf" => "application/pdf",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        "opus" => "audio/ogg",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        "stl" => "model/stl",
        e if EXTENSIONS.contains(&e) => "application/octet-stream",
        _ => return None,
    })
}

pub struct Ord {
    pub bin: PathBuf,
    pub data_dir: PathBuf,
    pub ep: NodeEndpoint,
}

impl Ord {
    fn command(&self) -> Result<Command, String> {
        let (user, pass) = self.ep.credentials().map_err(|e| e.to_ui())?;
        let mut cmd = Command::new(&self.bin);
        match self.ep.chain {
            Chain::Main => {}
            Chain::Regtest => {
                cmd.arg("--regtest");
            }
            Chain::Test => {
                cmd.args(["--chain", "testnet"]);
            }
            Chain::Signet => {
                cmd.args(["--chain", "signet"]);
            }
        }
        std::fs::create_dir_all(&self.data_dir).map_err(|e| format!("Cannot create {}: {e}", self.data_dir.display()))?;
        cmd.arg("--data-dir")
            .arg(&self.data_dir)
            .arg("--bitcoin-rpc-url")
            .arg(format!("http://127.0.0.1:{}", self.ep.chain.rpc_port()))
            .env("ORD_BITCOIN_RPC_USERNAME", user)
            .env("ORD_BITCOIN_RPC_PASSWORD", pass)
            .env_remove("ORD_SERVER_URL")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        winproc::hide_window(&mut cmd, false);
        Ok(cmd)
    }

    /// `bsty-ord wallet --name inscriptions <args…>`, parsed as JSON.
    pub fn wallet(&self, args: &[&str], stdin: Option<&str>) -> Result<Value, String> {
        let _one = RUN.lock().unwrap_or_else(|e| e.into_inner());
        let mut cmd = self.command()?;
        cmd.args(["wallet", "--name", WALLET]).args(args);
        cmd.stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() });
        let mut child = cmd.spawn().map_err(|e| format!("Could not start bsty-ord: {e}"))?;
        if let (Some(text), Some(mut w)) = (stdin, child.stdin.take()) {
            let _ = w.write_all(text.as_bytes());
        }
        let out = child.wait_with_output().map_err(|e| format!("bsty-ord failed: {e}"))?;
        let stdout = String::from_utf8_lossy(&out.stdout);
        if !out.status.success() {
            return Err(friendly(&String::from_utf8_lossy(&out.stderr)));
        }
        if stdout.trim().is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_str(stdout.trim()).map_err(|e| format!("Unexpected answer from bsty-ord: {e}"))
    }
}

/// Turn bsty-ord's error text into something a person can act on. Codes the
/// UI reacts to start with an upper-case word and a colon.
pub fn friendly(stderr: &str) -> String {
    let s = stderr.trim();
    let low = s.to_lowercase();
    if low.contains("not in ord server") || low.contains("output in wallet but not") {
        "PENDING: A payment to the inscriptions wallet is still waiting for its first confirmation (about 10 minutes)."
            .into()
    } else if low.contains("does not exist") || low.contains("requested wallet does not exist") {
        "NOWALLET: The inscriptions wallet hasn't been created yet.".into()
    } else if low.contains("already exists") {
        "EXISTS: An inscriptions wallet already exists on this node.".into()
    } else if low.contains("did not return a block count") || low.contains("failed to retrieve block count") {
        let detail = s.lines().find(|l| l.contains("HTTP")).map(|l| l.trim().trim_start_matches("error: ").to_string());
        format!(
            "SERVER: The inscriptions server (ord-api.globalboo.st) didn't answer as expected, so the wallet can't check which coins hold inscriptions. Try again in a few minutes.{}",
            detail.map(|d| format!(" Details: {d}")).unwrap_or_default()
        )
    } else if low.contains("error sending request") || low.contains("connection refused") || low.contains("dns error")
    {
        "OFFLINE: Can't reach the inscriptions server (ord-api.globalboo.st). Check your internet connection and try again."
            .into()
    } else if low.contains("insufficient") || low.contains("not enough cardinal utxos") || low.contains("wallet contains no cardinal") {
        "FUNDS: The inscriptions wallet doesn't have enough BSTY for this. Add more in step 2.".into()
    } else if low.contains("min relay fee not met") || low.contains("mempool min fee") {
        "FEE: The node rejected the fee as too low. Choose a higher fee and try again.".into()
    } else if low.contains("or newer required") {
        format!("NODE: {}", s.trim_start_matches("error: "))
    } else {
        // first line is the summary; keep a short tail of detail
        let mut lines = s.lines().filter(|l| !l.trim().is_empty());
        let head = lines.next().unwrap_or("bsty-ord failed").trim_start_matches("error: ").to_string();
        let more: Vec<&str> = lines.filter(|l| !l.trim().eq_ignore_ascii_case("because:")).take(3).collect();
        if more.is_empty() {
            head
        } else {
            format!("{head} ({})", more.join(" ").replace("- ", "").trim())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn friendly_errors() {
        assert!(friendly("error: output in wallet but not in ord server: abc:0").starts_with("PENDING:"));
        assert!(friendly("error: JSON-RPC error: RPC error response: RpcError { code: -18, message: \"Requested wallet does not exist or is not loaded\" }").starts_with("NOWALLET:"));
        assert!(friendly("error: wallet contains no cardinal utxos").starts_with("FUNDS:"));
        assert_eq!(friendly("error: something odd\n\nbecause:\n- detail here"), "something odd (detail here)");
        assert!(friendly("thread 'main' panicked at src\\wallet\\wallet_constructor.rs:103:79: wallet failed to retrieve block count from server").starts_with("SERVER:"));
        assert!(friendly("error: the inscriptions server at https://ord-api.globalboo.st/ did not return a block count (HTTP 403 Forbidden: <!DOCTYPE html>)").contains("HTTP 403"));
    }

    #[test]
    fn media() {
        assert_eq!(media_type("png"), Some("image/png"));
        assert_eq!(media_type("exe"), None);
        assert!(EXTENSIONS.iter().all(|e| media_type(e).is_some()));
    }
}

// ---------------------------------------------------------------------------
// Inscription details and thumbnails for the Inscriptions page. Details come from
// the indexer's JSON API; content comes from the public site, which hides anything
// its moderators have hidden. Content is returned as data, never loaded by the page
// from the network, so the app's content-security policy stays strict.

pub const API_URL: &str = "https://ord-api.globalboo.st";
pub const SITE_URL: &str = "https://ordinals.globalboo.st";
const THUMB_MAX: u64 = 400_000;
const TEXT_PREVIEW: usize = 600;

static CACHE: Mutex<Option<std::collections::HashMap<String, Value>>> = Mutex::new(None);

pub fn valid_id(id: &str) -> bool {
    id.is_ascii()
        && id.len() > 65
        && id.len() < 80
        && id.as_bytes()[64] == b'i'
        && id[..64].bytes().all(|b| b.is_ascii_hexdigit())
        && id[65..].bytes().all(|b| b.is_ascii_digit())
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(std::time::Duration::from_secs(8))
        .timeout(std::time::Duration::from_secs(25))
        .user_agent(concat!("GlobalBoost-Wallet/", env!("CARGO_PKG_VERSION")))
        .build()
}

fn cached(key: &str) -> Option<Value> {
    CACHE.lock().ok()?.as_ref()?.get(key).cloned()
}

fn remember(key: String, v: &Value) {
    if let Ok(mut c) = CACHE.lock() {
        let map = c.get_or_insert_with(Default::default);
        if map.len() > 400 {
            map.clear();
        }
        map.insert(key, v.clone());
    }
}

/// Number, type, size, height and time of one inscription.
pub fn details(id: &str) -> Result<Value, String> {
    let key = format!("d:{id}");
    if let Some(v) = cached(&key) {
        return Ok(v);
    }
    let r = agent()
        .get(&format!("{API_URL}/inscription/{id}"))
        .set("Accept", "application/json")
        .call()
        .map_err(|e| format!("Couldn't load inscription details: {e}"))?;
    let j: Value = r.into_json().map_err(|e| e.to_string())?;
    let v = serde_json::json!({
        "id": id,
        "number": j.get("number"),
        "contentType": j.get("content_type"),
        "contentLength": j.get("content_length"),
        "height": j.get("height"),
        "timestamp": j.get("timestamp"),
        "address": j.get("address"),
        "value": j.get("value"),
    });
    remember(key, &v);
    Ok(v)
}

/// A preview: an image as a data: URL, or the start of a text, or just the type.
pub fn thumb(id: &str) -> Result<Value, String> {
    let key = format!("t:{id}");
    if let Some(v) = cached(&key) {
        return Ok(v);
    }
    let r = match agent().get(&format!("{SITE_URL}/content/{id}")).call() {
        Ok(r) => r,
        Err(ureq::Error::Status(404 | 410 | 451, _)) => {
            let v = serde_json::json!({ "kind": "hidden" });
            remember(key, &v);
            return Ok(v);
        }
        Err(e) => return Err(format!("Couldn't load the preview: {e}")),
    };
    let ctype = r.content_type().to_ascii_lowercase();
    let mut bytes = Vec::new();
    use std::io::Read;
    r.into_reader().take(THUMB_MAX + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    let too_big = bytes.len() as u64 > THUMB_MAX;
    let v = if ctype.starts_with("image/") && !too_big {
        serde_json::json!({ "kind": "image", "src": format!("data:{ctype};base64,{}", gbcore::rpc::base64(&bytes)) })
    } else if ctype.starts_with("text/") || ctype.contains("json") || ctype.contains("yaml") || ctype.contains("javascript") {
        let text = String::from_utf8_lossy(&bytes[..bytes.len().min(TEXT_PREVIEW * 4)]);
        let snippet: String = text.chars().take(TEXT_PREVIEW).collect();
        serde_json::json!({ "kind": "text", "text": snippet, "type": ctype })
    } else {
        serde_json::json!({ "kind": "other", "type": ctype })
    };
    remember(key, &v);
    Ok(v)
}
