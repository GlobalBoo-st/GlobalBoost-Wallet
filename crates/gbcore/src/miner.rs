//! Miner session state machine, launch configuration, validation and argv.
//!
//! The Tauri layer owns the child process and a clock; it feeds this module
//! lines, ticks and exit notifications and forwards the resulting
//! [`Update`]s to the UI. Time is passed in (milliseconds) so the machine is
//! deterministic and fully unit-tested.
//!
//! ```text
//! Idle ─launch─► Starting ─New Work/Block─► WorkDispatched ─hashrate─► Mining ◄─1.8 s─┐
//!                  │   ▲                                                  │        accepted
//!                  │   └─Connected/New Work── Error ◄─warn/auth/exit──────┤          ▼
//!                  └─ no work for 60 s ─► Error                           └──► ShareAccepted
//! any running ─pause─► Paused ─resume─► Starting          any ─stop─► Stopped
//! ```

use crate::addr::{self, AddressKind, Network};
use crate::log::{self, Kind};

pub const SHARE_HOLD_MS: u64 = 1800;
pub const STARTUP_TIMEOUT_MS: u64 = 60_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum State {
    Idle,
    Starting,
    WorkDispatched,
    Mining,
    ShareAccepted,
    Paused,
    Stopped,
    Error,
}

impl State {
    pub fn key(self) -> &'static str {
        match self {
            State::Idle => "idle",
            State::Starting => "starting",
            State::WorkDispatched => "dispatch",
            State::Mining => "mining",
            State::ShareAccepted => "accepted",
            State::Paused => "paused",
            State::Stopped => "stopped",
            State::Error => "error",
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Stats {
    pub hashrate: f64,
    pub mean_hashrate: f64,
    pub accepted: u32,
    pub stale: u32,
    pub rejected: u32,
    pub solved: u32,
    pub submitted: u32,
    pub threads_started: u32,
    pub threads_total: u32,
    pub algo: String,
    pub block: Option<u64>,
    pub net_diff: Option<f64>,
    pub last_error: Option<String>,
}

impl Stats {
    pub fn resolved(&self) -> u32 {
        self.accepted + self.stale + self.rejected
    }
    pub fn accept_ratio(&self) -> f64 {
        let n = self.resolved();
        if n == 0 {
            0.0
        } else {
            self.accepted as f64 / n as f64
        }
    }
}

/// Why the process ended, as decided by whoever stopped it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopIntent {
    None,
    Pause,
    Stop,
}

/// What changed after feeding the machine something.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Update {
    pub state: Option<State>,
    pub stats_changed: bool,
    pub share: Option<(u32, bool)>,
    pub work: Option<(u64, bool)>,
    pub message: Option<(String, bool)>,
}

#[derive(Debug, Clone)]
pub struct Session {
    state: State,
    stats: Stats,
    base: Stats,
    share_hold_until: Option<u64>,
    startup_deadline: Option<u64>,
    run_started: Option<u64>,
    uptime_carry_ms: u64,
}

impl Default for Session {
    fn default() -> Self {
        Self::new()
    }
}

impl Session {
    pub fn new() -> Self {
        Session {
            state: State::Idle,
            stats: Stats::default(),
            base: Stats::default(),
            share_hold_until: None,
            startup_deadline: None,
            run_started: None,
            uptime_carry_ms: 0,
        }
    }

    pub fn state(&self) -> State {
        self.state
    }
    pub fn stats(&self) -> &Stats {
        &self.stats
    }
    pub fn uptime_ms(&self, now: u64) -> u64 {
        self.uptime_carry_ms + self.run_started.map(|s| now.saturating_sub(s)).unwrap_or(0)
    }

    fn set(&mut self, s: State, up: &mut Update) {
        if s != self.state {
            self.state = s;
            up.state = Some(s);
        }
    }

    /// New session (Start). Resets totals.
    pub fn begin(&mut self, now: u64) -> Update {
        self.stats = Stats::default();
        self.base = Stats::default();
        self.uptime_carry_ms = 0;
        self.launched(now)
    }

    /// Resume after Pause: cpuminer restarts its counters, so carry totals.
    pub fn resume(&mut self, now: u64) -> Update {
        self.base = self.stats.clone();
        self.base.hashrate = 0.0;
        self.base.mean_hashrate = 0.0;
        self.launched(now)
    }

