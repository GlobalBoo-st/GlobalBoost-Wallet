// GlobalBoost Wallet background worker. It holds the unlocked wallets (in memory and in
// chrome.storage.session, which is never written to disk), answers the popup, and handles
// website requests from `window.globalboost`, always asking the user first.
//
// Storage (chrome.storage.local):
//   box          the secrets, sealed with the password: { wallets: [{ id, type, secret }] }
//                (type "words" = 12 recovery words, "key" = an imported private key)
//   meta         names and public data only: { wallets: [{ id, name, type, accounts: [{ index, name, address, publicKey }] }], current: { wallet, account } }
//   address0     the current account's main address (what connected sites see)
//   per account  sent, locked, revealNext, pendingReveal (keyed "<wallet id>/<account>")
import { Api, DEFAULT_SERVER } from './lib/api.js';
import { generateMnemonic, normalizeMnemonic } from './lib/bip39.js';
import { open, seal } from './lib/crypt.js';
import { addressOf, NETWORKS, parsePrivateKey, scriptFor } from './lib/address.js';
import { CHAIN, DUST, holdsAssets, KeyWallet, outpoint, parseBsty, Wallet } from './lib/wallet.js';
import { decodePsbt } from './lib/psbt.js';
import { recoverEcdsa, verifyBip322 } from './lib/message.js';
import { brc20Transfer } from './lib/script.js';
import { fetchPrice } from './lib/price.js';
import { bytesToBigInt, hex, taggedHash, unhex } from './lib/bytes.js';
import { Point } from './lib/secp256k1.js';
import { p2trScript } from './lib/taproot.js';
import { parse as parseTx } from './lib/tx.js';

const NET = NETWORKS[globalThis.GB_NETWORK || 'main'];
const DEFAULT_LOCK_MINUTES = 15;
const REVEAL_START = 1_000_000; // reveal keys for inscriptions made here (the phone app counts up from 0)
const S = { secrets: null, wallets: new Map(), state: null, stateKey: null, pendingWords: null, syncing: null, price: null, running: new Set() };

const local = (keys) => chrome.storage.local.get(keys);
const setLocal = (o) => chrome.storage.local.set(o);
const err = (code, message) => ({ error: { code, message } });
const b64bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function api() {
  const { server } = await local('server');
  return new Api(server || DEFAULT_SERVER);
}

// ------------------------------------------------------------------ accounts

async function meta() {
  const { meta: m } = await local('meta');
  return m || { wallets: [], current: null };
}
const accountKey = (c) => `${c.wallet}/${c.account}`;

async function current() {
  const m = await meta();
  const w = m.wallets.find((x) => x.id === m.current?.wallet) || m.wallets[0];
  if (!w) return null;
  const a = w.accounts.find((x) => x.index === m.current?.account) || w.accounts[0];
  return { wallet: w.id, account: a.index, walletName: w.name, name: a.name, type: w.type, address: a.address, publicKey: a.publicKey };
}

async function buildWallet(secret, index) {
  return secret.type === 'key' ? new KeyWallet(NET, unhex(secret.secret)) : Wallet.fromMnemonic(secret.secret, NET, index);
}

async function walletFor(c) {
  const k = accountKey(c);
  if (S.wallets.has(k)) return S.wallets.get(k);
  const secrets = await secretsList();
  if (!secrets) return null;
  const sec = secrets.find((x) => x.id === c.wallet);
  if (!sec) throw new Error('That wallet isn\u2019t here any more.');
  const w = await buildWallet(sec, c.account);
  S.wallets.set(k, w);
  return w;
}

async function secretsList() {
  if (S.secrets) return S.secrets;
  const { unlocked } = await chrome.storage.session.get('unlocked');
  if (!unlocked) return null;
  S.secrets = JSON.parse(unlocked);
  return S.secrets;
}

async function wallet() {
  const c = await current();
  if (!c || !(await secretsList())) return null;
  return walletFor(c);
}

async function needWallet() {
  const w = await wallet();
  if (!w) throw new Error('LOCKED: Unlock your wallet first.');
  return w;
}

async function describeAccount(secret, index, name) {
  const w = await buildWallet(secret, index);
  return { index, name, address: await w.address(CHAIN.receive, 0), publicKey: await w.publicKey() };
}

/** Old (0.1.0) box: just the 12 words. Turn it into the wallets list. */
async function openBox(box, password) {
  const plain = await open(box, password);
  if (plain.startsWith('{')) return JSON.parse(plain).wallets;
  return [{ id: 'w1', type: 'words', secret: plain }];
}

async function saveSecrets(list, password) {
  await setLocal({ box: await seal(JSON.stringify({ wallets: list }), password) });
  S.secrets = list;
  await chrome.storage.session.set({ unlocked: JSON.stringify(list) });
}

async function setCurrent(walletId, account) {
  const m = await meta();
  m.current = { wallet: walletId, account };
  const w = m.wallets.find((x) => x.id === walletId);
  const a = w.accounts.find((x) => x.index === account);
  await setLocal({ meta: m, address0: a.address });
  S.state = null; S.stateKey = null;
  const { sites = {} } = await local('sites');
  for (const origin of Object.keys(sites)) emit(origin, 'accountsChanged', [a.address]);
}

// ------------------------------------------------------------------ lock / unlock

async function touch() {
  const { autoLock } = await local('autoLock');
  const minutes = Number(autoLock ?? DEFAULT_LOCK_MINUTES);
  await chrome.alarms.clear('lock');
  if (minutes > 0) chrome.alarms.create('lock', { delayInMinutes: minutes });
}

async function unlockWith(list) {
  S.secrets = list; S.wallets.clear(); S.state = null; S.stateKey = null;
  await chrome.storage.session.set({ unlocked: JSON.stringify(list) });
  await touch();
  const { address0 } = await local('address0');
  if (address0) emitAll('accountsChanged', async () => [address0]);
}

async function lock() {
  const was = !!(await secretsList());
  S.secrets = null; S.wallets.clear(); S.state = null; S.stateKey = null; S.pendingWords = null;
  await chrome.storage.session.remove('unlocked');
  await chrome.alarms.clear('lock');
  if (was) emitAll('accountsChanged', async () => []); // as UniSat does when it locks
}

chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'lock') lock(); });

// ------------------------------------------------------------------ per-account local data

async function acctData(name) {
  const c = await current();
  const all = (await local(name))[name] || {};
  return { key: accountKey(c), all, value: all[accountKey(c)] };
}
async function setAcctData(name, value) {
  const { key, all } = await acctData(name);
  if (value === undefined) delete all[key]; else all[key] = value;
  await setLocal({ [name]: all });
}

