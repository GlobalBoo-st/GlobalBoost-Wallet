// GlobalBoost Wallet background worker. It holds the unlocked wallet (in memory and in
// chrome.storage.session, which is never written to disk), answers the popup, and handles
// website requests from `window.globalboost`, always asking the user first.
import { Api, DEFAULT_SERVER } from './lib/api.js';
import { generateMnemonic, normalizeMnemonic } from './lib/bip39.js';
import { open, seal } from './lib/crypt.js';
import { NETWORKS } from './lib/address.js';
import { CHAIN, DUST, parseBsty, Wallet } from './lib/wallet.js';

const NET = NETWORKS[globalThis.GB_NETWORK || 'main'];
const DEFAULT_LOCK_MINUTES = 15;
const S = { wallet: null, state: null, pendingWords: null, syncing: null };
const approvals = new Map(); // id -> { id, origin, kind, params, resolve, windowId }

const local = (keys) => chrome.storage.local.get(keys);
const setLocal = (o) => chrome.storage.local.set(o);
const err = (code, message) => ({ error: { code, message } });

async function api() {
  const { server } = await local('server');
  return new Api(server || DEFAULT_SERVER);
}

// ------------------------------------------------------------------ lock / unlock

async function touch() {
  const { autoLock } = await local('autoLock');
  const minutes = Number(autoLock ?? DEFAULT_LOCK_MINUTES);
  await chrome.alarms.clear('lock');
  if (minutes > 0) chrome.alarms.create('lock', { delayInMinutes: minutes });
}

async function wallet() {
  if (S.wallet) return S.wallet;
  const { words } = await chrome.storage.session.get('words');
  if (!words) return null;
  S.wallet = await Wallet.fromMnemonic(words, NET);
  return S.wallet;
}

async function unlockWith(words) {
  await chrome.storage.session.set({ words });
  S.wallet = await Wallet.fromMnemonic(words, NET);
  S.state = null;
  await touch();
}

async function lock() {
  S.wallet = null; S.state = null; S.pendingWords = null;
  await chrome.storage.session.clear();
  await chrome.alarms.clear('lock');
}

chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'lock') lock(); });

async function needWallet() {
  const w = await wallet();
  if (!w) throw new Error('LOCKED: Unlock your wallet first.');
  return w;
}

// ------------------------------------------------------------------ wallet actions

async function sync() {
  const w = await needWallet();
  if (!S.syncing) S.syncing = w.sync(await api()).finally(() => { S.syncing = null; });
  S.state = await S.syncing;
  return S.state;
}

function summary(st) {
  return { balance: st.balance, history: st.history.slice(0, 60), tip: st.tip, fees: st.fees, historyFrom: st.historyFrom };
}

function feeRate(fee, st) {
  if (typeof fee === 'number') return fee;
  return st.fees?.[fee] ?? st.fees?.normal ?? 2;
}

async function plan({ to, amount, fee }, fresh) {
  const w = await needWallet();
  const st = fresh || !S.state ? await sync() : S.state;
  const sats = typeof amount === 'number' ? amount : String(amount).trim().toLowerCase() === 'max' ? null : parseBsty(amount);
  return { w, st, p: await w.planSend(st, to, sats, feeRate(fee, st)) };
}

const planView = (p) => ({ to: p.to, amount: p.amount, fee: p.fee, change: p.change, inputs: p.inputs.length, feeRate: p.feeRate });

async function send(req) {
  const { w, st, p } = await plan(req, true);
  const signed = await w.signPlan(st, p);
  const txid = await (await api()).broadcast(signed.hex);
  S.state = null;
  return { txid, amount: p.amount, fee: p.fee, to: p.to };
}

// ------------------------------------------------------------------ the popup's commands