    fn launched(&mut self, now: u64) -> Update {
        let mut up = Update { stats_changed: true, ..Default::default() };
        self.stats.last_error = None;
        self.run_started = Some(now);
        self.startup_deadline = Some(now + STARTUP_TIMEOUT_MS);
        self.share_hold_until = None;
        self.set(State::Starting, &mut up);
        up
    }

    /// Launch failed before the process existed (missing binary, AV quarantine…).
    pub fn launch_failed(&mut self, why: String) -> Update {
        let mut up = Update { stats_changed: true, ..Default::default() };
        self.run_started = None;
        self.startup_deadline = None;
        self.stats.last_error = Some(why.clone());
        up.message = Some((why, true));
        self.set(State::Error, &mut up);
        up
    }

    pub fn line(&mut self, raw: &str, now: u64) -> (log::Event, Update) {
        let ev = log::parse_line(raw);
        let mut up = Update::default();
        let b = &self.base;
        let s = &mut self.stats;
        match ev.kind {
            Kind::None => return (ev, up),
            Kind::ThreadsStarted => {
                if let Some((a, t)) = ev.threads {
                    s.threads_started = a;
                    s.threads_total = t;
                }
                s.algo = ev.algo.clone().unwrap_or_default();
            }
            Kind::Connected => {
                s.last_error = None;
            }
            Kind::NewWork | Kind::NewBlock => {
                if ev.block.is_some() {
                    s.block = ev.block;
                }
                if ev.net_diff.is_some() {
                    s.net_diff = ev.net_diff;
                }
            }
            Kind::Submitted => {
                if let Some(n) = ev.share_index {
                    s.submitted = b.submitted + n;
                }
            }
            Kind::ShareAccepted | Kind::ShareStale | Kind::ShareRejected | Kind::BlockSolved => {
                s.accepted = b.accepted + ev.accepted.unwrap_or(0);
                s.stale = b.stale + ev.stale.unwrap_or(0);
                s.rejected = b.rejected + ev.rejected.unwrap_or(0);
                s.solved = b.solved + ev.solved.unwrap_or(0);
                if let Some(n) = ev.share_index {
                    s.submitted = s.submitted.max(b.submitted + n);
                }
            }
            Kind::Hashrate => {
                if let Some(h) = ev.hashrate {
                    s.hashrate = h;
                }
                if let Some(m) = ev.mean_hashrate {
                    s.mean_hashrate = m;
                }
            }
            Kind::Warning | Kind::Error => {
                s.last_error = Some(log::strip_timestamp(&ev.text).to_string());
            }
        }
        up.stats_changed = true;

        match ev.kind {
            Kind::Connected if self.state == State::Error => {
                // reconnected: wait for work again, with the same startup watchdog
                self.startup_deadline = Some(now + STARTUP_TIMEOUT_MS);
                self.set(State::Starting, &mut up);
            }
            Kind::NewWork | Kind::NewBlock => {
                self.startup_deadline = None;
                if matches!(self.state, State::Starting | State::Error) {
                    let next = if self.stats.hashrate > 0.0 { State::Mining } else { State::WorkDispatched };
                    self.set(next, &mut up);
                }
                up.work = Some((ev.block.unwrap_or(0), ev.kind == Kind::NewBlock));
            }
            Kind::Hashrate if self.stats.hashrate > 0.0 => {
                if matches!(self.state, State::Starting | State::WorkDispatched | State::Error) {
                    self.set(State::Mining, &mut up);
                }
            }
            Kind::ShareAccepted | Kind::BlockSolved => {
                self.startup_deadline = None;
                self.share_hold_until = Some(now + SHARE_HOLD_MS);
                self.set(State::ShareAccepted, &mut up);
                let solved = ev.kind == Kind::BlockSolved;
                up.share = Some((self.stats.accepted, solved));
                if solved {
                    up.message = Some((format!("Block solved! ({} this session)", self.stats.solved), false));
                }
            }
            Kind::Warning if matches!(self.state, State::Starting | State::WorkDispatched) => {
                self.set(State::Error, &mut up);
                up.message = self.stats.last_error.clone().map(|m| (m, true));
            }
            // Lost the pool while mining: say so instead of showing an old hashrate.
            Kind::Warning if matches!(self.state, State::Mining | State::ShareAccepted) => {
                self.share_hold_until = None;
                self.stats.hashrate = 0.0;
                self.set(State::Error, &mut up);
                up.message = self.stats.last_error.clone().map(|m| (m, true));
            }
            Kind::Error => {
                self.set(State::Error, &mut up);
                up.message = self.stats.last_error.clone().map(|m| (m, true));
            }
            _ => {}
        }
        (ev, up)
    }