// ------------------------------------------------------------------ wallet actions

async function sync() {
  const w = await needWallet();
  const c = await current();
  const key = accountKey(c);
  if (!S.syncing || S.syncing.key !== key) {
    const p = w.sync(await api()).finally(() => { if (S.syncing?.p === p) S.syncing = null; });
    S.syncing = { key, p };
  }
  const st = await S.syncing.p;
  const saved = (await acctData('locked')).value || [];
  // forget set-aside coins this fresh sync shows were spent
  const live = new Set(st.utxos.map(outpoint));
  st.locked = new Set(saved.filter((o) => live.has(o)));
  if (st.locked.size !== saved.length) await setAcctData('locked', [...st.locked]);
  const unlockedCoins = new Set(w.feeCoins({ ...st, locked: new Set() }).map(outpoint));
  const held = st.utxos.filter((u) => unlockedCoins.has(outpoint(u)) && st.locked.has(outpoint(u))).reduce((n, u) => n + u.value, 0);
  st.balance = { ...st.balance, spendable: st.balance.spendable - held, held };
  S.state = st; S.stateKey = key;
  return st;
}

async function stateNow(fresh = false) {
  const c = await current();
  if (!fresh && S.state && S.stateKey === accountKey(c)) return S.state;
  return sync();
}

/** Inscriptions in this account: one entry per inscription, with the output that holds it. */
function inscriptionsOf(st) {
  const out = [];
  for (const u of st.utxos) for (const id of u.inscriptions || []) out.push({ id, outpoint: outpoint(u), value: u.value, vault: u.vault, address: u.address, confirmations: u.confirmations, shared: u.inscriptions.length > 1 });
  return out;
}

function runesOf(st) {
  const totals = {};
  for (const u of st.utxos) for (const [id, amt] of Object.entries(u.runes || {})) {
    const a = typeof amt === 'object' && amt ? (amt.amount ?? amt.value ?? 0) : amt;
    totals[id] = (BigInt(totals[id] || 0) + BigInt(String(a).split('.')[0] || 0)).toString();
  }
  return Object.entries(totals).map(([id, amount]) => ({ id, amount }));
}

async function summary(st) {
  const { value: sent = {} } = await acctData('sent');
  const { value: pendingReveal } = await acctData('pendingReveal');
  const history = st.history.slice(0, 80).map((t) => ({ ...t, replaceable: !t.confirmations && !!sent[t.txid] }));
  return { balance: st.balance, history, tip: st.tip, fees: st.fees, historyFrom: st.historyFrom, inscriptions: inscriptionsOf(st), runes: runesOf(st), pendingReveal: pendingReveal ? { id: pendingReveal.inscriptionId, error: pendingReveal.error } : null };
}

function feeRate(fee, st) {
  if (typeof fee === 'number') return fee;
  return st.fees?.[fee] ?? st.fees?.normal ?? 2;
}

async function plan({ to, amount, fee }, fresh) {
  const w = await needWallet();
  const st = await stateNow(fresh);
  const sats = typeof amount === 'number' ? amount : String(amount).trim().toLowerCase() === 'max' ? null : parseBsty(amount);
  return { w, st, p: await w.planSend(st, to, sats, feeRate(fee, st)) };
}

const planView = (p) => ({ to: p.to, amount: p.amount, fee: p.fee, change: p.change, inputs: p.inputs.length, feeRate: p.feeRate });

/** Remember a transaction we sent, so it can be sped up or cancelled while it waits. */
async function record(st, txid, inputs, outputs, fee, feeRate, extra = {}) {
  const w = await needWallet();
  const keys = st ? await w.keyIndex(st) : new Map();
  const changeIndex = outputs.length > 1 && [...keys.values()].some((k) => k.chain === CHAIN.change && hex(k.script) === hex(outputs.at(-1).script)) ? outputs.length - 1 : null;
  const { value: sent = {} } = await acctData('sent');
  for (const [id, r] of Object.entries(sent)) if (Date.now() - r.time > 14 * 864e5) delete sent[id];
  sent[txid] = { txid, time: Date.now(), fee, feeRate, changeIndex, ...extra,
    inputs: inputs.map((u) => ({ txid: u.txid, vout: u.vout, value: u.value, address: u.address, confirmations: u.confirmations, inscriptions: u.inscriptions, hasRunes: u.hasRunes, vault: u.vault, change: u.change })),
    outputs: outputs.map((o) => ({ value: o.value, script: hex(o.script) })) };
  await setAcctData('sent', sent);
}

async function broadcastSigned(w, st, inputs, outputs, fee, rate, extra) {
  const signed = await w.signInputs(st, inputs, outputs);
  const txid = await (await api()).broadcast(signed.hex);
  await record(st, txid, inputs, outputs, fee, rate, extra);
  S.state = null;
  return txid;
}

async function send(req) {
  const { w, st, p } = await plan(req, true);
  const outputs = [{ value: p.amount, script: p.destScript }];
  if (p.change) outputs.push({ value: p.change, script: p.changeScript });
  const txid = await broadcastSigned(w, st, p.inputs, outputs, p.fee, p.feeRate, { kind: 'send', to: p.to, amount: p.amount });
  return { txid, amount: p.amount, fee: p.fee, to: p.to };
}

async function planInscriptionSend({ ids, outpoints, to, fee }, fresh) {
  const w = await needWallet();
  const st = await stateNow(fresh);
  let ops = outpoints || [];
  if (ids) {
    const list = inscriptionsOf(st);
    ops = ids.map((id) => { const f = list.find((x) => x.id === id); if (!f) throw new Error('That inscription isn\u2019t in this wallet.'); return f.outpoint; });
  }
  return { w, st, p: await w.planSendInscriptions(st, ops, to, feeRate(fee, st)) };
}

async function sendInscriptions(req) {
  const { w, st, p } = await planInscriptionSend(req, true);
  const txid = await broadcastSigned(w, st, p.inputs, p.outputs, p.fee, feeRate(req.fee, st), { kind: 'inscriptions', to: p.to });
  return { txid, fee: p.fee, to: p.to, count: p.inputs.filter(holdsAssets).length };
}

async function planVault({ dir, fee }, fresh) {
  const w = await needWallet();
  const st = await stateNow(fresh);
  const rate = feeRate(fee, st);
  return { w, st, rate, p: dir === 'out' ? await w.planVaultSweep(st, rate) : await w.planMoveToVault(st, rate) };
}

