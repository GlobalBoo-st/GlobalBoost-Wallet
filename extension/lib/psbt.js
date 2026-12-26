// PSBT (BIP174, version 0) with the Taproot fields of BIP371: parse, edit, serialise,
// finalise and extract. Unknown fields are kept as they are.
import { concat, equal, hex, unhex, varint } from './bytes.js';
import { parse as parseTx, serialize, txid as txidOf } from './tx.js';
import { leafHash } from './script.js';

export const IN = { NON_WITNESS_UTXO: 0x00, WITNESS_UTXO: 0x01, PARTIAL_SIG: 0x02, SIGHASH_TYPE: 0x03, FINAL_SCRIPTSIG: 0x07, FINAL_SCRIPTWITNESS: 0x08, TAP_KEY_SIG: 0x13, TAP_SCRIPT_SIG: 0x14, TAP_LEAF_SCRIPT: 0x15, TAP_BIP32: 0x16, TAP_INTERNAL_KEY: 0x17, TAP_MERKLE_ROOT: 0x18 };
const MAGIC = Uint8Array.of(0x70, 0x73, 0x62, 0x74, 0xff);
const KEEP_AFTER_FINAL = new Set([IN.NON_WITNESS_UTXO, IN.WITNESS_UTXO, IN.FINAL_SCRIPTSIG, IN.FINAL_SCRIPTWITNESS]);

class Reader {
  constructor(b) { this.b = b; this.o = 0; }
  byte() { if (this.o >= this.b.length) throw new Error('PSBT: The PSBT ends too early.'); return this.b[this.o++]; }
  varint() {
    const f = this.byte();
    if (f < 0xfd) return f;
    const n = f === 0xfd ? 2 : f === 0xfe ? 4 : 8;
    let v = 0;
    for (let i = 0; i < n; i++) v += this.byte() * 2 ** (8 * i);
    return v;
  }
  take(n) { if (this.o + n > this.b.length) throw new Error('PSBT: The PSBT ends too early.'); const s = this.b.slice(this.o, this.o + n); this.o += n; return s; }
  map() {
    const out = [];
    for (;;) {
      const kl = this.varint();
      if (kl === 0) return out;
      const key = this.take(kl);
      out.push({ key, value: this.take(this.varint()) });
    }
  }
}

const writeMap = (m) => concat(...m.flatMap(({ key, value }) => [varint(key.length), key, varint(value.length), value]), Uint8Array.of(0));

export function readWitness(b) {
  const r = new Reader(b);
  return Array.from({ length: r.varint() }, () => r.take(r.varint()));
}
export const writeWitness = (items) => concat(varint(items.length), ...items.flatMap((i) => [varint(i.length), i]));

export function decodePsbt(input) {
  let b;
  if (input instanceof Uint8Array) b = input;
  else {
    const s = String(input || '').trim();
    if (/^[0-9a-f]+$/i.test(s) && s.length % 2 === 0) b = unhex(s.toLowerCase());
    else { try { b = Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); } catch { throw new Error('PSBT: That isn\u2019t a PSBT (hex or base64).'); } }
  }
  if (b.length < 6 || !equal(b.slice(0, 5), MAGIC)) throw new Error('PSBT: That isn\u2019t a PSBT.');
  const r = new Reader(b);
  r.o = 5;
  const global = r.map();
  const txField = global.find((f) => f.key.length === 1 && f.key[0] === 0x00);
  if (!txField) throw new Error('PSBT: Only version 0 PSBTs (with an unsigned transaction) are supported.');
  const tx = parseTx(hex(txField.value));
  if (tx.inputs.some((i) => i.scriptSig.length || (i.witness && i.witness.length))) throw new Error('PSBT: The unsigned transaction already has signatures.');
  const inputs = tx.inputs.map(() => r.map());
  const outputs = tx.outputs.map(() => r.map());
  if (r.o !== b.length) throw new Error('PSBT: Unexpected bytes after the PSBT.');
  return new Psbt(global, tx, inputs, outputs);
}

export class Psbt {
  constructor(global, tx, inputs, outputs) { Object.assign(this, { global, tx, inputs, outputs }); }

  static field(map, type) { return map.find((f) => f.key[0] === type); }
  static fields(map, type) { return map.filter((f) => f.key[0] === type); }
  get(i, type) { return Psbt.field(this.inputs[i], type)?.value; }
  set(i, type, value, keyData = new Uint8Array(0)) {
    const key = concat(Uint8Array.of(type), keyData);
    const m = this.inputs[i];
    const at = m.findIndex((f) => equal(f.key, key));
    if (at >= 0) m[at] = { key, value }; else m.push({ key, value });
  }

