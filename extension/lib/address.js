// GlobalBoost-Y addresses: gb1q… (segwit v0), gb1p… (taproot), and legacy X…/Y… and x…/y….
import { decodeSegwit, encodeSegwit, hrpOf } from './bech32.js';
import { concat, equal, sha256d } from './bytes.js';

export const NETWORKS = {
  main: { name: 'main', hrp: 'gb', coin: 0, p2pkh: 77, p2sh: 139 },
  regtest: { name: 'regtest', hrp: 'gbrt', coin: 1, p2pkh: 111, p2sh: 196 },
};

export const taprootAddress = (net, outputKey) => encodeSegwit(net.hrp, 1, outputKey);

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58decode(s) {
  let n = 0n;
  for (const c of s) {
    const i = B58.indexOf(c);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  let hexs = n.toString(16);
  if (hexs.length % 2) hexs = '0' + hexs;
  const body = n === 0n ? [] : hexs.match(/../g).map((h) => parseInt(h, 16));
  const zeros = s.match(/^1*/)[0].length;
  return Uint8Array.from([...new Array(zeros).fill(0), ...body]);
}

class AddressError extends Error {}
const bad = (m) => new AddressError('ADDRESS: ' + m);

/** Turn an address into its output script, or throw a readable error. */
export async function scriptFor(net, address) {
  const a = String(address || '').trim();
  if (!a) throw bad('Enter the address to send to.');
  // bech32 strings: the part before the last "1" (even when the checksum is wrong)
  const hrp = hrpOf(a) || (/^[a-z]{2,4}1[02-9ac-hj-np-z]{6,}$/i.test(a) ? a.slice(0, a.lastIndexOf('1')).toLowerCase() : null);
  if (hrp) {
    if (hrp !== net.hrp) throw bad(hrp === 'bc' || hrp === 'tb' ? 'That\u2019s a Bitcoin address, not a GlobalBoost one.' : 'That address is for a different network.');
    const d = decodeSegwit(net.hrp, a);
    if (!d) throw bad('That isn\u2019t a GlobalBoost address. Check it for typos.');
    return concat(Uint8Array.of(d.version ? 0x50 + d.version : 0, d.program.length), d.program);
  }
  const raw = base58decode(a);
  if (raw && raw.length === 25) {
    const sum = (await sha256d(raw.slice(0, 21))).slice(0, 4);
    if (equal(sum, raw.slice(21))) {
      const h = raw.slice(1, 21);
      if (raw[0] === net.p2pkh) return concat(Uint8Array.of(0x76, 0xa9, 0x14), h, Uint8Array.of(0x88, 0xac));
      if (raw[0] === net.p2sh) return concat(Uint8Array.of(0xa9, 0x14), h, Uint8Array.of(0x87));
      throw bad('That address is for a different coin or network.');
    }
  }
  throw bad('That isn\u2019t a GlobalBoost address.');
}

export function base58encode(b) {
  let n = 0n;
  for (const x of b) n = n * 256n + BigInt(x);
  let s = '';
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const x of b) { if (x !== 0) break; s = '1' + s; }
  return s;
}

/** The address an output script pays, or null for scripts with no address (OP_RETURN, bare). */
export async function addressOf(net, script) {
  const s = script;
  if ((s[0] === 0 || (s[0] >= 0x51 && s[0] <= 0x60)) && s.length >= 4 && s.length <= 42 && s[1] === s.length - 2) {
    return encodeSegwit(net.hrp, s[0] === 0 ? 0 : s[0] - 0x50, s.slice(2));
  }
  const b58 = async (ver, h) => { const body = concat(Uint8Array.of(ver), h); return base58encode(concat(body, (await sha256d(body)).slice(0, 4))); };
  if (s.length === 25 && s[0] === 0x76 && s[1] === 0xa9 && s[2] === 0x14 && s[23] === 0x88 && s[24] === 0xac) return b58(net.p2pkh, s.slice(3, 23));
  if (s.length === 23 && s[0] === 0xa9 && s[1] === 0x14 && s[22] === 0x87) return b58(net.p2sh, s.slice(2, 22));
  return null;
}

/** A private key typed by the user: 64 hex characters, or WIF (checksum checked, version byte not). */
export async function parsePrivateKey(text) {
  const t = String(text || '').trim();
  if (/^[0-9a-f]{64}$/i.test(t)) return Uint8Array.from(t.match(/../g), (h) => parseInt(h, 16));
  const raw = base58decode(t);
  if (raw && (raw.length === 37 || (raw.length === 38 && raw[33] === 1))) {
    const body = raw.slice(0, -4);
    if (equal((await sha256d(body)).slice(0, 4), raw.slice(-4))) return body.slice(1, 33);
  }
  throw new Error('KEY: That isn\u2019t a private key. Paste 64 hex characters or a WIF key.');
}