async function inscribePlan({ contentType, data, fee, destination }, fresh) {
  const w = await needWallet();
  const st = await stateNow(fresh);
  const body = b64bytes(data);
  const { value: next } = await acctData('revealNext');
  const p = await w.planInscription(st, contentType, body, feeRate(fee, st), next ?? REVEAL_START, destination || null);
  return { w, st, p, body };
}

async function inscribe(req) {
  if ((await acctData('pendingReveal')).value) throw new Error('Finish the inscription that\u2019s already in progress first.');
  const { w, st, p, body } = await inscribePlan(req, true);
  await setAcctData('revealNext', p.revealIndex + 1);
  const signed = await w.signInscription(st, p, body);
  const a = await api();
  const commitOutputs = [{ value: p.commit.amount, script: p.commit.destScript }, ...(p.commit.change ? [{ value: p.commit.change, script: p.commit.changeScript }] : [])];
  await a.broadcast(signed.commitHex);
  await record(st, signed.commitTxid, p.commit.inputs, commitOutputs, p.commit.fee, p.commit.feeRate, { kind: 'commit' });
  try { await a.broadcast(signed.revealHex); }
  catch (e) {
    await setAcctData('pendingReveal', { plan: { ...p, commit: { ...p.commit, destScript: hex(p.commit.destScript), changeScript: hex(p.commit.changeScript) } }, body: req.data, commitTxid: signed.commitTxid, inscriptionId: signed.inscriptionId, error: String(e.message || e).replace(/^[A-Z]+: /, '') });
    S.state = null;
    throw new Error(`REVEAL: The first transaction went out but the second didn\u2019t (${String(e.message || e).replace(/^[A-Z]+: /, '')}). Your BSTY is safe: open Inscriptions and tap Finish inscribing.`);
  }
  S.state = null;
  return { id: signed.inscriptionId, commit: signed.commitTxid, reveal: signed.revealTxid, total: p.total, destination: p.destination };
}

async function finishInscription() {
  const { value: pr } = await acctData('pendingReveal');
  if (!pr) throw new Error('Nothing to finish.');
  const w = await needWallet();
  const r = await w.resignReveal(pr.plan, b64bytes(pr.body), pr.commitTxid);
  try { await (await api()).broadcast(r.hex); }
  catch (e) {
    if (!/already|txn-already-known/i.test(String(e.message))) { pr.error = String(e.message || e).replace(/^[A-Z]+: /, ''); await setAcctData('pendingReveal', pr); throw e; }
  }
  await setAcctData('pendingReveal', undefined);
  S.state = null;
  return { id: `${r.txid}i0`, reveal: r.txid };
}

// ------------------------------------------------------------------ BRC-20

async function brc20Addresses(w, st) {
  const set = new Set([await w.address(CHAIN.receive, 0), await w.vaultAddress()]);
  for (const u of st.utxos) set.add(u.address);
  for (const t of st.history) for (const a of t.addresses || []) set.add(a);
  const keys = await w.keyIndex(st);
  return [...set].filter((a) => keys.has(a)).slice(0, 60);
}

async function brc20() {
  const w = await needWallet();
  const st = await stateNow();
  const a = await api();
  const rows = (await Promise.all((await brc20Addresses(w, st)).map(async (addr) => ((await a.brc20Balances(addr).catch(() => null)) || []).map((b) => ({ ...b, address: addr }))))).flat();
  const byTick = new Map();
  for (const r of rows) {
    const t = byTick.get(r.tick) || { tick: r.tick, available: 0, transferable: 0, total: 0, addresses: [] };
    t.available += Number(r.available); t.transferable += Number(r.transferable); t.total += Number(r.total);
    t.addresses.push({ address: r.address, available: r.available, transferable: r.transferable });
    byTick.set(r.tick, t);
  }
  // transfer inscriptions held here and still valid
  const ins = inscriptionsOf(st);
  const transferable = (await Promise.all(ins.map(async (i) => {
    const t = await a.brc20Transferable(i.id).catch(() => null);
    return t ? { id: i.id, outpoint: i.outpoint, confirmations: i.confirmations, tick: t.tick, amount: t.amount ?? t.amt } : null;
  }))).filter(Boolean);
  const labels = (await a.site())?.labels || {};
  return { tokens: [...byTick.values()].sort((x, y) => y.total - x.total), transferable, labels };
}

/** Inscribe a BRC-20 transfer to the address that holds enough available balance. */
async function brc20TransferPlan({ tick, amount, fee }, fresh) {
  const amt = String(amount).trim();
  if (!/^\d+(\.\d+)?$/.test(amt) || Number(amt) <= 0) throw new Error('AMOUNT: Enter an amount like 100 or 2.5.');
  const { tokens } = await brc20();
  const t = tokens.find((x) => x.tick.toLowerCase() === String(tick).toLowerCase());
  if (!t) throw new Error(`AMOUNT: This wallet has no ${tick}.`);
  const holder = t.addresses.filter((x) => Number(x.available) >= Number(amt)).sort((x, y) => Number(y.available) - Number(x.available))[0];
  if (!holder) throw new Error(`AMOUNT: No single address holds ${amt} ${tick} available. You have ${t.available} available in total.`);
  const data = btoa(String.fromCharCode(...brc20Transfer(t.tick, amt)));
  return { req: { contentType: 'text/plain;charset=utf-8', data, fee, destination: holder.address }, ...(await inscribePlan({ contentType: 'text/plain;charset=utf-8', data, fee, destination: holder.address }, fresh)) };
}

// ------------------------------------------------------------------ PSBT views

