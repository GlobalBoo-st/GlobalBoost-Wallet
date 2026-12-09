//! Reads sync progress from the node's `debug.log`.
//!
//! When globalboostd is running but the app can't log in over RPC (another
//! program started it, or its `.cookie` is gone), the log still tells us how
//! far it has synced. We read only the tail of the file and pick out:
//!
//! ```text
//! 2026-12-08T12:37:04Z UpdateTip: new best=… height=570761 … date='2026-02-12T12:56:13Z' progress=0.948077 …
//! 2026-12-08T12:37:26Z Synchronizing blockheaders, height: 611726 (~100.00%)
//! 2026-12-08T21:51:20Z init message: Loading block index…
//! 2026-12-08T21:51:20Z GlobalBoost Core version v25.0.0 (release build)
//! 2026-12-09T01:29:40Z Shutdown: done
//! ```

#[derive(Debug, Clone, PartialEq, Default)]
pub struct LogStatus {
    /// Height of the newest block the node has connected.
    pub height: Option<u64>,
    /// Timestamp of that block (unix seconds).
    pub tip_time: Option<i64>,
    /// The node's own sync estimate, 0.0 – 1.0.
    pub progress: Option<f64>,
    /// When that tip was logged (unix seconds).
    pub tip_logged_at: Option<i64>,
    /// Best header height seen (from "Synchronizing blockheaders").
    pub headers: Option<u64>,
    /// Last "init message: …" of the current run, if it is newer than the tip.
    pub message: Option<String>,
    /// When the current run started (version banner), unix seconds.
    pub started_at: Option<i64>,
    /// "Shutdown: done" appears after the last start: the node isn't running.
    pub stopped: bool,
    /// The run reached "Done loading".
    pub loaded: bool,
}

/// Parse `YYYY-MM-DDTHH:MM:SSZ` to unix seconds.
pub fn parse_ts(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() < 20 {
        return None;
    }
    // optional fractional seconds (-logtimemicros): 2026-02-12T12:56:13.123456Z
    let z_ok = (b.len() == 20 && b[19] == b'Z')
        || (b[19] == b'.'
            && b.len() > 21
            && b[b.len() - 1] == b'Z'
            && b[20..b.len() - 1].iter().all(u8::is_ascii_digit));
    if b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' || !z_ok {
        return None;
    }
    let n = |a: usize, z: usize| s.get(a..z)?.parse::<i64>().ok();
    let (y, mo, d, h, mi, se) = (n(0, 4)?, n(5, 7)?, n(8, 10)?, n(11, 13)?, n(14, 16)?, n(17, 19)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || se > 60 {
        return None;
    }
    // days from civil (Howard Hinnant)
    let y2 = if mo <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let mp = (mo + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(days * 86_400 + h * 3600 + mi * 60 + se)
}

fn field<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    let i = line.find(key)? + key.len();
    let rest = &line[i..];
    let rest = rest.strip_prefix('\'').unwrap_or(rest);
    let end = rest.find(['\'', ' ', ')']).unwrap_or(rest.len());
    Some(&rest[..end])
}

/// Parse the tail of debug.log (the last few hundred KB is plenty).
pub fn parse_tail(text: &str) -> LogStatus {
    let mut st = LogStatus::default();
    for line in text.lines() {
        // "<timestamp> [thread] message": the timestamp may carry microseconds and a
        // thread name may follow it (-logtimemicros, -logthreadnames)
        let (stamp, mut body) = line.split_once(' ').unwrap_or((line, ""));
        let ts = parse_ts(stamp);
        if body.starts_with('[') {
            if let Some((_, rest)) = body.split_once("] ") {
                body = rest;
            }
        }
        if body.contains(" version v") && body.contains("Core") && !body.contains("UpdateTip") {
            // a new run starts: forget what the previous run said
            st = LogStatus {
                started_at: ts,
                height: st.height,
                tip_time: st.tip_time,
                progress: st.progress,
                tip_logged_at: st.tip_logged_at,
                headers: st.headers,
                ..LogStatus::default()
            };
        } else if body.starts_with("UpdateTip:") {
            st.height = field(body, "height=").and_then(|v| v.parse().ok()).or(st.height);
            st.tip_time = field(body, "date=").and_then(parse_ts).or(st.tip_time);
            st.progress = field(body, "progress=").and_then(|v| v.parse().ok()).or(st.progress);
            st.tip_logged_at = ts;
            st.message = None;
        } else if let Some(m) = body.strip_prefix("init message: ") {
            let m = m.trim();
            if m.starts_with("Done loading") {
                st.loaded = true;
                st.message = None;
            } else {
                st.message = Some(m.to_string());
            }
        } else if body.starts_with("Synchronizing blockheaders, height: ") {
            st.headers = field(body, "height: ").and_then(|v| v.parse().ok()).or(st.headers);
        } else if body.starts_with("Done loading") {
            st.loaded = true;
            st.message = None;
        } else if body.starts_with("Shutdown: done") {
            st.stopped = true;
        }
    }
    if let (Some(h), Some(hd)) = (st.height, st.headers) {
        if hd < h {
            st.headers = Some(h);
        }
    }
    st
}

