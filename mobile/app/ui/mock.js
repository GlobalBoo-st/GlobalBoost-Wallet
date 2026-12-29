// Browser stand-in for the Android backend, so the phone UI can be developed and
// tested in a normal browser. Never loaded inside the app.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (n) => Array.from({ length: n }, () => '0123456789abcdef'[(Math.random() * 16) | 0]).join('');
const WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow'.split(' ');
const ADDR = (i) => 'gb1p' + 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.repeat(2).slice(i % 7, (i % 7) + 58);

const m = {
  exists: false, unlocked: false, password: '', pending: null, server: 'https://ordinals.globalboo.st',
  receiveNext: 0, spendable: 0, pendingIn: 0, inAssets: 0, history: [], speed: 1, fail: {}, ins: [], contacts: [], scan: null, hidden: [], inVault: 0,
};
window.__mock = m;

const outOf = (i) => (i.output || i.id.slice(0, 64)) + ':0';
const VAULT = 'gb1p' + 'vau1tqpzry9x8gf2tvdw0s3jn54khce6mua7lqpzry9x8gf2tvdw0s3jn5'.replace(/[1bio]/g, 'q').slice(0, 58);
function summary() {
  return {
    balance: { spendable: m.spendable, pending: m.pendingIn, inAssets: m.inAssets, inVault: m.inVault, strayAssets: new Set(m.ins.filter((i) => !i.vault && (i.confirmations ?? 3) > 0).map(outOf)).size },
    history: m.history, inscriptions: m.ins.map((i) => ({ id: i.id, outpoint: outOf(i), value: 10000, confirmations: i.confirmations ?? 3, vault: !!i.vault, onOutput: m.ins.filter((x) => outOf(x) === outOf(i)).length })), tip: 614200, historyFrom: 614000, syncedAt: Math.floor(Date.now() / 1000),
  };
}

