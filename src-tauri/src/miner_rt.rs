//! Owns the cpuminer child process.
//!
//! * spawn with an argv (no shell), stdout+stderr piped, no console window
//! * one reader thread per pipe → channel → one pump thread per run that
//!   feeds `gbcore::miner::Session` and emits UI events (batched ~8 Hz)
//! * a ticker thread drives share-hold expiry, the startup watchdog and uptime
//! * stop = kill (cpuminer holds no state); exit/crash = job object + shutdown()

use crate::winproc::{self, Job};
use gbcore::miner::{self, LaunchConfig, Session, State, StopIntent, Update};
use serde::Serialize;
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const HISTORY: usize = 2000;
const MAX_LINE: usize = 64 * 1024;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StatsDto {
    pub state: &'static str,
    pub running: bool,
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
    pub uptime_secs: u64,
    pub binary: Option<String>,
}

#[derive(Serialize, Clone)]
struct StatePayload {
    state: &'static str,
    previous: &'static str,
}
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SharePayload {
    total: u32,
    block_solved: bool,
    /// shares reported in this event (lines are batched)
    count: u32,
}
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct WorkPayload {
    height: u64,
    new_block: bool,
}
#[derive(Serialize, Clone)]
struct MessagePayload {
    text: String,
    error: bool,
}

struct Inner {
    session: Session,
    child: Option<Child>,
    intent: StopIntent,
    run_id: u64,
    cfg: Option<LaunchConfig>,
    binary: Option<PathBuf>,
    low_priority: bool,
    history: VecDeque<String>,
}

#[derive(Clone)]
pub struct MinerRt {
    inner: Arc<Mutex<Inner>>,
    epoch: Instant,
    job: Arc<Option<Job>>,
    app: AppHandle,
}

enum Msg {
    Line(String),
    Eof,
}

/// Events collected under the lock, emitted after it is released.
#[derive(Default)]
struct Outbox {
    state: Option<(State, State)>,
    stats: Option<StatsDto>,
    log: Vec<String>,
    /// (latest total, block solved by any line in the batch, shares in the batch)
    share: Option<(u32, bool, u32)>,
    work: Option<(u64, bool)>,
    /// Every message in the batch, in order: none are dropped.
    messages: Vec<(String, bool)>,
}

impl MinerRt {
    pub fn new(app: AppHandle) -> Self {
        let rt = MinerRt {
            inner: Arc::new(Mutex::new(Inner {
                session: Session::new(),
                child: None,
                intent: StopIntent::None,
                run_id: 0,
                cfg: None,
                binary: None,
                low_priority: true,
                history: VecDeque::new(),
            })),
            epoch: Instant::now(),
            job: Arc::new(Job::kill_on_close()),
            app,
        };
        rt.spawn_ticker();
        rt
    }

    fn now(&self) -> u64 {
        self.epoch.elapsed().as_millis() as u64
    }

    fn stats_dto(&self, i: &Inner) -> StatsDto {
        let s = i.session.stats();
        StatsDto {
            state: i.session.state().key(),
            running: i.child.is_some(),
            hashrate: s.hashrate,
            mean_hashrate: s.mean_hashrate,
            accepted: s.accepted,
            stale: s.stale,
            rejected: s.rejected,
            solved: s.solved,
            submitted: s.submitted,
            threads_started: s.threads_started,
            threads_total: s.threads_total,
            algo: s.algo.clone(),
            block: s.block,
            net_diff: s.net_diff,
            last_error: s.last_error.clone(),
            uptime_secs: i.session.uptime_ms(self.now()) / 1000,
            binary: i.binary.as_ref().and_then(|b| b.file_name()).map(|n| n.to_string_lossy().into_owned()),
        }
    }

    fn absorb(&self, i: &Inner, prev: State, up: Update, out: &mut Outbox) {
        if let Some(s) = up.state {
            out.state = Some((s, out.state.map(|(_, p)| p).unwrap_or(prev)));
        }
        if up.stats_changed || up.state.is_some() {
            out.stats = Some(self.stats_dto(i));
        }
        // Several share lines can arrive in one 120 ms batch: count them all and
        // keep a "block solved" flag from any of them.
        if let Some((total, solved)) = up.share {
            let (_, was_solved, n) = out.share.unwrap_or((0, false, 0));
            out.share = Some((total, was_solved || solved, n + 1));
        }
        if up.work.is_some() {
            out.work = up.work;
        }
        if let Some(m) = up.message {
            out.messages.push(m);
        }
    }

