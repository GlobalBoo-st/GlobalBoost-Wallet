// Transactions: serialisation, txid, and the BIP341 signature message for key-path spends.
import { concat, reverse, sha256, sha256d, taggedHash, u32le, u64le, unhex, varint, hex } from './bytes.js';

/** tx = { version, locktime, inputs: [{ txid, vout, sequence, witness?: Uint8Array[] }], outputs: [{ value, script }] } */
export function serialize(tx, withWitness = true) {
  const witness = withWitness && tx.inputs.some((i) => i.witness && i.witness.length);
  const parts = [u32le(tx.version)];
  if (witness) parts.push(Uint8Array.of(0, 1));
  parts.push(varint(tx.inputs.length));
  for (const i of tx.inputs) { const ss = i.scriptSig || new Uint8Array(0); parts.push(reverse(unhex(i.txid)), u32le(i.vout), varint(ss.length), ss, u32le(i.sequence >>> 0)); }
  parts.push(varint(tx.outputs.length));
  for (const o of tx.outputs) parts.push(u64le(o.value), varint(o.script.length), o.script);
  if (witness) for (const i of tx.inputs) {
    const w = i.witness || [];
    parts.push(varint(w.length));
    for (const item of w) parts.push(varint(item.length), item);
  }
  parts.push(u32le(tx.locktime >>> 0));
  return concat(...parts);
}

export async function txid(tx) {
  return hex(reverse(await sha256d(serialize(tx, false))));
}

const SIGHASH_DEFAULT = 0, SIGHASH_ALL = 1, SIGHASH_NONE = 2, SIGHASH_SINGLE = 3, ANYONECANPAY = 0x80;

/**
 * BIP341 SigMsg, and the TapSighash of it. Key path by default (ext_flag 0); pass the
 * tapleaf hash for a script-path spend (ext_flag 1, BIP342). No annex.
 * prevouts: [{ value, script }] for every input.
 */
export async function sigMsg(tx, index, prevouts, hashType = SIGHASH_DEFAULT, leafHash = null) {
  if (![0, 1, 2, 3, 0x81, 0x82, 0x83].includes(hashType)) throw new Error('bad hash type');
  const out = hashType & 3, acp = hashType & ANYONECANPAY;
  const parts = [Uint8Array.of(0), Uint8Array.of(hashType), u32le(tx.version), u32le(tx.locktime >>> 0)];
  if (!acp) {
    parts.push(await sha256(concat(...tx.inputs.map((i) => concat(reverse(unhex(i.txid)), u32le(i.vout))))));
    parts.push(await sha256(concat(...prevouts.map((p) => u64le(p.value)))));
    parts.push(await sha256(concat(...prevouts.map((p) => concat(varint(p.script.length), p.script)))));
    parts.push(await sha256(concat(...tx.inputs.map((i) => u32le(i.sequence >>> 0)))));
  }
  if (out !== SIGHASH_NONE && out !== SIGHASH_SINGLE) {
    parts.push(await sha256(concat(...tx.outputs.map((o) => concat(u64le(o.value), varint(o.script.length), o.script)))));
  }
  parts.push(Uint8Array.of(leafHash ? 2 : 0)); // spend_type = ext_flag * 2 (no annex)
  if (acp) {
    const i = tx.inputs[index], p = prevouts[index];
    parts.push(reverse(unhex(i.txid)), u32le(i.vout), u64le(p.value), varint(p.script.length), p.script, u32le(i.sequence >>> 0));
  } else {
    parts.push(u32le(index));
  }
  if (out === SIGHASH_SINGLE) {
    const o = tx.outputs[index];
    if (!o) throw new Error('SIGHASH_SINGLE without a matching output');
    parts.push(await sha256(concat(u64le(o.value), varint(o.script.length), o.script)));
  }
  if (leafHash) parts.push(leafHash, Uint8Array.of(0), u32le(0xffffffff)); // tapleaf hash, key_version 0, no OP_CODESEPARATOR
  return concat(...parts);
}

export async function sigHash(tx, index, prevouts, hashType = SIGHASH_DEFAULT, leafHash = null) {
  return taggedHash('TapSighash', await sigMsg(tx, index, prevouts, hashType, leafHash));
}

/** Virtual size: (3 × stripped size + full size) / 4, rounded up. */
export function vsize(tx) {
  return Math.ceil((serialize(tx, false).length * 3 + serialize(tx, true).length) / 4);
}

export const SEQUENCE_RBF = 0xfffffffd;
export { SIGHASH_DEFAULT, SIGHASH_ALL };

/** Parse a serialised transaction (with or without witness). */
export function parse(hexs) {
  const b = unhex(hexs);
  let o = 0;
  const dv = new DataView(b.buffer);
  const u32 = () => { const v = dv.getUint32(o, true); o += 4; return v; };
  const vi = () => {
    const f = b[o++];
    if (f < 0xfd) return f;
    if (f === 0xfd) { const v = dv.getUint16(o, true); o += 2; return v; }
    if (f === 0xfe) return u32();
    const v = Number(dv.getBigUint64(o, true)); o += 8; return v;
  };
  const take = (n) => { const s = b.slice(o, o + n); o += n; return s; };
  const version = u32();
  let segwit = false;
  if (b[o] === 0 && b[o + 1] === 1) { segwit = true; o += 2; }
  const inputs = Array.from({ length: vi() }, () => {
    const id = hex(reverse(take(32))), vout = u32(), scriptSig = take(vi()); return { txid: id, vout, scriptSig, sequence: u32() };
  });
  const outputs = Array.from({ length: vi() }, () => {
    const value = Number(dv.getBigUint64(o, true)); o += 8; return { value, script: take(vi()) };
  });
  if (segwit) for (const i of inputs) i.witness = Array.from({ length: vi() }, () => take(vi()));
  const locktime = u32();
  if (o !== b.length) throw new Error('trailing bytes');
  return { version, locktime, inputs, outputs };
}
