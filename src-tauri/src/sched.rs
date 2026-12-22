//! Runs the mining schedule: every few seconds, compare what the schedule wants
//! (threads for the current local time) with what the miner is doing, and start,
//! restart with other threads, or stop it. Pressing Start/Stop/Pause on the
//! Mining page overrides the schedule until the next window starts or ends.

use gbcore::schedule::{self as gs, Want};
use serde::Serialize;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct Run {
    /// what the schedule last asked for (a change clears an override)
    last: Option<Want>,
    /// the user took over with Start/Stop/Pause
    overridden: bool,
    /// the running miner was started by the schedule (so it may stop it)
    started_by_schedule: bool,
    last_error: Option<String>,
    last_try: Option<Instant>,
}

pub static RUN: Mutex<Run> =
    Mutex::new(Run { last: None, overridden: false, started_by_schedule: false, last_error: None, last_try: None });

/// Local weekday (0 = Sunday) and minute of day as a minute of the week.
pub fn now_week_minute() -> u32 {
    use chrono::{Datelike, Timelike};
    let t = chrono::Local::now();
    gs::week_minute(t.weekday().num_days_from_sunday() as u8, (t.hour() * 60 + t.minute()) as u16)
}

/// The user pressed Start/Stop/Pause/Resume on the Mining page.
pub fn manual(schedule_enabled: bool) {
    let mut r = RUN.lock().unwrap();
    r.started_by_schedule = false;
    if schedule_enabled {
        r.overridden = true;
    }
}

pub fn resume_schedule() {
    let mut r = RUN.lock().unwrap();
    r.overridden = false;
    r.last_try = None;
    r.last_error = None;
}

/// What the scheduler should do now.
pub enum Action {
    Nothing,
    Stop,
    /// (re)start with this many threads
    Start(u32),
}

pub fn decide(
    enabled: bool,
    windows: &[gs::Window],
    outside: u32,
    week_min: u32,
    running: bool,
    paused: bool,
    threads_now: Option<u32>,
    cores: u32,
) -> Action {
    let mut r = RUN.lock().unwrap();
    if !enabled {
        // switched off: a miner the schedule started stops with it; the user's own keeps going
        if r.started_by_schedule && (running || paused) && r.last.is_some() {
            r.last = None;
            return Action::Stop;
        }
        r.last = None;
        r.overridden = false;
        r.started_by_schedule = false;
        r.last_error = None;
        return Action::Nothing;
    }
    let mut want = gs::desired(windows, outside, week_min);
    // never ask for more threads than the CPU has (else every tick would restart the miner)
    if want.threads > 0 {
        want.threads = want.threads.min(cores.max(1));
    }
    if r.last.as_ref() != Some(&want) {
        // a manual Start/Stop/Pause lasts until the schedule wants a different thread count,
        // not merely until one window hands over to another with the same threads
        let threads_changed = r.last.as_ref().map(|l| l.threads) != Some(want.threads);
        r.last = Some(want.clone());
        if threads_changed {
            r.overridden = false;
            r.last_error = None;
            r.last_try = None;
        }
    }
    if r.overridden {
        return Action::Nothing;
    }
    if want.threads == 0 {
        // only stop what the schedule started; never a session the user runs
        return if (running || paused) && r.started_by_schedule { Action::Stop } else { Action::Nothing };
    }
    // (a pause is an override too: once that ends, the schedule takes the miner back)
    if !paused && running && threads_now == Some(want.threads) {
        return Action::Nothing;
    }
    // after a failed start, try again every 5 minutes (not every tick)
    if r.last_error.is_some() && r.last_try.is_some_and(|t| t.elapsed() < Duration::from_secs(300)) {
        return Action::Nothing;
    }
    r.last_try = Some(Instant::now());
    Action::Start(want.threads)
}

pub fn record(started: Option<Result<(), String>>, stopped: bool) {
    let mut r = RUN.lock().unwrap();
    match started {
        Some(Ok(())) => {
            r.started_by_schedule = true;
            r.last_error = None;
        }
        Some(Err(e)) => r.last_error = Some(e),
        None => {}
    }
    if stopped {
        r.started_by_schedule = false;
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub enabled: bool,
    pub threads: u32,
    pub window: Option<String>,
    pub window_name: Option<String>,
    /// minutes until the schedule next changes, and what it changes to
    pub next_in_min: Option<u32>,
    pub next_threads: Option<u32>,
    pub next_window_name: Option<String>,
    pub overridden: bool,
    pub started_by_schedule: bool,
    pub last_error: Option<String>,
    /// local minute of the week the status was computed for (for the "now" marker)
    pub week_minute: u32,
    pub overlaps: Vec<(String, String)>,
}

pub fn status(enabled: bool, windows: &[gs::Window], outside: u32, cores: u32) -> Status {
    let clamp = |t: u32| t.min(cores.max(1));
    let wm = now_week_minute();
    let want = gs::desired(windows, outside, wm);
    let name =
        |id: &Option<String>| id.as_ref().and_then(|id| windows.iter().find(|w| &w.id == id)).map(|w| w.name.clone());
    let next = gs::next_change(windows, outside, wm);
    let r = RUN.lock().unwrap();
    Status {
        enabled,
        threads: clamp(want.threads),
        window_name: name(&want.window),
        window: want.window,
        next_in_min: next.as_ref().map(|n| n.0),
        next_threads: next.as_ref().map(|n| clamp(n.1.threads)),
        next_window_name: next.as_ref().and_then(|n| name(&n.1.window)),
        overridden: enabled && r.overridden,
        started_by_schedule: r.started_by_schedule,
        last_error: if enabled { r.last_error.clone() } else { None },
        week_minute: wm,
        overlaps: gs::overlaps(windows),
    }
}