const commands = {
  async status() {
    const { box, address0, server, autoLock } = await local(['box', 'address0', 'server', 'autoLock']);
    return { exists: !!box, unlocked: !!(await wallet()), address: address0 || null, server: server || DEFAULT_SERVER, autoLock: Number(autoLock ?? DEFAULT_LOCK_MINUTES), network: NET.name, version: chrome.runtime.getManifest().version };
  },
  async newWords() {
    S.pendingWords = await generateMnemonic();
    return S.pendingWords;
  },
  async checkWords({ words }) {
    await normalizeMnemonic(words);
    return true;
  },
  async create({ password, words }) {
    const { box } = await local('box');
    if (box) throw new Error('A wallet already exists. Remove it first.');
    if (String(password || '').length < 8) throw new Error('PASSWORD: Use at least 8 characters.');
    const phrase = words ? await normalizeMnemonic(words) : S.pendingWords;
    if (!phrase) throw new Error('Start again: the recovery words were cleared.');
    const w = await Wallet.fromMnemonic(phrase, NET);
    await setLocal({ box: await seal(phrase, password), address0: await w.address(CHAIN.receive, 0), sites: {} });
    S.pendingWords = null;
    await unlockWith(phrase);
    return true;
  },
  async unlock({ password }) {
    const { box } = await local('box');
    if (!box) throw new Error('No wallet yet.');
    await unlockWith(await open(box, password));
    return true;
  },
  async lock() { await lock(); return true; },
  async sync() { return summary(await sync()); },
  async receiveAddress({ fresh }) {
    const w = await needWallet();
    const st = S.state || await sync();
    const { address0 } = await local('address0');
    return fresh ? w.address(CHAIN.receive, st.usedReceive === null ? 0 : st.usedReceive + 1) : address0;
  },
  async preview(req) { return planView((await plan(req, false)).p); },
  async send(req) { return send(req); },
  async revealWords({ password }) {
    const { box } = await local('box');
    return open(box, password);
  },
  async settings({ server, autoLock }) {
    if (server !== undefined) {
      const s = String(server).trim().replace(/\/+$/, '');
      if (s && !/^https:\/\/[^/\s]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(s)) throw new Error('Use an https:// address, for example https://ordinals.globalboo.st');
      if (s && !(await chrome.permissions.contains({ origins: [s + '/*'] }))) throw new Error('PERMISSION: Allow the extension to reach that server first.');
      await new Api(s || DEFAULT_SERVER).info();
      await setLocal({ server: s || null });
      S.state = null;
    }
    if (autoLock !== undefined) {
      const m = Number(autoLock);
      if (![0, 5, 15, 60].includes(m)) throw new Error('Choose 5, 15 or 60 minutes, or never.');
      await setLocal({ autoLock: m });
      if (await wallet()) await touch();
    }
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
    await open(box, password);
    for (const origin of Object.keys(sites || {})) emit(origin, 'accountsChanged', []);
    await lock();
    await chrome.storage.local.clear();
    return true;
  },
  async 'approval:get'({ id }) {
    const a = approvals.get(id);
    if (!a) throw new Error('This request has expired. Try again from the website.');
    return { id, origin: a.origin, kind: a.kind, params: a.params };
  },
  async 'approval:answer'({ id, ok, result }) {
    const a = approvals.get(id);
    if (!a) return false;
    approvals.delete(id);
    a.resolve(ok ? { result } : err(4001, 'The user rejected the request.'));
    return true;
  },
  async 'approval:send'({ id, fee }) {
    // Sending BSTY for a website, after the user confirmed it in the approval window.
    const a = approvals.get(id);
    if (!a || a.kind !== 'send') throw new Error('This request has expired. Try again from the website.');
    const [to, sats] = a.params;
    const r = await send({ to, amount: sats, fee });
    approvals.delete(id);
    a.resolve({ result: r.txid });
    return r;
  },
  async 'approval:preview'({ id, fee }) {
    const a = approvals.get(id);
    if (!a || a.kind !== 'send') throw new Error('This request has expired. Try again from the website.');
    const [to, sats] = a.params;
    return planView((await plan({ to, amount: sats, fee }, false)).p);
  },
};

// ------------------------------------------------------------------ websites (window.globalboost)

