// Drives the extension's own wallet code (lib/) from Node, for the regtest end to end in
// mobile/core/tests/regtest-e2e.sh. Same words in, same JSON shape out as gbwallet-cli.
//
//   GBW_WORDS="…" node extension/tests/regtest_driver.mjs <server> addresses
//   GBW_WORDS="…" node extension/tests/regtest_driver.mjs <server> sync
//   GBW_WORDS="…" node extension/tests/regtest_driver.mjs <server> send <address> <BSTY|max> <sat/vB>
import { Wallet, CHAIN, parseBsty } from '../lib/wallet.js';
import { NETWORKS } from '../lib/address.js';
import { Api } from '../lib/api.js';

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
} else {
  console.error('usage: regtest_driver.mjs <server> addresses|sync|send <to> <BSTY|max> <rate>');
  process.exit(2);
}