async function psbtView(hexs, options = {}) {
  const w = await needWallet();
  const st = await stateNow(true);
  const keys = await w.keyIndex(st);
  const byScript = new Map([...keys.values()].map((k) => [hex(k.script), k]));
  const toSign = Array.isArray(options.toSignInputs) ? options.toSignInputs : null;
  const views = [];
  for (const h of hexs) {
    const p = decodePsbt(h);
    const { plan } = await w.planPsbt(st, p, { toSign }); // same plan the signer uses
    if (!plan.length) throw new Error('PSBT: There\u2019s nothing in this PSBT for this wallet to sign.');
    const signing = new Map(plan.map((x) => [x.index, x]));
    const ins = await Promise.all(p.tx.inputs.map(async (inp, i) => {
      const po = p.prevout(i);
      const ours = po ? byScript.has(hex(po.script)) : false;
      const sp = signing.get(i);
      const u = st.utxos.find((x) => x.txid === inp.txid && x.vout === inp.vout);
      return { txid: inp.txid, vout: inp.vout, value: po?.value ?? null, address: po ? await addressOf(NET, po.script) : null, mine: ours, signs: !!sp, script: sp?.mode === 'script',
        sighash: sp ? sp.ht : p.sighashType(i), inscriptions: u?.inscriptions || [], runes: u?.hasRunes === true, unknownAssets: !!sp && (!u || u.inscriptions === null), vault: !!u?.vault };
    }));
    const outs = await Promise.all(p.tx.outputs.map(async (o) => ({ value: o.value, address: await addressOf(NET, o.script), mine: byScript.has(hex(o.script)) })));
    const known = ins.every((x) => x.value !== null);
    const inTotal = ins.reduce((n, x) => n + (x.value || 0), 0), outTotal = outs.reduce((n, o) => n + o.value, 0);
    const myIn = ins.filter((x) => x.mine).reduce((n, x) => n + (x.value || 0), 0), myOut = outs.filter((o) => o.mine).reduce((n, o) => n + o.value, 0);
    views.push({ inputs: ins, outputs: outs, fee: known ? inTotal - outTotal : null, net: myOut - myIn, signs: plan.length,
      assets: ins.filter((x) => x.signs && (x.inscriptions.length || x.runes)).length, unknown: ins.filter((x) => x.unknownAssets).length,
      listing: ins.some((x) => x.signs && (x.sighash & 0x80)), autoFinalized: options.autoFinalized !== false });
  }
  return views;
}

async function signPsbts(hexs, options = {}) {
  const w = await needWallet();
  const st = await stateNow();
  const out = [];
  for (const h of hexs) {
    const p = decodePsbt(h);
    const signed = await w.signPsbt(st, p, { toSign: Array.isArray(options.toSignInputs) ? options.toSignInputs : null, finalize: options.autoFinalized !== false });
    if (!signed.length) throw new Error('PSBT: There\u2019s nothing in this PSBT for this wallet to sign.');
    out.push(p.toHex());
  }
  return out;
}

async function pushPsbt(h) {
  const p = decodePsbt(h);
  for (let i = 0; i < p.inputs.length; i++) if (!p.isFinal(i)) await p.finalize(i);
  return (await api()).broadcast(p.extract().hex);
}

// ------------------------------------------------------------------ the popup's commands