  /** { value, script } spent by input i, or null when the PSBT doesn't say. */
  prevout(i) {
    const w = this.get(i, IN.WITNESS_UTXO);
    if (w) {
      const r = new Reader(w);
      let value = 0;
      for (let k = 0; k < 8; k++) value += r.byte() * 2 ** (8 * k);
      return { value, script: r.take(r.varint()) };
    }
    const nw = this.get(i, IN.NON_WITNESS_UTXO);
    if (nw) {
      const prev = parseTx(hex(nw));
      const o = prev.outputs[this.tx.inputs[i].vout];
      return o ? { value: o.value, script: o.script } : null;
    }
    return null;
  }

  /** A full previous transaction must hash to the txid the input spends (else its amounts can't be trusted). */
  async verifyUtxos() {
    for (let i = 0; i < this.tx.inputs.length; i++) {
      const nw = this.get(i, IN.NON_WITNESS_UTXO);
      if (!nw) continue;
      const prev = parseTx(hex(nw));
      if ((await txidOf(prev)) !== this.tx.inputs[i].txid) throw new Error(`PSBT: Input ${i}'s previous transaction doesn\u2019t match the coin it spends.`);
      const w = this.get(i, IN.WITNESS_UTXO);
      if (w) {
        const o = prev.outputs[this.tx.inputs[i].vout];
        let value = 0; for (let k = 0; k < 8; k++) value += w[k] * 2 ** (8 * k);
        if (!o || o.value !== value) throw new Error(`PSBT: Input ${i} gives two different amounts for the same coin.`);
      }
    }
  }

  sighashType(i) {
    const v = this.get(i, IN.SIGHASH_TYPE);
    return v ? v[0] | (v[1] << 8) | (v[2] << 16) | (v[3] << 24) : null;
  }

  leafScripts(i) {
    return Psbt.fields(this.inputs[i], IN.TAP_LEAF_SCRIPT).map((f) => ({ control: f.key.slice(1), script: f.value.slice(0, -1), version: f.value[f.value.length - 1] }));
  }

  isFinal(i) { return !!(this.get(i, IN.FINAL_SCRIPTWITNESS) || this.get(i, IN.FINAL_SCRIPTSIG)); }

  /**
   * Finalise input i from a Taproot signature: key path [sig], or a single-key script
   * path leaf (<key> OP_CHECKSIG …) as [sig, script, control]. Returns false if it can't.
   */
  async finalize(i) {
    const keySig = this.get(i, IN.TAP_KEY_SIG);
    let witness = null;
    if (keySig) witness = [keySig];
    else {
      for (const f of Psbt.fields(this.inputs[i], IN.TAP_SCRIPT_SIG)) {
        const xonly = f.key.slice(1, 33), lh = f.key.slice(33, 65);
        for (const l of this.leafScripts(i)) {
          const singleKey = l.script[0] === 32 && equal(l.script.slice(1, 33), xonly) && l.script[33] === 0xac;
          if (singleKey && equal(await leafHash(l.script, l.version), lh)) { witness = [f.value, l.script, l.control]; break; }
        }
        if (witness) break;
      }
    }
    if (!witness) return false;
    this.inputs[i] = this.inputs[i].filter((f) => KEEP_AFTER_FINAL.has(f.key[0]));
    this.set(i, IN.FINAL_SCRIPTWITNESS, writeWitness(witness));
    return true;
  }

  toBytes() {
    return concat(MAGIC, writeMap(this.global), ...this.inputs.map(writeMap), ...this.outputs.map(writeMap));
  }
  toHex() { return hex(this.toBytes()); }

  /** The signed transaction, once every input is final. */
  extract() {
    const tx = { ...this.tx, inputs: this.tx.inputs.map((inp, i) => {
      if (!this.isFinal(i)) throw new Error(`PSBT: Input ${i} isn\u2019t signed yet.`);
      const w = this.get(i, IN.FINAL_SCRIPTWITNESS), ss = this.get(i, IN.FINAL_SCRIPTSIG);
      return { ...inp, scriptSig: ss || new Uint8Array(0), witness: w ? readWitness(w) : [] };
    }) };
    return { tx, hex: hex(serialize(tx)) };
  }
}

/** Build a PSBT around an unsigned transaction (used by the tests and by speed-up). */
export function createPsbt(tx, prevouts) {
  const unsigned = { ...tx, inputs: tx.inputs.map((i) => ({ ...i, scriptSig: new Uint8Array(0), witness: [] })) };
  const p = new Psbt([{ key: Uint8Array.of(0), value: serialize(unsigned, false) }], unsigned, tx.inputs.map(() => []), tx.outputs.map(() => []));
  prevouts.forEach((po, i) => {
    if (!po) return;
    const v = new Uint8Array(8); let n = po.value;
    for (let k = 0; k < 8; k++) { v[k] = n % 256; n = Math.floor(n / 256); }
    p.set(i, IN.WITNESS_UTXO, concat(v, varint(po.script.length), po.script));
  });
  return p;
}