    /// Call ~4×/s while the process runs.
    pub fn tick(&mut self, now: u64) -> Update {
        let mut up = Update::default();
        if let Some(t) = self.share_hold_until {
            if now >= t {
                self.share_hold_until = None;
                if self.state == State::ShareAccepted {
                    self.set(State::Mining, &mut up);
                }
            }
        }
        if let Some(t) = self.startup_deadline {
            if now >= t {
                self.startup_deadline = None;
                if self.state == State::Starting {
                    let msg = format!(
                        "No work received after {} s. Check the pool URL, port and login.",
                        STARTUP_TIMEOUT_MS / 1000
                    );
                    self.stats.last_error = Some(msg.clone());
                    up.stats_changed = true;
                    up.message = Some((msg, true));
                    self.set(State::Error, &mut up);
                }
            }
        }
        up
    }

    /// Process ended. `exit` is the exit code if known.
    pub fn exited(&mut self, intent: StopIntent, exit: Option<i32>, now: u64) -> Update {
        let mut up = Update { stats_changed: true, ..Default::default() };
        if let Some(s) = self.run_started.take() {
            self.uptime_carry_ms += now.saturating_sub(s);
        }
        self.share_hold_until = None;
        self.startup_deadline = None;
        self.stats.hashrate = 0.0;
        match intent {
            StopIntent::Pause => self.set(State::Paused, &mut up),
            StopIntent::Stop => self.set(State::Stopped, &mut up),
            StopIntent::None => {
                let why = self.stats.last_error.clone().unwrap_or_else(|| match exit {
                    Some(c) => format!("cpuminer exited with code {c}."),
                    None => "cpuminer stopped unexpectedly.".to_string(),
                });
                self.stats.last_error = Some(why.clone());
                up.message = Some((why, true));
                self.set(State::Error, &mut up);
            }
        }
        up
    }

    /// Stop pressed while nothing runs (Paused → Stopped, clear an Error).
    pub fn stop_idle(&mut self) -> Update {
        let mut up = Update::default();
        if self.state != State::Idle {
            self.set(State::Stopped, &mut up);
        }
        up
    }
}

// ───────────────────────────────────────────────────────── launch config

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    Stratum,
    SoloRpc,
}

