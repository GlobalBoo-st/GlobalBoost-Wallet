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
import { POSTAGE, revealScript, leafHash } from '../lib/script.js';
import { recoverEcdsa, signBip322, verifyBip322 } from '../lib/message.js';
import { createPsbt, decodePsbt, IN } from '../lib/psbt.js';
import { addressOf, parsePrivateKey } from '../lib/address.js';
import { fromBiconomy, fromFrei, fromPaprika } from '../lib/price.js';
import { KeyWallet } from '../lib/wallet.js';
import { vsize } from '../lib/tx.js';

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
assert.throws(() => parseBsty('1,5'), /without commas/); assert.throws(() => parseBsty('1,500'), /without commas/); assert.equal(parseBsty(' 1.5 '), 150_000_000);
ok('wallet: addresses, coin selection, fees and signing');

const box = await seal(ABANDON, 'correct horse');
assert.ok(!JSON.stringify(box).includes('abandon'));
assert.equal(await open(box, 'correct horse'), ABANDON);
await assert.rejects(open(box, 'wrong'), /PASSWORD/);
ok('recovery phrase encryption');

// ---------------------------------------------------------------- inscriptions (as mobile/core/src/inscribe.rs)
{
  const rk = await w.revealKey(0);
  const xk = (await keyPathKeys(rk)).internal;
  const sc = revealScript(xk, 'text/plain;charset=utf-8', new TextEncoder().encode('gm'));
  assert.equal(sc[0], 32); assert.equal(sc[33], 0xac); assert.deepEqual([...sc.slice(34, 36)], [0x00, 0x63]);
  assert.deepEqual([...sc.slice(36, 40)], [3, 0x6f, 0x72, 0x64]); assert.deepEqual([...sc.slice(40, 42)], [1, 1]); assert.equal(sc.at(-1), 0x68);
  const big = revealScript(xk, 'image/png', new Uint8Array(1200).fill(7));
  assert.equal(hex(big).split('4d0802').length - 1, 2); // two 520-byte pushes (OP_PUSHDATA2 0x0208)
  const st2 = { usedReceive: 0, usedChange: null, usedVault: null, utxos: [await utxo(9, 100_000_000, 6, [])] };
  const body = new TextEncoder().encode('hello from the GlobalBoost browser extension');
  const ip = await w.planInscription(st2, 'text/plain;charset=utf-8', body, 2, 0);
  assert.equal(ip.commit.amount, POSTAGE + ip.revealFee); assert.equal(ip.total, ip.commit.fee + ip.revealFee + POSTAGE);
  assert.ok(ip.commitAddress.startsWith('gb1p')); assert.equal(ip.destination, await w.address(CHAIN.vault, 0));
  const si = await w.signInscription(st2, ip, body);
  assert.equal(si.inscriptionId, `${si.revealTxid}i0`);
  const rv = parse(si.revealHex);
  assert.equal(rv.inputs[0].txid, si.commitTxid); assert.equal(rv.inputs[0].witness.length, 3); assert.equal(rv.outputs[0].value, POSTAGE);
  assert.ok(Math.ceil(vsize(rv) * 2) <= ip.revealFee + 2);
  const [sig, scr, ctl] = rv.inputs[0].witness;
  const lh = await leafHash(scr);
  const h = await sigHash(rv, 0, [{ value: POSTAGE + ip.revealFee, script: await scriptFor(net, ip.commitAddress) }], 0, lh);
  assert.ok(await verifySchnorr(sig, h, ctl.slice(1)));
  // the commit address commits to the script: internal key tweaked by the leaf hash
  assert.equal(taprootAddress(net, (await keyPathKeys(rk, lh)).outputKey), ip.commitAddress);
  await assert.rejects(w.signInscription(st2, ip, new TextEncoder().encode('other')), /doesn.t match/);
  await assert.rejects(w.planInscription(st2, 'text/plain', new Uint8Array(0), 2, 0), /nothing to inscribe/);
  ok('inscribing: envelope, commit and reveal (script path)');
}