function emit(origin, event, payload) {
  chrome.tabs.query({}, (tabs) => {
    for (const t of tabs) if (t.id !== undefined) chrome.tabs.sendMessage(t.id, { dappEvent: event, payload, origin }).catch(() => {});
  });
}

async function connected(origin) {
  const { sites } = await local('sites');
  return !!(sites && sites[origin]);
}

function ask(kind, origin, params) {
  for (const a of approvals.values()) if (a.origin === origin) return Promise.resolve(err(-32002, 'A request from this site is already waiting in GlobalBoost Wallet.'));
  return new Promise((resolve) => {
    const id = crypto.randomUUID();
    const a = { id, origin, kind, params, resolve };
    approvals.set(id, a);
    chrome.windows.create({ url: chrome.runtime.getURL(`popup.html#approve=${id}`), type: 'popup', width: 380, height: 640, focused: true }, (win) => {
      if (win) a.windowId = win.id;
    });
  });
}

chrome.windows.onRemoved.addListener((windowId) => {
  for (const a of approvals.values()) if (a.windowId === windowId) { approvals.delete(a.id); a.resolve(err(4001, 'The user rejected the request.')); }
});

async function dapp(method, params, origin) {
  const { box, address0 } = await local(['box', 'address0']);
  switch (method) {
    case 'getNetwork': return { result: NET.name === 'main' ? 'mainnet' : NET.name };
    case 'getAccounts': return { result: box && (await connected(origin)) ? [address0] : [] };
    case 'requestAccounts': {
      if (!box) return err(4100, 'Set up GlobalBoost Wallet first: click its icon in the toolbar.');
      if (await connected(origin)) return { result: [address0] };
      const r = await ask('connect', origin, []);
      if (r.error) return r;
      const { sites = {} } = await local('sites');
      sites[origin] = { at: Date.now() };
      await setLocal({ sites });
      emit(origin, 'accountsChanged', [address0]);
      return { result: [address0] };
    }
    case 'getBalance': {
      if (!(await connected(origin))) return err(4100, 'Connect to GlobalBoost Wallet first (requestAccounts).');
      if (!(await wallet())) { const r = await ask('unlock', origin, []); if (r.error) return r; }
      const b = (await sync()).balance;
      return { result: { confirmed: b.spendable, unconfirmed: b.pending, total: b.spendable + b.pending } };
    }
    case 'sendBSTY': {
      if (!(await connected(origin))) return err(4100, 'Connect to GlobalBoost Wallet first (requestAccounts).');
      const [to, sats, options = {}] = params;
      if (typeof to !== 'string' || !to.trim()) return err(-32602, 'sendBSTY(to, sats): `to` must be an address.');
      if (!Number.isSafeInteger(sats) || sats < DUST) return err(-32602, `sendBSTY(to, sats): \`sats\` must be a whole number of sats, at least ${DUST}.`);
      const rate = options && options.feeRate !== undefined ? Number(options.feeRate) : undefined;
      if (rate !== undefined && !(rate >= 1 && rate <= 1000)) return err(-32602, 'options.feeRate must be between 1 and 1000 sat/vB.');
      return ask('send', origin, [to.trim(), sats, { feeRate: rate }]);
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
      try { return await dapp(m.method, Array.isArray(m.params) ? m.params : [], origin); }
      catch (e) { return err(-32603, String(e.message || e).replace(/^[A-Z]+: /, '')); }
    }
    if (!fromExtension || !m || !commands[m.cmd]) return { error: 'Unknown request.' };
    try {
      const result = await commands[m.cmd](m.args || {});
      if (!['status', 'lock'].includes(m.cmd) && (await wallet())) touch();
      return { result };
    } catch (e) {
      return { error: String(e.message || e) };
    }
  })().then(reply);
  return true; // answer asynchronously
});

// keep the worker alive while an approval window is open
chrome.runtime.onConnect.addListener((port) => { port.onMessage.addListener(() => {}); });
