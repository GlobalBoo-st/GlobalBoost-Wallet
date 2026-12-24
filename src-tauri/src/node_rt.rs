//! globalboostd management + JSON-RPC over 127.0.0.1 with cookie auth.
//!
//! The app never sees or stores RPC credentials: each call reads the node's
//! `.cookie`, which the node rewrites on every start. Only methods on
//! `gbcore::rpc::ALLOWED_METHODS` can be called from the UI.

use crate::winproc;
use gbcore::rpc::{self, Chain};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::Duration;

/// Where to reach the node. Cheap to clone, so RPC calls never hold a lock
/// (a `sendtoaddress` may take a while; status polling must not wait for it).
#[derive(Debug, Clone)]
pub struct NodeEndpoint {
    pub chain: Chain,
    pub datadir: PathBuf,
    /// This app's own RPC login, given to nodes it starts with `-rpcauth`.
    /// Used when the node's `.cookie` is missing or stale (a second copy of
    /// globalboostd that fails to start deletes the running node's cookie).
    pub app_auth: Option<(String, String)>,
}

pub struct NodeRuntime {
    pub ep: NodeEndpoint,
    /// A globalboostd this app started (None if the node was already running / external).
    pub child: Option<Child>,
    pub daemon_path: Option<PathBuf>,
    /// RPC login made fresh for this app run (memory only). Given to nodes the app
    /// starts via -rpcauth and used only while such a node is running.
    session_auth: Option<(String, String)>,
}

#[derive(Debug)]
pub enum RpcError {
    /// Node not reachable (not running / still starting / no cookie).
    Offline(String),
    /// Node answered with an error object.
    Node {
        code: i64,
        message: String,
    },
    Other(String),
}

impl RpcError {
    pub fn to_ui(&self) -> String {
        match self {
            RpcError::Offline(m) => format!("offline: {m}"),
            RpcError::Node { code, message } => format!("node error {code}: {message}"),
            RpcError::Other(m) => m.clone(),
        }
    }
}

impl NodeEndpoint {
    fn cookie(&self) -> Result<(String, String), RpcError> {
        let path = rpc::cookie_path(&self.datadir, self.chain);
        let text = std::fs::read_to_string(&path)
            .map_err(|_| RpcError::Offline(format!("no cookie at {}", path.display())))?;
        rpc::parse_cookie(&text).ok_or_else(|| RpcError::Offline("unreadable cookie".into()))
    }

    pub fn credentials(&self) -> Result<(String, String), RpcError> {
        match (self.cookie(), &self.app_auth) {
            (Ok(c), _) => Ok(c),
            (Err(_), Some(a)) => Ok(a.clone()),
            (Err(e), None) => Err(e),
        }
    }

    /// PID listening on this chain's RPC port (Windows), i.e. exactly this node.
    pub fn port_owner(&self) -> Option<u32> {
        winproc::port_owner(self.chain.rpc_port())
    }