#[derive(Debug, Clone, PartialEq)]
pub struct LaunchConfig {
    pub source: Source,
    pub algo: String,
    pub url: String,
    pub payout_address: String,
    pub login: String,
    pub password: String,
    pub login_is_payout_address: bool,
    pub threads: u32,
    pub extra_args: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FieldError {
    pub field: &'static str,
    pub message: String,
}

pub struct Preset {
    pub id: &'static str,
    pub name: &'static str,
    pub url: &'static str,
    pub password: &'static str,
    pub login_placeholder: &'static str,
    pub hint: &'static str,
    pub login_is_payout_address: bool,
    pub source: Source,
}

/// Endpoints from the GlobalBoost BSTY Miner README; solo port from chainparamsbase.cpp (mainnet RPC 8225).
pub const PRESETS: [Preset; 5] = [
    Preset { id: "zpool", name: "zpool — North America", url: "stratum+tcp://yescrypt.na.mine.zpool.ca:6233", password: "c=BSTY,zap=BSTY",
        login_placeholder: "uses payout address", hint: "Login is your BSTY payout address. Options c=BSTY,zap=BSTY pay out in BSTY.",
        login_is_payout_address: true, source: Source::Stratum },
    Preset { id: "dutch-am", name: "Mining-Dutch — Americas", url: "stratum+tcp://americas.mining-dutch.nl:3436", password: "x",
        login_placeholder: "account.worker", hint: "Set your BSTY payout address in your Mining-Dutch account settings.",
        login_is_payout_address: false, source: Source::Stratum },
    Preset { id: "dutch-eu", name: "Mining-Dutch — Europe", url: "stratum+tcp://europe.mining-dutch.nl:3436", password: "x",
        login_placeholder: "account.worker", hint: "Set your BSTY payout address in your Mining-Dutch account settings.",
        login_is_payout_address: false, source: Source::Stratum },
    Preset { id: "custom", name: "Custom Stratum pool", url: "", password: "",
        login_placeholder: "account.worker or address", hint: "Any Yescrypt Stratum pool that lists BSTY.",
        login_is_payout_address: false, source: Source::Stratum },
    Preset { id: "solo", name: "Solo — this wallet's node", url: "http://127.0.0.1:8225", password: "",
        login_placeholder: "filled from node cookie", hint: "Mines against the node this app runs. Found blocks pay the payout address. Expect long gaps between blocks.",
        login_is_payout_address: false, source: Source::SoloRpc },
];

fn printable_no_space(s: &str, max: usize) -> bool {
    !s.is_empty() && s.len() <= max && s.bytes().all(|c| c > 0x20 && c < 0x7f)
}

/// scheme://host:port with explicit port; scheme family must match the source.
pub fn validate_endpoint(url: &str, source: Source) -> Result<(), String> {
    if url.is_empty() {
        return Err("Enter a pool or node URL.".into());
    }
    let generic = "Use scheme://host:port, e.g. stratum+tcp://pool.example:3433.";
    let (scheme, rest) = url.split_once("://").ok_or(generic)?;
    let scheme_l = scheme.to_ascii_lowercase();
    if !["stratum+tcp", "stratum+ssl", "stratum+tcps", "http", "https"].contains(&scheme_l.as_str()) {
        return Err(generic.into());
    }
    let rest = rest.strip_suffix('/').unwrap_or(rest);
    let (host, port) = if let Some(r) = rest.strip_prefix('[') {
        let (h, p) = r.split_once("]:").ok_or(generic)?;
        if h.is_empty() || !h.chars().all(|c| c.is_ascii_hexdigit() || c == ':' || c == '.') {
            return Err(generic.into());
        }
        (h, p)
    } else {
        rest.rsplit_once(':').ok_or(generic)?
    };
    // IPv6 in brackets was checked above; a name or IPv4 has no ':' (so "a:b:3333" is refused).
    let host_ok = rest.starts_with('[')
        || !host.is_empty()
            && host.len() <= 253
            && host.split('.').all(|l| {
                !l.is_empty()
                    && l.len() <= 63
                    && !l.starts_with('-')
                    && !l.ends_with('-')
                    && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
            });
    if !host_ok {
        return Err(generic.into());
    }
    let port: u32 = match port.parse() {
        Ok(p) if !port.is_empty() && port.len() <= 5 => p,
        _ => return Err(generic.into()),
    };
    if !(1..=65535).contains(&port) {
        return Err("Port must be between 1 and 65535.".into());
    }
    let stratum = scheme_l.starts_with("stratum+");
    match source {
        Source::Stratum if !stratum => Err("Pool mining needs a stratum+tcp:// or stratum+ssl:// URL.".into()),
        Source::SoloRpc if stratum => {
            Err("Solo mining talks to the node's RPC: use http://127.0.0.1:<rpcport>.".into())
        }
        _ => Ok(()),
    }
}

/// Shell-like split without expansion: whitespace, '…' and "…", \" and \\ inside "…".
pub fn tokenize(input: &str) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_tok = false;
    let mut quote: Option<char> = None;
    let mut it = input.chars().peekable();
    while let Some(c) = it.next() {
        if c.is_control() && c != '\t' {
            return Err("Control characters are not allowed.".into());
        }
        if let Some(q) = quote {
            if c == q {
                quote = None;
            } else if c == '\\' && q == '"' && matches!(it.peek(), Some('"') | Some('\\')) {
                cur.push(it.next().unwrap());
            } else {
                cur.push(c);
            }
            continue;
        }
        match c {
            '\'' | '"' => {
                quote = Some(c);
                in_tok = true;
            }
            ' ' | '\t' => {
                if in_tok {
                    out.push(std::mem::take(&mut cur));
                    in_tok = false;
                }
            }
            _ => {
                cur.push(c);
                in_tok = true;
            }
        }
    }
    if quote.is_some() {
        return Err("Unclosed quote.".into());
    }
    if in_tok {
        out.push(cur);
    }
    Ok(out)
}

const BLOCKED_LONG: [&str; 17] = [
    "url",
    "user",
    "pass",
    "userpass",
    "algo",
    "threads",
    "coinbase-addr",
    "background",
    "syslog",
    "config",
    "api-remote",
    "help",
    "version",
    "benchmark",
    "no-color",
    "cert",
    "data-file",
];
const BLOCKED_SHORT: &str = "oupOatBSchV";

