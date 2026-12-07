//! GlobalBoost-Y address checks (from `src/kernel/chainparams.cpp`, branch 25.x):
//!
//! | network | P2PKH | P2SH | bech32 hrp |
//! |---|---|---|---|
//! | main    | 77 (`X`/`Y`) | 139 (`x`/`y`) | `gb` |
//! | test    | 65  | 196 | `tb` |
//!
//! When the node is running, the app asks it (`validateaddress`) instead; this is
//! the offline check used for instant inline validation.

use crate::sha256::sha256d;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AddressKind {
    P2pkh,
    P2sh,
    Witness { version: u8 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Network {
    Main,
    Test,
}

const B58: &[u8] = b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BECH32: &[u8] = b"qpzry9x8gf2tvdw0s3jn54khce6mua7l";

fn base58_decode(s: &str) -> Option<Vec<u8>> {
    let mut bytes: Vec<u8> = Vec::new(); // little-endian big number
    for c in s.bytes() {
        let mut carry = B58.iter().position(|&b| b == c)? as u32;
        for b in bytes.iter_mut() {
            carry += (*b as u32) * 58;
            *b = (carry & 0xff) as u8;
            carry >>= 8;
        }
        while carry > 0 {
            bytes.push((carry & 0xff) as u8);
            carry >>= 8;
        }
    }
    let zeros = s.bytes().take_while(|&c| c == b'1').count();
    bytes.extend(std::iter::repeat_n(0, zeros));
    bytes.reverse();
    Some(bytes)
}

fn bech32_polymod(values: &[u8]) -> u32 {
    const GEN: [u32; 5] = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    let mut chk: u32 = 1;
    for &v in values {
        let top = chk >> 25;
        chk = ((chk & 0x1ffffff) << 5) ^ v as u32;
        for (i, g) in GEN.iter().enumerate() {
            if (top >> i) & 1 == 1 {
                chk ^= g;
            }
        }
    }
    chk
}

fn segwit_decode(addr: &str, hrp: &str) -> Option<u8> {
    if addr.len() > 90 {
        return None;
    }
    let lower = addr.to_ascii_lowercase();
    if addr != lower && addr != addr.to_ascii_uppercase() {
        return None; // mixed case
    }
    let pos = lower.rfind('1')?;
    if &lower[..pos] != hrp || pos + 7 > lower.len() {
        return None;
    }
    let data: Vec<u8> = lower[pos + 1..]
        .bytes()
        .map(|c| BECH32.iter().position(|&b| b == c).map(|p| p as u8))
        .collect::<Option<_>>()?;
    let mut v: Vec<u8> = hrp.bytes().map(|b| b >> 5).collect();
    v.push(0);
    v.extend(hrp.bytes().map(|b| b & 31));
    v.extend(&data);
    let pm = bech32_polymod(&v);
    let witver = data[0];
    let ok_const = if witver == 0 { 1 } else { 0x2bc830a3 }; // bech32 / bech32m
    if pm != ok_const || witver > 16 {
        return None;
    }
    // program length from 5-bit groups (excluding version + 6 checksum chars)
    let groups = data.len() - 7;
    let bits = groups * 5;
    let prog_len = bits / 8;
    if bits % 8 >= 5 || !(2..=40).contains(&prog_len) || (witver == 0 && prog_len != 20 && prog_len != 32) {
        return None;
    }
    Some(witver)
}

/// Fully checked decode (checksum included). `None` if not a valid address for `net`.
pub fn classify(addr: &str, net: Network) -> Option<AddressKind> {
    let addr = addr.trim();
    let (pkh, sh, hrp) = match net {
        Network::Main => (77u8, 139u8, "gb"),
        Network::Test => (65, 196, "tb"),
    };
    if addr.to_ascii_lowercase().starts_with(&format!("{hrp}1")) {
        return segwit_decode(addr, hrp).map(|version| AddressKind::Witness { version });
    }
    if !(26..=35).contains(&addr.len()) {
        return None;
    }
    let raw = base58_decode(addr)?;
    if raw.len() != 25 {
        return None;
    }
    let check = sha256d(&raw[..21]);
    if check[..4] != raw[21..] {
        return None;
    }
    match raw[0] {
        v if v == pkh => Some(AddressKind::P2pkh),
        v if v == sh => Some(AddressKind::P2sh),
        _ => None,
    }
}

pub fn is_valid(addr: &str, net: Network) -> bool {
    classify(addr, net).is_some()
}

#[cfg(test)]
pub(crate) fn encode_base58check(version: u8, payload: &[u8; 20]) -> String {
    let mut raw = vec![version];
    raw.extend_from_slice(payload);
    let c = sha256d(&raw);
    raw.extend_from_slice(&c[..4]);
    let mut digits: Vec<u8> = vec![0];
    for &b in &raw {
        let mut carry = b as u32;
        for d in digits.iter_mut() {
            carry += (*d as u32) << 8;
            *d = (carry % 58) as u8;
            carry /= 58;
        }
        while carry > 0 {
            digits.push((carry % 58) as u8);
            carry /= 58;
        }
    }
    let mut s: String = raw.iter().take_while(|&&b| b == 0).map(|_| '1').collect();
    s.extend(digits.iter().rev().skip_while(|&&d| d == 0).map(|&d| B58[d as usize] as char));
    s
}

#[cfg(test)]
pub(crate) fn encode_bech32(hrp: &str, witver: u8, prog: &[u8]) -> String {
    let mut data = vec![witver];
    let (mut acc, mut bits) = (0u32, 0u32);
    for &b in prog {
        acc = (acc << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            data.push(((acc >> bits) & 31) as u8);
        }
    }
    if bits > 0 {
        data.push(((acc << (5 - bits)) & 31) as u8);
    }
    let mut v: Vec<u8> = hrp.bytes().map(|b| b >> 5).collect();
    v.push(0);
    v.extend(hrp.bytes().map(|b| b & 31));
    v.extend(&data);
    v.extend([0u8; 6]);
    let k = if witver == 0 { 1 } else { 0x2bc830a3 };
    let pm = bech32_polymod(&v) ^ k;
    for i in 0..6 {
        data.push(((pm >> (5 * (5 - i))) & 31) as u8);
    }
    format!("{hrp}1{}", data.iter().map(|&d| BECH32[d as usize] as char).collect::<String>())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base58_prefixes_and_checksum() {
        let p = [0x11u8; 20];
        let y = encode_base58check(77, &p);
        assert!(y.starts_with('X') || y.starts_with('Y'), "{y}");
        assert_eq!(classify(&y, Network::Main), Some(AddressKind::P2pkh));
        let s = encode_base58check(139, &p);
        assert!(s.starts_with('x') || s.starts_with('y'), "{s}");
        assert_eq!(classify(&s, Network::Main), Some(AddressKind::P2sh));
        // flip one char -> checksum fails
        let mut bad: Vec<char> = y.chars().collect();
        bad[10] = if bad[10] == 'a' { 'b' } else { 'a' };
        assert_eq!(classify(&bad.iter().collect::<String>(), Network::Main), None);
        // bitcoin P2PKH (version 0) is not BSTY
        assert_eq!(classify(&encode_base58check(0, &p), Network::Main), None);
        // testnet
        assert_eq!(classify(&encode_base58check(65, &p), Network::Test), Some(AddressKind::P2pkh));
    }

    #[test]
    fn bech32_gb() {
        let a = encode_bech32("gb", 0, &[0x22; 20]);
        assert!(a.starts_with("gb1q"));
        assert_eq!(classify(&a, Network::Main), Some(AddressKind::Witness { version: 0 }));
        assert_eq!(classify(&a.to_uppercase(), Network::Main), Some(AddressKind::Witness { version: 0 }));
        let tr = encode_bech32("gb", 1, &[0x33; 32]); // bech32m
        assert_eq!(classify(&tr, Network::Main), Some(AddressKind::Witness { version: 1 }));
        let mut bad = a.clone();
        bad.pop();
        bad.push(if a.ends_with('q') { 'p' } else { 'q' });
        assert_eq!(classify(&bad, Network::Main), None);
        assert_eq!(classify(&encode_bech32("bc", 0, &[0x22; 20]), Network::Main), None);
        // BIP173 bitcoin vector decodes with hrp bc
        assert_eq!(segwit_decode("BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4", "bc"), Some(0));
    }
}
