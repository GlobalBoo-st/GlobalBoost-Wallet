//! cpuminer-opt console parser. Formats from cpuminer-opt 26.1 (`cpu-miner.c`, `util.c`):
//!
//! ```text
//! [2026-12-07 11:02:03] 8 of 8 miner threads started using 'yescrypt' algorithm
//! [2026-12-07 11:02:03] Stratum connection established
//! [2026-12-07 11:02:04] New Block 1234567, Tx 3, Netdiff 0.0123, Job 5f1
//! [2026-12-07 11:02:04] New Work: Block 1234567, Tx 3, Net Diff 1.5e-05, Ntime 6578a1b2
//! [2026-12-07 11:02:09] 1 Submitted Diff 0.00051, Block 1234567, Job 5f2
//! [2026-12-07 11:02:09] 1 Accepted 1 S0 R0 B0, 0.153 sec (42ms)
//! [2026-12-07 11:02:20] 3 A1 Stale 1 R0 B0, ...   |  4 A1 S1 Rejected 1 B0  |  5 A2 S1 R1 BLOCK SOLVED 1
//! [2026-12-07 11:02:30] TTF @ 4.52 kh/s: Block 3d 4h, Share 0m 22s
//! Hash rate          4.52kh/s      4.40kh/s   (4.61kh/s)          <- summary: period, session mean
//! Total: 4.52 kH/s                                                   <- benchmark
//! ```

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    None,
    ThreadsStarted,
    Connected,
    NewWork,
    NewBlock,
    Submitted,
    ShareAccepted,
    ShareStale,
    ShareRejected,
    BlockSolved,
    Hashrate,
    /// Recoverable network trouble; cpuminer retries by itself.
    Warning,
    /// Needs user action (bad login, bad args, missing payout address).
    Error,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Event {
    pub kind: Kind,
    pub text: String,
    pub hashrate: Option<f64>,
    pub mean_hashrate: Option<f64>,
    pub share_index: Option<u32>,
    pub accepted: Option<u32>,
    pub stale: Option<u32>,
    pub rejected: Option<u32>,
    pub solved: Option<u32>,
    pub threads: Option<(u32, u32)>,
    pub algo: Option<String>,
    pub block: Option<u64>,
    pub net_diff: Option<f64>,
}

impl Event {
    fn new(text: String) -> Self {
        Event {
            kind: Kind::None,
            text,
            hashrate: None,
            mean_hashrate: None,
            share_index: None,
            accepted: None,
            stale: None,
            rejected: None,
            solved: None,
            threads: None,
            algo: None,
            block: None,
            net_diff: None,
        }
    }
}

/// Remove ANSI escapes, BEL/CR/NUL and other controls; tabs -> spaces; trim.
pub fn clean_line(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut i = 0;
    let chars: Vec<char> = raw.chars().collect();
    while i < chars.len() {
        let c = chars[i];
        if c == '\u{1b}' {
            if i + 1 < chars.len() && chars[i + 1] == '[' {
                i += 2;
                while i < chars.len() && !('@'..='~').contains(&chars[i]) {
                    i += 1;
                }
            }
            i += 1;
            continue;
        }
        if c == '\t' {
            out.push(' ');
        } else if !c.is_control() {
            out.push(c);
        }
        i += 1;
    }
    out.trim().to_string()
}

/// Drop a leading `[YYYY-MM-DD HH:MM:SS]` stamp.
pub fn strip_timestamp(line: &str) -> &str {
    let b = line.as_bytes();
    let shape = b"[dddd-dd-dd dd:dd:dd]";
    if b.len() >= shape.len() && shape.iter().zip(b).all(|(s, c)| if *s == b'd' { c.is_ascii_digit() } else { s == c })
    {
        line[shape.len()..].trim_start()
    } else {
        line
    }
}

pub fn scale(value: f64, prefix: Option<char>) -> f64 {
    value
        * match prefix {
            Some('k') | Some('K') => 1e3,
            Some('M') => 1e6,
            Some('G') => 1e9,
            Some('T') => 1e12,
            Some('P') => 1e15,
            Some('E') => 1e18,
            Some('Z') => 1e21,
            Some('Y') => 1e24,
            _ => 1.0,
        }
}

