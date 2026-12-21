//! Blockchain bootstrap: a snapshot of a synced node's `blocks/` and `chainstate/`
//! folders, shipped with the wallet so a new install only syncs blocks made after
//! the snapshot. Rules for what may be unpacked live here (std-only, tested).

/// Folders of a GlobalBoost Core data directory that a bootstrap may contain.
pub const ALLOWED_DIRS: &[&str] = &["blocks", "chainstate"];

/// The relative path to unpack an archive entry to, or None if it must be skipped:
/// only files under blocks/ or chainstate/, no absolute paths, no "..", and no
/// LevelDB LOCK files (the node creates its own).
pub fn entry_path(name: &str) -> Option<Vec<String>> {
    let name = name.replace('\\', "/");
    if name.starts_with('/') || name.contains(':') || name.ends_with('/') {
        return None;
    }
    let parts: Vec<String> = name.split('/').filter(|p| !p.is_empty() && *p != ".").map(str::to_string).collect();
    if parts.len() < 2 || parts.iter().any(|p| p == "..") {
        return None;
    }
    if !ALLOWED_DIRS.contains(&parts[0].as_str()) {
        return None;
    }
    let file = parts.last()?;
    if file == "LOCK" || file == ".lock" {
        return None;
    }
    Some(parts)
}

/// A data directory is "fresh" (safe to fill from a bootstrap) when it has no
/// chain yet: neither a block index nor a chainstate. `exists` tests a path
/// relative to the data directory.
pub fn is_fresh(exists: impl Fn(&str) -> bool) -> bool {
    !exists("blocks/index") && !exists("chainstate")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_chain_files() {
        assert_eq!(entry_path("blocks/blk00000.dat").unwrap(), vec!["blocks", "blk00000.dat"]);
        assert_eq!(entry_path("blocks/index/000123.ldb").unwrap().len(), 3);
        assert_eq!(entry_path("chainstate\\CURRENT").unwrap(), vec!["chainstate", "CURRENT"]);
        for bad in [
            "wallets/wallet.dat",
            "BSTY_Wallet/wallet.dat",
            "peers.dat",
            "../evil",
            "blocks/../../evil",
            "/etc/passwd",
            "C:/Windows/x",
            "blocks/",
            "chainstate/LOCK",
            "blocks/index/LOCK",
            "globalboost.conf",
            "blocks",
        ] {
            assert!(entry_path(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn fresh_only_without_a_chain() {
        assert!(is_fresh(|_| false));
        assert!(!is_fresh(|p| p == "chainstate"));
        assert!(!is_fresh(|p| p == "blocks/index"));
        assert!(is_fresh(|p| p == "wallets")); // a wallet alone doesn't count
    }
}