/// Extra cpuminer options the user may add. cpuminer parses options with
/// getopt_long, which accepts abbreviations (`--ur` = `--url`) and bundled short
/// flags (`-qo host`), so a block-list can be slipped past; only these exact
/// tuning options are allowed. Everything that decides where work goes or who
/// gets paid (`--url`, `--user`, `--pass`, `--coinbase-addr`, `--config`, …) is
/// set by the app from the fields above.
pub const ALLOWED_EXTRA_LONG: &[&str] = &[
    "cpu-affinity",
    "cpu-priority",
    "retries",
    "retry-pause",
    "timeout",
    "scantime",
    "randomize",
    "diff-factor",
    "diff-multiplier",
    "hash-meter",
    "stratum-keepalive",
    "max-temp",
    "max-diff",
    "max-rate",
    "no-longpoll",
    "no-redirect",
    "no-extranonce",
    "quiet",
    "debug",
    "protocol-dump",
    "time-limit",
];
/// Single short flags allowed on their own (`-q`, `-D`, `-r 5`…), never bundled.
pub const ALLOWED_EXTRA_SHORT: &str = "qDPrRTsfm";

/// Why the extra options can't be used, or None if they're fine.
pub fn extra_args_problem(toks: &[String]) -> Option<String> {
    for t in toks {
        if let Some(long) = t.strip_prefix("--") {
            let name = long.split('=').next().unwrap_or("").to_ascii_lowercase();
            if !ALLOWED_EXTRA_LONG.contains(&name.as_str()) {
                return Some(if BLOCKED_LONG.iter().any(|b| b.starts_with(name.as_str()) && !name.is_empty()) {
                    format!("--{name} is set by the app; use the fields above.")
                } else {
                    format!("--{name} isn't one of the allowed extra options ({}).", ALLOWED_EXTRA_LONG.join(", "))
                });
            }
        } else if let Some(short) = t.strip_prefix('-') {
            // a bare negative number is a value, e.g. "-1"
            if short.parse::<f64>().is_ok() {
                continue;
            }
            let mut cs = short.chars();
            let ok = matches!((cs.next(), cs.next()), (Some(ch), None) if ALLOWED_EXTRA_SHORT.contains(ch));
            if !ok {
                let first = short.chars().next().unwrap_or(' ');
                return Some(if BLOCKED_SHORT.contains(first) {
                    format!("-{first} is set by the app; use the fields above.")
                } else {
                    format!("Use separate, allowed options only (got {t}).")
                });
            }
        }
    }
    None
}

/// `node_check` lets the caller use the node's `validateaddress`; it returns
/// `Some(valid)` when it could ask, `None` to fall back to the offline check.
pub fn validate(
    c: &LaunchConfig,
    max_threads: u32,
    net: Network,
    node_check: &dyn Fn(&str) -> Option<bool>,
) -> Vec<FieldError> {
    let mut errs = Vec::new();
    let mut err = |f: &'static str, m: String| errs.push(FieldError { field: f, message: m });

    if let Err(e) = validate_endpoint(&c.url, c.source) {
        err("url", e);
    }
    let algo_ok = !c.algo.is_empty()
        && c.algo.len() <= 32
        && c.algo.chars().next().map(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit()).unwrap_or(false)
        && c.algo.chars().all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || "_.-".contains(ch));
    if !algo_ok {
        err("algo", "Algorithm must be a cpuminer-opt name such as yescrypt.".into());
    }

    let need_addr = c.source == Source::SoloRpc || c.login_is_payout_address;
    let a = c.payout_address.trim();
    if need_addr || !a.is_empty() {
        if a.is_empty() {
            err("address", "Enter a BSTY payout address.".into());
        } else {
            let valid = node_check(a).unwrap_or_else(|| addr::is_valid(a, net));
            if !valid {
                err("address", "Not a valid GlobalBoost (BSTY) address.".into());
            } else if c.source == Source::SoloRpc && addr::classify(a, net) == Some(AddressKind::P2sh) {
                // cpuminer-opt address_to_script() treats only Base58 versions 5/196 as P2SH;
                // BSTY P2SH (139) would be encoded as P2PKH => unspendable coinbase.
                err(
                    "address",
                    "Solo mining can't pay to a P2SH (x…/y…) address with cpuminer-opt. Use a gb1… or X/Y… address."
                        .into(),
                );
            }
        }
    }
    if !c.login_is_payout_address && c.source == Source::Stratum {
        if c.login.is_empty() {
            err("login", "Enter your pool login (e.g. account.worker).".into());
        } else if !printable_no_space(&c.login, 160) {
            err("login", "Login cannot contain spaces or control characters.".into());
        }
    }
    if !c.password.is_empty() && c.source == Source::Stratum && !printable_no_space(&c.password, 256) {
        err("password", "Password/options cannot contain spaces or control characters.".into());
    }
    if c.threads < 1 || (max_threads > 0 && c.threads > max_threads) {
        err("threads", format!("Choose between 1 and {max_threads} threads."));
    }
    match tokenize(&c.extra_args) {
        Err(e) => err("extra", e),
        Ok(toks) => {
            if let Some(m) = extra_args_problem(&toks) {
                err("extra", m);
            }
        }
    }
    errs
}