/// All "<number>[ ][prefix]h/s" (or H/s) occurrences, in order, in H/s.
fn rates(s: &str) -> Vec<f64> {
    let c: Vec<char> = s.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i + 2 < c.len() {
        if (c[i] == 'h' || c[i] == 'H') && c[i + 1] == '/' && c[i + 2] == 's' {
            let mut j = i;
            let mut prefix = None;
            if j > 0 && "kKMGTPEZY".contains(c[j - 1]) {
                prefix = Some(c[j - 1]);
                j -= 1;
            }
            while j > 0 && c[j - 1] == ' ' {
                j -= 1;
            }
            let end = j;
            while j > 0 && (c[j - 1].is_ascii_digit() || c[j - 1] == '.') {
                j -= 1;
            }
            if j < end {
                if let Ok(v) = c[j..end].iter().collect::<String>().parse::<f64>() {
                    out.push(scale(v, prefix));
                }
            }
            i += 3;
        } else {
            i += 1;
        }
    }
    out
}

fn num_prefix(s: &str) -> Option<(u32, &str)> {
    let end = s.find(|c: char| !c.is_ascii_digit()).unwrap_or(s.len());
    if end == 0 {
        return None;
    }
    Some((s[..end].parse().ok()?, &s[end..]))
}

/// Parse "Accepted 5 S0 R0 B0" style tail after the share index.
fn parse_share(ev: &mut Event, rest: &str) -> bool {
    let toks: Vec<&str> = rest.split_whitespace().collect();
    let mut i = 0;
    // (long word, short letter)
    let mut take = |long: &str, short: char, spelled: &mut bool| -> Option<u32> {
        let t = toks.get(i)?.trim_end_matches(',');
        if t == long {
            let v = toks.get(i + 1)?.trim_end_matches(',').parse().ok()?;
            i += 2;
            *spelled = true;
            Some(v)
        } else if t.len() > 1 && t.starts_with(short) {
            let v = t[1..].parse().ok()?;
            i += 1;
            Some(v)
        } else {
            None
        }
    };
    let (mut a_sp, mut s_sp, mut r_sp) = (false, false, false);
    let Some(a) = take("Accepted", 'A', &mut a_sp) else { return false };
    let Some(s) = take("Stale", 'S', &mut s_sp) else { return false };
    let Some(r) = take("Rejected", 'R', &mut r_sp) else { return false };
    // "BLOCK SOLVED n" or "Bn"
    let (b, solved_sp) = match (toks.get(i), toks.get(i + 1), toks.get(i + 2)) {
        (Some(&"BLOCK"), Some(&"SOLVED"), Some(n)) => match n.trim_end_matches(',').parse() {
            Ok(v) => (v, true),
            Err(_) => return false,
        },
        (Some(t), _, _) if t.starts_with('B') => match t.trim_end_matches(',')[1..].parse() {
            Ok(v) => (v, false),
            Err(_) => return false,
        },
        _ => return false,
    };
    ev.accepted = Some(a);
    ev.stale = Some(s);
    ev.rejected = Some(r);
    ev.solved = Some(b);
    ev.kind = if solved_sp {
        Kind::BlockSolved
    } else if a_sp {
        Kind::ShareAccepted
    } else if s_sp {
        Kind::ShareStale
    } else if r_sp {
        Kind::ShareRejected
    } else {
        return false;
    };
    true
}

const HARD_ERRORS: [&str; 6] = [
    "Stratum authentication failed",
    "No payout address provided",
    "nknown algo",
    "invalid option",
    "unrecognized option",
    "SW_ERR",
];
const SOFT_ERRORS: [&str; 9] = [
    "Stratum connection failed",
    "Stratum connection timeout",
    "Stratum connection reset",
    "retry after",
    "HTTP request failed",
    "JSON-RPC call failed",
    "json_rpc_call failed",
    "stratum_subscribe timed out",
    "Stratum notify: invalid",
];

