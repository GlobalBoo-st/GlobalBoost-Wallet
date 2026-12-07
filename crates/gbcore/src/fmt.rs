//! Display formatting shared by the backend (logs, tray) and tests.

pub fn hashrate(hps: f64) -> String {
    const UNITS: [&str; 6] = ["H/s", "kH/s", "MH/s", "GH/s", "TH/s", "PH/s"];
    if !(hps.is_finite() && hps > 0.0) {
        return "0.00 H/s".into();
    }
    let (mut v, mut i) = (hps, 0);
    while v >= 1000.0 && i < UNITS.len() - 1 {
        v /= 1000.0;
        i += 1;
    }
    format!("{:.2} {}", v, UNITS[i])
}

/// Satoshi-style integer amount (1 BSTY = 1e8 units) to "12.34567890".
pub fn amount(units: i64) -> String {
    let neg = units < 0;
    let u = units.unsigned_abs();
    format!("{}{}.{:08}", if neg { "-" } else { "" }, u / 100_000_000, u % 100_000_000)
}

/// Parse a user-typed BSTY amount ("1", "0.5", "1.23456789") into units, exactly
/// (no floating point). Rejects more than 8 decimals, signs, exponents.
pub fn parse_amount(s: &str) -> Option<i64> {
    let s = s.trim();
    if s.is_empty() || s.len() > 20 {
        return None;
    }
    let (int, frac) = match s.split_once('.') {
        Some((i, f)) => (i, f),
        None => (s, ""),
    };
    if (int.is_empty() && frac.is_empty()) || frac.len() > 8 {
        return None;
    }
    if !int.bytes().all(|b| b.is_ascii_digit()) || !frac.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let i: i64 = if int.is_empty() { 0 } else { int.parse().ok()? };
    let mut f = frac.to_string();
    while f.len() < 8 {
        f.push('0');
    }
    let fv: i64 = f.parse().ok()?;
    i.checked_mul(100_000_000)?.checked_add(fv)
}

pub fn uptime(secs: u64) -> String {
    let (d, h, m, s) = (secs / 86400, (secs % 86400) / 3600, (secs % 3600) / 60, secs % 60);
    if d > 0 {
        format!("{d}d {h}h {m:02}m")
    } else {
        format!("{h:02}:{m:02}:{s:02}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn formats() {
        assert_eq!(hashrate(4520.0), "4.52 kH/s");
        assert_eq!(hashrate(0.0), "0.00 H/s");
        assert_eq!(hashrate(1.5e6), "1.50 MH/s");
        assert_eq!(amount(123_456_789), "1.23456789");
        assert_eq!(amount(-5), "-0.00000005");
        assert_eq!(parse_amount("1.5"), Some(150_000_000));
        assert_eq!(parse_amount(".00000001"), Some(1));
        assert_eq!(parse_amount("21000000"), Some(2_100_000_000_000_000));
        assert_eq!(parse_amount("1.123456789"), None);
        assert_eq!(parse_amount("-1"), None);
        assert_eq!(parse_amount("1e3"), None);
        assert_eq!(parse_amount("."), None);
        assert_eq!(uptime(3725), "01:02:05");
        assert_eq!(uptime(90061), "1d 1h 01m");
    }
}
