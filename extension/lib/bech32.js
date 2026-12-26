// Bech32 (BIP173) and Bech32m (BIP350) encoding, following the reference implementation.

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32M = 0x2bc830a3;

function polymod(values) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= G[i];
  }
  return chk >>> 0;
}

const hrpExpand = (hrp) => [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];

function checksum(hrp, data, spec) {
  const pm = polymod([...hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ spec;
  return Array.from({ length: 6 }, (_, i) => (pm >>> (5 * (5 - i))) & 31);
}

function convertBits(data, from, to, pad) {
  let acc = 0, bits = 0;
  const out = [], maxv = (1 << to) - 1;
  for (const v of data) {
    if (v < 0 || v >> from) return null;
    acc = (acc << from) | v;
    bits += from;
    while (bits >= to) { bits -= to; out.push((acc >> bits) & maxv); }
  }
  if (pad) { if (bits) out.push((acc << (to - bits)) & maxv); }
  else if (bits >= from || ((acc << (to - bits)) & maxv)) return null;
  return out;
}

function decodeRaw(s) {
  if (s.length > 90) return null;
  const lower = s.toLowerCase();
  if (s !== lower && s !== s.toUpperCase()) return null;
  const pos = lower.lastIndexOf('1');
  if (pos < 1 || pos + 7 > lower.length) return null;
  const hrp = lower.slice(0, pos);
  for (const c of hrp) if (c.charCodeAt(0) < 33 || c.charCodeAt(0) > 126) return null;
  const data = [];
  for (const c of lower.slice(pos + 1)) {
    const d = CHARSET.indexOf(c);
    if (d < 0) return null;
    data.push(d);
  }
  const pm = polymod([...hrpExpand(hrp), ...data]);
  const spec = pm === 1 ? 1 : pm === BECH32M ? BECH32M : 0;
  if (!spec) return null;
  return { hrp, data: data.slice(0, -6), spec };
}

/** Encode a segwit address (v0 → bech32, v1+ → bech32m). */
export function encodeSegwit(hrp, version, program) {
  const data = [version, ...convertBits(program, 8, 5, true)];
  const spec = version === 0 ? 1 : BECH32M;
  return hrp + '1' + [...data, ...checksum(hrp, data, spec)].map((d) => CHARSET[d]).join('');
}

/** Decode a segwit address for `hrp`. Returns { version, program } or null. */
export function decodeSegwit(hrp, addr) {
  const d = decodeRaw(addr);
  if (!d || d.hrp !== hrp || !d.data.length) return null;
  const version = d.data[0];
  if (version > 16) return null;
  const prog = convertBits(d.data.slice(1), 5, 8, false);
  if (!prog || prog.length < 2 || prog.length > 40) return null;
  if (version === 0 && prog.length !== 20 && prog.length !== 32) return null;
  if ((version === 0 && d.spec !== 1) || (version !== 0 && d.spec !== BECH32M)) return null;
  return { version, program: Uint8Array.from(prog) };
}

/** The human-readable part of a bech32 string, or null. */
export function hrpOf(addr) {
  const d = decodeRaw(addr);
  return d ? d.hrp : null;
}
