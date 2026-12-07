//! GlobalBoost node locations and JSON-RPC plumbing (no networking here; the
//! Tauri layer does HTTP). Values from GlobalBoost-Y 25.x:
//! datadir `%APPDATA%\GlobalBoost` / `~/Library/Application Support/GlobalBoost` / `~/.globalboost`,
//! RPC ports main 8225 · testnet3 18225 · signet 38225 · regtest 18443, cookie file `.cookie`.

use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Chain {
    Main,
    Test,
    Signet,
    Regtest,
}

impl Chain {
    pub fn parse(s: &str) -> Option<Chain> {
        Some(match s {
            "main" => Chain::Main,
            "test" | "testnet" => Chain::Test,
            "signet" => Chain::Signet,
            "regtest" => Chain::Regtest,
            _ => return None,
        })
    }
    pub fn rpc_port(self) -> u16 {
        match self {
            Chain::Main => 8225,
            Chain::Test => 18225,
            Chain::Signet => 38225,
            Chain::Regtest => 18443,
        }
    }
    /// Subdirectory of the datadir holding the cookie and wallets.
    pub fn subdir(self) -> Option<&'static str> {
        match self {
            Chain::Main => None,
            Chain::Test => Some("testnet3"),
            Chain::Signet => Some("signet"),
            Chain::Regtest => Some("regtest"),
        }
    }
    /// Command-line flag for globalboostd.
    pub fn flag(self) -> Option<&'static str> {
        match self {
            Chain::Main => None,
            Chain::Test => Some("-testnet"),
            Chain::Signet => Some("-signet"),
            Chain::Regtest => Some("-regtest"),
        }
    }
}

/// Default datadir for `os` ("windows" | "macos" | other) given env lookups.
pub fn default_datadir(os: &str, env: &dyn Fn(&str) -> Option<String>) -> Option<PathBuf> {
    match os {
        "windows" => env("APPDATA").map(|a| Path::new(&a).join("GlobalBoost")),
        "macos" => env("HOME").map(|h| Path::new(&h).join("Library/Application Support/GlobalBoost")),
        _ => env("HOME").map(|h| Path::new(&h).join(".globalboost")),
    }
}

pub fn cookie_path(datadir: &Path, chain: Chain) -> PathBuf {
    match chain.subdir() {
        Some(s) => datadir.join(s).join(".cookie"),
        None => datadir.join(".cookie"),
    }
}

/// `__cookie__:<hex>` → (user, password).
pub fn parse_cookie(contents: &str) -> Option<(String, String)> {
    let line = contents.lines().next()?.trim();
    let (u, p) = line.split_once(':')?;
    if u.is_empty() || p.is_empty() {
        return None;
    }
    Some((u.to_string(), p.to_string()))
}

pub fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

pub fn basic_auth(user: &str, pass: &str) -> String {
    format!("Basic {}", base64(format!("{user}:{pass}").as_bytes()))
}

/// `/wallet/<name>` endpoint path, percent-encoding everything outside unreserved.
pub fn wallet_path(name: &str) -> String {
    let mut s = String::from("/wallet/");
    for b in name.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            s.push(b as char);
        } else {
            s.push_str(&format!("%{b:02X}"));
        }
    }
    s
}

/// RPC methods the UI may call. Everything else is rejected before it reaches the node
/// (no `dumpprivkey`, `stop`, `importdescriptors`, … from the WebView).
pub const ALLOWED_METHODS: &[&str] = &[
    "getblockchaininfo",
    "getnetworkinfo",
    "getmininginfo",
    "getpeerinfo",
    "getconnectioncount",
    "getmempoolinfo",
    "uptime",
    "listwallets",
    "listwalletdir",
    "loadwallet",
    "createwallet",
    "getwalletinfo",
    "getbalances",
    "getnewaddress",
    "getaddressinfo",
    "validateaddress",
    "listtransactions",
    "gettransaction",
    "listreceivedbyaddress",
    "listlabels",
    "getaddressesbylabel",
    "setlabel",
    "estimatesmartfee",
    "sendtoaddress",
    "walletpassphrase",
    "walletlock",
    "encryptwallet",
    "backupwallet",
    "abandontransaction",
];

/// Methods that must go to the wallet endpoint.
pub fn is_wallet_method(m: &str) -> bool {
    matches!(
        m,
        "getwalletinfo"
            | "getbalances"
            | "getnewaddress"
            | "getaddressinfo"
            | "listtransactions"
            | "gettransaction"
            | "listreceivedbyaddress"
            | "listlabels"
            | "getaddressesbylabel"
            | "setlabel"
            | "sendtoaddress"
            | "walletpassphrase"
            | "walletlock"
            | "encryptwallet"
            | "backupwallet"
            | "abandontransaction"
    )
}

/// Methods whose params must never be logged.
pub fn is_sensitive(m: &str) -> bool {
    matches!(m, "walletpassphrase" | "encryptwallet")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn plumbing() {
        let env = |k: &str| match k {
            "APPDATA" => Some(r"C:\Users\Eric\AppData\Roaming".to_string()),
            "HOME" => Some("/home/eric".to_string()),
            _ => None,
        };
        assert_eq!(
            default_datadir("windows", &env).unwrap(),
            Path::new(r"C:\Users\Eric\AppData\Roaming").join("GlobalBoost")
        );
        assert_eq!(default_datadir("linux", &env).unwrap(), Path::new("/home/eric/.globalboost"));
        assert_eq!(cookie_path(Path::new("/d"), Chain::Main), Path::new("/d/.cookie"));
        assert_eq!(cookie_path(Path::new("/d"), Chain::Test), Path::new("/d/testnet3/.cookie"));
        assert_eq!(Chain::Main.rpc_port(), 8225);
        assert_eq!(parse_cookie("__cookie__:abc123\n"), Some(("__cookie__".into(), "abc123".into())));
        assert_eq!(parse_cookie("garbage"), None);
        assert_eq!(base64(b"Man"), "TWFu");
        assert_eq!(base64(b"Ma"), "TWE=");
        assert_eq!(base64(b"M"), "TQ==");
        assert_eq!(basic_auth("Aladdin", "open sesame"), "Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==");
        assert_eq!(wallet_path("my wallet/1"), "/wallet/my%20wallet%2F1");
        assert!(ALLOWED_METHODS.contains(&"sendtoaddress") && !ALLOWED_METHODS.contains(&"dumpprivkey"));
        assert!(is_wallet_method("getbalances") && !is_wallet_method("getblockchaininfo"));
    }
}
