//! Inscription details (from the indexer's JSON API) and previews (from the public
//! site, which hides anything its moderators hid). Previews come back as data, so
//! the app never loads inscription content from the network itself.

use crate::{Error, Result};
use serde_json::{json, Value};
use std::io::Read;
use std::time::Duration;

pub const API_URL: &str = "https://ord-api.globalboo.st";
const THUMB_MAX: u64 = 400_000;
const TEXT_PREVIEW: usize = 600;

pub fn valid_id(id: &str) -> bool {
    id.is_ascii()
        && id.len() > 65
        && id.len() < 80
        && id.as_bytes()[64] == b'i'
        && id[..64].bytes().all(|b| b.is_ascii_hexdigit())
        && id[65..].bytes().all(|b| b.is_ascii_digit())
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout(Duration::from_secs(30))
        .user_agent(concat!("GlobalBoost-Android/", env!("CARGO_PKG_VERSION")))
        .build()
}

/// Number, type, size, height and time of one inscription.
pub fn details(api_url: &str, id: &str) -> Result<Value> {
    if !valid_id(id) {
        return Err(Error::Internal("not an inscription ID".into()));
    }
    let j: Value = agent()
        .get(&format!("{}/inscription/{id}", api_url.trim_end_matches('/')))
        .set("Accept", "application/json")
        .call()
        .map_err(|e| Error::Api(format!("couldn't load inscription details: {e}")))?
        .into_json()
        .map_err(|e| Error::Api(e.to_string()))?;
    Ok(json!({
        "id": id,
        "number": j.get("number"),
        "contentType": j.get("content_type"),
        "contentLength": j.get("content_length"),
        "height": j.get("height"),
        "timestamp": j.get("timestamp"),
        "value": j.get("value"),
    }))
}

/// A preview: `{kind: image, src}` (data: URL), `{kind: text, text}`, `{kind: other, type}` or `{kind: hidden}`.
pub fn thumb(site_url: &str, id: &str) -> Result<Value> {
    if !valid_id(id) {
        return Err(Error::Internal("not an inscription ID".into()));
    }
    let resp = match agent().get(&format!("{}/content/{id}", site_url.trim_end_matches('/'))).call() {
        Ok(r) => r,
        Err(ureq::Error::Status(404 | 410 | 451, _)) => return Ok(json!({ "kind": "hidden" })),
        Err(e) => return Err(Error::Api(format!("couldn't load the preview: {e}"))),
    };
    let ctype = resp.content_type().to_ascii_lowercase();
    let mut bytes = Vec::new();
    resp.into_reader().take(THUMB_MAX + 1).read_to_end(&mut bytes).map_err(|e| Error::Api(e.to_string()))?;
    let too_big = bytes.len() as u64 > THUMB_MAX;
    Ok(if ctype.starts_with("image/") && !too_big {
        json!({ "kind": "image", "src": format!("data:{ctype};base64,{}", base64(&bytes)) })
    } else if ctype.starts_with("text/") || ctype.contains("json") || ctype.contains("yaml") || ctype.contains("javascript") {
        let text = String::from_utf8_lossy(&bytes[..bytes.len().min(TEXT_PREVIEW * 4)]);
        json!({ "kind": "text", "text": text.chars().take(TEXT_PREVIEW).collect::<String>(), "type": ctype })
    } else {
        json!({ "kind": "other", "type": ctype })
    })
}

pub fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

/// Decode standard base64 (with or without padding; whitespace ignored).
pub fn base64_decode(s: &str) -> Result<Vec<u8>> {
    fn val(c: u8) -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32)
    }
    let clean: Vec<u8> = s.bytes().filter(|c| !c.is_ascii_whitespace() && *c != b'=').collect();
    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
    for chunk in clean.chunks(4) {
        let mut n = 0u32;
        for (i, c) in chunk.iter().enumerate() {
            n |= val(*c).ok_or_else(|| Error::Internal("bad base64".into()))? << (18 - 6 * i);
        }
        out.push((n >> 16) as u8);
        if chunk.len() > 2 {
            out.push((n >> 8) as u8);
        }
        if chunk.len() > 3 {
            out.push(n as u8);
        }
        if chunk.len() == 1 {
            return Err(Error::Internal("bad base64".into()));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_and_base64() {
        assert!(valid_id(&("ab".repeat(32) + "i0")));
        assert!(!valid_id("abc"));
        assert!(!valid_id(&("zz".repeat(32) + "i0")));
        assert_eq!(base64(b"hello"), "aGVsbG8=");
        assert_eq!(base64(b"hi!"), "aGkh");
        assert_eq!(base64(b""), "");
        for data in [&b"hello"[..], b"hi!", b"a", b"", &[0u8, 255, 128, 7, 9]] {
            assert_eq!(base64_decode(&base64(data)).unwrap(), data);
        }
        assert!(base64_decode("a").is_err());
        assert!(base64_decode("@@@@").is_err());
    }
}
