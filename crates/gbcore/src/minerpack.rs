//! The optional miner package: the official cpuminer-opt Windows build, downloaded
//! on request instead of shipping inside the wallet installer (antivirus tools flag
//! every CPU miner, so keeping it out of the installer keeps the wallet clean).
//!
//! The archive is pinned by SHA-256: only the exact official file is installed.

use crate::sha256::sha256;

pub const VERSION: &str = "cpuminer-opt 26.1";
/// Official JayDDee release zip, mirrored unchanged on GlobalBoo-st/CPU_Miner_JayDee
/// (public GitHub, no sign-in needed). The SHA-256 below is the official one.
pub const URL: &str = "https://github.com/GlobalBoo-st/CPU_Miner_JayDee/releases/download/v26.1/cpuminer-opt-26.1-windows.zip";
pub const SHA256: &str = "caf59deb12831e40475c5245a76bf42f9ba2ff620065be5386b80ec55c998e9c";
/// The archive is about 13 MB; anything far larger isn't it.
pub const MAX_BYTES: usize = 100 * 1024 * 1024;
/// Files that must be present after unpacking.
pub const REQUIRED: &[&str] = &[
    "libcurl-4.dll",
    "libgcc_s_seh-1.dll",
    "libstdc++-6.dll",
    "libwinpthread-1.dll",
    "zlib1.dll",
    "cpuminer-sse2.exe",
];

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Is this the official archive?
pub fn verify(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() > MAX_BYTES {
        return Err("The file is far too large to be the miner package.".into());
    }
    let got = hex(&sha256(bytes));
    if got != SHA256 {
        return Err(format!("This isn't the official {VERSION} package (SHA-256 {got}). Nothing was installed."));
    }
    Ok(())
}

/// Should a file from the archive (any folder inside it) be installed? Returns the
/// plain file name to install it as. Only the miner builds, their DLLs and docs.
pub fn wanted_file(path_in_zip: &str) -> Option<String> {
    let name = path_in_zip.rsplit(['/', '\\']).next()?.to_string();
    if name.is_empty() || name.contains("..") {
        return None;
    }
    let l = name.to_ascii_lowercase();
    let ok = (l.starts_with("cpuminer-") && l.ends_with(".exe"))
        || l.ends_with(".dll")
        || matches!(l.as_str(), "readme.txt" | "readme.md" | "release_notes" | "verthash-help.txt");
    ok.then_some(name)
}

/// Which required files are missing from a list of installed names?
pub fn missing<'a>(installed: &[String]) -> Vec<&'a str> {
    REQUIRED.iter().copied().filter(|r| !installed.iter().any(|i| i.eq_ignore_ascii_case(r))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_only_miner_files() {
        assert_eq!(wanted_file("cpuminer-opt-26.1/cpuminer-avx2.exe").as_deref(), Some("cpuminer-avx2.exe"));
        assert_eq!(wanted_file("x\\libcurl-4.dll").as_deref(), Some("libcurl-4.dll"));
        assert_eq!(wanted_file("README.txt").as_deref(), Some("README.txt"));
        assert_eq!(wanted_file("evil.bat"), None);
        assert_eq!(wanted_file("start.cmd"), None);
        assert_eq!(wanted_file("dir/"), None);
        assert_eq!(wanted_file("cpuminer.conf"), None);
    }

    #[test]
    fn verifies_by_hash() {
        assert!(verify(b"not the zip").is_err());
        assert_eq!(hex(&sha256(b"abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn reports_missing() {
        let have: Vec<String> = REQUIRED.iter().skip(1).map(|s| s.to_uppercase()).collect();
        assert_eq!(missing(&have), vec!["libcurl-4.dll"]);
    }
}
