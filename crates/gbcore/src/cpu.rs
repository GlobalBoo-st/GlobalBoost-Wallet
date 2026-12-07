//! CPU feature detection and cpuminer-opt Windows build selection.
//! Ladder from the cpuminer-opt 26.1 Windows README:
//! avx512-sha-vaes (Zen4, Icelake) → avx512 (Skylake-X) → avx2-sha-vaes (Zen3, Alderlake)
//! → avx2-sha (Zen1/2) → avx2 (Haswell…Cometlake) → avx (Sandy/Ivy) → aes-sse42 (Westmere) → sse2.

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Features {
    pub x86: bool,
    pub sse2: bool,
    pub sse42: bool,
    pub popcnt: bool,
    pub aes: bool,
    pub pclmul: bool,
    pub avx: bool,
    pub avx2: bool,
    pub fma: bool,
    pub bmi1: bool,
    pub bmi2: bool,
    pub sha: bool,
    pub vaes: bool,
    /// F + CD + BW + DQ + VL (Skylake-AVX512 baseline)
    pub avx512: bool,
    pub brand: String,
    pub logical_cores: u32,
}

impl Features {
    pub fn summary(&self) -> String {
        if !self.x86 {
            return "non-x86".into();
        }
        let mut v = Vec::new();
        for (on, n) in [
            (self.avx512, "AVX512"),
            (self.avx2, "AVX2"),
            (self.avx && !self.avx2, "AVX"),
            (self.sha, "SHA"),
            (self.vaes, "VAES"),
            (self.aes, "AES"),
            (self.sse42, "SSE4.2"),
            (self.sse2 && !self.sse42, "SSE2"),
        ] {
            if on {
                v.push(n);
            }
        }
        if v.is_empty() {
            "baseline".into()
        } else {
            v.join(" ")
        }
    }
}

/// `is_x86_feature_detected!` checks CPUID *and* OS support (XGETBV) for AVX/AVX-512.
pub fn detect() -> Features {
    let logical_cores = std::thread::available_parallelism().map(|n| n.get() as u32).unwrap_or(1);
    #[cfg(any(target_arch = "x86_64", target_arch = "x86"))]
    {
        macro_rules! has {
            ($f:tt) => {
                std::arch::is_x86_feature_detected!($f)
            };
        }
        Features {
            x86: true,
            sse2: has!("sse2"),
            sse42: has!("sse4.2"),
            popcnt: has!("popcnt"),
            aes: has!("aes"),
            pclmul: has!("pclmulqdq"),
            avx: has!("avx"),
            avx2: has!("avx2"),
            fma: has!("fma"),
            bmi1: has!("bmi1"),
            bmi2: has!("bmi2"),
            sha: has!("sha"),
            vaes: has!("vaes"),
            avx512: has!("avx512f") && has!("avx512cd") && has!("avx512bw") && has!("avx512dq") && has!("avx512vl"),
            brand: brand(),
            logical_cores,
        }
    }
    #[cfg(not(any(target_arch = "x86_64", target_arch = "x86")))]
    {
        Features { logical_cores, ..Default::default() }
    }
}

#[cfg(target_arch = "x86_64")]
#[allow(unused_unsafe)] // __cpuid is safe on newer toolchains, unsafe on older ones
fn brand() -> String {
    use std::arch::x86_64::__cpuid;
    // SAFETY: CPUID is available on every x86_64 CPU.
    let max = unsafe { __cpuid(0x8000_0000) }.eax;
    if max < 0x8000_0004 {
        return String::new();
    }
    let mut b = Vec::with_capacity(48);
    for leaf in 0x8000_0002u32..=0x8000_0004 {
        let r = unsafe { __cpuid(leaf) };
        for w in [r.eax, r.ebx, r.ecx, r.edx] {
            b.extend_from_slice(&w.to_le_bytes());
        }
    }
    String::from_utf8_lossy(&b).trim_matches(|c: char| c == '\0' || c.is_whitespace()).to_string()
}
#[cfg(all(target_arch = "x86", not(target_arch = "x86_64")))]
fn brand() -> String {
    String::new()
}

pub const LADDER: [&str; 8] = [
    "cpuminer-avx512-sha-vaes",
    "cpuminer-avx512",
    "cpuminer-avx2-sha-vaes",
    "cpuminer-avx2-sha",
    "cpuminer-avx2",
    "cpuminer-avx",
    "cpuminer-aes-sse42",
    "cpuminer-sse2",
];

/// True if this CPU can run the build. Unknown names (custom builds) → true.
pub fn runs_on(f: &Features, stem: &str) -> bool {
    let westmere = f.sse42 && f.popcnt && f.aes && f.pclmul;
    let haswell = westmere && f.avx2 && f.fma && f.bmi1 && f.bmi2;
    match stem.to_ascii_lowercase().as_str() {
        "cpuminer-sse2" => f.sse2 || !f.x86,
        "cpuminer-aes-sse42" => westmere,
        "cpuminer-avx" => westmere && f.avx,
        "cpuminer-avx2" => haswell,
        "cpuminer-avx2-sha" => haswell && f.sha,
        "cpuminer-avx2-sha-vaes" => haswell && f.sha && f.vaes,
        "cpuminer-avx512" => haswell && f.avx512,
        "cpuminer-avx512-sha-vaes" => haswell && f.avx512 && f.sha && f.vaes,
        _ => true,
    }
}

/// Best build present in `available` (file stems, any case). Returns the on-disk spelling.
pub fn select<'a>(f: &Features, available: &'a [String]) -> Option<&'a str> {
    LADDER
        .iter()
        .filter(|v| runs_on(f, v))
        .find_map(|v| available.iter().find(|a| a.eq_ignore_ascii_case(v)).map(|s| s.as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn zen2() -> Features {
        Features {
            x86: true,
            sse2: true,
            sse42: true,
            popcnt: true,
            aes: true,
            pclmul: true,
            avx: true,
            avx2: true,
            fma: true,
            bmi1: true,
            bmi2: true,
            sha: true,
            ..Default::default()
        }
    }

    #[test]
    fn ladder() {
        let bundle: Vec<String> = ["cpuminer-sse2", "cpuminer-avx2", "cpuminer-AVX2-SHA", "cpuminer-avx512"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(select(&zen2(), &bundle), Some("cpuminer-AVX2-SHA"));
        assert!(!runs_on(&zen2(), "cpuminer-avx512"));
        let zen4 = Features { vaes: true, avx512: true, ..zen2() };
        assert_eq!(LADDER.iter().find(|v| runs_on(&zen4, v)), Some(&"cpuminer-avx512-sha-vaes"));
        let core2 = Features { x86: true, sse2: true, ..Default::default() };
        assert_eq!(select(&core2, &bundle), Some("cpuminer-sse2"));
        assert_eq!(select(&zen2(), &["cpuminer-avx512".to_string()]), None);
        assert!(runs_on(&core2, "cpuminer-custom-build"));
        let host = detect();
        println!("host: {} [{}] cores={}", host.brand, host.summary(), host.logical_cores);
    }
}