const cmds = {
  status: () => ({ exists: m.exists, unlocked: m.unlocked, server: m.server, currency: 'USD', cache: m.exists ? summary() : null, version: '0.3.0', pendingReveal: m.pendingReveal || null }),
  new_words: () => { if (m.exists) throw new Error('A wallet already exists on this phone.'); m.pending = WORDS.join(' '); return m.pending; },
  create_wallet: async ({ password }) => {
    if (password.length < 8) throw new Error('PASSWORD: Use at least 8 characters.');
    await sleep(300 / m.speed); m.exists = true; m.unlocked = true; m.password = password;
    if (m.restoring) { m.restoring = false; m.spendable = 300000000; m.history = [{ txid: hex(64), height: 613990, confirmations: 211, delta: 300000000, time: Math.floor(Date.now() / 1000) - 86400 * 3 }]; }
  },
  unlock: async ({ password }) => { await sleep(200 / m.speed); if (password !== m.password) throw new Error('PASSWORD: That password isn\u2019t right.'); m.unlocked = true; },
  lock: () => { m.unlocked = false; },
  reveal_words: ({ password }) => { if (password !== m.password) throw new Error('PASSWORD: That password isn\u2019t right.'); return WORDS.join(' '); },
  restore_words: async ({ words }) => {
    if (m.exists) throw new Error('A wallet already exists on this phone.');
    const w = words.trim().split(/\s+/);
    if (w.length !== 12) throw new Error('WORDS: Enter the 12 words of your recovery phrase.');
    // The mock accepts two well-known test phrases; anything else fails the checksum.
    const ok = [WORDS.join(' '), 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'];
    if (!ok.includes(w.join(' '))) throw new Error('WORDS: Those recovery words aren\u2019t valid (invalid checksum).');
    m.pending = w.join(' '); m.restoring = true;
  },
  contacts: () => m.contacts.slice(),
  save_contact: ({ name, address, replace }) => {
    if (!m.unlocked) throw new Error('LOCKED: Unlock the wallet first.');
    name = String(name).trim().replace(/\s+/g, ' ');
    if (!name) throw new Error('NAME: Enter a name.');
    if (!/^gb1[02-9ac-hj-np-z]{20,}$/.test(address)) throw new Error('ADDRESS: That isn\u2019t a GlobalBoost address.');
    const old = replace || address;
    if (m.contacts.some((c) => c.address === address && c.address !== old)) throw new Error('ADDRESS: That address is already saved as another contact.');
    if (m.contacts.some((c) => c.name.toLowerCase() === name.toLowerCase() && c.address !== old)) throw new Error('NAME: You already have a contact with that name.');
    m.contacts = m.contacts.filter((c) => c.address !== old).concat({ name, address }).sort((a, b) => a.name.localeCompare(b.name));
    return m.contacts.slice();
  },
  delete_contact: ({ address }) => { m.contacts = m.contacts.filter((c) => c.address !== address); return m.contacts.slice(); },
  'plugin:barcode-scanner|check_permissions': () => ({ camera: m.camera || 'granted' }),
  'plugin:barcode-scanner|request_permissions': () => ({ camera: m.camera || 'granted' }),
  'plugin:barcode-scanner|open_app_settings': () => { m.openedSettings = true; },
  'plugin:barcode-scanner|scan': async () => { await sleep(100); if (m.scan == null) throw new Error('cancelled'); return { content: m.scan, format: 'QR_CODE' }; },
  delete_wallet: ({ password }) => { if (password !== m.password) throw new Error('PASSWORD: That password isn\u2019t right.'); Object.assign(m, { exists: false, unlocked: false, spendable: 0, history: [], contacts: [], hidden: [], inVault: 0 }); },
  sync: async () => {
    if (!m.unlocked) throw new Error('LOCKED: Unlock the wallet first.');
    await sleep(250 / m.speed);
    if (m.fail.sync) throw new Error('SERVER: can\u2019t reach the wallet server');
    if (m.pendingIn && m.confirmNow) {
      m.spendable += m.pendingIn; m.history.forEach((t) => { if (!t.confirmations) { t.confirmations = 1; t.height = 614201; } }); m.pendingIn = 0; m.confirmNow = false;
    }
    return summary();
  },
  coins: () => {
    if (!m.unlocked) throw new Error('LOCKED: Unlock the wallet first.');
    const tx = (i) => (i.toString(16) + 'ab'.repeat(32)).slice(0, 64);
    const list = [];
    if (m.spendable) { list.push({ outpoint: `${tx(1)}:0`, value: Math.round(m.spendable * 0.7), address: ADDR(0), confirmations: 40, inscriptions: [], runes: false, vault: false }); list.push({ outpoint: `${tx(2)}:1`, value: m.spendable - Math.round(m.spendable * 0.7), address: ADDR(1), confirmations: 6, inscriptions: [], runes: false, vault: false }); }
    m.ins.forEach((it, i) => list.push({ outpoint: `${tx(10 + i)}:0`, value: 10000, address: it.vault ? 'gb1p' + 'v'.repeat(58) : ADDR(0), confirmations: it.confirmations ?? 3, inscriptions: [it.id], runes: false, vault: !!it.vault }));
    if (m.inVault) list.push({ outpoint: `${tx(30)}:0`, value: m.inVault, address: 'gb1p' + 'v'.repeat(58), confirmations: 9, inscriptions: [], runes: false, vault: true });
    m.locked = (m.locked || []).filter((o) => list.some((c) => c.outpoint === o));
    return list.map((c) => ({ ...c, change: false, spendable: !c.vault && !(c.inscriptions?.length || c.runes) && c.confirmations > 0 && c.inscriptions !== null, locked: m.locked.includes(c.outpoint) })).sort((a, b) => b.value - a.value);
  },
  lock_coin: ({ outpoint, locked }) => { if (!m.unlocked) throw new Error('LOCKED: Unlock the wallet first.'); m.locked = (m.locked || []).filter((o) => o !== outpoint); if (locked) m.locked.push(outpoint); },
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
  explorer_stats: async () => {
    await sleep(200 / m.speed);
    if (m.fail.explorer) throw new Error('Couldn\u2019t reach the GlobalBoost explorer (timed out).');
    const now = Math.floor(Date.now() / 1000), tip = 614366;
    const blk = (h, i) => ({ height: h, time: now - 300 - i * 631, txs: i % 4 === 0 ? 1 : 1 + (i % 9), size: 300 + ((i * 577) % 11000), difficulty: 0.336 + 0.02 * Math.sin(h / 900), coinbase: 'ab'.repeat(32) });
    return {
      source: 'https://xplorer.globalboo.st', tip,
      mining: { blocks: tip, difficulty: '0.3360079983593109', networkhashps: '2204362.242561051', pooledtx: 2, chain: 'main' },
      summary: { difficulty: '0.3360', supply: 24816352.4, hashrate: '2204.3622', lastPrice: 0, connections: 23, blockcount: tip },
      distribution: { supply: 24816352.4, t_1_25: { percent: '49.10', total: '12185072.70' }, t_26_50: { percent: '9.88', total: '2452562.22' }, t_51_75: { percent: '6.17', total: '1530609.14' }, t_76_100: { percent: '5.29', total: '1312706.07' }, t_101plus: { percent: '29.55', total: '7334018.50' } },
      versions: Array.from({ length: 22 }, (_, i) => ({ version: i < 20 ? 'GlobalBoostCore:25.0.0' : 'GlobalBoostCore:24.1.0', protocol: '70016' })),
      recent: Array.from({ length: 137 }, (_, i) => blk(tip - i, i)),
      samples: Array.from({ length: 31 }, (_, k) => blk(tip - k * 137, k * 137)),
      subsidy: 1250000000, time: now,
    };
  },
  chain_info: async () => {
    await sleep(200 / m.speed);
    if (m.fail.chain) throw new Error('This wallet server doesn\u2019t share network stats yet.');
    const now = Math.floor(Date.now() / 1000), tip = 614250;
    return {
      chain: 'main', height: tip, headers: tip, best_hash: '7c1f' + '0a'.repeat(30), best_time: now - 240, difficulty: 1873.42, sync_progress: 0.99999, size_on_disk: 2.31e9,
      hashrate: 5.62e9, hashrate_history: Array.from({ length: 30 }, (_, i) => ({ height: tip - (29 - i) * 137, hashrate: 4.4e9 + 1.1e9 * Math.sin(i / 4) + i * 3e7 })),
      transactions: 1874231, tx_rate: 0.031, node: { version: '/GlobalBoostCore:25.0.0/', protocol: 70016, relay_fee: 0.00001, networks: ['ipv4', 'ipv6'], uptime: 86400 * 6.5, received: 1.92e9, sent: 2.41e9, deployments: ['csv', 'segwit', 'taproot'], indexes: ['txindex'] },
      connections: { total: 9, inbound: 3, outbound: 6 },
      peers: [
        ...Array.from({ length: 6 }, (_, i) => ({ address: `198.51.100.${i + 11}:8226`, inbound: false, client: 'GlobalBoost:0.17.1', height: tip, ping_ms: 38 + i * 21, connected: now - 3600 * (i + 2) })),
        ...Array.from({ length: 3 }, (_, i) => ({ address: `203.0.113.x`, inbound: true, client: 'GlobalBoost:0.17.0', height: tip - i * 3, ping_ms: 190, connected: now - 900 * (i + 1) })),
      ],
      time: now,
      mempool: { count: 3, bytes: 1240, total_fee: 2860 },
      fees: { economy: 1, normal: 2, fast: 4 },
      day: { blocks: 139, block_seconds: 621, transactions: 412, fees: 1830000, volume: 1.85e13, avg_block_bytes: 2210, avg_fee_rate: 3.2, busiest_block_txs: 21, empty_blocks: 37 },
      week: { blocks: 959, block_seconds: 630, transactions: 2788, fees: 11200000, volume: 1.21e14, avg_block_bytes: 2130, avg_fee_rate: 2.9, busiest_block_txs: 64, empty_blocks: 281 },
      difficulty_day_ago: 1801.1, hashrate_week: 5.31e9,
      reward: { subsidy: 1250000000, eras: [{ start: 0, subsidy: 5000000000 }, { start: 210000, subsidy: 2500000000 }, { start: 420000, subsidy: 1250000000 }], next: { height: 630000, subsidy: 625000000, interval: 210000 } },
      supply: { circulating: 2481498116019479, utxos: 412233, height: tip },
      explorer: { source: 'https://xplorer.globalboo.st', height: tip, difficulty: 0.4268, hashrate: 2031862.2, supply: 24814981.16, connections: 23,
        distribution: [{ group: 'Top 1-25', percent: 49.1, amount: 12185072.7 }, { group: '26-50', percent: 9.88, amount: 2452562.2 }, { group: '51-75', percent: 6.17, amount: 1530609.1 }, { group: '76-100', percent: 5.29, amount: 1312706.1 }, { group: 'Everyone else', percent: 29.55, amount: 7334018.5 }] },
      versions: [{ version: 'GlobalBoostCore:25.0.0', peers: 28 }, { version: 'GlobalBoost:0.17.1', peers: 6 }, { version: 'GlobalBoost:0.17.0', peers: 3 }],
      recent_blocks: Array.from({ length: 12 }, (_, i) => ({ height: tip - i, time: now - 240 - i * 630, txs: (i * 7) % 5, fees: 1000 * i, size: 300 + ((i * 433) % 2000) })),
      facts: { algorithm: 'Yescrypt (proof of work)', target_block_seconds: 600, genesis_date: '2014-07-20', max_supply_approx: 30000000, premine: 'None (mining-led launch, no ICO)' },
    };
  },
  ticker: async () => ({
    updated: Date.now() / 1000, lastUsd: 0.01696, avgUsd: 0.0171, volumeBsty: 3512, volumeUsd: 60.5, btcUsd: 97000, ltcUsd: 105, errors: [],
    markets: [
      { exchange: 'Biconomy', pair: 'BSTY/USDT', quote: 'USDT', last: 0.01696, changePct: 1.98, volumeBsty: 2800, url: 'https://www.biconomy.com/exchange/BSTY_USDT' },
      { exchange: 'FreiExchange', pair: 'BSTY/BTC', quote: 'BTC', last: 0.000000175, changePct: -0.6, volumeBsty: 712, url: 'https://freiexchange.com/market/BSTY/BTC' },
    ],
  }),
  ins_details: ({ ids }) => ids.map((id) => { const i = m.ins.find((x) => x.id === id) || {}; return { id, number: i.number ?? 1, contentType: i.type || 'image/png', contentLength: 1200, height: 614100, timestamp: Math.floor(Date.now() / 1000) - 7200, value: 10000 }; }),
  ins_thumb: async ({ id }) => {
    await sleep(120 / m.speed);
    const i = m.ins.find((x) => x.id === id) || { type: 'image/png' };
    if (i.type.startsWith('text/') || i.type.includes('json')) return { kind: 'text', text: i.text || 'gm', type: i.type };
    if (!i.type.startsWith('image/')) return { kind: 'other', type: i.type };
    const hue = parseInt(id.slice(0, 2), 16) * 1.4;
    return { kind: 'image', src: 'data:image/svg+xml;base64,' + btoa(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges"><rect width="8" height="8" fill="hsl(${hue},70%,45%)"/><rect x="2" y="2" width="4" height="4" fill="#fff"/></svg>`) };
  },
  preview_send_inscription: ({ request: r }) => {
    if (!/^gb1[pq][02-9ac-hj-np-z]{38,}$/.test(r.to)) throw new Error('ADDRESS: That isn\u2019t a GlobalBoost address.');
    const ids = r.ids?.length ? r.ids : [r.id];
    if (ids.some((id) => !m.ins.some((i) => i.id === id))) throw new Error('That inscription isn\u2019t in this wallet any more.');
    if (m.spendable < 2000) throw new Error('FUNDS: Not enough spendable BSTY: this needs 0.00002000 BSTY and 0.00000000 BSTY is available.');
    const outs = new Set(ids.map((id) => outOf(m.ins.find((i) => i.id === id))));
    const moving = m.ins.filter((i) => outs.has(outOf(i)));
    return { to: r.to, fee: Math.ceil((112 + 58 * outs.size) * r.feeRate), postage: 10000 * outs.size, taproot: r.to.startsWith('gb1p'), count: moving.length, alsoMoves: moving.map((i) => i.id).filter((id) => !ids.includes(id)) };
  },
  send_inscription: async ({ request: r }) => {
    const p = cmds.preview_send_inscription({ request: r });
    await sleep(300 / m.speed);
    const ids = r.ids?.length ? r.ids : [r.id];
    const gone = new Set([...ids, ...p.alsoMoves]);
    m.spendable -= p.fee; m.ins = m.ins.filter((i) => !gone.has(i.id));
    return { txid: hex(64), fee: p.fee };
  },
  vault_address: () => { if (!m.unlocked) throw new Error('LOCKED: Unlock the wallet first.'); return VAULT; },
  preview_vault: ({ request: r }) => {
    if (r.kind === 'move') {
      const stray = m.ins.filter((i) => !i.vault && (i.confirmations ?? 3) > 0);
      if (!stray.length) throw new Error('AMOUNT: There are no inscriptions to move: they\u2019re all in your vault already.');
      const outs = new Set(stray.map(outOf)).size, fee = Math.ceil((112 + 58 * outs) * r.feeRate);
      if (m.spendable < fee + 330) throw new Error(`FUNDS: Not enough spendable BSTY: this needs ${((fee + 330) / 1e8).toFixed(8)} BSTY and ${(m.spendable / 1e8).toFixed(8)} BSTY is available.`);
      return { fee, outputs: outs, inscriptions: stray.length, amount: 10000 };
    }
    const fee = Math.ceil(111 * r.feeRate);
    if (m.inVault < fee + 330) throw new Error(`FUNDS: Not enough spendable BSTY: this needs ${((fee + 330) / 1e8).toFixed(8)} BSTY and ${(m.inVault / 1e8).toFixed(8)} BSTY is available.`);
    return { fee, outputs: 1, inscriptions: 0, amount: m.inVault - fee };
  },
  vault_move: async ({ request: r }) => {
    const p = cmds.preview_vault({ request: r });
    await sleep(300 / m.speed);
    if (r.kind === 'move') { m.ins.forEach((i) => { if ((i.confirmations ?? 3) > 0) i.vault = true; }); m.spendable -= p.fee; }
    else { m.spendable += p.amount; m.inVault = 0; }
    return { txid: hex(64), fee: p.fee };
  },
  hidden: () => m.hidden.slice(),
  set_hidden: ({ id, hide }) => { m.hidden = m.hidden.filter((h) => h !== id); if (hide) m.hidden.push(id); return m.hidden.slice(); },
  inscribe_preview: ({ request: r }) => {
    const size = Math.floor(r.data.length * 3 / 4);
    if (size > 389000) throw new Error('AMOUNT: That\u2019s too big. The most one inscription can hold is 389 KB.');
    const revealFee = Math.ceil((120 + size / 4) * r.feeRate), commitFee = Math.ceil(154 * r.feeRate);
    const total = commitFee + revealFee + 10000;
    if (total > m.spendable) throw new Error(`FUNDS: Not enough spendable BSTY: this needs ${(total / 1e8).toFixed(8)} BSTY and ${(m.spendable / 1e8).toFixed(8)} BSTY is available.`);
    return { commitFee, revealFee, postage: 10000, total, size, contentType: r.contentType };
  },
  inscribe: async ({ request: r }) => {
    const p = cmds.inscribe_preview({ request: r });
    await sleep(500 / m.speed);
    const id = hex(64) + 'i0';
    m.spendable -= p.total;
    if (m.fail.reveal) { m.pendingReveal = { id, error: 'node: mempool full' }; throw new Error('REVEAL: The first transaction went out but the second didn\u2019t (node: mempool full). Your BSTY is safe: tap Finish inscribing to try again.'); }
    m.ins.unshift({ id, number: 3000 + m.ins.length, type: r.contentType, text: atob(r.data).slice(0, 200), confirmations: 0, vault: true });
    return { id, commit: hex(64), reveal: id.slice(0, 64), total: p.total };
  },
  finish_inscription: async () => {
    if (!m.pendingReveal) throw new Error('Nothing to finish.');
    await sleep(200 / m.speed);
    const id = m.pendingReveal.id; m.pendingReveal = null; m.fail.reveal = false;
    m.ins.unshift({ id, number: 3100, type: 'text/plain;charset=utf-8', text: 'finished', confirmations: 0, vault: true });
    return { id, reveal: id.slice(0, 64) };
  },
  set_server: ({ url }) => { if (url && !url.startsWith('https://')) throw new Error('Use an https:// address.'); m.server = url || 'https://ordinals.globalboo.st'; },
};

// test hooks
m.addInscriptions = (list) => list.forEach((x, k) => m.ins.push({ id: hex(64) + 'i0', number: 2000 + k, ...x }));
// money arrives
m.receive = (sats) => { m.pendingIn += sats; m.history.unshift({ txid: hex(64), height: null, confirmations: 0, delta: sats, time: Math.floor(Date.now() / 1000), addresses: [ADDR(0)] }); };

export default {
  async invoke(cmd, args = {}) {
    const f = cmds[cmd];
    if (!f) throw new Error(`mock: no command ${cmd}`);
    return f(args);
  },
};
