//! Mining schedule: weekly time windows, each with its own CPU thread count.
//!
//! Pure logic (no clock): callers pass the local weekday and minute of day.
//! * A window covers `start..end` on each of its days; `end <= start` means it
//!   runs past midnight into the next day (22:00–07:00).
//! * Overlapping windows: the highest thread count wins.
//! * Outside every window the miner runs `outside` threads (0 = stopped).

/// One weekly window. Days: 0 = Sunday … 6 = Saturday. Times in minutes (0..1440).
#[derive(Debug, Clone, PartialEq)]
pub struct Window {
    pub id: String,
    pub name: String,
    pub days: Vec<u8>,
    pub start: u16,
    pub end: u16,
    pub threads: u32,
    pub enabled: bool,
}

pub const DAY: u16 = 24 * 60;
pub const WEEK: u32 = 7 * DAY as u32;

/// "HH:MM" → minutes, "24:00" allowed as an end time.
pub fn parse_hhmm(s: &str) -> Option<u16> {
    let (h, m) = s.trim().split_once(':')?;
    if h.is_empty() || h.len() > 2 || m.len() != 2 {
        return None;
    }
    let (h, m): (u16, u16) = (h.parse().ok()?, m.parse().ok()?);
    if m > 59 || h > 24 || (h == 24 && m != 0) {
        return None;
    }
    Some(h * 60 + m)
}

pub fn fmt_hhmm(min: u16) -> String {
    format!("{:02}:{:02}", min / 60, min % 60)
}

impl Window {
    /// Length in minutes (a window from 22:00 to 22:00 is the whole day).
    pub fn len(&self) -> u16 {
        let end = if self.end == DAY { DAY } else { self.end };
        if end > self.start {
            end - self.start
        } else {
            DAY - self.start + end
        }
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Does the window cover this moment (minute of the week, Sunday 00:00 = 0)?
    pub fn covers(&self, week_min: u32) -> bool {
        if !self.enabled || self.threads == 0 {
            return false;
        }
        let len = self.len() as u32;
        self.days.iter().any(|&d| {
            let s = d as u32 * DAY as u32 + self.start as u32;
            (week_min + WEEK - s) % WEEK < len
        })
    }
}

/// What the schedule asks for at a moment: threads (0 = stopped) and the
/// window responsible (None = outside every window).
#[derive(Debug, Clone, PartialEq)]
pub struct Want {
    pub threads: u32,
    pub window: Option<String>,
}

pub fn week_minute(weekday: u8, minute_of_day: u16) -> u32 {
    (weekday as u32 % 7) * DAY as u32 + (minute_of_day.min(DAY - 1)) as u32
}

pub fn desired(windows: &[Window], outside: u32, week_min: u32) -> Want {
    windows
        .iter()
        .filter(|w| w.covers(week_min))
        .max_by_key(|w| w.threads)
        .map(|w| Want { threads: w.threads, window: Some(w.id.clone()) })
        .unwrap_or(Want { threads: outside, window: None })
}

/// Minutes until the wanted state next changes (looking up to a week ahead).
pub fn next_change(windows: &[Window], outside: u32, week_min: u32) -> Option<(u32, Want)> {
    let now = desired(windows, outside, week_min);
    // only window edges can change the answer
    let mut edges: Vec<u32> = Vec::new();
    for w in windows.iter().filter(|w| w.enabled && w.threads > 0) {
        for &d in &w.days {
            let s = d as u32 * DAY as u32 + w.start as u32;
            edges.push(s % WEEK);
            edges.push((s + w.len() as u32) % WEEK);
        }
    }
    let mut ahead: Vec<u32> = edges.into_iter().map(|e| (e + WEEK - week_min) % WEEK).filter(|&d| d > 0).collect();
    ahead.sort_unstable();
    ahead.dedup();
    for d in ahead {
        let w = desired(windows, outside, (week_min + d) % WEEK);
        if w != now {
            return Some((d, w));
        }
    }
    None
}

/// Problems that make a window unusable, as (window id, message).
pub fn validate(windows: &[Window], cores: u32) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for w in windows {
        if w.days.is_empty() {
            out.push((w.id.clone(), "Choose at least one day.".into()));
        }
        if w.days.iter().any(|&d| d > 6) {
            out.push((w.id.clone(), "Unknown day.".into()));
        }
        if w.start >= DAY || w.end > DAY {
            out.push((w.id.clone(), "Times must be between 00:00 and 24:00.".into()));
        }
        if w.threads == 0 || w.threads > cores.max(1) {
            out.push((w.id.clone(), format!("Threads must be 1 to {}.", cores.max(1))));
        }
    }
    out
}

