// BIP39 recovery phrases: English words, 12 words for new wallets (any valid length to restore).
import WORDS from './bip39-english.js';
import { pbkdf2, randomBytes, sha256, te } from './bytes.js';

export { WORDS };

const bits = (bytes) => Array.from(bytes, (b) => b.toString(2).padStart(8, '0')).join('');

export async function entropyToMnemonic(entropy) {
  if (![16, 20, 24, 28, 32].includes(entropy.length)) throw new Error('bad entropy length');
  const cs = bits(await sha256(entropy)).slice(0, entropy.length / 4);
  const all = bits(entropy) + cs;
  return all.match(/.{11}/g).map((b) => WORDS[parseInt(b, 2)]).join(' ');
}

/** A new 12-word phrase from 128 bits of randomness. */
export async function generateMnemonic() {
  return entropyToMnemonic(randomBytes(16));
}

/** Lower-case, single spaces; throws a readable error if the phrase isn't valid. */
export async function normalizeMnemonic(phrase) {
  const words = String(phrase).normalize('NFKD').toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (![12, 15, 18, 21, 24].includes(words.length)) throw new Error('WORDS: Enter the 12 words of your recovery phrase.');
  const idx = words.map((w) => WORDS.indexOf(w));
  const bad = idx.findIndex((i) => i < 0);
  if (bad >= 0) throw new Error(`WORDS: "${words[bad]}" isn't a recovery word. Check word ${bad + 1}.`);
  const all = idx.map((i) => i.toString(2).padStart(11, '0')).join('');
  const entBits = (words.length * 11 * 32) / 33;
  const entropy = Uint8Array.from(all.slice(0, entBits).match(/.{8}/g), (b) => parseInt(b, 2));
  const cs = bits(await sha256(entropy)).slice(0, entBits / 32);
  if (cs !== all.slice(entBits)) throw new Error('WORDS: These words don\u2019t make a valid recovery phrase. Check each word, and their order.');
  return words.join(' ');
}

export async function mnemonicToSeed(phrase, passphrase = '') {
  return pbkdf2('SHA-512', te.encode(phrase.normalize('NFKD')), te.encode(('mnemonic' + passphrase).normalize('NFKD')), 2048, 64);
}
