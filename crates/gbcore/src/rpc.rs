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
/// (no `dumpprivkey`, `stop`, `importdescriptors`, … from the WebView). The optional
/// Debug console is separate (`console_*` below) and off by default.
pub const ALLOWED_METHODS: &[&str] = &[
    // node / network (Debug window: Information, Peers, Network traffic)
    "getblockchaininfo",
    "getnetworkinfo",
    "getmininginfo",
    "getpeerinfo",
    "getconnectioncount",
    "getmempoolinfo",
    "uptime",
    "getnettotals",
    "listbanned",
    "setban",
    "clearbanned",
    "disconnectnode",
    "setnetworkactive",
    "getblockcount",
    "getbestblockhash",
    // read-only block headers for the live chain feed on the mining page
    "getblockhash",
    "getblockheader",
    "getindexinfo",
    "estimatesmartfee",
    // wallets (File menu: open / close / create / restore is a separate command with a file picker)
    "listwallets",
    "listwalletdir",
    "loadwallet",
    "unloadwallet",
    "createwallet",
    "getwalletinfo",
    "getbalances",
    "rescanblockchain",
    "abortrescan",
    "keypoolrefill",
    // addresses / address book
    "getnewaddress",
    "getrawchangeaddress",
    "getaddressinfo",
    "validateaddress",
    "listlabels",
    "getaddressesbylabel",
    "setlabel",
    "listreceivedbyaddress",
    "listaddressgroupings",
    // history
    "listtransactions",
    "gettransaction",
    "listsinceblock",
    "decoderawtransaction",
    // sending (Send dialog incl. coin control, RBF, PSBT)
    "listunspent",
    "lockunspent",
    "listlockunspent",
    "send",
    "sendtoaddress",
    "bumpfee",
    "psbtbumpfee",
    "abandontransaction",
    "walletcreatefundedpsbt",
    "walletprocesspsbt",
    "finalizepsbt",
    "analyzepsbt",
    "decodepsbt",
    "combinepsbt",
    "sendrawtransaction",
    // security (Settings menu: encrypt, change passphrase, lock)
    "walletpassphrase",
    "walletlock",
    "encryptwallet",
    "walletpassphrasechange",
    // Sign / verify message
    "signmessage",
    "verifymessage",
];

/// Methods that must go to the wallet endpoint.
/// Wallet names this app creates or renames to: 1–64 characters of letters,
/// digits, space, `_`, `-` and `.`, not starting with a dot or space. Keeps
/// names safe as folder names on every OS.
pub fn valid_wallet_name(name: &str) -> bool {
    let n = name.chars().count();
    (1..=64).contains(&n)
        && !name.starts_with('.')
        && !name.starts_with(' ')
        && !name.ends_with(' ')
        && !name.ends_with('.')
        && !name.contains("..")
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '_' | '-' | '.'))
        && !is_reserved_windows_name(name)
}

/// HMAC-SHA256 (RFC 2104).
pub fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut k = [0u8; 64];
    if key.len() > 64 {
        k[..32].copy_from_slice(&crate::sha256::sha256(key));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let mut inner: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    inner.extend_from_slice(msg);
    let ih = crate::sha256::sha256(&inner);
    let mut outer: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
    outer.extend_from_slice(&ih);
    crate::sha256::sha256(&outer)
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The `-rpcauth=` value for user/password with a hex salt, exactly as the
/// node's share/rpcauth/rpcauth.py makes it: HMAC-SHA256(key = salt, msg = password).
pub fn rpcauth_line(user: &str, salt_hex: &str, password: &str) -> String {
    format!("{user}:{salt_hex}${}", hex(&hmac_sha256(salt_hex.as_bytes(), password.as_bytes())))
}

/// Windows device names can't be used as file or folder names, with or without
/// an extension (`NUL.dat` is still NUL).
fn is_reserved_windows_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit())
}

pub fn is_wallet_method(m: &str) -> bool {
    matches!(
        m,
        "getwalletinfo"
            | "getbalances"
            | "rescanblockchain"
            | "abortrescan"
            | "keypoolrefill"
            | "getnewaddress"
            | "getrawchangeaddress"
            | "getaddressinfo"
            | "listlabels"
            | "getaddressesbylabel"
            | "setlabel"
            | "listreceivedbyaddress"
            | "listaddressgroupings"
            | "listtransactions"
            | "gettransaction"
            | "listsinceblock"
            | "listunspent"
            | "lockunspent"
            | "listlockunspent"
            | "send"
            | "sendtoaddress"
            | "sendmany"
            | "sendall"
            | "bumpfee"
            | "psbtbumpfee"
            | "abandontransaction"
            | "walletcreatefundedpsbt"
            | "walletprocesspsbt"
            | "walletpassphrase"
            | "walletlock"
            | "encryptwallet"
            | "walletpassphrasechange"
            | "signmessage"
            | "backupwallet"
            | "dumpprivkey"
            | "dumpwallet"
            | "listdescriptors"
            | "importdescriptors"
            | "importprivkey"
            | "importaddress"
            | "importpubkey"
            | "importmulti"
            | "importwallet"
            | "sethdseed"
            | "upgradewallet"
            | "getunconfirmedbalance"
            | "getbalance"
            | "listaddressbalances"
            | "settxfee"
            | "getreceivedbyaddress"
            | "getreceivedbylabel"
            | "listreceivedbylabel"
            | "simulaterawtransaction"
            | "fundrawtransaction"
            | "signrawtransactionwithwallet"
            | "removeprunedfunds"
            | "migratewallet"
    )
}