const commands = {
  async status() {
    const { box, address0, server, autoLock, hideBalance } = await local(['box', 'address0', 'server', 'autoLock', 'hideBalance']);
    const m = await meta();
    return { exists: !!box, unlocked: !!(await secretsList()), address: address0 || null, account: await current(), wallets: m.wallets, server: server || DEFAULT_SERVER, autoLock: Number(autoLock ?? DEFAULT_LOCK_MINUTES), hideBalance: !!hideBalance, network: NET.name, version: chrome.runtime.getManifest().version };
  },
  async newWords() { S.pendingWords = await generateMnemonic(); return S.pendingWords; },
  async checkWords({ words }) { await normalizeMnemonic(words); return true; },
  async create({ password, words }) {
    const { box } = await local('box');
    if (box) throw new Error('A wallet already exists. Remove it first.');
    if (String(password || '').length < 8) throw new Error('PASSWORD: Use at least 8 characters.');
    const phrase = words ? await normalizeMnemonic(words) : S.pendingWords;
    if (!phrase) throw new Error('Start again: the recovery words were cleared.');
    const secret = { id: 'w1', type: 'words', secret: phrase };
    const acct = await describeAccount(secret, 0, 'Account 1');
    await setLocal({ meta: { wallets: [{ id: 'w1', name: 'Wallet 1', type: 'words', accounts: [acct] }], current: { wallet: 'w1', account: 0 } }, address0: acct.address, sites: {} });
    await saveSecrets([secret], password);
    S.pendingWords = null;
    await unlockWith([secret]);
    return true;
  },
  async unlock({ password }) {
    const { box } = await local('box');
    if (!box) throw new Error('No wallet yet.');
    const list = await openBox(box, password);
    const m = await meta();
    if (!m.wallets.length) {
      // upgrading from 0.1.0: build the account list and re-seal in the new format
      const acct = await describeAccount(list[0], 0, 'Account 1');
      await setLocal({ meta: { wallets: [{ id: 'w1', name: 'Wallet 1', type: 'words', accounts: [acct] }], current: { wallet: 'w1', account: 0 } }, address0: acct.address });
      await saveSecrets(list, password);
    }
    await unlockWith(list);
    return true;
  },
  async lock() { await lock(); return true; },
  async sync() { return summary(await sync()); },
  async receiveAddress({ fresh, vault }) {
    const w = await needWallet();
    if (vault) return w.vaultAddress();
    const st = await stateNow();
    return fresh ? w.address(CHAIN.receive, st.usedReceive === null ? 0 : st.usedReceive + 1) : w.address(CHAIN.receive, 0);
  },
  async preview(req) { return planView((await plan(req, false)).p); },
  async send(req) { return send(req); },

  // accounts
  async addAccount({ wallet: walletId, name }) {
    await needWallet();
    const m = await meta();
    const w = m.wallets.find((x) => x.id === walletId);
    if (!w || w.type !== 'words') throw new Error('Accounts can only be added to a wallet made from recovery words.');
    const index = Math.max(...w.accounts.map((a) => a.index)) + 1;
    const sec = (await secretsList()).find((x) => x.id === walletId);
    w.accounts.push(await describeAccount(sec, index, String(name || '').trim().slice(0, 40) || `Account ${index + 1}`));
    await setLocal({ meta: m });
    await setCurrent(walletId, index);
    return commands.status();
  },
  async addWallet({ password, words, key, name }) {
    const { box } = await local('box');
    const list = await openBox(box, password);
    let secret;
    if (key) secret = { type: 'key', secret: hex(await parsePrivateKey(key)) };
    else secret = { type: 'words', secret: await normalizeMnemonic(words) };
    if (list.some((x) => x.secret === secret.secret)) throw new Error('That wallet is already here.');
    secret.id = `w${Date.now().toString(36)}`;
    const m = await meta();
    const label = String(name || '').trim().slice(0, 40) || (key ? `Imported key ${m.wallets.filter((x) => x.type === 'key').length + 1}` : `Wallet ${m.wallets.length + 1}`);
    m.wallets.push({ id: secret.id, name: label, type: secret.type, accounts: [await describeAccount(secret, 0, key ? 'Main address' : 'Account 1')] });
    await setLocal({ meta: m });
    await saveSecrets([...list, secret], password);
    S.wallets.clear();
    await setCurrent(secret.id, 0);
    return commands.status();
  },
  async renameAccount({ wallet: walletId, account, name, walletName }) {
    const m = await meta();
    const w = m.wallets.find((x) => x.id === walletId);
    if (!w) throw new Error('That wallet isn\u2019t here.');
    if (walletName !== undefined) w.name = String(walletName).trim().slice(0, 40) || w.name;
    if (name !== undefined) { const a = w.accounts.find((x) => x.index === account); if (a) a.name = String(name).trim().slice(0, 40) || a.name; }
    await setLocal({ meta: m });
    return commands.status();
  },
  async switchAccount({ wallet: walletId, account }) {
    const m = await meta();
    const w = m.wallets.find((x) => x.id === walletId);
    if (!w || !w.accounts.some((a) => a.index === account)) throw new Error('That account isn\u2019t here.');
    await setCurrent(walletId, account);
    return commands.status();
  },
  async removeWallet({ password, wallet: walletId }) {
    const { box } = await local('box');
    const list = await openBox(box, password);
    const m = await meta();
    if (m.wallets.length < 2) throw new Error('This is your only wallet. Use "Remove wallet from this browser" instead.');
    m.wallets = m.wallets.filter((x) => x.id !== walletId);
    await setLocal({ meta: m });
    await saveSecrets(list.filter((x) => x.id !== walletId), password);
    S.wallets.clear();
    await setCurrent(m.wallets[0].id, m.wallets[0].accounts[0].index);
    return commands.status();
  },
  async revealWords({ password, wallet: walletId }) {
    const { box } = await local('box');
    const list = await openBox(box, password);
    const c = await current();
    const sec = list.find((x) => x.id === (walletId || c.wallet));
    if (!sec || sec.type !== 'words') throw new Error('This account comes from an imported key, so it has no recovery words. Export its key instead.');
    return sec.secret;
  },
  async exportKey({ password }) {
    const { box } = await local('box');
    await openBox(box, password);
    return (await needWallet()).exportKey();
  },

  // inscriptions
  async inscriptionMeta({ ids }) {
    const { insMeta = {} } = await local('insMeta');
    const a = await api();
    const want = ids.filter((id) => !insMeta[id]).slice(0, 40);
    await Promise.all(want.map(async (id) => {
      const j = await a.inscription(id).catch(() => null);
      if (j) insMeta[id] = { number: j.number ?? j.inscription_number ?? null, contentType: j.content_type ?? j.contentType ?? '', length: j.content_length ?? j.contentLength ?? null, time: j.timestamp ?? null, height: j.height ?? null };
    }));
    const keys = Object.keys(insMeta);
    if (keys.length > 2000) for (const k of keys.slice(0, keys.length - 2000)) delete insMeta[k];
    await setLocal({ insMeta });
    return Object.fromEntries(ids.map((id) => [id, insMeta[id] || null]));
  },
  async inscriptionText({ id }) { return (await api()).contentText(id, 2000); },
  async contentBase() { return (await api()).base; },
  async inscriptionsPreview(req) { const { p } = await planInscriptionSend(req, false); return { fee: p.fee, to: p.to, count: p.inputs.filter(holdsAssets).length }; },
  async sendInscriptions(req) { return sendInscriptions(req); },
  async vaultPreview(req) { const { p } = await planVault(req, false); return { fee: p.fee, count: p.inputs.filter(holdsAssets).length, amount: p.outputs[0]?.value ?? 0, to: p.to }; },
  async vaultMove(req) {
    const { w, st, rate, p } = await planVault(req, true);
    const txid = await broadcastSigned(w, st, p.inputs, p.outputs, p.fee, rate, { kind: req.dir === 'out' ? 'sweep' : 'vault' });
    return { txid, fee: p.fee };
  },
  async inscribePreview(req) { const { p } = await inscribePlan(req, false); return { commitFee: p.commit.fee, revealFee: p.revealFee, postage: p.postage, total: p.total, size: p.size, destination: p.destination }; },
  async inscribe(req) { return inscribe(req); },
  async finishInscription() { return finishInscription(); },

  // BRC-20 and runes
  async brc20() { return brc20(); },
  async brc20TransferPreview(req) { const { p } = await brc20TransferPlan(req, false); return { total: p.total, destination: p.destination, size: p.size }; },
  async brc20Transfer(req) { const { req: r } = await brc20TransferPlan(req, true); return inscribe(r); },
  async runeInfo({ ids }) {
    const a = await api();
    return Object.fromEntries(await Promise.all(ids.slice(0, 40).map(async (id) => { const j = await a.rune(id).catch(() => null); const e = j?.entry || j || {}; return [id, j ? { name: e.spaced_rune || e.rune || id, symbol: e.symbol || '', divisibility: e.divisibility ?? 0 } : null]; })));
  },

  // messages
  async signMessage({ message, type }) { await touch(); return (await needWallet()).signMessage(String(message), type || 'ecdsa'); },
  async verifyMessage({ message, signature, address }) {
    const spk = await scriptFor(NET, address);
    if (await verifyBip322(String(message), spk, signature).catch(() => false)) return { ok: true, type: 'BIP322' };
    const pub = await recoverEcdsa(String(message), signature).catch(() => null);
    if (!pub) return { ok: false };
    // ECDSA signs with the untweaked key: the address is its BIP86 Taproot address
    const x = pub.slice(1);
    const t = bytesToBigInt(await taggedHash('TapTweak', x));
    const P = Point.fromBytes(pub);
    const Q = (pub[0] === 2 ? P : P.negate()).add(Point.BASE.multiply(t)).toBytes(true).slice(1);
    return { ok: hex(p2trScript(Q)) === hex(spk), type: 'ECDSA' };
  },

  // coins
  async coins() {
    const st = await stateNow();
    const locked = st.locked || new Set();
    const payable = new Set((await needWallet()).feeCoins({ ...st, locked: new Set() }).map(outpoint)); // the wallet's own spendable rule
    return st.utxos.map((u) => ({ outpoint: outpoint(u), spendable: payable.has(outpoint(u)), value: u.value, confirmations: u.confirmations, inscriptions: u.inscriptions?.length || 0, ids: Array.isArray(u.inscriptions) ? u.inscriptions : [], unknown: u.inscriptions == null, runes: u.hasRunes === true, vault: u.vault, change: u.change, address: u.address, locked: locked.has(outpoint(u)) }))
      .sort((a, b) => b.value - a.value);
  },
  async lockCoin({ outpoint: op, locked }) {
    const { value = [] } = await acctData('locked');
    const set = new Set(value);
    if (locked) set.add(op); else set.delete(op);
    await setAcctData('locked', [...set]);
    if (S.state) S.state.locked = set;
    return commands.coins();
  },

  // speed up and cancel
  async replacePreview({ txid, fee, cancel }) {
    const w = await needWallet();
    const st = await stateNow(true);
    const r = await loadRecord(txid);
    const p = await w.planReplace(st, r, Number(fee), { cancel: !!cancel });
    return { fee: p.fee, oldFee: r.fee, feeRate: p.feeRate, oldRate: r.feeRate, inputs: p.inputs.length };
  },
  async replace({ txid, fee, cancel }) {
    const w = await needWallet();
    const st = await stateNow(true);
    const r = await loadRecord(txid);
    const p = await w.planReplace(st, r, Number(fee), { cancel: !!cancel });
    const newTxid = await broadcastSigned(w, st, p.inputs, p.outputs, p.fee, p.feeRate, { kind: cancel ? 'cancel' : r.kind, to: r.to, amount: r.amount, replaces: txid });
    const { value: sent = {} } = await acctData('sent');
    delete sent[txid];
    await setAcctData('sent', sent);
    return { txid: newTxid, fee: p.fee };
  },

  // contacts
  async contacts() { return (await local('contacts')).contacts || []; },
  async saveContact({ name, address }) {
    await scriptFor(NET, address);
    const n = String(name || '').trim().slice(0, 40);
    if (!n) throw new Error('Give the contact a name.');
    const list = (await local('contacts')).contacts || [];
    const at = list.findIndex((c) => c.address === address.trim());
    if (at >= 0) list[at].name = n; else list.push({ name: n, address: address.trim() });
    list.sort((a, b) => a.name.localeCompare(b.name));
    await setLocal({ contacts: list });
    return list;
  },
  async deleteContact({ address }) {
    const list = ((await local('contacts')).contacts || []).filter((c) => c.address !== address);
    await setLocal({ contacts: list });
    return list;
  },

  // price
  async price() {
    if (S.price && Date.now() - S.price.at < 5 * 60e3) return S.price;
    const { priceCache } = await local('priceCache');
    if (priceCache && Date.now() - priceCache.at < 5 * 60e3) return (S.price = priceCache);
    const p = await fetchPrice().catch(() => null);
    if (p) { S.price = p; await setLocal({ priceCache: p }); }
    return p || priceCache || null;
  },

  async settings({ server, autoLock, hideBalance }) {
    if (server !== undefined) {
      const s = String(server).trim().replace(/\/+$/, '');
      if (s && !/^https:\/\/[^/\s]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(s)) throw new Error('Use an https:// address, for example https://ordinals.globalboo.st');
      if (s && !(await chrome.permissions.contains({ origins: [s + '/*'] }))) throw new Error('PERMISSION: Allow the extension to reach that server first.');
      if (s) await new Api(s).info();
      await setLocal({ server: s || null, insMeta: {} });
      S.state = null;
    }
    if (autoLock !== undefined) {
      const m = Number(autoLock);
      if (![0, 5, 15, 60].includes(m)) throw new Error('Choose 5, 15 or 60 minutes, or never.');
      await setLocal({ autoLock: m });
      if (await secretsList()) await touch();
    }
    if (hideBalance !== undefined) await setLocal({ hideBalance: !!hideBalance });
    return commands.status();
  },
  async sites() {
    const { sites } = await local('sites');
    return Object.entries(sites || {}).map(([origin, v]) => ({ origin, at: v.at })).sort((a, b) => b.at - a.at);
  },
  async disconnect({ origin }) {
    const { sites = {} } = await local('sites');
    delete sites[origin];
    await setLocal({ sites });
    emit(origin, 'accountsChanged', []);
    return commands.sites();
  },
  async remove({ password }) {
    const { box, sites } = await local(['box', 'sites']);
    await openBox(box, password);
    for (const origin of Object.keys(sites || {})) emit(origin, 'accountsChanged', []);
    for (const id of Object.keys(await approvalsAll())) await finish(id, err(4001, 'The wallet was removed.'));
    await lock();
    await chrome.storage.local.clear();
    await chrome.storage.session.clear();
    return true;
  },

  // website approvals (kept in session storage so they survive Chrome stopping this worker)
  async 'approval:get'({ id }) {
    const a = await needApproval(id);
    const c = await current();
    return { id, origin: a.origin, kind: a.kind, params: a.params, accountName: a.accountName, sameAccount: !c || accountKey(c) === a.account };
  },
  async 'approval:answer'({ id, ok }) {
    const a = (await approvalsAll())[id];
    if (!a) return false;
    if (!ok) {
      if (a.kind === 'unlock') await snoozeUnlock(a.origin);
      return finish(id, err(4001, 'The user rejected the request.'));
    }
    if (a.kind === 'connect') {
      const { sites = {} } = await local('sites');
      sites[a.origin] = { at: Date.now() };
      await setLocal({ sites });
      const { address0 } = await local('address0');
      emit(a.origin, 'accountsChanged', [address0]);
      return finish(id, { result: [address0] });
    }
    if (a.kind === 'unlock' && a.then) {
      if (!(await secretsList())) return false;
      const r = await dapp(a.then.method, a.then.params, a.origin, { tabId: a.tabId, frameId: a.frameId }).catch((e) => err(-32603, plain(e)));
      return finish(id, r.pending ? err(-32603, 'Try the request again.') : r);
    }
    return finish(id, { result: true });
  },
  async 'approval:fail'({ id, message }) {
    return finish(id, err(-32603, plain(message || 'The request failed.')));
  },
  async 'approval:preview'({ id, fee }) {
    const a = await needApproval(id, true);
    if (a.kind === 'send') { const [to, sats] = a.params; return planView((await plan({ to, amount: sats, fee }, false)).p); }
    if (a.kind === 'sendInscription') { const [to, insId] = a.params; return commands.inscriptionsPreview({ ids: [insId], to, fee }); }
    if (a.kind === 'inscribeTransfer') { const [tick, amount] = a.params; return commands.brc20TransferPreview({ tick, amount, fee }); }
    if (a.kind === 'signPsbt') { const [hexs, opts] = a.params; return psbtView(hexs, opts); }
    throw new Error('Nothing to preview.');
  },
  async 'approval:run'({ id, fee }) {
    if (S.running.has(id)) throw new Error('BUSY: Already working on it.');
    S.running.add(id);
    try {
      const a = await needApproval(id, true);
      let result, shown;
      if (a.kind === 'send') { const [to, sats] = a.params; shown = await send({ to, amount: sats, fee }); result = shown.txid; }
      else if (a.kind === 'sendInscription') { const [to, insId] = a.params; shown = await sendInscriptions({ ids: [insId], to, fee }); result = { txid: shown.txid }; }
      else if (a.kind === 'inscribeTransfer') { const [tick, amount] = a.params; shown = await commands.brc20Transfer({ tick, amount, fee }); result = { inscriptionId: shown.id, commitTxid: shown.commit, revealTxid: shown.reveal }; }
      else if (a.kind === 'signMessage') { const [message, type] = a.params; result = await (await needWallet()).signMessage(message, type); shown = { signature: result }; }
      else if (a.kind === 'signPsbt') { const [hexs, opts, many] = a.params; const out = await signPsbts(hexs, opts); result = many ? out : out[0]; shown = { count: out.length }; }
      else throw new Error('Unknown request.');
      await finish(id, { result });
      return shown;
    } finally { S.running.delete(id); }
  },
};