// ---------------------------------------------------------------- moving inscriptions, vault, speed up
{
  const ins = { ...(await utxo(20, 10_000, 4, ['ab'.repeat(32) + 'i0'])), vout: 1 };
  const coin = await utxo(21, 50_000_000, 3, []);
  const vaultCoin = await utxo(22, 4_000_000, 3, [], CHAIN.vault);
  const st3 = { usedReceive: 0, usedChange: null, usedVault: 0, utxos: [ins, coin, vaultCoin] };
  const dest = await w.address(CHAIN.receive, 3);
  const mv = await w.planSendInscriptions(st3, [`${ins.txid}:1`], dest, 3);
  assert.equal(mv.inputs[0], ins); assert.equal(mv.outputs[0].value, 10_000); assert.equal(hex(mv.outputs[0].script), hex(await scriptFor(net, dest)));
  assert.equal(mv.inputs.length, 2); assert.equal(mv.outputs.reduce((a, o) => a + o.value, 0) + mv.fee, 50_010_000);
  const tv = await w.planMoveToVault(st3, 3);
  assert.equal(tv.to, await w.address(CHAIN.vault, 0)); assert.equal(tv.inputs[0], ins);
  const sw = await w.planVaultSweep(st3, 3);
  assert.deepEqual(sw.inputs, [vaultCoin]); assert.equal(sw.outputs[0].value + sw.fee, 4_000_000);
  // locked coins are never used
  await assert.rejects(w.planSend({ ...st3, locked: new Set([`${coin.txid}:0`]) }, dest, 1_000_000, 2), /FUNDS/);
  // speed up: same payment, more fee from the change; cancel: everything back
  const pay = await w.planSend(st3, dest, 20_000_000, 2);
  const signedPay = await w.signPlan(st3, pay);
  const rec = { txid: signedPay.txid, inputs: pay.inputs, outputs: [{ value: pay.amount, script: pay.destScript }, { value: pay.change, script: pay.changeScript }], changeIndex: 1, fee: pay.fee, feeRate: 2 };
  const up = await w.planReplace(st3, rec, 10);
  assert.equal(up.outputs[0].value, 20_000_000); assert.ok(up.fee > pay.fee * 4); assert.equal(up.outputs[1].value + up.fee + 20_000_000, 50_000_000);
  await assert.rejects(w.planReplace(st3, rec, 2), /above the current/);
  const cx = await w.planReplace(st3, rec, 5, { cancel: true });
  assert.equal(cx.outputs.length, 1); assert.equal(cx.outputs[0].value + cx.fee, 50_000_000);
  ok('inscription transfers, vault moves, coin locks, speed up and cancel');
}

// ---------------------------------------------------------------- messages
{
  const pub = await w.publicKey();
  const e1 = await w.signMessage('hello GlobalBoost');
  assert.equal(hex(await recoverEcdsa('hello GlobalBoost', e1)), pub);
  assert.notEqual(hex(await recoverEcdsa('hello GlobaIBoost', e1) || new Uint8Array(0)), pub);
  // BIP322 published vector (P2TR, "Hello World")
  const vecSpk = await (async () => { const d = decodeSegwit('bc', 'bc1ppv609nr0vr25u07u95waq5lucwfm6tde4nydujnu8npg4q75mr5sxq8lt3'); return Uint8Array.of(0x51, 0x20, ...d.program); })();
  assert.ok(await verifyBip322('Hello World', vecSpk, 'AUHd69PrJQEv+oKTfZ8l+WROBHuy9HKrbFCJu7U1iK2iiEy1vMU5EfMtjc+VSHM7aU0SDbak5IUZRVno2P5mjSafAQ=='));
  assert.ok(!(await verifyBip322('Hello World!', vecSpk, 'AUHd69PrJQEv+oKTfZ8l+WROBHuy9HKrbFCJu7U1iK2iiEy1vMU5EfMtjc+VSHM7aU0SDbak5IUZRVno2P5mjSafAQ==')));
  const b = await w.signMessage('sign in to ordinals.globalboo.st', 'bip322-simple');
  const k0 = await scriptFor(net, await w.address(CHAIN.receive, 0));
  assert.ok(await verifyBip322('sign in to ordinals.globalboo.st', k0, b));
  ok('message signing: ECDSA (recoverable) and BIP322 (published vector)');
}