pub fn parse_line(raw: &str) -> Event {
    let text = clean_line(raw);
    let mut ev = Event::new(text.clone());
    if text.is_empty() {
        return ev;
    }
    let body = strip_timestamp(&text);

    // Share result: "<n> Accepted ..." / "<n> A.. S.. R.. B.."
    if let Some((n, rest)) = num_prefix(body) {
        let rest = rest.trim_start();
        if rest.starts_with("Submitted") {
            ev.kind = Kind::Submitted;
            ev.share_index = Some(n);
            return ev;
        }
        if parse_share(&mut ev, rest) {
            ev.share_index = Some(n);
            return ev;
        }
        // "8 of 8 miner threads started using 'yescrypt' algorithm"
        if let Some(r) = rest.strip_prefix("of ") {
            if let Some((total, r2)) = num_prefix(r) {
                if let Some(r3) = r2.trim_start().strip_prefix("miner threads started using '") {
                    if let Some(q) = r3.find('\'') {
                        ev.kind = Kind::ThreadsStarted;
                        ev.threads = Some((n, total));
                        ev.algo = Some(r3[..q].to_string());
                        return ev;
                    }
                }
            }
        }
    }
    if body.starts_with("Hash rate") {
        let r = rates(body);
        if !r.is_empty() {
            ev.kind = Kind::Hashrate;
            ev.hashrate = r.first().copied();
            ev.mean_hashrate = r.get(1).copied();
            return ev;
        }
    }
    if body.contains("TTF @") || body.starts_with("Total:") {
        if let Some(&r) = rates(body).first() {
            ev.kind = Kind::Hashrate;
            ev.hashrate = Some(r);
            return ev;
        }
    }
    let nb = body
        .strip_prefix("New Work: Block ")
        .map(|r| (Kind::NewWork, r))
        .or_else(|| body.strip_prefix("New Block ").map(|r| (Kind::NewBlock, r)));
    if let Some((kind, r)) = nb {
        if let Some((h, _)) = num_prefix(r).map(|(h, rest)| (h as u64, rest)).or_else(|| {
            let end = r.find(|c: char| !c.is_ascii_digit()).unwrap_or(r.len());
            r[..end].parse::<u64>().ok().map(|h| (h, &r[end..]))
        }) {
            ev.kind = kind;
            ev.block = Some(h);
            if let Some(p) = body.find("iff ") {
                let tail = &body[p + 4..];
                let end = tail
                    .find(|c: char| !(c.is_ascii_digit() || c == '.' || c == 'e' || c == 'E' || c == '-' || c == '+'))
                    .unwrap_or(tail.len());
                ev.net_diff = tail[..end].parse().ok();
            }
            return ev;
        }
    }
    if body.contains("Stratum connection established") {
        ev.kind = Kind::Connected;
        return ev;
    }
    if body.starts_with("Usage:") || HARD_ERRORS.iter().any(|e| body.contains(e)) {
        ev.kind = Kind::Error;
        return ev;
    }
    if SOFT_ERRORS.iter().any(|e| body.contains(e)) {
        ev.kind = Kind::Warning;
        return ev;
    }
    ev
}

#[cfg(test)]
mod tests {
    use super::*;

    fn near(a: f64, b: f64) -> bool {
        (a - b).abs() <= 1e-6 * b.abs().max(1.0)
    }