    /// Is something listening on the RPC port? (A node is up even if we can't log in.)
    pub fn port_open(&self) -> bool {
        let addr = std::net::SocketAddr::from(([127, 0, 0, 1], self.chain.rpc_port()));
        std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(400)).is_ok()
    }

    /// Raw call (no allow-list): used internally for `stop` and by `call`.
    pub fn call_raw(
        &self,
        method: &str,
        params: Value,
        wallet: Option<&str>,
        timeout: Duration,
    ) -> Result<Value, RpcError> {
        let (user, pass) = self.credentials()?;
        match self.send(method, &params, wallet, timeout, &user, &pass) {
            // Stale cookie: try this app's own login before giving up.
            Err(RpcError::Offline(m)) if m.starts_with("authentication failed") => match &self.app_auth {
                Some((u, p)) if *u != user => self.send(method, &params, wallet, timeout, u, p),
                _ => Err(RpcError::Offline(m)),
            },
            r => r,
        }
    }

    fn send(
        &self,
        method: &str,
        params: &Value,
        wallet: Option<&str>,
        timeout: Duration,
        user: &str,
        pass: &str,
    ) -> Result<Value, RpcError> {
        let path = match wallet {
            Some(w) if rpc::is_wallet_method(method) => rpc::wallet_path(w),
            _ => "/".to_string(),
        };
        let url = format!("http://127.0.0.1:{}{}", self.chain.rpc_port(), path);
        let body = json!({ "jsonrpc": "1.0", "id": "gbdesktop", "method": method, "params": params });
        let resp = ureq::post(&url)
            .timeout(timeout)
            .set("Authorization", &rpc::basic_auth(user, pass))
            .set("Content-Type", "application/json")
            .send_json(body);
        let v: Value = match resp {
            Ok(r) => r.into_json().map_err(|e| RpcError::Other(e.to_string()))?,
            // Core answers RPC errors with HTTP 500 + a JSON body.
            Err(ureq::Error::Status(code, r)) => match r.into_json::<Value>() {
                Ok(v) => v,
                Err(_) => {
                    return Err(if code == 401 {
                        RpcError::Offline("authentication failed (stale cookie?)".into())
                    } else {
                        RpcError::Other(format!("HTTP {code}"))
                    })
                }
            },
            Err(ureq::Error::Transport(t)) => return Err(RpcError::Offline(t.to_string())),
        };
        if let Some(e) = v.get("error").filter(|e| !e.is_null()) {
            return Err(RpcError::Node {
                code: e.get("code").and_then(Value::as_i64).unwrap_or(0),
                message: e.get("message").and_then(Value::as_str).unwrap_or("unknown error").to_string(),
            });
        }
        Ok(v.get("result").cloned().unwrap_or(Value::Null))
    }

    pub fn call(&self, method: &str, params: Value, wallet: Option<&str>) -> Result<Value, RpcError> {
        if !rpc::ALLOWED_METHODS.contains(&method) {
            return Err(RpcError::Other(format!("method {method} is not allowed from the UI")));
        }
        // sendtoaddress can wait on the wallet; everything else is quick.
        // Opening, creating or unlocking an older wallet can take minutes (rescan, key pool top-up).
        let t = match method {
            "loadwallet" | "createwallet" => Duration::from_secs(600),
            "walletpassphrase" | "keypoolrefill" | "getnewaddress" | "sendtoaddress" => Duration::from_secs(120),
            _ => Duration::from_secs(15),
        };
        let r = self.call_raw(method, params.clone(), wallet, t);
        // With several wallets open, the default wallet (wallet.dat, name "") must be
        // addressed as /wallet/ too, or the node refuses every wallet call.
        if wallet.is_none() && rpc::is_wallet_method(method) {
            if let Err(e) = &r {
                if e.to_ui().contains("Wallet file not specified") {
                    return self.call_raw(method, params, Some(""), t);
                }
            }
        }
        r
    }

    /// Cookie credentials for solo mining (passed to cpuminer, never to the UI).
    pub fn solo_credentials(&self) -> Option<(String, String)> {
        self.credentials().ok()
    }
}

impl NodeRuntime {
    pub fn new(
        chain: Chain,
        datadir: PathBuf,
        daemon_path: Option<PathBuf>,
        session_auth: Option<(String, String)>,
    ) -> Self {
        NodeRuntime { ep: NodeEndpoint { chain, datadir, app_auth: None }, child: None, daemon_path, session_auth }
    }

    /// A globalboostd is running that this app didn't start (or lost track of):
    /// something listens on this chain's RPC port, or a globalboostd runs in
    /// this Windows session.
    pub fn running_elsewhere(&mut self) -> bool {
        if self.managed_running() {
            return false;
        }
        self.ep.port_open() || !winproc::find_processes(&format!("globalboostd{}", winproc::EXE)).is_empty()
    }

    pub fn managed_running(&mut self) -> bool {
        match self.child.as_mut() {
            Some(c) => match c.try_wait() {
                Ok(None) => true,
                _ => {
                    self.child = None;
                    self.ep.app_auth = None;
                    false
                }
            },
            None => false,
        }
    }

    /// Hand the child out so a caller can wait for it without holding the node lock.
    pub fn take_child(&mut self) -> Option<Child> {
        self.child.take()
    }