#[cfg(test)]
mod tests {
    use super::*;

    const LOG: &str = "\
2026-12-08T12:37:04Z UpdateTip: new best=fadd06 height=570761 version=0x20000000 log2_work=50.287569 tx=1228268 date='2026-02-12T12:56:13Z' progress=0.948077 cache=135.7MiB(980963txo)
2026-12-08T12:37:26Z Synchronizing blockheaders, height: 611726 (~100.00%)
2026-12-08T12:37:27Z UpdateTip: new best=47010345 height=570762 version=0x20000000 log2_work=50.287573 tx=1228269 date='2026-02-12T13:04:13Z' progress=0.948078 cache=135.7MiB(980964txo)
2026-12-08T13:00:00Z Shutdown: done
2026-12-08T21:51:20Z GlobalBoost Core version v25.0.0 (release build)
2026-12-08T21:51:20Z init message: Loading block index…
";

    #[test]
    fn timestamps() {
        assert_eq!(parse_ts("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_ts("2026-02-12T12:56:13Z"), Some(1_770_900_973));
        assert_eq!(parse_ts("2000-03-01T00:00:00Z"), Some(951_868_800));
        assert_eq!(parse_ts("garbage"), None);
        assert_eq!(parse_ts("2026-13-01T00:00:00Z"), None);
    }

    #[test]
    fn restart_in_progress() {
        let s = parse_tail(LOG);
        assert_eq!(s.height, Some(570_762));
        assert_eq!(s.headers, Some(611_726));
        assert_eq!(s.progress, Some(0.948078));
        assert_eq!(s.tip_time, parse_ts("2026-02-12T13:04:13Z"));
        assert_eq!(s.message.as_deref(), Some("Loading block index…"));
        assert!(!s.stopped, "a new run started after the shutdown");
        assert_eq!(s.started_at, parse_ts("2026-12-08T21:51:20Z"));
    }

    #[test]
    fn micros_and_thread_names() {
        assert_eq!(parse_ts("2026-02-12T12:56:13.123456Z"), parse_ts("2026-02-12T12:56:13Z"));
        let log = "2026-12-08T21:52:00.000001Z [msghand] UpdateTip: new best=aa height=42 version=0x2 date='2026-02-13T00:00:00Z' progress=0.5 cache=1MiB\n2026-12-08T21:52:01.5Z [init] init message: Verifying blocks…\n";
        let s = parse_tail(log);
        assert_eq!(s.height, Some(42));
        assert_eq!(s.message.as_deref(), Some("Verifying blocks…"));
    }

    #[test]
    fn syncing_then_stopped() {
        let more = format!("{LOG}2026-12-08T21:51:27Z init message: Done loading\n2026-12-08T21:52:00Z UpdateTip: new best=aa height=570800 version=0x2 date='2026-02-13T00:00:00Z' progress=0.950000 cache=1MiB\n");
        let s = parse_tail(&more);
        assert!(s.loaded && s.message.is_none());
        assert_eq!(s.height, Some(570_800));
        let s = parse_tail(&format!("{more}2026-12-08T22:00:00Z Shutdown: done\n"));
        assert!(s.stopped);
    }
}
