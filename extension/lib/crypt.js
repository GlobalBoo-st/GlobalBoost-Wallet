// Encrypts the recovery phrase with the wallet password: PBKDF2-SHA256 (600,000 rounds,
// random salt) to an AES-256-GCM key. Only the encrypted form is ever written to disk.
import { hex, pbkdf2, randomBytes, te, unhex } from './bytes.js';

const ROUNDS = 600_000;

async function keyFrom(password, salt, rounds) {
  const raw = await pbkdf2('SHA-256', te.encode(password), salt, rounds, 32);
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function seal(secret, password) {
  const salt = randomBytes(16), iv = randomBytes(12);
  const key = await keyFrom(password, salt, ROUNDS);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(secret)));
  return { v: 1, kdf: 'pbkdf2-sha256', rounds: ROUNDS, salt: hex(salt), iv: hex(iv), ct: hex(ct) };
}

export async function open(box, password) {
  const key = await keyFrom(password, unhex(box.salt), box.rounds || ROUNDS);
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unhex(box.iv) }, key, unhex(box.ct));
    return new TextDecoder().decode(pt);
  } catch {
    throw new Error('PASSWORD: That password isn\u2019t right.');
  }
}
