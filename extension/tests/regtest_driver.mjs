// Drives the extension's own wallet code (lib/) from Node, for the regtest end to end in
// mobile/core/tests/regtest-e2e.sh. Same words in, same JSON shape out as gbwallet-cli.
//
//   GBW_WORDS="…" node extension/tests/regtest_driver.mjs <server> addresses
//   GBW_WORDS="…" node extension/tests/regtest_driver.mjs <server> sync
//   GBW_WORDS="…" node extension/tests/regtest_driver.mjs <server> send <address> <BSTY|max> <sat/vB>
//   GBW_WORDS="…" node extension/tests/regtest_driver.mjs <server> inscribe <text> <sat/vB>
//   GBW_WORDS="…" node extension/tests/regtest_driver.mjs <server> speedup <address> <BSTY>   (send at 1 sat/vB, replace at 5)
//   GBW_WORDS="…" node extension/tests/regtest_driver.mjs <server> psbt <address> <BSTY>      (build, sign and broadcast a PSBT)
import { Wallet, CHAIN, parseBsty } from '../lib/wallet.js';
import { NETWORKS } from '../lib/address.js';
import { Api } from '../lib/api.js';
import { createPsbt } from '../lib/psbt.js';
import { SEQUENCE_RBF } from '../lib/tx.js';
import { te } from '../lib/bytes.js';

const [server, cmd, ...args] = process.argv.slice(2);
const w = await Wallet.fromMnemonic(process.env.GBW_WORDS, NETWORKS.regtest);
const api = new Api(server);
const out = (o) => console.log(JSON.stringify(o));

if (cmd === 'addresses') {
  out({ receive0: await w.address(CHAIN.receive, 0), receive1: await w.address(CHAIN.receive, 1), vault0: await w.address(CHAIN.vault, 0) });
} else if (cmd === 'sync') {
  const s = await w.sync(api);
  out({ ...s.balance, usedReceive: s.usedReceive, usedChange: s.usedChange, history: s.history.length,
        vaultInscriptions: s.utxos.filter((u) => u.vault).flatMap((u) => u.inscriptions || []) });
} else if (cmd === 'send') {
  const [to, amount, rate] = args;
  const s = await w.sync(api);
  const plan = await w.planSend(s, to, amount === 'max' ? null : parseBsty(amount), Number(rate));
  const signed = await w.signPlan(s, plan);
  const txid = await api.broadcast(signed.hex);
  if (txid !== signed.txid) throw new Error(`server txid ${txid} != local ${signed.txid}`);
  out({ txid, amount: plan.amount, fee: plan.fee, change: plan.change, inputs: plan.inputs.length });
} else if (cmd === 'inscribe') {
  const [text, rate] = args;
  const s = await w.sync(api);
  const body = te.encode(text);
  const plan = await w.planInscription(s, 'text/plain;charset=utf-8', body, Number(rate), 1_000_000 + Math.floor(Math.random() * 1000));
  const signed = await w.signInscription(s, plan, body);
  if ((await api.broadcast(signed.commitHex)) !== signed.commitTxid) throw new Error('commit txid mismatch');
  if ((await api.broadcast(signed.revealHex)) !== signed.revealTxid) throw new Error('reveal txid mismatch');
  out({ id: signed.inscriptionId, commit: signed.commitTxid, reveal: signed.revealTxid, total: plan.total, destination: plan.destination });
} else if (cmd === 'speedup') {
  const [to, amount] = args;
  const s = await w.sync(api);
  const p = await w.planSend(s, to, parseBsty(amount), 1);
  const outputs = [{ value: p.amount, script: p.destScript }, ...(p.change ? [{ value: p.change, script: p.changeScript }] : [])];
  const first = await w.signInputs(s, p.inputs, outputs);
  await api.broadcast(first.hex);
  const r = await w.planReplace(s, { txid: first.txid, inputs: p.inputs, outputs, changeIndex: p.change ? 1 : null, fee: p.fee, feeRate: 1 }, 5);
  const second = await w.signInputs(s, r.inputs, r.outputs);
  if ((await api.broadcast(second.hex)) !== second.txid) throw new Error('replacement txid mismatch');
  out({ replaced: first.txid, txid: second.txid, oldFee: p.fee, fee: r.fee });
} else if (cmd === 'psbt') {
  const [to, amount] = args;
  const s = await w.sync(api);
  const p = await w.planSend(s, to, parseBsty(amount), 2);
  const keys = await w.keyIndex(s);
  const outputs = [{ value: p.amount, script: p.destScript }, ...(p.change ? [{ value: p.change, script: p.changeScript }] : [])];
  const psbt = createPsbt({ version: 2, locktime: 0, inputs: p.inputs.map((u) => ({ txid: u.txid, vout: u.vout, sequence: SEQUENCE_RBF })), outputs },
    p.inputs.map((u) => ({ value: u.value, script: keys.get(u.address).script })));
  const signedIdx = await w.signPsbt(s, psbt);
  if (signedIdx.length !== p.inputs.length) throw new Error('not every input was signed');
  const { hex } = psbt.extract();
  out({ txid: await api.broadcast(hex), inputs: signedIdx.length });
} else {
  console.error('usage: regtest_driver.mjs <server> addresses|sync|send|inscribe|speedup|psbt …');
  process.exit(2);
}