    fn push_log(i: &mut Inner, line: String, out: &mut Outbox) {
        if i.history.len() >= HISTORY {
            i.history.pop_front();
        }
        i.history.push_back(line.clone());
        out.log.push(line);
    }

    fn flush(&self, out: Outbox) {
        let a = &self.app;
        if let Some((s, p)) = out.state {
            let _ = a.emit("miner:state", StatePayload { state: s.key(), previous: p.key() });
        }
        if !out.log.is_empty() {
            let _ = a.emit("miner:log", out.log);
        }
        if let Some((total, block_solved, count)) = out.share {
            let _ = a.emit("miner:share", SharePayload { total, block_solved, count });
        }
        if let Some((height, new_block)) = out.work {
            let _ = a.emit("miner:work", WorkPayload { height, new_block });
        }
        for (text, error) in out.messages {
            let _ = a.emit("miner:message", MessagePayload { text, error });
        }
        if let Some(st) = out.stats {
            let _ = a.emit("miner:stats", st);
        }
    }

    pub fn snapshot(&self) -> (StatsDto, Vec<String>) {
        let i = self.inner.lock().unwrap();
        (self.stats_dto(&i), i.history.iter().cloned().collect())
    }

    pub fn is_running(&self) -> bool {
        self.inner.lock().unwrap().child.is_some()
    }

    /// Threads of the running (or paused) session's config.
    pub fn threads(&self) -> Option<u32> {
        self.inner.lock().unwrap().cfg.as_ref().map(|c| c.threads)
    }

    pub fn state(&self) -> State {
        self.inner.lock().unwrap().session.state()
    }

    // ───────────────────────────────────────────── lifecycle

    pub fn start(&self, cfg: LaunchConfig, binary: PathBuf, low_priority: bool) -> Result<(), String> {
        let mut out = Outbox::default();
        {
            let mut i = self.inner.lock().unwrap();
            if i.child.is_some() {
                return Err("The miner is already running.".into());
            }
            i.cfg = Some(cfg);
            i.binary = Some(binary);
            i.low_priority = low_priority;
            i.history.clear();
            let prev = i.session.state();
            let up = i.session.begin(self.now());
            self.absorb(&i, prev, up, &mut out);
            self.launch(&mut i, &mut out);
        }
        self.flush(out);
        Ok(())
    }

    /// Resume; for solo mining, `solo_creds` replaces the saved node login (the
    /// node's cookie changes whenever it restarts).
    pub fn resume_with(&self, solo_creds: Option<(String, String)>) -> Result<(), String> {
        let mut out = Outbox::default();
        {
            let mut i = self.inner.lock().unwrap();
            if i.session.state() != State::Paused || i.cfg.is_none() {
                return Err("Nothing to resume.".into());
            }
            if let Some(cfg) = i.cfg.as_mut() {
                if cfg.source == miner::Source::SoloRpc {
                    let (u, p) = solo_creds.ok_or(
                        "Solo mining needs this app's node running (no RPC cookie found). Start the node on the Node page.",
                    )?;
                    cfg.login = u;
                    cfg.password = p;
                }
            }
            let prev = i.session.state();
            let up = i.session.resume(self.now());
            self.absorb(&i, prev, up, &mut out);
            self.launch(&mut i, &mut out);
        }
        self.flush(out);
        Ok(())
    }