/// Methods whose params must never be logged.
pub fn is_sensitive(m: &str) -> bool {
    matches!(
        m,
        "walletpassphrase"
            | "encryptwallet"
            | "walletpassphrasechange"
            | "importprivkey"
            | "sethdseed"
            | "importwallet"
    )
}

/// Console commands that reveal keys, move funds or stop the node: the UI asks first.
pub fn console_needs_confirm(method: &str, args: &[String]) -> Option<&'static str> {
    match method {
        "dumpprivkey" | "dumpwallet" => Some("reveals private keys"),
        "listdescriptors" if args.first().map(|a| a.trim() == "true").unwrap_or(false) => Some("reveals private keys"),
        "importprivkey" | "importdescriptors" | "importwallet" | "importmulti" | "sethdseed" => {
            Some("changes the wallet's keys")
        }
        "send" | "sendtoaddress" | "sendmany" | "sendall" | "sendrawtransaction" => Some("sends coins"),
        "bumpfee" | "psbtbumpfee" | "walletprocesspsbt" | "signrawtransactionwithwallet" => {
            Some("signs or re-sends a payment")
        }
        "walletpassphrase" => Some("unlocks the wallet"),
        "backupwallet" | "dumptxoutset" => Some("writes wallet or chain data to a file"),
        "invalidateblock" | "reconsiderblock" | "pruneblockchain" | "setban" | "setnetworkactive" => {
            Some("changes how the node follows the network")
        }
        "stop" => Some("shuts the node down"),
        "encryptwallet" | "walletpassphrasechange" | "removeprunedfunds" | "migratewallet" => {
            Some("changes the wallet")
        }
        _ => None,
    }
}

/// Split a Debug-console line like Core's console: `method arg1 "two words" [1,2] {"a":1}`.
/// Quotes group words; brackets/braces keep JSON arrays/objects together. Returns (method, args).
pub fn split_console(line: &str) -> Result<(String, Vec<String>), String> {
    let mut toks: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut depth = 0i32;
    let mut quote: Option<char> = None;
    let mut escaped = false;
    let mut started = false;
    for c in line.trim().chars() {
        if let Some(q) = quote {
            if escaped {
                cur.push(c);
                escaped = false;
            } else if c == '\\' {
                cur.push(c);
                escaped = true;
            } else if c == q {
                quote = None;
                if depth > 0 {
                    cur.push(c);
                }
            } else {
                cur.push(c);
            }
            continue;
        }
        match c {
            '"' | '\'' => {
                quote = Some(c);
                started = true;
                if depth > 0 {
                    cur.push(c);
                }
            }
            '[' | '{' => {
                depth += 1;
                cur.push(c);
                started = true;
            }
            ']' | '}' => {
                depth -= 1;
                if depth < 0 {
                    return Err("Unbalanced brackets.".into());
                }
                cur.push(c);
            }
            c if c.is_whitespace() && depth == 0 => {
                if started {
                    toks.push(std::mem::take(&mut cur));
                    started = false;
                }
            }
            c if c.is_control() => return Err("Control characters are not allowed.".into()),
            _ => {
                cur.push(c);
                started = true;
            }
        }
    }
    if quote.is_some() {
        return Err("Unclosed quote.".into());
    }
    if depth != 0 {
        return Err("Unbalanced brackets.".into());
    }
    if started {
        toks.push(cur);
    }
    let mut it = toks.into_iter();
    let method = it.next().ok_or("Type a command, e.g. getblockchaininfo")?;
    if !method.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_') {
        return Err(format!("\"{method}\" is not an RPC command name."));
    }
    Ok((method, it.collect()))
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
        assert!(!ALLOWED_METHODS.contains(&"backupwallet") && !ALLOWED_METHODS.contains(&"stop"));
        assert_eq!(split_console("getblockhash 100").unwrap(), ("getblockhash".into(), vec!["100".into()]));
        assert_eq!(
            split_console(r#"setlabel "Y1 2" "my label" "#).unwrap().1,
            vec!["Y1 2".to_string(), "my label".to_string()]
        );
        assert_eq!(
            split_console(r#"send [{"Yabc": 1.5}] 6"#).unwrap().1,
            vec![r#"[{"Yabc": 1.5}]"#.to_string(), "6".to_string()]
        );
        assert!(split_console("getinfo \"x").is_err());
        // RFC 4231 test case 2
        assert_eq!(
            hex(&hmac_sha256(b"Jefe", b"what do ya want for nothing?")),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
        // RFC 4231 test case 6 (key longer than the block)
        assert_eq!(
            hex(&hmac_sha256(&[0xaa; 131], b"Test Using Larger Than Block-Size Key - Hash Key First")),
            "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54"
        );
        let line = rpcauth_line("gbdesktop", "00ff", "pw");
        assert!(line.starts_with("gbdesktop:00ff$") && line.len() == "gbdesktop:00ff$".len() + 64);
        assert!(valid_wallet_name("BSTY_Wallet") && valid_wallet_name("cold storage-2"));
        for bad in
            ["", ".x", "a/b", "a\\b", "..", "x..y", " x", "x ", "con", "é", "a:b", "COM3", "lpt9", "nul.dat", "Aux.txt"]
        {
            assert!(!valid_wallet_name(bad), "{bad:?}");
        }
        assert!(!valid_wallet_name(&"a".repeat(65)));
        assert!(split_console("Bad-Name").is_err());
        assert!(split_console("   ").is_err());
        assert_eq!(console_needs_confirm("dumpprivkey", &[]), Some("reveals private keys"));
        assert_eq!(console_needs_confirm("listdescriptors", &["true".into()]), Some("reveals private keys"));
        assert_eq!(console_needs_confirm("listdescriptors", &[]), None);
        assert_eq!(console_needs_confirm("getblockcount", &[]), None);
    }
}