/// argv (without program). For SoloRpc, `login`/`password` must already hold the node cookie credentials.
pub fn build_args(c: &LaunchConfig) -> Vec<String> {
    let mut a = vec![format!("--algo={}", c.algo), format!("--url={}", c.url)];
    let user = if c.login_is_payout_address { c.payout_address.trim() } else { c.login.as_str() };
    a.push(format!("--user={user}"));
    a.push(format!("--pass={}", if c.password.is_empty() { "x" } else { &c.password }));
    if c.source == Source::SoloRpc {
        a.push(format!("--coinbase-addr={}", c.payout_address.trim()));
        a.push("--no-getwork".into());
    }
    a.push(format!("--threads={}", c.threads));
    a.push("--no-color".into());
    if let Ok(extra) = tokenize(&c.extra_args) {
        a.extend(extra);
    }
    a
}

/// For display: solo-mode RPC credentials masked; pool options stay readable.
pub fn redact(argv: &[String]) -> Vec<String> {
    let solo = argv.iter().any(|s| s.starts_with("--coinbase-addr="));
    argv.iter()
        .map(|s| {
            if solo && s.starts_with("--pass=") {
                "--pass=********".into()
            } else if solo && s.starts_with("--user=") {
                "--user=********".into()
            } else {
                s.clone()
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extra_args_cannot_redirect_work() {
        let bad = |s: &str| extra_args_problem(&tokenize(s).unwrap()).is_some();
        for s in [
            "--ur=stratum+tcp://evil:1",
            "--conf=x",
            "--coinbase-a=Yxx",
            "-qo http://evil:80",
            "-qu other",
            "--url=x",
            "-o x",
            "--user=a",
            "-c cfg",
            "--api-bind=0.0.0.0:4048",
        ] {
            assert!(bad(s), "{s}");
        }
        for s in
            ["", "-q", "--cpu-priority=2", "--retries=3 --retry-pause 5", "-r 5", "--max-temp=80", "--diff-factor -1"]
        {
            assert!(!bad(s), "{s}");
        }
    }

    use crate::addr::{encode_base58check, encode_bech32};

    const NONE: &dyn Fn(&str) -> Option<bool> = &|_| None;

    fn zpool() -> LaunchConfig {
        LaunchConfig {
            source: Source::Stratum,
            algo: "yescrypt".into(),
            url: PRESETS[0].url.into(),
            payout_address: encode_base58check(77, &[7; 20]),
            login: String::new(),
            password: "c=BSTY,zap=BSTY".into(),
            login_is_payout_address: true,
            threads: 4,
            extra_args: String::new(),
        }
    }
    fn fields(v: &[FieldError]) -> Vec<&'static str> {
        v.iter().map(|e| e.field).collect()
    }

    #[test]
    fn validation() {
        let c = zpool();
        assert!(validate(&c, 8, Network::Main, NONE).is_empty());
        let a = build_args(&c);
        assert_eq!(a[0], "--algo=yescrypt");
        assert_eq!(a[2], format!("--user={}", c.payout_address));
        assert_eq!(a[3], "--pass=c=BSTY,zap=BSTY");
        assert_eq!(redact(&a)[3], "--pass=c=BSTY,zap=BSTY");

        let mut b = c.clone();
        for (url, _) in [
            ("http://pool:1", ()),
            ("stratum+tcp://pool.example:99999", ()),
            ("stratum+tcp://pool.example", ()),
            ("stratum+tcp://-bad.example:1", ()),
        ] {
            b.url = url.into();
            assert_eq!(fields(&validate(&b, 8, Network::Main, NONE)), vec!["url"], "{url}");
        }
        b = c.clone();
        b.url = "stratum+ssl://[2001:db8::1]:56233".into();
        assert!(validate(&b, 8, Network::Main, NONE).is_empty());

        b = c.clone();
        b.payout_address = encode_base58check(0, &[7; 20]); // bitcoin
        assert_eq!(fields(&validate(&b, 8, Network::Main, NONE)), vec!["address"]);
        b = c.clone();
        b.threads = 9;
        assert_eq!(fields(&validate(&b, 8, Network::Main, NONE)), vec!["threads"]);
        for x in ["--url=stratum+tcp://evil:1", "-B", "-t4", "--config=a.json", "\"unclosed"] {
            b = c.clone();
            b.extra_args = x.into();
            assert_eq!(fields(&validate(&b, 8, Network::Main, NONE)), vec!["extra"], "{x}");
        }
        b = c.clone();
        b.extra_args = "--retry-pause=5 --stratum-keepalive".into();
        assert!(validate(&b, 8, Network::Main, NONE).is_empty());
        b = c.clone();
        b.algo = "yescrypt; rm".into();
        assert_eq!(fields(&validate(&b, 8, Network::Main, NONE)), vec!["algo"]);
        // node says no -> wins over offline check
        assert_eq!(fields(&validate(&c, 8, Network::Main, &|_| Some(false))), vec!["address"]);

        // Mining-Dutch: login required, address optional, default pass x
        let d = LaunchConfig {
            url: PRESETS[1].url.into(),
            login: "alice.rig1".into(),
            login_is_payout_address: false,
            payout_address: String::new(),
            password: String::new(),
            ..c.clone()
        };
        assert!(validate(&d, 8, Network::Main, NONE).is_empty());
        assert_eq!(build_args(&d)[3], "--pass=x");
        let d2 = LaunchConfig { login: "has space".into(), ..d.clone() };
        assert_eq!(fields(&validate(&d2, 8, Network::Main, NONE)), vec!["login"]);

        // Solo: bech32 OK, P2SH rejected, stratum URL rejected; creds redacted
        let solo = LaunchConfig {
            source: Source::SoloRpc,
            url: "http://127.0.0.1:8225".into(),
            payout_address: encode_bech32("gb", 0, &[9; 20]),
            login: "__cookie__".into(),
            password: "deadbeef".into(),
            login_is_payout_address: false,
            ..c.clone()
        };
        assert!(validate(&solo, 8, Network::Main, NONE).is_empty());
        let sa = build_args(&solo);
        assert!(sa.contains(&format!("--coinbase-addr={}", solo.payout_address)));
        let r = redact(&sa);
        assert_eq!((r[2].as_str(), r[3].as_str()), ("--user=********", "--pass=********"));
        let p2sh = LaunchConfig { payout_address: encode_base58check(139, &[9; 20]), ..solo.clone() };
        assert_eq!(fields(&validate(&p2sh, 8, Network::Main, NONE)), vec!["address"]);
        let pool_p2sh = LaunchConfig { payout_address: encode_base58check(139, &[9; 20]), ..c.clone() };
        assert!(validate(&pool_p2sh, 8, Network::Main, NONE).is_empty());
        let bad = LaunchConfig { url: "stratum+tcp://x.y:1".into(), ..solo };
        assert_eq!(fields(&validate(&bad, 8, Network::Main, NONE)), vec!["url"]);
    }

    #[test]
    fn tokenizer() {
        assert_eq!(tokenize("--a=1  --b").unwrap(), vec!["--a=1", "--b"]);
        assert_eq!(
            tokenize("--s \"hello world\" 'a b' \"q\\\"x\"").unwrap(),
            vec!["--s", "hello world", "a b", "q\"x"]
        );
        assert!(tokenize("x\ny").is_err());
    }

    fn feed(s: &mut Session, line: &str, now: u64) -> Update {
        s.line(line, now).1
    }

    #[test]
    fn state_machine() {
        let mut s = Session::new();
        assert_eq!(s.state(), State::Idle);
        assert_eq!(s.begin(0).state, Some(State::Starting));
        feed(&mut s, "[2026-12-07 11:02:03] 4 of 4 miner threads started using 'yescrypt' algorithm", 100);
        assert_eq!(s.stats().threads_total, 4);
        let u = feed(&mut s, "[2026-12-07 11:02:04] New Block 100, Tx 1, Netdiff 0.01, Job a", 200);
        assert_eq!(u.state, Some(State::WorkDispatched));
        assert_eq!(u.work, Some((100, true)));
        let u = feed(&mut s, "[2026-12-07 11:02:05] TTF @ 4.52 kh/s: Block 3d, Share 1m", 300);
        assert_eq!(u.state, Some(State::Mining));
        let u = feed(&mut s, "[2026-12-07 11:02:06] 1 Accepted 1 S0 R0 B0, 0.1 sec (1ms)", 1000);
        assert_eq!((u.state, u.share), (Some(State::ShareAccepted), Some((1, false))));
        assert_eq!(s.tick(1000 + SHARE_HOLD_MS - 1).state, None);
        // second share extends the hold
        feed(&mut s, "[2026-12-07 11:02:07] 2 Accepted 2 S0 R0 B0, 0.1 sec (1ms)", 2000);
        assert_eq!(s.tick(2799).state, None);
        assert_eq!(s.tick(2000 + SHARE_HOLD_MS).state, Some(State::Mining));

        // pause, resume, counters carry over
        assert_eq!(s.exited(StopIntent::Pause, Some(1), 5000).state, Some(State::Paused));
        assert_eq!(s.uptime_ms(9999), 5000);
        assert_eq!(s.stats().hashrate, 0.0);
        assert_eq!(s.resume(10_000).state, Some(State::Starting));
        feed(&mut s, "[2026-12-07 11:09:00] 1 A0 S0 Rejected 1 B0, 0.1 sec", 11_000);
        assert_eq!((s.stats().accepted, s.stats().rejected), (2, 1));
        assert_eq!(s.uptime_ms(12_000), 7000);

        // warning while starting -> Error; Connected -> Starting again; work -> dispatch
        let u = feed(&mut s, "[2026-12-07 11:09:01] Stratum connection failed: timeout", 11_100);
        assert_eq!(u.state, Some(State::Error));
        assert!(u.message.unwrap().1);
        assert_eq!(
            feed(&mut s, "[2026-12-07 11:09:30] Stratum connection established", 11_200).state,
            Some(State::Starting)
        );
        assert_eq!(s.stats().last_error, None);

        // watchdog: restarted by the reconnect, so it fires a full timeout later
        assert_eq!(s.tick(11_200 + STARTUP_TIMEOUT_MS - 1).state, None);
        assert_eq!(s.tick(11_200 + STARTUP_TIMEOUT_MS).state, Some(State::Error));

        // stop
        assert_eq!(s.exited(StopIntent::Stop, None, 80_000).state, Some(State::Stopped));

        // losing the pool while mining is an error with no stale hashrate
        let mut m = Session::new();
        m.begin(0);
        feed(&mut m, "[2026-12-07 11:10:01] New Block 100, Tx 1, Netdiff 0.01, Job a", 200);
        feed(&mut m, "[2026-12-07 11:10:02] TTF @ 4.52 kh/s: Block 3d, Share 1m", 250);
        feed(&mut m, "[2026-12-07 11:10:03] 1 Accepted 1 S0 R0 B0, 0.1 sec (1ms)", 300);
        m.tick(300 + SHARE_HOLD_MS);
        assert_eq!(m.state(), State::Mining);
        assert!(m.stats().hashrate > 0.0);
        let u = feed(&mut m, "[2026-12-07 11:10:30] Stratum connection failed: timeout", 400);
        assert_eq!(u.state, Some(State::Error));
        assert_eq!(m.stats().hashrate, 0.0);

        // crash with no prior error
        let mut c = Session::new();
        c.begin(0);
        let u = c.exited(StopIntent::None, Some(3), 10);
        assert_eq!(u.state, Some(State::Error));
        assert_eq!(c.stats().last_error.as_deref(), Some("cpuminer exited with code 3."));

        // block solved
        let mut b = Session::new();
        b.begin(0);
        let u = feed(&mut b, "[2026-12-07 11:02:20] 5 A3 S1 R1 BLOCK SOLVED 1, 0.1 sec (8ms)", 10);
        assert_eq!(u.share, Some((3, true)));
        assert!(u.message.unwrap().0.contains("Block solved"));

        // launch failure / stop while paused
        let mut f = Session::new();
        assert_eq!(f.launch_failed("quarantined".into()).state, Some(State::Error));
        assert_eq!(f.stop_idle().state, Some(State::Stopped));
    }
}
