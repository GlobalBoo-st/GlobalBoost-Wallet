// Scripts: data pushes, the ord inscription envelope and single-leaf Taproot trees
// (the same construction as mobile/core/src/inscribe.rs and bsty-ord's `wallet inscribe`).
import { concat, taggedHash, te, varint } from './bytes.js';

export const OP = { FALSE: 0x00, PUSHDATA1: 0x4c, PUSHDATA2: 0x4d, IF: 0x63, ENDIF: 0x68, CHECKSIG: 0xac, RETURN: 0x6a };
export const MAX_ELEMENT = 520;
export const POSTAGE = 10_000;
export const MAX_BODY = 389_000;
export const LEAF_VERSION = 0xc0;

/** A data push as rust-bitcoin's push_slice writes it (no OP_n shortcuts, so [1] is 01 01). */
export function push(data) {
  const n = data.length;
  if (n < OP.PUSHDATA1) return concat(Uint8Array.of(n), data);
  if (n <= 0xff) return concat(Uint8Array.of(OP.PUSHDATA1, n), data);
  if (n <= MAX_ELEMENT) return concat(Uint8Array.of(OP.PUSHDATA2, n & 0xff, n >> 8), data);
  throw new Error('script element too large');
}

/** <key> OP_CHECKSIG OP_FALSE OP_IF "ord" 1 <content type> 0 <body chunks…> OP_ENDIF */
export function revealScript(xonly, contentType, body) {
  const parts = [push(xonly), Uint8Array.of(OP.CHECKSIG, OP.FALSE, OP.IF), push(te.encode('ord')), push(Uint8Array.of(1)), push(te.encode(contentType)), push(new Uint8Array(0))];
  for (let i = 0; i < body.length; i += MAX_ELEMENT) parts.push(push(body.subarray(i, i + MAX_ELEMENT)));
  parts.push(Uint8Array.of(OP.ENDIF));
  return concat(...parts);
}

export function checkContent(contentType, body) {
  if (!body || !body.length) throw new Error('AMOUNT: There\u2019s nothing to inscribe.');
  if (body.length > MAX_BODY) throw new Error(`AMOUNT: That\u2019s ${Math.ceil(body.length / 1000)} KB. The most one inscription can hold is 389 KB.`);
  if (!contentType || contentType.length > 100 || !/^[\x20-\x7e]+$/.test(contentType) || !contentType.includes('/')) throw new Error('AMOUNT: Unknown content type.');
}

/** BIP341 tapleaf hash of a tapscript leaf. With one leaf it is also the merkle root. */
export function leafHash(script, version = LEAF_VERSION) {
  return taggedHash('TapLeaf', Uint8Array.of(version), varint(script.length), script);
}

/** Control block for a single-leaf tree: (leaf version | output key parity) || internal key. */
export function controlBlock(internal, outputParity, version = LEAF_VERSION) {
  return concat(Uint8Array.of(version | outputParity), internal);
}

/** BRC-20 transfer inscription body, as UniSat writes it. */
export function brc20Transfer(tick, amt) {
  return te.encode(JSON.stringify({ p: 'brc-20', op: 'transfer', tick, amt: String(amt) }));
}
