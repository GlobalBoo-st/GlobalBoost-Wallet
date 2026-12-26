// Checks the extension's wallet code against the official BIP test vectors.
// Run: node extension/tests/unit.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hex, unhex } from '../lib/bytes.js';
import { decodeSegwit, encodeSegwit } from '../lib/bech32.js';
import { entropyToMnemonic, mnemonicToSeed, normalizeMnemonic } from '../lib/bip39.js';
import { HDKey } from '../lib/bip32.js';
import { keyPathKeys, signSchnorr, verifySchnorr } from '../lib/taproot.js';
import { base58decode, NETWORKS, scriptFor, taprootAddress } from '../lib/address.js';
import { parse, serialize, sigHash, sigMsg, txid } from '../lib/tx.js';
import { CHAIN, DUST, fmtBsty, parseBsty, vbytes, Wallet } from '../lib/wallet.js';
import { open, seal } from '../lib/crypt.js';

const here = new URL('.', import.meta.url);
let n = 0;
const ok = (name) => { n++; console.log('ok', name); };
const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

// BIP39
assert.equal(await entropyToMnemonic(new Uint8Array(16)), ABANDON);
assert.equal(await entropyToMnemonic(new Uint8Array(16).fill(255)), 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong');
assert.equal(hex(await mnemonicToSeed(ABANDON)), '5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc19a5ac40b389cd370d086206dec8aa6c43daea6690f20ad3d8d48b2d2ce9e38e4');
assert.equal(hex(await mnemonicToSeed(ABANDON, 'TREZOR')), 'c55257c360c07c72029aebc1b53c05ed0362ada38ead3e3e9efa3708e53495531f09a6987599d18264c1e1c92f2cf141630c7a3c4ab7c81b2f001698e7463b04');
assert.equal(await normalizeMnemonic('  Abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon ABOUT '), ABANDON);
await assert.rejects(normalizeMnemonic(ABANDON.replace('about', 'abandon')), /valid recovery phrase/);
await assert.rejects(normalizeMnemonic(ABANDON.replace('about', 'aboutt')), /isn.t a recovery word/);
ok('BIP39 phrases and seeds');

// BIP32 test vector 1 (private key and chain code from the published xprv strings)
const xprv = (s) => { const r = base58decode(s); return { chain: hex(r.slice(13, 45)), key: hex(r.slice(46, 78)) }; };
const v1 = await HDKey.fromSeed(unhex('000102030405060708090a0b0c0d0e0f'));
for (const [path, x] of [
  ['m', 'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi'],
  ["m/0'", 'xprv9uHRZZhk6KAJC1avXpDAp4MDc3sQKNxDiPvvkX8Br5ngLNv1TxvUxt4cV1rGL5hj6KCesnDYUhd7oWgT11eZG7XnxHrnYeSvkzY7d2bhkJ7'],
  ["m/0'/1", 'xprv9wTYmMFdV23N2TdNG573QoEsfRrWKQgWeibmLntzniatZvR9BmLnvSxqu53Kw1UmYPxLgboyZQaXwTCg8MSY3H2EU4pWcQDnRnrVA1xe8fs'],
  ["m/0'/1/2'", 'xprv9z4pot5VBttmtdRTWfWQmoH1taj2axGVzFqSb8C9xaxKymcFzXBDptWmT7FwuEzG3ryjH4ktypQSAewRiNMjANTtpgP4mLTj34bhnZX7UiM'],
  ["m/0'/1/2'/2", 'xprvA2JDeKCSNNZky6uBCviVfJSKyQ1mDYahRjijr5idH2WwLsEd4Hsb2Tyh8RfQMuPh7f7RtyzTtdrbdqqsunu5Mm3wDvUAKRHSC34sJ7in334'],
]) {
  const k = await v1.derive(path);
  assert.deepEqual({ chain: hex(k.chainCode), key: hex(k.key) }, xprv(x), path);
}
ok('BIP32 test vector 1');

// BIP86 (the same vectors the phone wallet's Rust core checks)
const root = await HDKey.fromSeed(await mnemonicToSeed(ABANDON));
for (const [path, internal, output, addr] of [
  ["m/86'/0'/0'/0/0", 'cc8a4bc64d897bddc5fbc2f670f7a8ba0b386779106cf1223c6fc5d7cd6fc115', 'a60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c', 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr'],
  ["m/86'/0'/0'/0/1", '83dfe85a3151d2517290da461fe2815591ef69f2b18a2ce63f01697a8b313145', 'a82f29944d65b86ae6b5e5cc75e294ead6c59391a1edc5e016e3498c67fc7bbb', 'bc1p4qhjn9zdvkux4e44uhx8tc55attvtyu358kutcqkudyccelu0was9fqzwh'],
  ["m/86'/0'/0'/1/0", '399f1b2f4393f29a18c937859c5dd8a77350103157eb880f02e8c08214277cef', '882d74e5d0572d5a816cef0041a96b6c1de832f6f9676d9605c44d5e9a97d3dc', 'bc1p3qkhfews2uk44qtvauqyr2ttdsw7svhkl9nkm9s9c3x4ax5h60wqwruhk7'],
]) {
  const k = await keyPathKeys((await root.derive(path)).key);
  assert.equal(hex(k.internal), internal); assert.equal(hex(k.outputKey), output);
  assert.equal(encodeSegwit('bc', 1, k.outputKey), addr);
}
ok('BIP86 keys and addresses');

// Bech32 / Bech32m (BIP350)
assert.equal(hex(decodeSegwit('bc', 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0').program), '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
assert.equal(hex(decodeSegwit('bc', 'BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4').program), '751e76e8199196d454941c45d1b3a323f1433bd6');
assert.equal(decodeSegwit('bc', 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqh2y7hd'), null); // bech32 checksum on v1
assert.equal(decodeSegwit('bc', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5'), null); // bad checksum
ok('Bech32 and Bech32m');

// GlobalBoost addresses
const net = NETWORKS.main;
const a0 = taprootAddress(net, unhex('a60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c'));
assert.ok(a0.startsWith('gb1p'));
assert.equal(hex(await scriptFor(net, a0)), '5120a60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c');
assert.equal(hex(await scriptFor(net, encodeSegwit('gb', 0, unhex('751e76e8199196d454941c45d1b3a323f1433bd6')))), '0014751e76e8199196d454941c45d1b3a323f1433bd6');
await assert.rejects(scriptFor(net, 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr'), /Bitcoin address/);
await assert.rejects(scriptFor(net, a0.slice(0, -1) + (a0.endsWith('q') ? 'p' : 'q')), /typos/);
await assert.rejects(scriptFor(NETWORKS.regtest, a0), /different network/);
ok('GlobalBoost address parsing');

// BIP340 Schnorr: every published vector
const rows = readFileSync(new URL('vectors/bip340.csv', here), 'utf8').trim().split('\n').slice(1).map((l) => l.split(','));
for (const [idx, sk, pk, aux, msg, sig, result] of rows) {
  if (sk) assert.equal(hex(await signSchnorr(unhex(msg), unhex(sk), unhex(aux))).toUpperCase(), sig, `sign #${idx}`);
  let v; try { v = await verifySchnorr(unhex(sig), unhex(msg), unhex(pk)); } catch { v = false; }
  assert.equal(v, result === 'TRUE', `verify #${idx}`);
}
ok(`BIP340 Schnorr (${rows.length} vectors)`);

// BIP341 key-path spending: tweaks, signature messages, sighashes and signatures
const kv = JSON.parse(readFileSync(new URL('vectors/bip341.json', here), 'utf8')).keyPathSpending[0];
const utx = parse(kv.given.rawUnsignedTx);
assert.equal(hex(serialize(utx)), kv.given.rawUnsignedTx);
const prevouts = kv.given.utxosSpent.map((u) => ({ value: u.amountSats, script: unhex(u.scriptPubKey) }));
for (const inp of kv.inputSpending) {
  const { txinIndex, internalPrivkey, merkleRoot, hashType } = inp.given;
  const k = await keyPathKeys(unhex(internalPrivkey), merkleRoot ? unhex(merkleRoot) : new Uint8Array(0));
  assert.equal(hex(k.internal), inp.intermediary.internalPubkey);
  assert.equal(hex(k.tweak), inp.intermediary.tweak);
  assert.equal(hex(k.tweakedPriv), inp.intermediary.tweakedPrivkey);
  assert.equal(hex(await sigMsg(utx, txinIndex, prevouts, hashType)), inp.intermediary.sigMsg, `sigMsg input ${txinIndex}`);
  const h = await sigHash(utx, txinIndex, prevouts, hashType);
  assert.equal(hex(h), inp.intermediary.sigHash);
  const sig = await signSchnorr(h, k.tweakedPriv);
  const expected = inp.expected.witness[0];
  assert.equal(hex(sig) + (hashType ? hashType.toString(16).padStart(2, '0') : ''), expected, `witness input ${txinIndex}`);
}
const signed = parse(kv.auxiliary.fullySignedTx);
assert.equal(hex(serialize(signed)), kv.auxiliary.fullySignedTx);
for (const inp of kv.inputSpending) assert.equal(hex(signed.inputs[inp.given.txinIndex].witness[0]), inp.expected.witness[0]);
assert.equal((await txid(signed)).length, 64);
ok(`BIP341 key-path spending (${kv.inputSpending.length} inputs)`);

// The wallet: same addresses as the Android wallet, same rules for what may be spent
const w = await Wallet.fromMnemonic(ABANDON, net);
assert.equal(hex(await scriptFor(net, await w.address(CHAIN.receive, 0))), '5120a60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c');
assert.equal(hex(await scriptFor(net, await w.address(CHAIN.change, 0))), '5120882d74e5d0572d5a816cef0041a96b6c1de832f6f9676d9605c44d5e9a97d3dc');
const vk = await keyPathKeys((await root.derive("m/86'/0'/1'/0/0")).key);
assert.equal(await w.address(CHAIN.vault, 0), taprootAddress(net, vk.outputKey));
assert.equal(vbytes(1, [34]), 111); assert.equal(vbytes(2, [34, 34]), 212);
assert.equal(parseBsty('1.5'), 150000000); assert.equal(fmtBsty(150000000), '1.50000000');
assert.throws(() => parseBsty('1.123456789'), /8 decimals/);
const id = (i) => i.toString(16).padStart(64, '0');
const utxo = async (i, value, conf, ins, chain = CHAIN.receive, index = 0) => ({ txid: id(i), vout: 0, value, address: await w.address(chain, index), confirmations: conf, inscriptions: ins, hasRunes: false, vault: chain === CHAIN.vault, change: chain === CHAIN.change });
const st = { usedReceive: 0, usedChange: 0, usedVault: 0, utxos: [
  await utxo(1, 50_000, 3, ['a'.repeat(64) + 'i0']),        // inscription: never spent
  await utxo(2, 900_000_000, 3, [], CHAIN.vault),           // vault BSTY: never spent
  await utxo(3, 70_000_000, 0, null),                       // someone else's unconfirmed payment: wait
  await utxo(4, 30_000_000, 0, null, CHAIN.change, 0),      // our own unconfirmed change: fine
  await utxo(5, 100_000_000, 2, []),
] };
const to = await w.address(CHAIN.receive, 7);
const p1 = await w.planSend(st, to, 120_000_000, 2);
assert.deepEqual(p1.inputs.map((u) => u.value), [100_000_000, 30_000_000]);
assert.equal(p1.fee, Math.ceil(vbytes(2, [34, 34]) * 2));
assert.equal(p1.amount + p1.fee + p1.change, 130_000_000);
const all = await w.planSend(st, to, null, 2);
assert.equal(all.amount + all.fee, 130_000_000); assert.equal(all.change, 0);
await assert.rejects(w.planSend(st, to, 200_000_000, 2), /FUNDS/);
await assert.rejects(w.planSend(st, to, DUST - 1, 2), /smallest amount/);
await assert.rejects(w.planSend(st, to, 1000, 0.5), /fee between/);
const signedTx = await w.signPlan(st, p1);
const back = parse(signedTx.hex);
assert.equal(back.inputs.length, 2); assert.equal(back.inputs[0].witness[0].length, 64);
assert.equal(back.outputs[0].value, 120_000_000); assert.equal(await txid(back), signedTx.txid);
const sh = await sigHash(back, 0, [{ value: 100_000_000, script: await scriptFor(net, await w.address(CHAIN.receive, 0)) }, { value: 30_000_000, script: await scriptFor(net, await w.address(CHAIN.change, 0)) }]);
assert.ok(await verifySchnorr(back.inputs[0].witness[0], sh, unhex('a60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c')));
ok('wallet: addresses, coin selection, fees and signing');

const box = await seal(ABANDON, 'correct horse');
assert.ok(!JSON.stringify(box).includes('abandon'));
assert.equal(await open(box, 'correct horse'), ABANDON);
await assert.rejects(open(box, 'wrong'), /PASSWORD/);
ok('recovery phrase encryption');

console.log(`\nPASS: ${n} groups of tests`);