    fn launch(&self, i: &mut Inner, out: &mut Outbox) {
        let cfg = i.cfg.clone().expect("cfg");
        let bin = i.binary.clone().expect("binary");
        let argv = miner::build_args(&cfg);
        Self::push_log(
            i,
            format!(
                "$ {} {}",
                bin.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
                miner::redact(&argv).join(" ")
            ),
            out,
        );
        let mut cmd = Command::new(&bin);
        cmd.args(&argv)
            .current_dir(bin.parent().unwrap_or(Path::new(".")))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        winproc::hide_window(&mut cmd, i.low_priority);
        match cmd.spawn() {
            Ok(mut child) => {
                if let Some(job) = self.job.as_ref() {
                    job.assign(&child);
                }
                i.run_id += 1;
                i.intent = StopIntent::None;
                let (tx, rx) = mpsc::channel::<Msg>();
                for pipe in [
                    child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>),
                    child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>),
                ]
                .into_iter()
                .flatten()
                {
                    let tx = tx.clone();
                    std::thread::spawn(move || read_pipe(pipe, tx));
                }
                drop(tx);
                i.child = Some(child);
                let rt = self.clone();
                let run_id = i.run_id;
                std::thread::spawn(move || rt.pump(run_id, rx));
            }
            Err(e) => {
                let mut why = format!("Could not start {}: {e}.", bin.display());
                if cfg!(windows) {
                    why.push_str(
                        " If antivirus quarantined the miner, restore it or add an exclusion for the cpuminer folder.",
                    );
                }
                Self::push_log(i, why.clone(), out);
                let prev = i.session.state();
                let up = i.session.launch_failed(why);
                self.absorb(i, prev, up, out);
            }
        }
    }

    fn pump(&self, run_id: u64, rx: mpsc::Receiver<Msg>) {
        let mut open = 2;
        while open > 0 {
            // gather a short batch so the UI gets ~8 updates/s at most
            let mut batch: Vec<Msg> = Vec::new();
            match rx.recv_timeout(Duration::from_millis(500)) {
                Ok(m) => batch.push(m),
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => break,
            }
            let until = Instant::now() + Duration::from_millis(120);
            while let Ok(m) = rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
                batch.push(m);
            }
            let mut out = Outbox::default();
            {
                let mut i = self.inner.lock().unwrap();
                if i.run_id != run_id {
                    return;
                }
                for m in batch {
                    match m {
                        Msg::Eof => open -= 1,
                        Msg::Line(raw) => {
                            let prev = i.session.state();
                            let (ev, up) = i.session.line(&raw, self.now());
                            if !ev.text.is_empty() {
                                Self::push_log(&mut i, ev.text, &mut out);
                            }
                            self.absorb(&i, prev, up, &mut out);
                        }
                    }
                }
            }
            self.flush(out);
        }
        // Both pipes closed: the process has exited (or is about to).
        let mut out = Outbox::default();
        {
            let mut i = self.inner.lock().unwrap();
            if i.run_id != run_id {
                return;
            }
            let code = i.child.take().and_then(|mut c| c.wait().ok()).and_then(|s| s.code());
            let intent = std::mem::replace(&mut i.intent, StopIntent::None);
            let note = match intent {
                StopIntent::Pause => "-- paused --".to_string(),
                StopIntent::Stop => "-- stopped --".to_string(),
                StopIntent::None => {
                    format!("-- miner exited (code {}) --", code.map(|c| c.to_string()).unwrap_or_else(|| "?".into()))
                }
            };
            Self::push_log(&mut i, note, &mut out);
            let prev = i.session.state();
            let up = i.session.exited(intent, code, self.now());
            self.absorb(&i, prev, up, &mut out);
        }
        self.flush(out);
    }

    fn spawn_ticker(&self) {
        let rt = self.clone();
        std::thread::spawn(move || {
            let mut n: u64 = 0;
            loop {
                std::thread::sleep(Duration::from_millis(250));
                n += 1;
                let mut out = Outbox::default();
                {
                    let mut i = rt.inner.lock().unwrap();
                    if i.child.is_none() {
                        continue;
                    }
                    let prev = i.session.state();
                    let up = i.session.tick(rt.now());
                    rt.absorb(&i, prev, up, &mut out);
                    if n % 4 == 0 && out.stats.is_none() {
                        out.stats = Some(rt.stats_dto(&i)); // uptime refresh, 1 Hz
                    }
                }
                rt.flush(out);
            }
        });
    }

    fn request_stop(&self, intent: StopIntent) {
        let mut out = Outbox::default();
        {
            let mut guard = self.inner.lock().unwrap();
            // Reborrow through the guard once so `child` and `intent` can be borrowed separately.
            let i = &mut *guard;
            match i.child.as_mut() {
                Some(c) => {
                    i.intent = intent;
                    let _ = c.kill(); // pipes close → pump records the exit with this intent
                }
                None if intent == StopIntent::Stop => {
                    let prev = i.session.state();
                    let up = i.session.stop_idle();
                    self.absorb(i, prev, up, &mut out);
                }
                None => {}
            }
        }
        self.flush(out);
    }

    pub fn pause(&self) {
        self.request_stop(StopIntent::Pause);
    }
    pub fn stop(&self) {
        self.request_stop(StopIntent::Stop);
    }

    /// Synchronous kill for app exit.
    pub fn shutdown(&self) {
        let mut i = self.inner.lock().unwrap();
        i.run_id += 1; // detach pump
        if let Some(mut c) = i.child.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

fn read_pipe(pipe: Box<dyn Read + Send>, tx: mpsc::Sender<Msg>) {
    let mut r = BufReader::new(pipe);
    let mut buf = Vec::with_capacity(256);
    loop {
        buf.clear();
        match r.by_ref().take(MAX_LINE as u64).read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let line = String::from_utf8_lossy(&buf).into_owned();
                if tx.send(Msg::Line(line)).is_err() {
                    return;
                }
            }
        }
    }
    let _ = tx.send(Msg::Eof);
}