/// Pairs of enabled windows that overlap somewhere in the week.
pub fn overlaps(windows: &[Window]) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let act: Vec<&Window> = windows.iter().filter(|w| w.enabled && w.threads > 0).collect();
    for (i, a) in act.iter().enumerate() {
        for b in &act[i + 1..] {
            // times are whole minutes; window edges in the app snap to 15 min,
            // so sampling every 5 minutes of the week finds any overlap
            let hit = (0..WEEK).step_by(5).any(|m| a.covers(m) && b.covers(m));
            if hit {
                out.push((a.id.clone(), b.id.clone()));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn w(id: &str, days: &[u8], s: &str, e: &str, t: u32) -> Window {
        Window {
            id: id.into(),
            name: id.into(),
            days: days.to_vec(),
            start: parse_hhmm(s).unwrap(),
            end: parse_hhmm(e).unwrap(),
            threads: t,
            enabled: true,
        }
    }

    #[test]
    fn times() {
        assert_eq!(parse_hhmm("07:30"), Some(450));
        assert_eq!(parse_hhmm("24:00"), Some(1440));
        assert_eq!(parse_hhmm("24:01"), None);
        assert_eq!(parse_hhmm("7:5"), None);
        assert_eq!(parse_hhmm("ab:cd"), None);
        assert_eq!(fmt_hhmm(1335), "22:15");
    }

    #[test]
    fn overnight_runs_into_the_next_day() {
        let ws = [w("night", &[1, 2, 3, 4, 5], "22:00", "07:00", 8)];
        // Monday 23:00 and Tuesday 06:59 are in, Tuesday 07:00 is out
        assert_eq!(desired(&ws, 0, week_minute(1, 23 * 60)).threads, 8);
        assert_eq!(desired(&ws, 0, week_minute(2, 6 * 60 + 59)).threads, 8);
        assert_eq!(desired(&ws, 0, week_minute(2, 7 * 60)).threads, 0);
        // Friday night runs into Saturday morning; Sunday night is not scheduled
        assert_eq!(desired(&ws, 0, week_minute(6, 3 * 60)).threads, 8);
        assert_eq!(desired(&ws, 0, week_minute(1, 3 * 60)).threads, 0);
        // Saturday 22:00 isn't a window day
        assert_eq!(desired(&ws, 2, week_minute(6, 22 * 60 + 30)), Want { threads: 2, window: None });
    }

    #[test]
    fn overlap_takes_the_highest_and_is_reported() {
        let ws = [w("work", &[1, 2, 3, 4, 5], "09:00", "17:00", 2), w("lunch", &[1, 2, 3, 4, 5], "12:00", "13:00", 6)];
        let now = desired(&ws, 0, week_minute(3, 12 * 60 + 15));
        assert_eq!((now.threads, now.window.as_deref()), (6, Some("lunch")));
        assert_eq!(overlaps(&ws), vec![("work".to_string(), "lunch".to_string())]);
        let apart = [w("a", &[1], "09:00", "10:00", 2), w("b", &[1], "10:00", "11:00", 2)];
        assert!(overlaps(&apart).is_empty());
        let disabled =
            [w("a", &[1], "09:00", "12:00", 2), Window { enabled: false, ..w("b", &[1], "10:00", "11:00", 4) }];
        assert!(overlaps(&disabled).is_empty());
        assert_eq!(desired(&disabled, 0, week_minute(1, 10 * 60 + 30)).threads, 2);
    }

    #[test]
    fn next_change_finds_the_following_edge() {
        let ws = [w("night", &[1, 2, 3, 4, 5], "22:00", "07:00", 8), w("work", &[1, 2, 3, 4, 5], "09:00", "17:00", 2)];
        // Monday 08:00 → work starts in 60 min
        let (mins, want) = next_change(&ws, 0, week_minute(1, 8 * 60)).unwrap();
        assert_eq!((mins, want.threads), (60, 2));
        // Saturday noon → next is Monday 09:00 (Sat 12:00 → Mon 09:00 = 45 h)
        let (mins, want) = next_change(&ws, 0, week_minute(6, 12 * 60)).unwrap();
        assert_eq!((mins, want.window.as_deref()), (45 * 60, Some("work")));
        // nothing scheduled → no change ever
        assert!(next_change(&[], 0, 0).is_none());
        // whole-day window back to back with itself: Sun 00:00–24:00 on every day = always on
        let all = [w("all", &[0, 1, 2, 3, 4, 5, 6], "00:00", "24:00", 3)];
        assert_eq!(desired(&all, 0, week_minute(4, 1000)).threads, 3);
        assert!(next_change(&all, 0, 5).is_none());
    }

    #[test]
    fn validation() {
        let mut bad = w("x", &[], "09:00", "10:00", 0);
        bad.days.clear();
        let errs = validate(&[bad], 8);
        assert_eq!(errs.len(), 2);
        assert!(validate(&[w("ok", &[0], "00:00", "24:00", 8)], 8).is_empty());
        assert_eq!(validate(&[w("many", &[0], "00:00", "01:00", 9)], 8).len(), 1);
    }
}
