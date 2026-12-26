// BIP32 private key derivation over secp256k1 (the curve maths comes from noble-secp256k1).
import { Point } from './secp256k1.js';
import { bigIntTo32, bytesToBigInt, concat, hmacSha512, te } from './bytes.js';

const N = Point.CURVE().n;
const HARDENED = 0x80000000;

const ser32 = (i) => Uint8Array.of(i >>> 24, (i >>> 16) & 255, (i >>> 8) & 255, i & 255);

export function publicKey(priv) {
  return Point.BASE.multiply(bytesToBigInt(priv)).toBytes(true);
}

export class HDKey {
  constructor(key, chainCode, depth = 0, index = 0) {
    Object.assign(this, { key, chainCode, depth, index });
  }

  static async fromSeed(seed) {
    const I = await hmacSha512(te.encode('Bitcoin seed'), seed);
    const k = bytesToBigInt(I.slice(0, 32));
    if (k === 0n || k >= N) throw new Error('invalid seed');
    return new HDKey(I.slice(0, 32), I.slice(32));
  }

  get publicKey() {
    return (this._pub ||= publicKey(this.key));
  }

  async child(index) {
    const data = index >= HARDENED ? concat(Uint8Array.of(0), this.key, ser32(index)) : concat(this.publicKey, ser32(index));
    const I = await hmacSha512(this.chainCode, data);
    const il = bytesToBigInt(I.slice(0, 32));
    const k = (il + bytesToBigInt(this.key)) % N;
    if (il >= N || k === 0n) return this.child(index + 1); // astronomically unlikely; BIP32 says skip
    return new HDKey(bigIntTo32(k), I.slice(32), this.depth + 1, index);
  }

  /** Derive a path like "m/86'/0'/0'/0/5". */
  async derive(path) {
    const parts = path.split('/');
    if (parts[0] !== 'm') throw new Error('path must start with m');
    let k = this;
    for (const p of parts.slice(1)) {
      const hard = p.endsWith("'") || p.endsWith('h');
      const n = Number(hard ? p.slice(0, -1) : p);
      if (!Number.isInteger(n) || n < 0 || n >= HARDENED) throw new Error('bad path');
      k = await k.child(hard ? n + HARDENED : n);
    }
    return k;
  }
}

export { HARDENED };