const plain = (e) => String(e?.message || e).replace(/^[A-Z]+: /, '');

async function approvalsAll() { return (await chrome.storage.session.get('approvals')).approvals || {}; }
async function approvalPut(a) { const all = await approvalsAll(); all[a.id] = a; await chrome.storage.session.set({ approvals: all }); }

/** The approval, checked to still be waiting (and, for ones that act, to be for the account now open). */
async function needApproval(id, acting = false) {
  const a = (await approvalsAll())[id];
  if (!a) throw new Error('This request has expired. Try again from the website.');
  if (acting) {
    const c = await current();
    if (c && a.account && accountKey(c) !== a.account) throw new Error(`ACCOUNT: This request is for ${a.accountName || 'another account'}. Switch back to it, or reject this and try again from the website.`);
  }
  return a;
}

/** Answer the website and forget the approval. */
async function finish(id, response) {
  const all = await approvalsAll();
  const a = all[id];
  if (!a) return false;
  delete all[id];
  await chrome.storage.session.set({ approvals: all });
  if (a.tabId !== undefined) chrome.tabs.sendMessage(a.tabId, { dappResult: true, approval: id, ...response }, { frameId: a.frameId ?? 0 }).catch(() => {});
  return true;
}

async function snoozeUnlock(origin) {
  const { unlockSnooze = {} } = await chrome.storage.session.get('unlockSnooze');
  unlockSnooze[origin] = Date.now();
  await chrome.storage.session.set({ unlockSnooze });
}