    /// Put a child back (the node didn't exit in time and is still ours).
    pub fn restore_child(&mut self, c: Child) {
        if self.child.is_none() {
            self.child = Some(c);
        }
    }

    pub fn locate_daemon(&self, resource_dir: Option<&Path>) -> Option<PathBuf> {
        let name = format!("globalboostd{}", winproc::EXE);
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Some(p) = &self.daemon_path {
            candidates.push(p.clone());
        }
        if let Some(r) = resource_dir {
            candidates.push(r.join("daemon").join(&name));
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(d) = exe.parent() {
                // Linux/macOS bundles ship the node as a sidecar next to the app binary
                candidates.push(d.join(&name));
                candidates.push(d.join("daemon").join(&name));
            }
        }
        // a system-wide GlobalBoost Core install
        #[cfg(unix)]
        for dir in
            ["/usr/local/bin", "/usr/bin", "/opt/homebrew/bin", "/Applications/GlobalBoost-Qt.app/Contents/MacOS"]
        {
            candidates.push(Path::new(dir).join(&name));
        }
        #[cfg(windows)]
        for var in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"] {
            if let Ok(pf) = std::env::var(var) {
                candidates.push(Path::new(&pf).join("GlobalBoost").join("daemon").join(&name));
            }
        }
        candidates.into_iter().find(|p| p.is_file())
    }

    pub fn start(&mut self, resource_dir: Option<&Path>, extra_args: &[String]) -> Result<PathBuf, String> {
        if self.managed_running() {
            return Err("The node is already running.".into());
        }
        // Never start a second copy: it would fail on the data-directory lock
        // and, on its way out, delete the running node's RPC cookie.
        if self.running_elsewhere() {
            return Err("A GlobalBoost node (globalboostd) is already running. The app will use it.".into());
        }
        let exe = self.locate_daemon(resource_dir).ok_or(
            "globalboostd was not found. Install GlobalBoost Core 25.x or set the daemon path in Node settings.",
        )?;
        std::fs::create_dir_all(&self.ep.datadir).map_err(|e| format!("Cannot create data directory: {e}"))?;
        let mut cmd = Command::new(&exe);
        cmd.arg(format!("-datadir={}", self.ep.datadir.display()))
            .arg("-server=1")
            .arg("-rpcbind=127.0.0.1")
            .arg("-rpcallowip=127.0.0.1")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        if let Some(f) = self.ep.chain.flag() {
            cmd.arg(f);
        }
        // Options from the Settings page (prune, dbcache, proxy, UPnP, …), validated in settings.rs.
        cmd.args(extra_args);
        // This run's own login, so the app can reach a node it started even if the cookie goes away.
        let mut auth = None;
        if let Some((user, pass)) = &self.session_auth {
            let mut salt = [0u8; 16];
            if getrandom::getrandom(&mut salt).is_ok() {
                cmd.arg(format!("-rpcauth={}", rpc::rpcauth_line(user, &rpc::hex(&salt), pass)));
                auth = Some((user.clone(), pass.clone()));
            }
        }
        winproc::hide_window(&mut cmd, false);
        let child = cmd.spawn().map_err(|e| format!("Could not start {}: {e}", exe.display()))?;
        self.child = Some(child);
        self.ep.app_auth = auth;
        Ok(exe)
    }

    /// Graceful shutdown via RPC `stop`; waits up to `wait`.
    pub fn stop(&mut self, wait: Duration) -> Result<(), String> {
        let _ = self.ep.call_raw("stop", json!([]), None, Duration::from_secs(5));
        if let Some(mut c) = self.child.take() {
            let deadline = std::time::Instant::now() + wait;
            loop {
                match c.try_wait() {
                    Ok(Some(_)) => break,
                    Ok(None) if std::time::Instant::now() < deadline => std::thread::sleep(Duration::from_millis(200)),
                    _ => {
                        // Never hard-kill the node: an interrupted flush is worse than a
                        // node that finishes shutting down on its own. It's still ours.
                        self.child = Some(c);
                        return Err("The node is still shutting down.".into());
                    }
                }
            }
        }
        Ok(())
    }
}