    #[test]
    fn lines() {
        let e = parse_line("[2026-12-07 11:02:03] 8 of 8 miner threads started using 'yescrypt' algorithm");
        assert_eq!(e.kind, Kind::ThreadsStarted);
        assert_eq!(e.threads, Some((8, 8)));
        assert_eq!(e.algo.as_deref(), Some("yescrypt"));

        assert_eq!(parse_line("[2026-12-07 11:02:03] Stratum connection established\r").kind, Kind::Connected);

        let e = parse_line("[2026-12-07 11:02:04] New Block 1234567, Tx 3, Netdiff 0.0123, Job 5f1");
        assert_eq!((e.kind, e.block), (Kind::NewBlock, Some(1234567)));
        assert!(near(e.net_diff.unwrap(), 0.0123));
        let e = parse_line("[2026-12-07 11:02:04] New Work: Block 1234567, Tx 3, Net Diff 1.5e-05, Ntime 6578a1b2");
        assert_eq!(e.kind, Kind::NewWork);
        assert!(near(e.net_diff.unwrap(), 1.5e-5));

        let e = parse_line("[2026-12-07 11:02:09] 12 Submitted Diff 0.00051, Block 1234567, Job 5f2");
        assert_eq!((e.kind, e.share_index), (Kind::Submitted, Some(12)));

        let e = parse_line("[2026-12-07 11:02:09] 1 Accepted 1 S0 R0 B0, 0.153 sec (42ms)");
        assert_eq!(e.kind, Kind::ShareAccepted);
        assert_eq!((e.accepted, e.stale, e.rejected, e.solved), (Some(1), Some(0), Some(0), Some(0)));

        let e = parse_line("\u{7}[2026-12-07 11:02:10] 2 \u{1b}[01;32mAccepted 2\u{1b}[0m S0 R0 B0, 0.1 sec (9ms)");
        assert_eq!((e.kind, e.accepted), (Kind::ShareAccepted, Some(2)));

        let e = parse_line("[2026-12-07 11:02:20] 3 A2 Stale 1 R0 B0, 0.201 sec (51ms)");
        assert_eq!((e.kind, e.stale), (Kind::ShareStale, Some(1)));
        let e = parse_line("[2026-12-07 11:02:20] 4 A2 S1 Rejected 1 B0, 0.188 sec (47ms)");
        assert_eq!((e.kind, e.rejected), (Kind::ShareRejected, Some(1)));
        let e = parse_line("[2026-12-07 11:02:20] 5 A3 S1 R1 BLOCK SOLVED 1, 0.1 sec (8ms)");
        assert_eq!((e.kind, e.solved, e.accepted), (Kind::BlockSolved, Some(1), Some(3)));

        let e = parse_line("[2026-12-07 11:02:30] TTF @ 4.52 kh/s: Block 3d 4h, Share 0m 22s");
        assert_eq!(e.kind, Kind::Hashrate);
        assert!(near(e.hashrate.unwrap(), 4520.0) && e.mean_hashrate.is_none());
        let e = parse_line("[2026-12-07 11:02:30] Miner TTF @ 912.00 h/s 3d 01:02:03, Net TTF @ 1.20 Mh/s 0m 10s");
        assert!(near(e.hashrate.unwrap(), 912.0));
        let e = parse_line("Hash rate          4.52kh/s      4.40kh/s   (4.61kh/s)");
        assert!(near(e.hashrate.unwrap(), 4520.0) && near(e.mean_hashrate.unwrap(), 4400.0));
        let e = parse_line("Hash rate        912.00h/s    900.50h/s   (930.00h/s)");
        assert!(near(e.hashrate.unwrap(), 912.0) && near(e.mean_hashrate.unwrap(), 900.5));
        let e = parse_line("[2026-12-07 11:02:30] Total: 1.23 MH/s");
        assert!(near(e.hashrate.unwrap(), 1.23e6));

        // summary row is not a share event
        assert_eq!(parse_line("Accepted             12           34      100.0%").kind, Kind::None);

        assert_eq!(parse_line("[2026-12-07 11:02:40] Stratum authentication failed").kind, Kind::Error);
        assert_eq!(parse_line("[2026-12-07 11:02:40] Unknown algo: yescryptx").kind, Kind::Error);
        assert_eq!(
            parse_line("[2026-12-07 11:02:40] Stratum connection failed: Could not resolve host").kind,
            Kind::Warning
        );
        assert_eq!(parse_line("[2026-12-07 11:02:40] ...retry after 30 seconds").kind, Kind::Warning);
        assert_eq!(parse_line("").kind, Kind::None);
        assert!(parse_line("  \r ").text.is_empty());
    }
}