function need(id) { return needApproval(id); }

async function loadRecord(txid) {
  const { value: sent = {} } = await acctData('sent');
  const r = sent[txid];
  if (!r) throw new Error('Only payments sent from this browser can be sped up or cancelled.');
  return { ...r, outputs: r.outputs.map((o) => ({ value: o.value, script: unhex(o.script) })) };
}

// ------------------------------------------------------------------ websites (window.globalboost)

function emit(origin, event, payload) {
  chrome.tabs.query({}, (tabs) => {
    for (const t of tabs) if (t.id !== undefined) chrome.tabs.sendMessage(t.id, { dappEvent: event, payload, origin }).catch(() => {});
  });
}

async function emitAll(event, payloadFor) {
  const { sites = {} } = await local('sites');
  for (const origin of Object.keys(sites)) emit(origin, event, await payloadFor(origin));
}

async function connected(origin) {
  const { sites } = await local('sites');
  return !!(sites && sites[origin]);
}

/** Open an approval window. The site's request is answered later through its tab. */
async function ask(kind, origin, params, ctx, extra = {}) {
  const all = await approvalsAll();
  if (Object.values(all).some((a) => a.origin === origin)) return err(-32002, 'A request from this site is already waiting in GlobalBoost Wallet.');
  const c = await current();
  const a = { id: crypto.randomUUID(), origin, kind, params, tabId: ctx?.tabId, frameId: ctx?.frameId ?? 0, account: c ? accountKey(c) : null, accountName: c?.name || null, at: Date.now(), ...extra };
  await approvalPut(a);
  const win = await chrome.windows.create({ url: chrome.runtime.getURL(`popup.html#approve=${a.id}`), type: 'popup', width: 380, height: 660, focused: true }).catch(() => null);
  if (!win) { await finish(a.id, err(-32603, 'GlobalBoost Wallet couldn\u2019t open its window.')); return err(-32603, 'GlobalBoost Wallet couldn\u2019t open its window.'); }
  const now = await approvalsAll();
  if (now[a.id]) { now[a.id].windowId = win.id; await chrome.storage.session.set({ approvals: now }); }
  return { pending: a.id };
}

chrome.windows.onRemoved.addListener(async (windowId) => {
  for (const a of Object.values(await approvalsAll())) if (a.windowId === windowId) {
    if (a.kind === 'unlock') await snoozeUnlock(a.origin);
    await finish(a.id, err(4001, 'The user rejected the request.'));
  }
});

const CHAIN_INFO = { enum: 'GLOBALBOOST_MAINNET', name: 'GlobalBoost', network: 'livenet' };
const notConnected = () => err(4100, 'Connect to GlobalBoost Wallet first (requestAccounts).');
const badParams = (m) => err(-32602, m);

/** null when unlocked; otherwise an unlock window that runs the request afterwards (or a locked error if the user just said no). */
async function unlocked(origin, ctx, method, params) {
  if (await secretsList()) return null;
  const { unlockSnooze = {} } = await chrome.storage.session.get('unlockSnooze');
  if (Date.now() - (unlockSnooze[origin] || 0) < 60_000) return err(4100, 'GlobalBoost Wallet is locked. Unlock it from the toolbar, then try again.');
  return ask('unlock', origin, [], ctx, { then: { method, params } });
}