// ───────────────────────────────────────────── binaries

pub fn bundle_dirs(resource_dir: Option<&Path>) -> Vec<PathBuf> {
    let mut v = Vec::new();
    if let Ok(d) = std::env::var("GLOBALBOOST_MINER_DIR") {
        v.push(PathBuf::from(d));
    }
    // the optional miner package (downloaded from the Mining page)
    if let Some(d) = crate::minerpack::dir() {
        v.push(d.to_path_buf());
    }
    if let Some(r) = resource_dir {
        v.push(r.join("cpuminer"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            v.push(d.join("cpuminer"));
        }
    }
    v
}

/// (directory, stems) of the first directory that contains cpuminer builds.
pub fn find_bundle(resource_dir: Option<&Path>) -> Option<(PathBuf, Vec<String>)> {
    for dir in bundle_dirs(resource_dir) {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        let mut stems: Vec<String> = rd
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|n| {
                n.to_ascii_lowercase().starts_with("cpuminer")
                    && (winproc::EXE.is_empty() || n.to_ascii_lowercase().ends_with(winproc::EXE))
            })
            .map(|n| n[..n.len() - winproc::EXE.len()].to_string())
            .filter(|n| !n.contains('.'))
            .collect();
        stems.sort();
        if !stems.is_empty() {
            return Some((dir, stems));
        }
    }
    None
}

/// "" = auto, a stem = bundled build, an absolute path = custom build.
pub fn resolve_binary(
    choice: &str,
    cpu: &gbcore::cpu::Features,
    resource_dir: Option<&Path>,
) -> Result<PathBuf, String> {
    let bundle = find_bundle(resource_dir);
    if choice.is_empty() {
        let (dir, stems) =
            bundle.ok_or("The miner isn't installed yet. Use “Download the miner” on the Mining page.")?;
        let pick = gbcore::cpu::select(cpu, &stems).ok_or("None of the bundled cpuminer builds runs on this CPU.")?;
        return Ok(dir.join(format!("{pick}{}", winproc::EXE)));
    }
    let p = Path::new(choice);
    let path = if p.is_absolute() {
        p.to_path_buf()
    } else {
        let (dir, _) = bundle.ok_or("No cpuminer folder found.")?;
        dir.join(format!("{choice}{}", winproc::EXE))
    };
    let name = path.file_name().map(|n| n.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    if !path.is_file() {
        return Err(format!("Miner binary not found: {}", path.display()));
    }
    if !name.starts_with("cpuminer") || (!winproc::EXE.is_empty() && !name.ends_with(winproc::EXE)) {
        return Err("The miner must be a cpuminer-opt build (cpuminer*.exe).".into());
    }
    let stem = &name[..name.len() - winproc::EXE.len()];
    if !gbcore::cpu::runs_on(cpu, stem) {
        return Err(format!(
            "{name} needs CPU instructions this processor lacks ({}). Choose Auto or a lower build.",
            cpu.summary()
        ));
    }
    Ok(path)
}