// ---------------------------------------------------------------- PSBT
{
  const mine = await utxo(30, 2_000_000, 5, []);
  const theirs = { txid: id(31), vout: 2, value: 7_000_000, script: Uint8Array.of(0x51, 0x20, ...new Uint8Array(32).fill(9)) };
  const tx = { version: 2, locktime: 0, inputs: [{ txid: mine.txid, vout: 0, sequence: 0xfffffffd }, { txid: theirs.txid, vout: 2, sequence: 0xfffffffd }],
    outputs: [{ value: 8_000_000, script: await scriptFor(net, await w.address(CHAIN.receive, 5)) }] };
  const myScript = await scriptFor(net, mine.address);
  const ps = createPsbt(tx, [{ value: mine.value, script: myScript }, { value: theirs.value, script: theirs.script }]);
  const again = decodePsbt(ps.toHex());
  assert.equal(again.toHex(), ps.toHex());
  assert.equal(decodePsbt(btoa(String.fromCharCode(...ps.toBytes()))).toHex(), ps.toHex());
  const st4 = { usedReceive: 0, usedChange: null, usedVault: null, utxos: [mine] };
  const done = await w.signPsbt(st4, again);
  assert.deepEqual(done, [0]);
  assert.ok(again.isFinal(0)); assert.ok(!again.isFinal(1));
  await assert.rejects(Promise.resolve().then(() => again.extract()), /isn.t signed/);
  const wit = again.get(0, IN.FINAL_SCRIPTWITNESS);
  const h2 = await sigHash(again.tx, 0, [{ value: mine.value, script: myScript }, { value: theirs.value, script: theirs.script }], 0);
  assert.ok(await verifySchnorr(wit.slice(2, 66), h2, myScript.slice(2)));
  // a marketplace-style listing: SINGLE|ANYONECANPAY, not finalised
  const ps2 = createPsbt({ ...tx, inputs: [tx.inputs[0]], outputs: [tx.outputs[0]] }, [{ value: mine.value, script: myScript }]);
  ps2.set(0, IN.SIGHASH_TYPE, Uint8Array.of(0x83, 0, 0, 0));
  await w.signPsbt(st4, ps2, { finalize: false, toSign: [{ index: 0, sighashTypes: [0x83] }] });
  assert.equal(ps2.get(0, IN.TAP_KEY_SIG).length, 65); assert.equal(ps2.get(0, IN.TAP_KEY_SIG)[64], 0x83);
  await assert.rejects(w.signPsbt(st4, decodePsbt(ps.toHex()), { toSign: [{ index: 1 }] }), /isn.t this wallet/);
  // signatures that would let anyone redirect the coin are refused, wherever the type comes from
  for (const bad of [2, 0x82, 3]) {
    const pb = createPsbt({ ...tx, inputs: [tx.inputs[0]], outputs: [tx.outputs[0]] }, [{ value: mine.value, script: myScript }]);
    pb.set(0, IN.SIGHASH_TYPE, Uint8Array.of(bad, 0, 0, 0));
    await assert.rejects(w.signPsbt(st4, pb), /won.t sign it/);
    const pc = createPsbt({ ...tx, inputs: [tx.inputs[0]], outputs: [tx.outputs[0]] }, [{ value: mine.value, script: myScript }]);
    await assert.rejects(w.signPsbt(st4, pc, { toSign: [{ index: 0, sighashTypes: [bad] }] }), /won.t sign it/);
  }
  // the plan the approval screen shows matches what is signed
  const pv = decodePsbt(ps.toHex());
  const { plan } = await w.planPsbt(st4, pv);
  assert.deepEqual(plan.map((x) => [x.index, x.mode, x.ht]), [[0, 'key', 0]]);
  // a full previous transaction that doesn't hash to the spent txid is refused
  const fake = decodePsbt(ps.toHex());
  fake.set(0, IN.NON_WITNESS_UTXO, serialize({ version: 2, locktime: 0, inputs: [{ txid: id(99), vout: 0, sequence: 0 }], outputs: [{ value: mine.value, script: myScript }] }, false));
  await assert.rejects(w.signPsbt(st4, fake), /doesn.t match the coin/);
  ok('PSBT: parse, sign, finalise, sighash types');
}

// ---------------------------------------------------------------- accounts, imported keys, addresses, prices
{
  const a1 = await Wallet.fromMnemonic(ABANDON, net, 1);
  assert.notEqual(await a1.address(CHAIN.receive, 0), await w.address(CHAIN.receive, 0));
  assert.notEqual(await a1.address(CHAIN.receive, 0), await w.address(CHAIN.vault, 0)); // account 1 isn't the vault
  const kw = new KeyWallet(net, await w.derive(CHAIN.receive, 0));
  assert.equal(await kw.address(CHAIN.receive, 0), await w.address(CHAIN.receive, 0));
  assert.equal(await kw.address(CHAIN.change, 4), await w.address(CHAIN.receive, 0));
  assert.equal(hex(await parsePrivateKey(await w.exportKey())), await w.exportKey());
  assert.equal(hex(await parsePrivateKey('5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ')), '0c28fca386c7a227600b2fe50b7cae11ec86d3bf1fbe471be89827e19d72aa1d');
  await assert.rejects(parsePrivateKey('5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTx'), /isn.t a private key/);
  for (const a of ['gb1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqjyrlsq']) assert.equal(await addressOf(net, await scriptFor(net, a)), a);
  assert.equal(await addressOf(net, Uint8Array.of(0x6a, 1, 2)), null);
  assert.deepEqual(fromBiconomy({ ticker: [{ symbol: 'BSTY_USDT', last: '0.0123', change: '-2.5' }, { symbol: 'BTC_USDT', last: '90000' }] }), { bstyUsd: 0.0123, change: -2.5, btcUsd: 90000 });
  assert.deepEqual(fromPaprika({ id: 'bsty-globalboost-y', quotes: { USD: { price: 0.0192, percent_change_24h: 0.67 } } }), { bstyUsd: 0.0192, change: 0.67 });
  assert.equal(fromPaprika({}).bstyUsd, null);
  assert.equal(fromFrei({ BSTY_BTC: [{ last: '0.00000015', percent_change_24h: '1' }] }).bstyBtc, 0.00000015);
  ok('accounts, imported keys, address display, prices');
}

console.log(`\nPASS: ${n} groups of tests`);