async function dapp(method, params, origin, ctx = {}) {
  const { box, address0 } = await local(['box', 'address0']);
  const isConnected = box && (await connected(origin));
  const feeOpt = (o) => {
    const rate = o && o.feeRate !== undefined ? Number(o.feeRate) : undefined;
    if (rate !== undefined && !(rate >= 1 && rate <= 1000)) throw Object.assign(new Error('options.feeRate must be between 1 and 1000 sat/vB.'), { code: -32602 });
    return rate;
  };
  switch (method) {
    case 'getNetwork': return { result: 'livenet' };
    case 'getChain': return { result: CHAIN_INFO };
    case 'switchNetwork': case 'switchChain':
      return ['livenet', 'mainnet', 'GLOBALBOOST_MAINNET'].includes(params[0]) ? { result: method === 'switchChain' ? CHAIN_INFO : 'livenet' } : err(4200, 'GlobalBoost Wallet only works on GlobalBoost mainnet.');
    case 'getAccounts': return { result: isConnected ? [address0] : [] };
    case 'requestAccounts': {
      if (!box) return err(4100, 'Set up GlobalBoost Wallet first: click its icon in the toolbar.');
      if (isConnected) return { result: [address0] };
      return ask('connect', origin, [], ctx);
    }
    case 'getPublicKey': {
      if (!isConnected) return notConnected();
      return { result: (await current()).publicKey };
    }
    case 'getBalance': {
      if (!isConnected) return notConnected();
      const u = await unlocked(origin, ctx, method, params); if (u) return u;
      const b = (await stateNow(true)).balance;
      return { result: { confirmed: b.spendable, unconfirmed: b.pending, total: b.spendable + b.pending } };
    }
    case 'getInscriptions': {
      if (!isConnected) return notConnected();
      const u = await unlocked(origin, ctx, method, params); if (u) return u;
      const [cursor = 0, size = 20] = params;
      const list = inscriptionsOf(await stateNow(true));
      const page = list.slice(Math.max(0, Number(cursor) || 0), Math.max(0, Number(cursor) || 0) + Math.min(100, Math.max(1, Number(size) || 20)));
      const m = await commands.inscriptionMeta({ ids: page.map((x) => x.id) });
      const base = (await api()).base;
      return { result: { total: list.length, list: page.map((x) => ({
        inscriptionId: x.id, inscriptionNumber: m[x.id]?.number ?? null, address: x.address, outputValue: x.value,
        content: `${base}/content/${x.id}`, preview: `${base}/preview/${x.id}`, contentType: m[x.id]?.contentType || '', contentLength: m[x.id]?.length ?? null,
        timestamp: m[x.id]?.time ?? null, genesisTransaction: x.id.slice(0, 64), location: `${x.outpoint}:0`, output: x.outpoint, offset: 0,
      })) } };
    }
    case 'sendBSTY': case 'sendBitcoin': {
      if (!isConnected) return notConnected();
      const [to, sats, options = {}] = params;
      if (typeof to !== 'string' || !to.trim()) return badParams(`${method}(to, sats): \`to\` must be an address.`);
      if (!Number.isSafeInteger(sats) || sats < DUST) return badParams(`${method}(to, sats): \`sats\` must be a whole number of sats, at least ${DUST}.`);
      try { await scriptFor(NET, to); } catch (e) { return badParams(`${method}: ${plain(e)}`); }
      const label = typeof options?.label === 'string' ? options.label.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 60) : '';
      return ask('send', origin, [to.trim(), sats, { feeRate: feeOpt(options), label }], ctx);
    }
    case 'sendInscription': {
      if (!isConnected) return notConnected();
      const [to, id, options = {}] = params;
      if (typeof to !== 'string' || !to.trim()) return badParams('sendInscription(address, inscriptionId): `address` must be an address.');
      if (!/^[0-9a-f]{64}i\d+$/.test(String(id))) return badParams('sendInscription(address, inscriptionId): that isn\u2019t an inscription ID.');
      try { await scriptFor(NET, to); } catch (e) { return badParams(`sendInscription: ${plain(e)}`); }
      return ask('sendInscription', origin, [to.trim(), id, { feeRate: feeOpt(options) }], ctx);
    }
    case 'inscribeTransfer': {
      if (!isConnected) return notConnected();
      const [tick, amount, options = {}] = params;
      if (typeof tick !== 'string' || !/^.{1,16}$/u.test(tick)) return badParams('inscribeTransfer(ticker, amount): `ticker` is missing.');
      if (!/^\d+(\.\d+)?$/.test(String(amount)) || Number(amount) <= 0) return badParams('inscribeTransfer(ticker, amount): `amount` must be a positive number.');
      return ask('inscribeTransfer', origin, [tick, String(amount), { feeRate: feeOpt(options) }], ctx);
    }
    case 'signMessage': {
      if (!isConnected) return notConnected();
      const [message, type = 'ecdsa'] = params;
      if (typeof message !== 'string') return badParams('signMessage(message, type): `message` must be text.');
      if (!['ecdsa', 'bip322-simple'].includes(type)) return badParams('signMessage: type must be "ecdsa" or "bip322-simple".');
      if (message.length > 10000) return badParams('signMessage: the message is too long.');
      return ask('signMessage', origin, [message, type], ctx);
    }
    case 'signPsbt': case 'signPsbts': {
      if (!isConnected) return notConnected();
      const many = method === 'signPsbts';
      const [arg, options = {}] = params;
      const hexs = many ? arg : [arg];
      if (!Array.isArray(hexs) || !hexs.length || hexs.length > 20 || hexs.some((h) => typeof h !== 'string')) return badParams(`${method}: pass ${many ? 'an array of PSBT hex strings' : 'a PSBT hex string'}.`);
      try { hexs.forEach((h) => decodePsbt(h)); } catch (e) { return badParams(String(e.message).replace(/^[A-Z]+: /, '')); }
      return ask('signPsbt', origin, [hexs, options && typeof options === 'object' ? options : {}, many], ctx);
    }
    case 'pushPsbt': {
      if (!isConnected) return notConnected();
      return { result: await pushPsbt(String(params[0] || '')) };
    }
    case 'pushTx': {
      if (!isConnected) return notConnected();
      const raw = typeof params[0] === 'object' && params[0] ? params[0].rawtx : params[0];
      try { parseTx(String(raw || '')); } catch { return badParams('pushTx({ rawtx }): that isn\u2019t a transaction.'); }
      return { result: await (await api()).broadcast(String(raw)) };
    }
    default: return err(4200, `GlobalBoost Wallet doesn\u2019t support "${method}".`);
  }
}

// ------------------------------------------------------------------ messages

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  const fromExtension = sender.id === chrome.runtime.id && (sender.url || '').startsWith(chrome.runtime.getURL(''));
  (async () => {
    if (m && m.dapp) {
      // Website request, relayed by content.js. Origin comes from the browser, not the page.
      const origin = sender.origin || (sender.url ? new URL(sender.url).origin : '');
      if (!sender.tab || !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return err(4100, 'Not allowed here.');
      try { return await dapp(m.method, Array.isArray(m.params) ? m.params : [], origin, { tabId: sender.tab.id, frameId: sender.frameId ?? 0 }); }
      catch (e) { return err(e.code || -32603, String(e.message || e).replace(/^[A-Z]+: /, '')); }
    }
    if (!fromExtension || !m || !commands[m.cmd]) return { error: 'Unknown request.' };
    try {
      const result = await commands[m.cmd](m.args || {});
      if (!['status', 'lock'].includes(m.cmd) && (await secretsList())) touch();
      return { result };
    } catch (e) {
      return { error: String(e.message || e) };
    }
  })().then(reply);
  return true; // answer asynchronously
});

// keep the worker alive while an approval window is open
chrome.runtime.onConnect.addListener((port) => { port.onMessage.addListener(() => {}); });

