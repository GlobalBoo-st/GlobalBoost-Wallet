// BIP86 / BIP341 key-path Taproot: output keys, tweaked private keys and Schnorr signatures.
import { Point, schnorr } from './secp256k1.js';
import { bigIntTo32, bytesToBigInt, concat, taggedHash } from './bytes.js';

const N = Point.CURVE().n;

/** The x-only internal key and the tweaked output key for a private key (no script tree). */
export async function keyPathKeys(priv, merkleRoot = new Uint8Array(0)) {
  const d0 = bytesToBigInt(priv);
  const P = Point.BASE.multiply(d0);
  const internal = P.toBytes(true).slice(1);
  const t = bytesToBigInt(await taggedHash('TapTweak', internal, merkleRoot));
  if (t >= N) throw new Error('tweak out of range');
  const even = P.toBytes(true)[0] === 2;
  const d = (((even ? d0 : N - d0) + t) % N + N) % N;
  const Q = Point.BASE.multiply(d);
  const qb = Q.toBytes(true);
  return { internal, tweak: bigIntTo32(t), outputKey: qb.slice(1), outputParity: qb[0] & 1, tweakedPriv: bigIntTo32(d) };
}

export const p2trScript = (outputKey) => concat(Uint8Array.of(0x51, 0x20), outputKey);

/** BIP340 signature. With no aux randomness this matches the phone wallet (sign_schnorr_no_aux_rand). */
export function signSchnorr(msg32, tweakedPriv, aux = new Uint8Array(32)) {
  return schnorr.signAsync(msg32, tweakedPriv, aux);
}

export function verifySchnorr(sig, msg32, xonly) {
  return schnorr.verifyAsync(sig, msg32, xonly);
}
