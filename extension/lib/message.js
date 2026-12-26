// Message signing, as UniSat does it:
//  * "ecdsa": the classic signed message (compact, recoverable, base64), over
//    sha256d("\x18Bitcoin Signed Message:\n" + varint(len) + message), with the account's
//    untweaked key (the public key getPublicKey returns).
//  * "bip322-simple": BIP322 for the Taproot address: the witness of a virtual to_sign
//    transaction, base64. Anyone can check it against the gb1p address alone.
import { recoverPublicKeyAsync, signAsync } from './secp256k1.js';
import { concat, equal, sha256d, taggedHash, te, unhex, varint } from './bytes.js';
import { serialize, sigHash, txid as txidOf } from './tx.js';
import { signSchnorr, verifySchnorr } from './taproot.js';
import { OP, push } from './script.js';

const MAGIC = te.encode('Bitcoin Signed Message:\n');

const b64 = (b) => btoa(String.fromCharCode(...b));
const unb64 = (s) => { try { return Uint8Array.from(atob(String(s).trim()), (c) => c.charCodeAt(0)); } catch { throw new Error('SIGNATURE: That signature isn\u2019t valid base64.'); } };

export async function messageHash(message) {
  const m = te.encode(message);
  return sha256d(concat(varint(MAGIC.length), MAGIC, varint(m.length), m));
}

/** Compact recoverable signature with the compressed-key header (31–34), base64. */
export async function signEcdsa(message, priv) {
  const sig = await signAsync(await messageHash(message), priv, { prehash: false, format: 'recovered', lowS: true });
  return b64(concat(Uint8Array.of(27 + 4 + sig[0]), sig.slice(1)));
}

/** The compressed public key that signed `message`, or null. */
export async function recoverEcdsa(message, signature) {
  const raw = unb64(signature);
  if (raw.length !== 65 || raw[0] < 27 || raw[0] > 42) return null;
  const rec = (raw[0] - 27) & 3;
  try {
    return await recoverPublicKeyAsync(concat(Uint8Array.of(rec), raw.slice(1)), await messageHash(message), { prehash: false });
  } catch { return null; }
}

// ---------------------------------------------------------------- BIP322 (simple, P2TR)

export function bip322Hash(message) {
  return taggedHash('BIP0322-signed-message', te.encode(message));
}

async function virtualTxs(message, scriptPubKey) {
  const toSpend = {
    version: 0, locktime: 0,
    inputs: [{ txid: '00'.repeat(32), vout: 0xffffffff, sequence: 0, scriptSig: concat(Uint8Array.of(OP.FALSE), push(await bip322Hash(message))) }],
    outputs: [{ value: 0, script: scriptPubKey }],
  };
  const toSign = { version: 0, locktime: 0, inputs: [{ txid: await txidOf(toSpend), vout: 0, sequence: 0 }], outputs: [{ value: 0, script: Uint8Array.of(OP.RETURN) }] };
  return { toSpend, toSign };
}

/** BIP322 simple signature for a P2TR key-path address (tweaked key). */
export async function signBip322(message, scriptPubKey, tweakedPriv) {
  const { toSign } = await virtualTxs(message, scriptPubKey);
  const sig = await signSchnorr(await sigHash(toSign, 0, [{ value: 0, script: scriptPubKey }], 0), tweakedPriv);
  return b64(concat(varint(1), varint(sig.length), sig));
}

/** Check a BIP322 simple signature against a P2TR output script. */
export async function verifyBip322(message, scriptPubKey, signature) {
  if (scriptPubKey.length !== 34 || scriptPubKey[0] !== 0x51 || scriptPubKey[1] !== 0x20) return false;
  const w = unb64(signature);
  if (w[0] !== 1 || (w[1] !== 64 && w[1] !== 65) || w.length !== 2 + w[1]) return false;
  const sig = w.slice(2, 66);
  const hashType = w[1] === 65 ? w[66] : 0;
  if (w[1] === 65 && hashType === 0) return false;
  const { toSign } = await virtualTxs(message, scriptPubKey);
  try {
    return await verifySchnorr(sig, await sigHash(toSign, 0, [{ value: 0, script: scriptPubKey }], hashType), scriptPubKey.slice(2));
  } catch { return false; }
}

export { equal, unhex };
