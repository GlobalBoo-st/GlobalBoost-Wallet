import * as SC from './schedcore.js';
// Browser-only simulator of the Tauri backend: same commands, same events,
// cpuminer-opt 26.1 log formats. Used for UI development and UI tests.
// Never loaded inside the app (backend.js only imports it without __TAURI__).

const PRESETS = [
  { id: 'zpool', name: 'zpool — North America', url: 'stratum+tcp://yescrypt.na.mine.zpool.ca:6233', password: 'c=BSTY,zap=BSTY', loginPlaceholder: 'uses payout address', hint: 'Login is your BSTY payout address. Options c=BSTY,zap=BSTY pay out in BSTY.', loginIsPayoutAddress: true, solo: false },
  { id: 'dutch-am', name: 'Mining-Dutch — Americas', url: 'stratum+tcp://americas.mining-dutch.nl:3436', password: 'x', loginPlaceholder: 'account.worker', hint: 'Set your BSTY payout address in your Mining-Dutch account settings.', loginIsPayoutAddress: false, solo: false },
  { id: 'dutch-eu', name: 'Mining-Dutch — Europe', url: 'stratum+tcp://europe.mining-dutch.nl:3436', password: 'x', loginPlaceholder: 'account.worker', hint: 'Set your BSTY payout address in your Mining-Dutch account settings.', loginIsPayoutAddress: false, solo: false },
  { id: 'custom', name: 'Custom Stratum pool', url: '', password: '', loginPlaceholder: 'account.worker or address', hint: 'Any Yescrypt Stratum pool that lists BSTY.', loginIsPayoutAddress: false, solo: false },
  { id: 'solo', name: "Solo — this wallet's node", url: 'http://127.0.0.1:8225', password: '', loginPlaceholder: 'filled from node cookie', hint: "Mines against the node this app runs. Found blocks pay the payout address. Expect long gaps between blocks.", loginIsPayoutAddress: false, solo: true },
];
const LADDER = ['cpuminer-avx512-sha-vaes', 'cpuminer-avx512', 'cpuminer-avx2-sha-vaes', 'cpuminer-avx2-sha', 'cpuminer-avx2', 'cpuminer-avx', 'cpuminer-aes-sse42', 'cpuminer-sse2'];
const SUPPORTED = new Set(['cpuminer-avx2-sha', 'cpuminer-avx2', 'cpuminer-avx', 'cpuminer-aes-sse42', 'cpuminer-sse2']);
const ADDR = /^([XYxy][1-9A-HJ-NP-Za-km-z]{33}|gb1[02-9ac-hj-np-z]{8,87})$/;
const WORDS = 'abandon ability able about above absent absorb abstract absurd abuse access accident'.split(' ');
const BLOCKED = ['url', 'user', 'pass', 'userpass', 'algo', 'threads', 'coinbase-addr', 'background', 'syslog', 'config', 'api-remote', 'help', 'version', 'benchmark', 'no-color', 'cert', 'data-file'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (n) => Array.from({ length: n }, () => '0123456789abcdef'[Math.random() * 16 | 0]).join('');
const ts = () => { const d = new Date(); const p = (x) => String(x).padStart(2, '0'); return `[${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}]`; };
const fmtRate = (h) => (h >= 1e4 ? `${(h / 1e3).toFixed(2)} kh/s` : `${h.toFixed(2)} h/s`);

export function createMock() {
  const listeners = {};
  const emit = (evt, payload) => (listeners[evt] || []).forEach((fn) => fn(structuredClone(payload)));
  let speed = 1;

  const settings = {
    chain: 'main', datadir: '', daemonPath: '', autoStartNode: true, stopNodeOnExit: true, wallet: 'main',
    animations: true, consoleVisible: false, consoleEnabled: false, firstRunDone: true, quickSetupDone: true, autoMine: false,
    node: { pruneMb: 0, dbcacheMb: 450, par: 0, listen: true, upnp: false, natpmp: false, proxy: '', onion: '', maxConnections: 125, spendZeroConfChange: true, walletRbf: true, signer: '' },
    window: { minimizeToTray: false, minimizeOnClose: false, startOnLogin: false, startMinimized: false },
    display: { unit: 'BSTY', textScale: 1.12, hideBalances: false, txUrls: 'https://bstyexplorer.globalboost.info/tx/%s\nhttps://xxplorer.globalboo.st/tx/%s', animations: true, soundOnReward: true, soundOnShare: false, volume: 0.7, showTicker: true, sidebarCollapsed: false, borderSpark: true, intro: true },
    schedule: { enabled: false, outside: 0, windows: [] },
    walletOpts: { coinControl: false, psbtControls: false, unlockSeconds: 60, confTarget: 6, autoCreate: true, defaultName: 'BSTY_Wallet', backups: {} },
    requests: [],
    progress: { shares: 0, blocks: 0, miningSeconds: 0, hashes: 0, achievements: {} },
    miner: { preset: 'zpool', url: PRESETS[0].url, payoutAddress: '', login: '', password: PRESETS[0].password, algo: 'yescrypt', threads: 0, binary: '', extraArgs: '', lowPriority: true },
  };
  const defaults = structuredClone(settings);

  // ── node + wallet ────────────────────────────────────────
  const node = { online: false, managed: false, blocks: 1234560, headers: 1234577, peers: 0, startedAt: 0, encrypted: true };
  const now = Date.now() / 1000 | 0;
  const txs = [];
  const addrs = ['YQm4Hk7xF8b2nZr9uVtWc3sLpDeJa1KgEo', 'gb1q9h6l3y8x2c5v7n4m0k8j6h4g2f0d9s7a5p3qwe', 'Xk2Lq8Wn5Rt7Yp3Hs9Bv4Cx6Zm1Nf8Gd2J'];
  for (let i = 0; i < 24; i++) {
    const cat = i % 7 === 3 ? 'send' : i % 5 === 0 ? 'generate' : 'receive';
    const amt = cat === 'send' ? -(Math.random() * 40 + 1) : cat === 'generate' ? 25 : Math.random() * 60 + 0.5;
    txs.push({ address: addrs[i % 3], category: cat, amount: +amt.toFixed(8), label: i % 4 === 0 ? 'Mining payout' : '', confirmations: i === 0 ? 0 : i * 37 + 2, txid: hex(64), time: now - i * 5400 - 600, fee: cat === 'send' ? -0.0000226 : undefined });
  }
  const received = addrs.map((a, i) => ({ address: a, amount: [120.5, 0, 33.2][i], confirmations: 10, label: ['Mining payout', '', 'Exchange'][i] }));
  const balances = () => ({ mine: { trusted: 1284.53071210, untrusted_pending: 3.5, immature: 25 } });

  const nodeTick = setInterval(() => {
    if (!node.online && !node.external) return;
    if (node.blocks < node.headers) node.blocks = Math.min(node.headers, node.blocks + 3);
    else if (Math.random() < 0.08) { node.headers++; node.blocks++; }
    node.peers = Math.max(3, Math.min(12, node.peers + (Math.random() < 0.5 ? -1 : 1)));
  }, 1000);
  void nodeTick;

  const wallet = { encrypted: true, unlockedUntil: 0, labels: { YQm4Hk7xF8b2nZr9uVtWc3sLpDeJa1KgEo: ['Mining payout', 'receive'], Xk2Lq8Wn5Rt7Yp3Hs9Bv4Cx6Zm1Nf8Gd2J: ['Exchange', 'receive'], YA1icEq8Wn5Rt7Yp3Hs9Bv4Cx6Zm1Nf8Gd: ['Alice', 'send'] }, wallets: ['main'], dir: ['main', 'cold'], banned: [] };
  const utxos = [
    { txid: hex(64), vout: 0, address: addrs[0], label: 'Mining payout', amount: 800.25, confirmations: 120 },
    { txid: hex(64), vout: 1, address: addrs[2], label: 'Exchange', amount: 484.2807121, confirmations: 33 },
  ];
  const coinsM = { list: null, fail: false };
  const net = { recv: 4.1e7, sent: 1.2e7 };
  const needUnlock = () => { if (wallet.encrypted && wallet.unlockedUntil < Date.now() / 1000) throw new Error('node error -13: Error: Please enter the wallet passphrase with walletpassphrase first.'); };
  const PSBT_UNSIGNED = 'cHNidP8BAHECAAAAAUZhayB1bnNpZ25lZCBwc2J0IGZvciBVSSB0ZXN0cw==';
  const PSBT_SIGNED = 'cHNidP8BAHECAAAAAVNpZ25lZCBmYWtlIHBzYnQgZm9yIFVJIHRlc3Rz';

  // Real-world addresses (public DNS / hosting ranges) so the peers map has something to show.
  const MOCK_PEERS = ['8.8.8.8:8226', '1.1.1.1:8226', '81.2.69.160:8226', '95.216.10.20:8226', '139.162.5.6:8226', '[2a01:4f8:c17:1::2]:8226', '177.0.10.10:8226', '51.15.20.30:8226', 'vww6ybal4bd7szmgncyruucpgfkqahzddi37ktceo3ah7ngmcopnpyyd.onion:8226', '192.168.1.20:8226', '185.0.3.4:8226', '8.8.4.4:8226'];
  const WALLET_RPC = new Set(['getbalances', 'listtransactions', 'getwalletinfo', 'getnewaddress', 'listreceivedbyaddress', 'listunspent', 'gettransaction', 'listlabels', 'getaddressesbylabel', 'send', 'sendtoaddress']);
  let curWallet = null; // the wallet a UI call asked for (mock: only balances differ)
  function rpc(method, params) {
    if (!node.online) throw new Error('offline: could not connect to the node (is it running?)');
    if (Date.now() < (node.warmUntil || 0)) throw new Error('node error -28: Loading block index…');
    if (WALLET_RPC.has(method) && !wallet.wallets.length) throw new Error('node error -18: No wallet is loaded. Load a wallet using loadwallet or create a new one with createwallet. (Note: A default wallet is no longer automatically created)');
    switch (method) {
      case 'getblockchaininfo': return { chain: 'main', blocks: node.blocks, headers: node.headers, verificationprogress: node.blocks / node.headers, difficulty: 0.01234, initialblockdownload: node.blocks < node.headers, size_on_disk: 1.9e9, time: Date.now() / 1000 - 120 - (node.headers - node.blocks) * 600 | 0, pruned: settings.node.pruneMb > 0 };
      case 'getnetworkinfo': return { version: 250000, subversion: '/GlobalBoost:25.0.0/', connections: node.netOff ? 0 : node.peers, connections_in: node.netOff ? 0 : 1, connections_out: node.netOff ? 0 : Math.max(0, node.peers - 1), networkactive: !node.netOff };
      case 'getblockhash': return `00000000${hex(8)}${String(params[0]).padStart(12, '0')}${hex(36)}`;
      case 'getblockheader': { const h = +String(params[0]).slice(16, 28); return { hash: params[0], height: h, time: (Date.now() / 1000 | 0) - (node.blocks - h) * 600 - 40, nTx: 1 + (h % 7), difficulty: 0.01234 }; }
      case 'getmininginfo': return { blocks: node.blocks, difficulty: 0.01234, networkhashps: 2.41e6 };
      case 'getmempoolinfo': return { size: 7, usage: 21500 };
      case 'uptime': return (Date.now() / 1000 | 0) - node.startedAt;
      case 'getnettotals': net.recv += 3000 + Math.random() * 9000; net.sent += 800 + Math.random() * 3000; return { totalbytesrecv: net.recv | 0, totalbytessent: net.sent | 0 };
      case 'setnetworkactive': node.netOff = !params[0]; return params[0];
      case 'getpeerinfo': return Array.from({ length: node.peers }, (_, i) => ({ id: i + 1, addr: MOCK_PEERS[i % MOCK_PEERS.length], network: /onion/.test(MOCK_PEERS[i % MOCK_PEERS.length]) ? 'onion' : MOCK_PEERS[i % MOCK_PEERS.length].startsWith('[') ? 'ipv6' : 'ipv4', inbound: i === 0, connection_type: i === 0 ? 'inbound' : 'outbound-full-relay', subver: '/GlobalBoost:25.0.0/', pingtime: 0.04 + i * 0.01, conntime: (Date.now() / 1000 | 0) - (i + 1) * 977, bytessent: 1e5 * (i + 1), bytesrecv: 3e5 * (i + 1) }));
      case 'disconnectnode': node.peers = Math.max(0, node.peers - 1); return null;
      case 'listbanned': return wallet.banned;
      case 'setban': wallet.banned.push({ address: params[0] + '/32', banned_until: (Date.now() / 1000 | 0) + (params[2] || 86400) }); return null;
      case 'clearbanned': wallet.banned = []; return null;
      case 'listwallets': return wallet.wallets.slice();
      case 'listwalletdir': return { wallets: wallet.dir.map((name) => ({ name })) };
      case 'loadwallet': if (!wallet.wallets.includes(params[0])) wallet.wallets.push(params[0]); return { name: params[0], warning: '' };
      case 'unloadwallet': wallet.wallets = wallet.wallets.filter((w) => w !== params[0]); return { warning: '' };
      case 'createwallet': wallet.wallets.push(params[0]); wallet.dir.push(params[0]); return { name: params[0], warning: '' };
      case 'getwalletinfo': return { walletname: settings.wallet || 'main', txcount: txs.length, unlocked_until: wallet.encrypted ? wallet.unlockedUntil : undefined, private_keys_enabled: true, descriptors: true, keypoolsize: 1000 };
      case 'walletpassphrase': if (params[0] === 'wrong') throw new Error('node error -14: Error: The wallet passphrase entered was incorrect.'); wallet.unlockedUntil = Date.now() / 1000 + (params[1] || 60); return null;
      case 'walletlock': wallet.unlockedUntil = 0; return null;
      case 'encryptwallet': wallet.encrypted = true; wallet.unlockedUntil = 0; return 'wallet encrypted';
      case 'walletpassphrasechange': if (params[0] === 'wrong') throw new Error('node error -14: Error: The wallet passphrase entered was incorrect.'); return null;
      case 'rescanblockchain': return { start_height: params[0] || 0, stop_height: node.blocks };
      case 'keypoolrefill': needUnlock(); return null;
      case 'getbalances': return !curWallet || curWallet === 'main' ? balances() : { mine: { trusted: 7.5 * curWallet.length, untrusted_pending: 0, immature: 0 } };
      case 'listtransactions': { const [, count = 10, skip = 0] = params; return txs.slice(skip, skip + count).reverse(); }
      case 'gettransaction': { const t = txs.find((x) => x.txid === params[0]); if (!t) throw new Error('node error -5: Invalid or non-wallet transaction id'); return { ...t, hex: '0200000001' + hex(120), 'bip125-replaceable': t.confirmations ? 'no' : 'yes', trusted: t.confirmations > 0 }; }
      case 'bumpfee': { needUnlock(); const t = txs.find((x) => x.txid === params[0]); const n2 = hex(64); if (t) t.txid = n2; return { txid: n2, origfee: 0.0000226, fee: 0.0000452 }; }
      case 'abandontransaction': { const i = txs.findIndex((x) => x.txid === params[0]); if (i >= 0) txs[i].confirmations = -1; return null; }
      case 'listreceivedbyaddress': return received;
      case 'getaddressinfo': return { address: params[0], ismine: received.some((r) => r.address === params[0]) || !!wallet.labels[params[0]] };
      case 'getnewaddress': { if (wallet.keypoolEmpty && wallet.encrypted && wallet.unlockedUntil < Date.now() / 1000) throw new Error('node error -12: Error: Keypool ran out, please call keypoolrefill first'); if (params[1] === 'bech32m') { if (wallet.taproot !== 'ready') throw new Error('node error -4: Error: This wallet has no available keys'); const t = 'gb1p' + hex(58).replace(/[1bio]/g, 'q'); received.unshift({ address: t, amount: 0, confirmations: 0, label: params[0] || '' }); return t; } const a = params[1] === 'legacy' ? 'Y' + hex(16).replace(/[0lIO]/g, 'k').slice(0, 33).padEnd(33, 'q') : 'gb1q' + hex(38).replace(/[1bio]/g, 'q'); received.unshift({ address: a, amount: 0, confirmations: 0, label: params[0] || '' }); if (params[0]) wallet.labels[a] = [params[0], 'receive']; return a; }
      case 'listlabels': return [...new Set(Object.values(wallet.labels).filter(([, p]) => !params[0] || p === params[0]).map(([l]) => l))];
      case 'getaddressesbylabel': { const out = {}; for (const [a, [l, p]] of Object.entries(wallet.labels)) if (l === params[0]) out[a] = { purpose: p }; return out; }
      case 'setlabel': wallet.labels[params[0]] = [params[1], wallet.labels[params[0]]?.[1] || (received.some((r) => r.address === params[0]) ? 'receive' : 'send')]; return null;
      case 'validateaddress': return { isvalid: ADDR.test(params[0]) };
      case 'estimatesmartfee': return { feerate: 0.00001 * Math.max(1, 12 / (params[0] || 6)), blocks: params[0] };
      case 'listunspent': return utxos;
      case 'signmessage': needUnlock(); if (!/^[XY]/.test(params[0])) throw new Error('node error -3: Address does not refer to key'); return 'H' + btoa(hex(48)).slice(0, 86) + '=';
      case 'verifymessage': return params[1].startsWith('H') && params[2] === 'hello';
      case 'analyzepsbt': return params[0] === PSBT_SIGNED ? { next: 'finalizer', inputs: [{ is_final: true }], fee: 0.0000226 } : { next: 'signer', inputs: [{ is_final: false }], fee: 0.0000226 };
      case 'decodepsbt': return { tx: { vout: [{ value: 12.5, scriptPubKey: { address: 'YA1icEq8Wn5Rt7Yp3Hs9Bv4Cx6Zm1Nf8Gd' } }] } };
      case 'walletprocesspsbt': needUnlock(); return { psbt: PSBT_SIGNED, complete: true };
      case 'finalizepsbt': return params[0] === PSBT_SIGNED ? { hex: '02000000' + hex(100), complete: true } : { psbt: params[0], complete: false };
      case 'sendrawtransaction': return hex(64);
      default: throw new Error(`node error -32601: Method not found (${method})`);
    }
  }

  // ── miner simulator ──────────────────────────────────────
  const m = {
    state: 'idle', running: false, timers: [], history: [], cfg: null, base: null,
    stats: null, runStart: 0, uptimeCarry: 0, shareHold: null, n: 0,
  };
  const blankStats = () => ({ hashrate: 0, meanHashrate: 0, accepted: 0, stale: 0, rejected: 0, solved: 0, submitted: 0, threadsStarted: 0, threadsTotal: 0, algo: '', block: null, netDiff: null, lastError: null });
  m.stats = blankStats();
  const uptime = () => (m.uptimeCarry + (m.running ? Date.now() - m.runStart : 0)) / 1000 | 0;
  const dto = () => ({ state: m.state, running: m.running, ...m.stats, uptimeSecs: uptime(), binary: m.running || m.cfg ? `${m.bin}.exe` : null });
  const setState = (s) => { if (s === m.state) return; const prev = m.state; m.state = s; emit('miner:state', { state: s, previous: prev }); };
  const log = (line) => { m.history.push(line); if (m.history.length > 2000) m.history.shift(); emit('miner:log', [line]); };
  const later = (ms, fn) => { m.timers.push(setTimeout(fn, ms / speed)); };
  const clearTimers = () => { m.timers.forEach(clearTimeout); m.timers = []; clearInterval(m.loop); clearTimeout(m.shareHold); };
  const statsOut = () => emit('miner:stats', dto());

  function launch() {
    m.running = true; m.runStart = Date.now(); m.n = 0;
    const c = m.cfg; const th = c.threads || 7;
    setState('starting');
    log(`$ ${m.bin}.exe --algo=${c.algo} --url=${c.url} --user=${c.preset === 'solo' ? '********' : (c.loginIsPayoutAddress ? c.payoutAddress : c.login)} --pass=${c.preset === 'solo' ? '********' : (c.password || 'x')}${c.preset === 'solo' ? ` --coinbase-addr=${c.payoutAddress} --no-getwork` : ''} --threads=${th} --no-color`);
    statsOut();
    later(500, () => { log(`${ts()} ${th} of ${th} miner threads started using '${c.algo}' algorithm`); Object.assign(m.stats, { threadsStarted: th, threadsTotal: th, algo: c.algo }); statsOut(); });
    if (/bad|invalid|nonexistent/.test(c.url)) {
      later(1400, () => { const e = 'Stratum connection failed: Could not resolve host: ' + c.url.split('://')[1]; log(`${ts()} ${e}`); m.stats.lastError = e; setState('error'); emit('miner:message', { text: e, error: true }); statsOut(); });
      later(1500, () => log(`${ts()} ...retry after 30 seconds`));
      return;
    }
    later(900, () => { log(`${ts()} Stratum connection established`); });
    later(1300, () => { m.stats.block = node.headers; m.stats.netDiff = 0.0123; log(`${ts()} New Block ${node.headers}, Tx 3, Netdiff 0.0123, Job ${hex(3)}`); setState('dispatch'); emit('miner:work', { height: node.headers, newBlock: true }); statsOut(); });
    const rate = 1150 * th;
    later(2600, () => { tickRate(rate); setState('mining'); statsOut(); });
    m.loop = setInterval(() => {
      if (!m.running) return;
      if (Math.random() < 0.35) tickRate(rate);
      if (Math.random() < 0.15) { m.stats.block = (m.stats.block || node.headers) + 1; log(`${ts()} New Block ${m.stats.block}, Tx ${1 + (Math.random() * 8 | 0)}, Netdiff 0.0123, Job ${hex(3)}`); emit('miner:work', { height: m.stats.block, newBlock: true }); }
      if (m.state !== 'starting' && m.state !== 'dispatch' && Math.random() < 0.3) share();
      statsOut();
    }, 1000 / speed);
  }
  function tickRate(rate) {
    const r = rate * (0.94 + Math.random() * 0.12);
    m.stats.hashrate = r; m.stats.meanHashrate = m.stats.meanHashrate ? m.stats.meanHashrate * 0.9 + r * 0.1 : r;
    log(`${ts()} TTF @ ${fmtRate(r)}: Block 3d 4h, Share 0m 22s`);
  }
  function share(kind) {
    m.n++;
    const roll = kind || (Math.random() < 0.88 ? 'acc' : Math.random() < 0.5 ? 'stale' : 'rej');
    const b = m.base; const loc = { a: m.stats.accepted - b.accepted, s: m.stats.stale - b.stale, r: m.stats.rejected - b.rejected, bk: m.stats.solved - b.solved };
    log(`${ts()} ${m.n} Submitted Diff 0.00051, Block ${m.stats.block}, Job ${hex(3)}`);
    m.stats.submitted = b.submitted + m.n;
    if (roll === 'acc' || roll === 'block') {
      if (roll === 'block') { loc.bk++; loc.a++; log(`${ts()} ${m.n} A${loc.a} S${loc.s} R${loc.r} BLOCK SOLVED ${loc.bk}, 0.112 sec (31ms)`); }
      else { loc.a++; log(`${ts()} ${m.n} Accepted ${loc.a} S${loc.s} R${loc.r} B${loc.bk}, 0.153 sec (42ms)`); }
      m.stats.accepted = b.accepted + loc.a; m.stats.solved = b.solved + loc.bk;
      setState('accepted');
      emit('miner:share', { total: m.stats.accepted, blockSolved: roll === 'block', count: 1 });
      if (roll === 'block') emit('miner:message', { text: `Block solved! (${m.stats.solved} this session)`, error: false });
      clearTimeout(m.shareHold);
      m.shareHold = setTimeout(() => { if (m.state === 'accepted' && m.running) setState('mining'); statsOut(); }, 1800);
    } else if (roll === 'stale') { loc.s++; m.stats.stale = b.stale + loc.s; log(`${ts()} ${m.n} A${loc.a} Stale ${loc.s} R${loc.r} B${loc.bk}, 0.201 sec (51ms)`); }
    else { loc.r++; m.stats.rejected = b.rejected + loc.r; log(`${ts()} ${m.n} A${loc.a} S${loc.s} Rejected ${loc.r} B${loc.bk}, 0.188 sec (47ms)`); }
    statsOut();
  }
  function halt(next, note) {
    clearTimers();
    if (m.running) m.uptimeCarry += Date.now() - m.runStart;
    m.running = false; m.stats.hashrate = 0;
    log(note);
    setState(next);
    statsOut();
  }

  function validate(f) {
    const errs = [];
    const p = PRESETS.find((x) => x.id === f.preset) || PRESETS[3];
    const err = (field, message) => errs.push({ field, message });
    const url = (f.url || '').trim();
    const m2 = url.match(/^(stratum\+tcp|stratum\+ssl|stratum\+tcps|http|https):\/\/([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\]):(\d{1,5})\/?$/);
    if (!url) err('url', 'Enter a pool or node URL.');
    else if (!m2) err('url', 'Use scheme://host:port, e.g. stratum+tcp://pool.example:3433.');
    else if (+m2[3] < 1 || +m2[3] > 65535) err('url', 'Port must be between 1 and 65535.');
    else if (!p.solo && !m2[1].startsWith('stratum')) err('url', 'Pool mining needs a stratum+tcp:// or stratum+ssl:// URL.');
    else if (p.solo && m2[1].startsWith('stratum')) err('url', "Solo mining talks to the node's RPC: use http://127.0.0.1:<rpcport>.");
    if (!/^[a-z0-9][a-z0-9_.-]{0,31}$/.test(f.algo || '')) err('algo', 'Algorithm must be a cpuminer-opt name such as yescrypt.');
    const a = (f.payoutAddress || '').trim();
    if (p.solo || p.loginIsPayoutAddress || a) {
      if (!a) err('address', 'Enter a BSTY payout address.');
      else if (!ADDR.test(a)) err('address', 'Not a valid GlobalBoost (BSTY) address.');
      else if (p.solo && /^[xy]/.test(a)) err('address', "Solo mining can't pay to a P2SH (x…/y…) address with cpuminer-opt. Use a gb1… or X/Y… address.");
    }
    if (!p.loginIsPayoutAddress && !p.solo) {
      if (!f.login) err('login', 'Enter your pool login (e.g. account.worker).');
      else if (/\s/.test(f.login)) err('login', 'Login cannot contain spaces or control characters.');
    }
    if (f.password && !p.solo && /\s/.test(f.password)) err('password', 'Password/options cannot contain spaces or control characters.');
    const th = f.threads || 7;
    if (th < 1 || th > 8) err('threads', 'Choose between 1 and 8 threads.');
    const toks = (f.extraArgs || '').trim().split(/\s+/).filter(Boolean);
    for (const t of toks) {
      if (t.startsWith('--') && BLOCKED.includes(t.slice(2).split('=')[0].toLowerCase())) { err('extra', `--${t.slice(2).split('=')[0]} is set by the app; use the fields above.`); break; }
      if (/^-[oupOatBSchV]/.test(t)) { err('extra', `${t.slice(0, 2)} is set by the app; use the fields above.`); break; }
    }
    if (f.binary && !SUPPORTED.has(f.binary) && !f.binary.includes('\\') && !f.binary.includes('/')) err('binary', `${f.binary}.exe needs CPU instructions this processor lacks (AVX2 SHA AES SSE4.2). Choose Auto or a lower build.`);
    if (p.solo && !node.online) err('url', "Solo mining needs this app's node running. Start it on the Node page.");
    return errs;
  }

  // ── price ticker (FreiExchange BSTY/BTC + BSTY/LTC, Biconomy BSTY/USDT) ──
  const px = { btc: 47504.91, ltc: 35.36, frei: 0.00000036, freiLtc: 0.000418, bico: 0.01875, fail: false, calls: 0 };
  function priceTicker() {
    px.calls++;
    if (px.fail) throw new Error('Biconomy: timed out; FreiExchange: timed out');
    const w = (v, p) => +(v * (1 + (Math.random() - 0.5) * p)).toPrecision(4);
    px.bico = w(px.bico, 0.03); px.btc = w(px.btc, 0.004);
    const mk = [
      { exchange: 'Biconomy', pair: 'BSTY/USDT', quote: 'USDT', last: px.bico, lastUsd: px.bico, bid: +(px.bico * 0.987).toPrecision(4), ask: +(px.bico * 1.019).toPrecision(4), high: 0.01997, low: 0.01801, changePct: 2.41, volumeBsty: 4333.05, volumeUsd: 82.04, avgUsd: 82.04 / 4333.05, url: 'https://www.biconomy.com/exchange/BSTY_USDT' },
      { exchange: 'FreiExchange', pair: 'BSTY/BTC', quote: 'BTC', last: px.frei, lastUsd: px.frei * px.btc, bid: 0.00000035, ask: 0.00000037, high: 0.00000037, low: 0.00000034, changePct: 0, volumeBsty: 6595.17, volumeUsd: 0.00239407 * px.btc, avgUsd: 0.00239407 / 6595.17 * px.btc, url: 'https://freiexchange.com/market/BSTY/BTC' },
      { exchange: 'FreiExchange', pair: 'BSTY/LTC', quote: 'LTC', last: px.freiLtc, lastUsd: px.freiLtc * px.ltc, bid: 0.000401, ask: 0.000566, high: 0.000566, low: 0.000418, changePct: -20.97, volumeBsty: 229.75, volumeUsd: 0.11706566 * px.ltc, avgUsd: 0.11706566 / 229.75 * px.ltc, url: 'https://freiexchange.com/market/BSTY/LTC' },
    ];
    const vol = mk.reduce((a, m) => a + m.volumeBsty, 0);
    const vusd = mk.reduce((a, m) => a + m.volumeUsd, 0);
    return {
      updated: Date.now() / 1000 | 0, markets: mk, volumeBsty: vol, volumeUsd: vusd, btcUsd: px.btc, ltcUsd: px.ltc, errors: [],
      avgUsd: mk.reduce((a, m) => a + m.avgUsd * m.volumeBsty, 0) / vol,
      lastUsd: mk.reduce((a, m) => a + m.lastUsd * m.volumeBsty, 0) / vol,
    };
  }

  // Same rules as ensure_wallet() in lib.rs: once per node session, last-used → default → first on disk.
  const auto = { done: false, note: null, up: 0, created: null };
  function autoload() {
    if (!node.online) { auto.done = false; auto.note = null; auto.up = 0; return; }
    const up = Date.now() / 1000 - node.startedAt;
    if (up < auto.up) auto.done = false; // node restarted between polls
    auto.up = up;
    if (wallet.wallets.length) { if (!wallet.wallets.includes(settings.wallet)) settings.wallet = wallet.wallets[0]; auto.done = true; auto.note = null; return; }
    if (auto.done) return;
    auto.done = true;
    const pick = wallet.dir.includes(settings.wallet) ? settings.wallet : wallet.dir.includes('') ? '' : wallet.dir[0];
    if (pick == null) {
      const nm = settings.walletOpts.defaultName;
      if (settings.walletOpts.autoCreate && nm) { wallet.dir.push(nm); wallet.wallets.push(nm); settings.wallet = nm; auto.created = nm; wallet.encrypted = false; auto.note = null; return; }
      auto.note = 'No wallet found in the data directory.'; return;
    }
    wallet.wallets.push(pick); settings.wallet = pick; auto.note = null;
  }

  // Same decisions as node_phase() in lib.rs.
  const phaseSince = { p: null, t: 0 };
  function withPhase(st) {
    const process = !!(node.online || node.external || node.managed);
    let phase, detail;
    if (st.online) { const b = st.blockchain; phase = b.initialblockdownload || b.headers > b.blocks + 2 ? 'syncing' : 'ready'; detail = phase === 'ready' ? 'Synced and connected' : 'Downloading and checking blocks'; }
    else if (node.external) { phase = 'no_access'; detail = "The node is running, but the app can't sign in to it"; }
    else if (st.starting) { phase = 'starting'; detail = st.starting; }
    else if (node.managed) { phase = 'launching'; detail = 'Starting up: reading settings and opening the database'; }
    else { phase = 'stopped'; detail = "The node isn't running"; }
    if (phaseSince.p !== phase) { phaseSince.p = phase; phaseSince.t = Date.now(); }
    return { ...st, phase, detail, phaseSecs: (Date.now() - phaseSince.t) / 1000 | 0, process, portOpen: !!(node.online || node.external), runningElsewhere: phase === 'no_access' };
  }
  const applog = [];
  // Optional miner package (installed unless a test removes it).
  const pack = { installed: true, quarantine: false, version: 'cpuminer-opt 26.1' };
  const packStatus = () => ({ installed: pack.installed, version: pack.installed ? pack.version : null, dir: 'C:\\Users\\you\\AppData\\Local\\st.globalboo.desktop\\miner', missing: [], officialVersion: 'cpuminer-opt 26.1', downloadUrl: 'https://github.com/JayDDee/cpuminer-opt/releases/download/v26.1/cpuminer-opt-26.1-windows.zip', sha256: 'caf59deb12831e40475c5245a76bf42f9ba2ff620065be5386b80ec55c998e9c' });
  // ── mining schedule (mirrors src-tauri/src/sched.rs) ──
  const sched = {
    last: null, overridden: false, byScheduler: false, lastError: null, lastTry: 0,
    clock: null, // tests can set a minute of the week
    now() { return this.clock ?? SC.nowWeekMinute(); },
    manual() { this.byScheduler = false; if (settings.schedule.enabled) this.overridden = true; },
  };
  async function startMiner(form, save) {
    if (!pack.installed && !/[\\/]/.test(form.binary || '')) throw new Error('The miner isn\u2019t installed yet. Use \u201cDownload the miner\u201d on the Mining page.');
    const e = validate(form);
    if (e.length) throw new Error(e[0].message);
    if (m.running) throw new Error('The miner is already running.');
    const p = PRESETS.find((x) => x.id === form.preset);
    m.cfg = { ...form, loginIsPayoutAddress: p.loginIsPayoutAddress, url: p.solo ? 'http://127.0.0.1:8225' : form.url };
    m.bin = form.binary && !form.binary.includes('\\') ? form.binary : form.binary ? form.binary.split(/[\\/]/).pop().replace(/\.exe$/i, '') : 'cpuminer-avx2-sha';
    m.history = []; m.stats = blankStats(); m.base = blankStats(); m.uptimeCarry = 0;
    if (save) Object.assign(settings.miner, form);
    launch();
  }
  async function schedTick() {
    const S = settings.schedule;
    const paused = m.state === 'paused';
    if (!S.enabled) {
      // switched off: stop what the schedule started, leave the user's own session alone
      if (sched.byScheduler && sched.last != null && (m.running || paused)) { if (m.running) halt('stopped', '-- schedule turned off --'); else setState('stopped'); }
      Object.assign(sched, { last: null, overridden: false, byScheduler: false, lastError: null }); return;
    }
    const want = SC.desired(S, sched.now());
    if (want.threads > 0) want.threads = Math.min(8, want.threads); // never more than the CPU has
    const prevThreads = sched.last == null ? null : +String(sched.last).split(':')[0];
    const key = `${want.threads}:${want.window?.id || ''}`;
    if (sched.last !== key) {
      // an override lasts until the thread count changes, not just the window
      if (prevThreads !== want.threads) Object.assign(sched, { overridden: false, lastError: null, lastTry: 0 });
      sched.last = key;
    }
    if (sched.overridden) return;
    if (!want.threads) { if ((m.running || paused) && sched.byScheduler) { if (m.running) halt('stopped', '-- stopped by schedule --'); else setState('stopped'); sched.byScheduler = false; } return; }
    if (!paused && m.running && m.cfg?.threads === want.threads) return;
    if (sched.lastError && Date.now() - sched.lastTry < 300000) return;
    sched.lastTry = Date.now();
    if (m.running) { halt('stopped', '-- schedule: changing threads --'); await sleep(50); } else if (paused) setState('stopped');
    try { await startMiner({ ...settings.miner, threads: want.threads }, false); sched.byScheduler = true; sched.lastError = null; } catch (err) { sched.lastError = err.message || String(err); }
  }

  setInterval(() => { schedTick(); }, 3000);
  const ord = { engine: true, exists: false, sats: 0, pendingSats: 0, confirmAt: 0, items: [], meta: {}, address: 'gb1p' + 'q'.repeat(58) };
  const commands = {

    // Inscription-aware coins and Taproot (main wallet)
    wallet_coins: async () => {
      await sleep(150 / speed);
      if (!coinsM.list) {
        coinsM.list = [
          ...utxos.map((u) => ({ txid: u.txid, vout: u.vout, value: Math.round(u.amount * 1e8), address: u.address, label: u.label, confirmations: u.confirmations, safe: true, locked: false, inscriptions: [], runes: [], checked: true })),
          { txid: hex(64), vout: 0, value: 10000, address: 'gb1p' + hex(58).replace(/[1bio]/g, 'q'), label: '', confirmations: 12, safe: true, locked: false, inscriptions: [hex(64) + 'i0'], runes: [], checked: true },
          { txid: hex(64), vout: 1, value: 10000, address: 'gb1p' + hex(58).replace(/[1bio]/g, 'q'), label: '', confirmations: 40, safe: true, locked: false, inscriptions: [], runes: ['BOOST•RUNE'], checked: true },
          { txid: hex(64), vout: 2, value: 250000000, address: addrs[0], label: 'Savings', confirmations: 300, safe: true, locked: true, inscriptions: [], runes: [], checked: true },
        ];
      }
      if (coinsM.fail) return { coins: coinsM.list.map((c) => ({ ...c, checked: false, inscriptions: [], runes: [] })), checked: false, error: 'OFFLINE: Can\u2019t check your coins for inscriptions right now (timed out).', protectedNow: 0 };
      let n = 0;
      for (const c of coinsM.list) if ((c.inscriptions.length || c.runes.length) && !c.locked) { c.locked = true; c.protectedNow = true; n++; }
      const out = { coins: coinsM.list.map((c) => ({ ...c })), checked: true, error: null, protectedNow: n };
      coinsM.list.forEach((c) => delete c.protectedNow);
      return out;
    },
    wallet_lock_coin: async ({ txid, vout, locked }) => { const c = coinsM.list?.find((x) => x.txid === txid && x.vout === vout); if (!c) throw new Error('Not a coin.'); if (!locked && (c.inscriptions.length || c.runes.length)) throw new Error('This coin holds an inscription or runes, so it stays protected.'); if (!locked && coinsM.fail) throw new Error('UNCHECKED: This coin hasn\u2019t been checked for inscriptions yet, so it stays set aside for now.'); c.locked = locked; },
    wallet_move_coin: async ({ txid, vout, passphrase }) => {
      await sleep(300 / speed);
      if (!ord.exists) throw new Error('NOORD: Set up the inscriptions wallet first (on the Inscriptions page).');
      if (wallet.encrypted && !passphrase && wallet.unlockedUntil < Date.now() / 1000) throw new Error('LOCKED: Unlock the wallet first.');
      if (passphrase === 'wrong') throw new Error('PASSWORD: That passphrase isn\u2019t right.');
      coinsM.list = coinsM.list.filter((x) => !(x.txid === txid && x.vout === vout));
      return { txid: hex(64), feeRate: 2 };
    },
    wallet_taproot_status: () => ({ state: wallet.taproot === 'ready' ? 'ready' : wallet.taproot || 'missing', encrypted: !!wallet.encrypted }),
    wallet_add_taproot: async ({ passphrase }) => {
      await sleep(300 / speed);
      if (wallet.taproot === 'legacy') throw new Error('LEGACY: This wallet is an older kind that can\u2019t hold Taproot addresses.');
      if (passphrase === 'wrong') throw new Error('PASSWORD: That passphrase isn\u2019t right.');
      wallet.taproot = 'ready';
      return rpc('getnewaddress', ['', 'bech32m']);
    },

    // Inscriptions (bsty-ord) simulator
    ord_status: () => ({ engine: ord.engine, mainnet: true, node: true, walletExists: ord.exists, wallet: 'inscriptions', maxBytes: 389000, postageSats: 10000, extensions: ['png', 'jpg', 'txt'] }),
    ord_create: async () => { if (ord.exists) throw new Error('EXISTS: An inscriptions wallet already exists on this node.'); await sleep(400 / speed); ord.exists = true; return { mnemonic: WORDS.join(' ') }; },
    ord_restore: async ({ mnemonic }) => { if (mnemonic.split(/\s+/).length !== 12) throw new Error('Enter the 12 (or 24) recovery words, separated by spaces.'); await sleep(400 / speed); ord.exists = true; },
    ord_query: ({ what }) => {
      if (!ord.exists) throw new Error('NOWALLET: The inscriptions wallet hasn\u2019t been created yet.');
      if (ord.pendingSats) {
        if (Date.now() < ord.confirmAt) throw new Error('PENDING: A payment to the inscriptions wallet is still waiting for its first confirmation (about 10 minutes).');
        ord.sats += ord.pendingSats; ord.pendingSats = 0;
      }
      if (what === 'balance') return { cardinal: ord.sats, ordinal: ord.items.length * 10000, runes: {}, runic: 0, total: ord.sats + ord.items.length * 10000 };
      if (what === 'receive') return { addresses: [ord.address] };
      return ord.items.map((id) => ({ inscription: id, location: id.replace(/i0$/, ':0:0'), explorer: `https://ordinals.globalboo.st/inscription/${id}`, postage: 10000 }));
    },
    ord_pick_file: () => ({ name: 'boost-rocket.png', size: 18240, media: 'image/png', preview: 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#38BDF8"/><circle cx="5" cy="5" r="3" fill="#fff"/></svg>') }),
    ord_inscribe: async ({ request: r }) => {
      const size = r.source === 'text' ? new TextEncoder().encode(r.text).length : 18240;
      const fees = Math.round((180 + size / 4) * r.feeRate) + Math.round(150 * r.feeRate);
      if (fees + 10000 > ord.sats) throw new Error('FUNDS: The inscriptions wallet doesn\u2019t have enough BSTY for this. Add more in step 2.');
      await sleep((r.dryRun ? 300 : 1200) / speed);
      const id = hex(64) + 'i0';
      if (!r.dryRun) { ord.sats -= fees + 10000; ord.items.unshift(id); ord.meta[id] = r.source === 'text' ? { type: 'text/plain;charset=utf-8', text: r.text, size } : { type: 'image/png', size }; }
      return { commit: hex(64), commit_psbt: null, inscriptions: [{ destination: ord.address, id, location: id.replace(/i0$/, ':0:0') }], parents: [], reveal: id.slice(0, 64), reveal_broadcast: !r.dryRun, rune: null, total_fees: fees };
    },

    ord_details: ({ ids }) => ids.map((id) => { const m = ord.meta[id] || { type: 'image/png' }; return { id, number: m.number ?? (11298 + ord.items.indexOf(id)), contentType: m.type, contentLength: m.size || 18240, height: 613900, timestamp: Math.floor(Date.now() / 1000) - 3600, value: 10000 }; }),
    ord_thumb: async ({ id }) => {
      await sleep(150 / speed);
      const m = ord.meta[id] || { type: 'image/png' };
      if (m.type.startsWith('text/') || m.type.includes('json')) return { kind: 'text', text: m.text || 'Hello from BSTY', type: m.type };
      if (!m.type.startsWith('image/')) return { kind: 'other', type: m.type };
      const hue = parseInt(id.slice(0, 2), 16) * 1.4;
      return { kind: 'image', src: 'data:image/svg+xml;base64,' + btoa(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges"><rect width="8" height="8" fill="hsl(${hue},70%,45%)"/><rect x="2" y="2" width="4" height="4" fill="#fff"/><rect x="3" y="3" width="2" height="2" fill="hsl(${hue},70%,25%)"/></svg>`) };
    },
    ord_contacts: () => [{ label: 'Alice (inscriptions)', address: 'gb1p' + 'a'.repeat(58) }],
    ord_send: async ({ destination, inscription }) => { if (!/^gb1p/.test(destination)) throw new Error('Send inscriptions to a Taproot address (gb1p…), so the receiving wallet can see them.'); await sleep(400 / speed); ord.items = ord.items.filter((i) => i !== inscription); return { txid: hex(64), asset: inscription, fee: 222 }; },
    minerpack_status: () => packStatus(),
    minerpack_download: async () => {
      if (m.running) throw new Error('Stop mining first.');
      const total = 13_400_000;
      for (let d = 0; d <= total; d += 1_340_000) { emit('minerpack:progress', { stage: 'download', done: d, total }); await sleep(60); }
      emit('minerpack:progress', { stage: 'install', done: 0, total: null }); await sleep(200);
      if (pack.quarantine) throw new Error('QUARANTINED:Your antivirus removed part of the miner (cpuminer-avx2.exe). See the note below to allow it.');
      pack.installed = true; return packStatus();
    },
    minerpack_install_file: async () => { await sleep(200); pack.installed = true; return packStatus(); },
    minerpack_remove: () => { if (m.running) throw new Error('Stop mining first.'); pack.installed = false; return packStatus(); },
    minerpack_open_folder: () => { (window.__gbOpened ||= []).push('miner-folder'); },
    open_windows_security: () => { (window.__gbOpened ||= []).push('windowsdefender://threat/'); },
    node_force_restart: async () => { await sleep(800); node.external = false; Object.assign(node, { online: true, managed: true, startedAt: Date.now() / 1000 | 0, peers: 4 }); auto.done = false; return 'Previous node stopped; started globalboostd.exe'; },
    app_log: ({ msg }) => { applog.push(msg); },
    diagnostics: () => `GlobalBoost Desktop 0.3.0 (simulator)\ndatadir C:\\Users\\you\\AppData\\Roaming\\GlobalBoost\nactive wallet ${JSON.stringify(settings.wallet)}\n\n${applog.join('\n')}`,
    wallet_rename: async ({ from, to }) => {
      if (!from) throw new Error("The default wallet (wallet.dat in the data folder) can't be renamed. Create a new named wallet instead.");
      if (!/^[A-Za-z0-9 _.-]{1,64}$/.test(to)) throw new Error('Use 1–64 letters, digits, spaces, _ - or . for the name.');
      if (!wallet.dir.includes(from)) throw new Error(`Wallet “${from}” wasn't found in the wallets folder.`);
      if (wallet.dir.some((w) => w.toLowerCase() === to.toLowerCase())) throw new Error(`A wallet called “${to}” already exists.`);
      await sleep(300);
      wallet.dir = wallet.dir.map((w) => (w === from ? to : w));
      wallet.wallets = wallet.wallets.map((w) => (w === from ? to : w));
      if (settings.wallet === from) settings.wallet = to;
      settings.requests.forEach((r) => { if (r.wallet === from) r.wallet = to; });
      return to;
    },
    price_ticker: async () => { if (!settings.display.showTicker) throw new Error('The price ticker is turned off in Settings → Display.'); await sleep(150); return priceTicker(); },
    app_info: () => ({ version: '0.8.5', platform: 'windows', cpuBrand: 'AMD Ryzen 7 3700X 8-Core Processor', cpuSummary: 'AVX2 SHA AES SSE4.2', cores: 8, bundleDir: pack.installed ? 'C:\\Users\\you\\AppData\\Local\\st.globalboo.desktop\\miner' : null, variants: pack.installed ? LADDER.map((s) => ({ stem: s, supported: SUPPORTED.has(s) })) : [], autoVariant: pack.installed ? 'cpuminer-avx2-sha' : null, presets: PRESETS }),
    settings_get: () => structuredClone(settings),
    settings_set: ({ settings: s }) => { const before = JSON.stringify(settings.schedule); Object.assign(settings, structuredClone(s)); if (JSON.stringify(settings.schedule) !== before) setTimeout(schedTick, 0); },
    node_status: () => node.bootstrap ? {
      online: false, managed: true, chain: settings.chain, datadir: 'C:\\Users\\you\\AppData\\Roaming\\GlobalBoost', wallet: settings.wallet, loadedWallets: [], network: null,
      blockchain: { bootstrap: node.bootstrap }, phase: 'bootstrap', phaseSecs: 0, process: false, portOpen: false,
      detail: `${node.bootstrap.stage === 'verify' ? 'Checking' : 'Unpacking'} the blockchain snapshot (up to block ${node.bootstrap.height}): ${Math.round(node.bootstrap.percent)}%`,
    } : withPhase(node.external ? { log: { height: node.blocks, headers: node.headers, progress: node.blocks / node.headers, tipTime: (Date.now() / 1000 | 0) - (node.headers - node.blocks) * 600 - 60, tipLoggedAt: Date.now() / 1000 | 0, message: null, stopped: false, loaded: true },
      wallet: settings.wallet, loadedWallets: [], online: false, managed: false, runningElsewhere: true, chain: settings.chain, datadir: 'C:\\Users\\you\\AppData\\Roaming\\GlobalBoost', error: 'offline: no cookie at C:\\Users\\you\\AppData\\Roaming\\GlobalBoost\\.cookie', blockchain: null, network: null }
      : node.online && Date.now() < (node.warmUntil || 0) ? {
      wallet: settings.wallet, loadedWallets: [], online: false, managed: node.managed, chain: settings.chain, datadir: 'C:\\Users\\you\\AppData\\Roaming\\GlobalBoost',
      error: 'node error -28: Loading block index…', starting: 'Loading block index…', blockchain: null, network: null,
    } : (autoload(), {
      wallet: settings.wallet, loadedWallets: node.online ? wallet.wallets.slice() : [], walletNote: auto.note, walletCreated: auto.created,
      online: node.online, managed: node.managed, chain: settings.chain, datadir: 'C:\\Users\\you\\AppData\\Roaming\\GlobalBoost',
      daemonPath: 'C:\\Program Files\\GlobalBoost\\daemon\\globalboostd.exe', error: node.online ? null : 'offline: could not connect to the node',
      blockchain: node.online ? rpc('getblockchaininfo') : null, network: node.online ? rpc('getnetworkinfo') : null,
    })),
    node_start: async () => { if (node.external) throw new Error('A GlobalBoost node (globalboostd) is already running. The app will use it.'); if (node.online) return 'A node is already running; using it.'; await sleep(600 / speed); Object.assign(node, { online: true, managed: true, warmUntil: Date.now() + (node.warmMs || 0), startedAt: Date.now() / 1000 | 0, peers: 4 }); return 'Started globalboostd.exe'; },
    node_stop: async () => { if (m.running && m.cfg?.preset === 'solo') halt('stopped', '-- stopped --'); await sleep(500 / speed); Object.assign(node, { online: false, managed: false, peers: 0 }); auto.done = false; auto.up = 0; },
    rpc: ({ method, params, wallet: w }) => { curWallet = w ?? settings.wallet; return rpc(method, params || []); },
    wallet_delete: async ({ name, confirm }) => {
      if (!name) throw new Error("The default wallet (wallet.dat in the data folder) can't be deleted here.");
      if (confirm !== name) throw new Error("Type the wallet's name exactly to confirm.");
      if (!wallet.dir.includes(name)) throw new Error(`Wallet “${name}” wasn't found in the wallets folder.`);
      wallet.dir = wallet.dir.filter((x) => x !== name); wallet.wallets = wallet.wallets.filter((x) => x !== name);
      if (settings.wallet === name) settings.wallet = wallet.wallets[0] || '';
      return { movedTo: `C:\\Users\\you\\AppData\\Roaming\\GlobalBoost\\deleted_wallets\\${name}.deleted-1766329260`, active: settings.wallet };
    },
    wallet_quote: async ({ request: r }) => {
      for (const [i, rc] of r.recipients.entries()) if (!ADDR.test(rc.address)) throw new Error(`Recipient ${i + 1}: not a valid GlobalBoost address.`);
      const total = r.recipients.reduce((a, x) => a + +x.amount, 0);
      const rate = r.feeRate ? +r.feeRate : ({ 1: 12, 2: 8, 6: 4, 12: 2, 24: 1, 144: 1 }[r.confTarget] || 4);
      const fee = +((140 + 34 * r.recipients.length) * rate / 1e8).toFixed(8);
      if (total + (r.recipients.some((x) => x.subtractFee) ? 0 : fee) > balances().mine.trusted) throw new Error('node error -4: Insufficient funds');
      await new Promise((ok) => setTimeout(ok, 150));
      return { fee };
    },
    wallet_send: async ({ request: r }) => {
      if (coinsM.fail && !r.allowUnchecked) throw new Error('UNCHECKED: Can\u2019t check your coins for inscriptions right now, so this send could spend one by accident.');
      for (const [i, rc] of r.recipients.entries()) {
        if (!ADDR.test(rc.address)) throw new Error(`Recipient ${i + 1}: not a valid GlobalBoost address.`);
        if (!/^\d*(\.\d{1,8})?$/.test(rc.amount) || !(+rc.amount > 0)) throw new Error(`Recipient ${i + 1}: enter an amount greater than 0 with at most 8 decimals.`);
      }
      if (r.psbtOnly) return { txid: null, psbt: PSBT_UNSIGNED, complete: false };
      if (wallet.encrypted) { if (!r.passphrase) throw new Error('node error -13: Error: Please enter the wallet passphrase with walletpassphrase first.'); rpc('walletpassphrase', [r.passphrase, 60]); }
      await sleep(500 / speed);
      const txid = hex(64);
      for (const rc of r.recipients) if (rc.address === ord.address) { ord.pendingSats += Math.round(+rc.amount * 1e8); ord.confirmAt = Date.now() + 1500 / speed; }
      for (const rc of r.recipients) { txs.unshift({ address: rc.address, category: 'send', amount: -rc.amount, confirmations: 0, txid, time: Date.now() / 1000 | 0, fee: -0.0000226, label: rc.label || '' }); if (rc.label) wallet.labels[rc.address] = [rc.label, 'send']; }
      wallet.unlockedUntil = 0;
      return { txid, psbt: null, complete: true };
    },
    wallet_scan: async () => ({
      walletDir: 'C:\\Users\\you\\AppData\\Roaming\\GlobalBoost\\wallets',
      wallets: [...new Set([...wallet.dir, ...wallet.wallets])].map((name, i) => {
        const open = wallet.wallets.includes(name);
        return { name, open, active: name === settings.wallet, modified: (Date.now() / 1000 | 0) - i * 86400 * 30, ...(open ? { encrypted: wallet.encrypted, locked: wallet.encrypted && wallet.unlockedUntil < Date.now() / 1000, txcount: txs.length, privateKeys: true, balance: balances().mine.trusted } : {}) };
      }),
      orphan: wallet.orphan ? { path: 'C:\\Users\\you\\AppData\\Roaming\\GlobalBoost\\wallet.dat', modified: 1600000000 } : null,
    }),
    wallet_import_orphan: async ({ name }) => { if (!wallet.orphan) throw new Error('No older wallet.dat was found in the data folder.'); wallet.dir.push(name); wallet.wallets.push(name); settings.wallet = name; return name; },
    wallet_with_unlock: async ({ method, params, passphrase }) => {
      if (passphrase) rpc('walletpassphrase', [passphrase, 60]);
      try { return rpc(method, params); } finally { wallet.unlockedUntil = 0; }
    },
    wallet_backup: () => { settings.walletOpts.backups = { ...(settings.walletOpts.backups || {}), [settings.wallet]: Math.floor(Date.now() / 1000) }; return 'C:\\Users\\you\\Documents\\main-backup.dat'; },
    wallet_restore: () => null,
    psbt_open_file: () => PSBT_UNSIGNED,
    psbt_save_file: () => 'C:\\Users\\you\\transaction.psbt',
    settings_reset: () => { const keep = settings.wallet, keepSched = settings.schedule; Object.assign(settings, structuredClone(defaults), { wallet: keep, schedule: keepSched, firstRunDone: true, quickSetupDone: true }); return structuredClone(settings); },
    set_autostart: ({ enable }) => enable,
    open_link: ({ url }) => { (window.__gbOpened ||= []).push(url); },
    export_text: ({ fileName, contents }) => { window.__gbSaved = { fileName, contents }; return `C:\\Users\\you\\Documents\\${fileName}`; },
    console_exec: ({ line, confirmed }) => {
      if (!settings.consoleEnabled) throw new Error('The console is turned off. Enable it in Settings → Advanced.');
      const [method, ...args] = line.trim().split(/\s+/);
      if (['dumpprivkey', 'dumpwallet', 'stop'].includes(method) && !confirmed) throw new Error(`CONFIRM:${method} ${method === 'stop' ? 'shuts the node down' : 'reveals private keys'}`);
      if (method === 'help') return 'getblockchaininfo\ngetblockcount\ngetpeerinfo\n…';
      if (method === 'getblockcount') return node.blocks;
      if (method === 'dumpprivkey') return 'L1mockPrivateKeyNotReal';
      return rpc(method, args.map((a) => { try { return JSON.parse(a); } catch { return a; } }));
    },
    miner_validate: ({ form }) => validate(form),
    miner_snapshot: () => ({ stats: dto(), log: m.history.slice() }),
    schedule_status: () => {
      const wm = sched.now(); const want = SC.desired(settings.schedule, wm); const next = SC.nextChange(settings.schedule, wm);
      return { enabled: settings.schedule.enabled, threads: Math.min(8, want.threads), window: want.window?.id || null, windowName: want.window?.name || null, nextInMin: next?.inMin ?? null, nextThreads: next ? Math.min(8, next.want.threads) : null, nextWindowName: next?.want.window?.name || null, overridden: settings.schedule.enabled && sched.overridden, startedBySchedule: sched.byScheduler, lastError: settings.schedule.enabled ? sched.lastError : null, weekMinute: wm, overlaps: [] };
    },
    schedule_resume: async () => { sched.overridden = false; sched.lastError = null; sched.lastTry = 0; await schedTick(); },
    miner_start: async ({ form }) => { await startMiner(form, true); sched.manual(); },
    miner_set_threads: async ({ threads }) => {
      const n = Math.max(1, Math.min(8, threads | 0));
      settings.miner.threads = n;
      if (!m.running || m.stats.threadsTotal === n) return false;
      await new Promise((r) => setTimeout(r, 300));
      log(`${ts()} restarting with ${n} threads`); Object.assign(m.stats, { threadsStarted: n, threadsTotal: n }); statsOut(); sched.manual();
      return true;
    },
    miner_pause: () => { sched.manual(); if (m.running) halt('paused', '-- paused --'); },
    miner_resume: () => {
      sched.manual();
      if (m.state !== 'paused') throw new Error('Nothing to resume.');
      m.base = { ...m.stats }; launch();
    },
    miner_stop: () => { sched.manual(); if (m.running) halt('stopped', '-- stopped --'); else if (m.state !== 'idle') setState('stopped'); },
  };

  return {
    async invoke(cmd, args) {
      const fn = commands[cmd];
      if (!fn) throw `unknown command ${cmd}`;
      try { return await fn(args || {}); } catch (e) { throw e instanceof Error ? e.message : e; }
    },
    listen(evt, fn) { (listeners[evt] ||= []).push(fn); return Promise.resolve(() => { listeners[evt] = listeners[evt].filter((f) => f !== fn); }); },
    async pickFile() { return 'D:\\tools\\cpuminer-opt-custom\\cpuminer-zen3.exe'; },
    // test hooks
    addMined(amount = 25) { txs.unshift({ address: addrs[0], category: 'immature', amount, confirmations: 1, txid: hex(64), time: Date.now() / 1000 | 0, label: 'Mining payout' }); },
    solveBlock() { if (m.running) share('block'); },
    wallet,
    pack,
    sched,
    schedTick,
    setSpeed(x) { speed = x; },
    forceShare(kind = 'acc') { if (m.running) share(kind); },
    crash() { if (m.running) { log(`${ts()} SW_ERR: simulated crash`); clearTimers(); m.uptimeCarry += Date.now() - m.runStart; m.running = false; m.stats.lastError = 'SW_ERR: simulated crash'; log('-- miner exited (code 3) --'); setState('error'); emit('miner:message', { text: m.stats.lastError, error: true }); statsOut(); } },
    node, settings, price: px, ord, coins: coinsM,
  };
}
