// Browser stand-in for the Android backend, so the phone UI can be developed and
// tested in a normal browser. Never loaded inside the app.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (n) => Array.from({ length: n }, () => '0123456789abcdef'[(Math.random() * 16) | 0]).join('');
const WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow'.split(' ');
const ADDR = (i) => 'gb1p' + 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.repeat(2).slice(i % 7, (i % 7) + 58);

const m = {
  exists: false, unlocked: false, password: '', pending: null, server: 'https://ordinals.globalboo.st',
  receiveNext: 0, spendable: 0, pendingIn: 0, inAssets: 0, history: [], speed: 1, fail: {},
};
window.__mock = m;

function summary() {
  return {
    balance: { spendable: m.spendable, pending: m.pendingIn, inAssets: m.inAssets },
    history: m.history, inscriptions: [], tip: 614200, historyFrom: 614000, syncedAt: Math.floor(Date.now() / 1000),
  };
}

const cmds = {
  status: () => ({ exists: m.exists, unlocked: m.unlocked, server: m.server, currency: 'USD', cache: m.exists ? summary() : null, version: '0.1.0' }),
  new_words: () => { if (m.exists) throw new Error('A wallet already exists on this phone.'); m.pending = WORDS.join(' '); return m.pending; },
  create_wallet: async ({ password }) => {
    if (password.length < 8) throw new Error('PASSWORD: Use at least 8 characters.');
    await sleep(300 / m.speed); m.exists = true; m.unlocked = true; m.password = password;
  },
  unlock: async ({ password }) => { await sleep(200 / m.speed); if (password !== m.password) throw new Error('PASSWORD: That password isn\u2019t right.'); m.unlocked = true; },
  lock: () => { m.unlocked = false; },
  reveal_words: ({ password }) => { if (password !== m.password) throw new Error('PASSWORD: That password isn\u2019t right.'); return WORDS.join(' '); },
  delete_wallet: ({ password }) => { if (password !== m.password) throw new Error('PASSWORD: That password isn\u2019t right.'); Object.assign(m, { exists: false, unlocked: false, spendable: 0, history: [] }); },
  sync: async () => {
    if (!m.unlocked) throw new Error('LOCKED: Unlock the wallet first.');
    await sleep(250 / m.speed);
    if (m.fail.sync) throw new Error('SERVER: can\u2019t reach the wallet server');
    if (m.pendingIn && m.confirmNow) {
      m.spendable += m.pendingIn; m.history.forEach((t) => { if (!t.confirmations) { t.confirmations = 1; t.height = 614201; } }); m.pendingIn = 0; m.confirmNow = false;
    }
    return summary();
  },
  receive_address: ({ fresh }) => { if (!m.unlocked) throw new Error('LOCKED: Unlock the wallet first.'); if (fresh) m.receiveNext++; return ADDR(m.receiveNext); },
  fees: () => ({ economy: 1, normal: 2, fast: 4, tip: 614200 }),
  check_address: ({ address }) => {
    if (!/^(gb1[02-9ac-hj-np-z]{20,}|[XY][1-9A-HJ-NP-Za-km-z]{33})$/.test(address.trim())) throw new Error('ADDRESS: That isn\u2019t a GlobalBoost address.');
    return { address: address.trim(), taproot: address.startsWith('gb1p') };
  },
  preview_send: ({ request: r }) => {
    const fee = Math.ceil(154 * r.feeRate);
    const amount = r.amount === 'max' ? m.spendable - fee : Math.round(parseFloat(r.amount) * 1e8);
    if (!(amount > 0)) throw new Error('AMOUNT: Enter an amount like 1.5');
    if (amount + fee > m.spendable) throw new Error(`FUNDS: Not enough spendable BSTY: this needs ${((amount + fee) / 1e8).toFixed(8)} BSTY and ${(m.spendable / 1e8).toFixed(8)} BSTY is available.`);
    return { to: r.to, amount, fee, change: m.spendable - amount - fee, total: amount + fee, inputs: 1 };
  },
  send: async ({ request }) => {
    const p = cmds.preview_send({ request });
    await sleep(400 / m.speed);
    m.spendable -= p.total;
    const txid = hex(64);
    m.history.unshift({ txid, height: null, confirmations: 0, delta: -p.total, time: Math.floor(Date.now() / 1000), addresses: [] });
    return { txid, localTxid: txid, amount: p.amount, fee: p.fee };
  },
  ticker: async () => ({
    updated: Date.now() / 1000, lastUsd: 0.01696, avgUsd: 0.0171, volumeBsty: 3512, volumeUsd: 60.5, btcUsd: 97000, ltcUsd: 105, errors: [],
    markets: [
      { exchange: 'Biconomy', pair: 'BSTY/USDT', quote: 'USDT', last: 0.01696, changePct: 1.98, volumeBsty: 2800, url: 'https://www.biconomy.com/exchange/BSTY_USDT' },
      { exchange: 'FreiExchange', pair: 'BSTY/BTC', quote: 'BTC', last: 0.000000175, changePct: -0.6, volumeBsty: 712, url: 'https://freiexchange.com/market/BSTY/BTC' },
    ],
  }),
  set_server: ({ url }) => { if (url && !url.startsWith('https://')) throw new Error('Use an https:// address.'); m.server = url || 'https://ordinals.globalboo.st'; },
};

// test hook: money arrives
m.receive = (sats) => { m.pendingIn += sats; m.history.unshift({ txid: hex(64), height: null, confirmations: 0, delta: sats, time: Math.floor(Date.now() / 1000), addresses: [ADDR(0)] }); };

export default {
  async invoke(cmd, args = {}) {
    const f = cmds[cmd];
    if (!f) throw new Error(`mock: no command ${cmd}`);
    return f(args);
  },
};
