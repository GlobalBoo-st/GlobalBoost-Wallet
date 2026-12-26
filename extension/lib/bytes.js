// Byte helpers and hashes. Hashing goes through WebCrypto (crypto.subtle), which works in
// extension pages, the service worker and Node 20+.

const subtle = globalThis.crypto.subtle;

export const te = new TextEncoder();

export function hex(b) {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export function unhex(s) {
  if (typeof s !== 'string' || s.length % 2 || /[^0-9a-f]/i.test(s)) throw new Error('bad hex');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function equal(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

export function u32le(n) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}

export function u64le(n) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return b;
}

export function varint(n) {
  if (n < 0xfd) return Uint8Array.of(n);
  if (n <= 0xffff) return Uint8Array.of(0xfd, n & 255, n >> 8);
  if (n <= 0xffffffff) return concat(Uint8Array.of(0xfe), u32le(n));
  return concat(Uint8Array.of(0xff), u64le(n));
}

export const reverse = (b) => Uint8Array.from(b).reverse();

export async function sha256(b) {
  return new Uint8Array(await subtle.digest('SHA-256', b));
}

export async function sha256d(b) {
  return sha256(await sha256(b));
}

const tagCache = new Map();
/** BIP340 tagged hash: sha256(sha256(tag) || sha256(tag) || msg). */
export async function taggedHash(tag, ...msg) {
  let t = tagCache.get(tag);
  if (!t) { t = await sha256(te.encode(tag)); tagCache.set(tag, t); }
  return sha256(concat(t, t, ...msg));
}

export async function hmacSha512(key, data) {
  const k = await subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  return new Uint8Array(await subtle.sign('HMAC', k, data));
}

export async function pbkdf2(hash, password, salt, iterations, bytes) {
  const k = await subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash, salt, iterations }, k, bytes * 8));
}

export function randomBytes(n) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

export function bytesToBigInt(b) {
  return b.length ? BigInt('0x' + hex(b)) : 0n;
}

export function bigIntTo32(n) {
  return unhex(n.toString(16).padStart(64, '0'));
}
