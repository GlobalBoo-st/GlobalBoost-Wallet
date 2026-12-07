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
    animations: true, consoleVisible: false,
    miner: { preset: 'zpool', url: PRESETS[0].url, payoutAddress: '', login: '', password: PRESETS[0].password, algo: 'yescrypt', threads: 0, binary: '', extraArgs: '', lowPriority: true },
  };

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
    if (!node.online) return;
    if (node.blocks < node.headers) node.blocks = Math.min(node.headers, node.blocks + 3);
    else if (Math.random() < 0.08) { node.headers++; node.blocks++; }
    node.peers = Math.max(3, Math.min(12, node.peers + (Math.random() < 0.5 ? -1 : 1)));
  }, 1000);
  void nodeTick;

  function rpc(method, params) {
    if (!node.online) throw new Error('offline: could not connect to the node (is it running?)');
    switch (method) {
      case 'getblockchaininfo': return { chain: 'main', blocks: node.blocks, headers: node.headers, verificationprogress: node.blocks / node.headers, difficulty: 0.01234, initialblockdownload: node.blocks < node.headers, size_on_disk: 1.9e9 };
      case 'getnetworkinfo': return { version: 250000, subversion: '/GlobalBoost:25.0.0/', connections: node.peers, connections_in: 0, connections_out: node.peers };
      case 'getmininginfo': return { blocks: node.blocks, difficulty: 0.01234, networkhashps: 2.41e6 };
      case 'uptime': return (Date.now() / 1000 | 0) - node.startedAt;
      case 'listwallets': return ['main'];
      case 'listwalletdir': return { wallets: [{ name: 'main' }, { name: 'cold' }] };
      case 'loadwallet': case 'createwallet': return { name: params[0], warning: '' };
      case 'getwalletinfo': return { walletname: 'main', txcount: txs.length, unlocked_until: node.encrypted ? 0 : undefined, private_keys_enabled: true, descriptors: true };
      case 'getbalances': return balances();
      case 'listtransactions': { const [, count = 10, skip = 0] = params; return txs.slice(skip, skip + count).reverse(); }
      case 'listreceivedbyaddress': return received;
      case 'getnewaddress': { const a = params[1] === 'legacy' ? 'Y' + hex(16).replace(/[0lIO]/g, 'k').slice(0, 33).padEnd(33, 'q') : 'gb1q' + hex(38).replace(/[1bio]/g, 'q'); received.unshift({ address: a, amount: 0, confirmations: 0, label: params[0] || '' }); return a; }
      case 'validateaddress': return { isvalid: ADDR.test(params[0]) };
      case 'estimatesmartfee': return { feerate: 0.00001, blocks: 6 };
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
      emit('miner:share', { total: m.stats.accepted, blockSolved: roll === 'block' });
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

  const commands = {
    app_info: () => ({ version: '0.1.0', platform: 'windows', cpuBrand: 'AMD Ryzen 7 3700X 8-Core Processor', cpuSummary: 'AVX2 SHA AES SSE4.2', cores: 8, bundleDir: 'C:\\Program Files\\GlobalBoost\\cpuminer', variants: LADDER.map((s) => ({ stem: s, supported: SUPPORTED.has(s) })), autoVariant: 'cpuminer-avx2-sha', presets: PRESETS }),
    settings_get: () => structuredClone(settings),
    settings_set: ({ settings: s }) => { Object.assign(settings, structuredClone(s)); },
    node_status: () => ({
      online: node.online, managed: node.managed, chain: settings.chain, datadir: 'C:\\Users\\you\\AppData\\Roaming\\GlobalBoost',
      daemonPath: 'C:\\Program Files\\GlobalBoost\\daemon\\globalboostd.exe', error: node.online ? null : 'offline: could not connect to the node',
      blockchain: node.online ? rpc('getblockchaininfo') : null, network: node.online ? rpc('getnetworkinfo') : null,
    }),
    node_start: async () => { if (node.online) return 'A node is already running; using it.'; await sleep(600 / speed); Object.assign(node, { online: true, managed: true, startedAt: Date.now() / 1000 | 0, peers: 4 }); return 'Started globalboostd.exe'; },
    node_stop: async () => { if (m.running && m.cfg?.preset === 'solo') halt('stopped', '-- stopped --'); await sleep(500 / speed); Object.assign(node, { online: false, managed: false, peers: 0 }); },
    rpc: ({ method, params }) => rpc(method, params || []),
    wallet_send: async ({ address, amount, passphrase }) => {
      if (!/^\d*(\.\d{1,8})?$/.test(amount) || !(+amount > 0)) throw new Error('Enter an amount greater than 0 with at most 8 decimals.');
      if (!ADDR.test(address.trim())) throw new Error('Not a valid GlobalBoost address.');
      if (node.encrypted && !passphrase) throw new Error('node error -13: Error: Please enter the wallet passphrase with walletpassphrase first.');
      if (passphrase === 'wrong') throw new Error('node error -14: Error: The wallet passphrase entered was incorrect.');
      await sleep(700 / speed);
      const txid = hex(64);
      txs.unshift({ address, category: 'send', amount: -amount, confirmations: 0, txid, time: Date.now() / 1000 | 0, fee: -0.0000226, label: '' });
      return txid;
    },
    miner_validate: ({ form }) => validate(form),
    miner_snapshot: () => ({ stats: dto(), log: m.history.slice() }),
    miner_start: async ({ form }) => {
      const e = validate(form);
      if (e.length) throw new Error(e[0].message);
      if (m.running) throw new Error('The miner is already running.');
      const p = PRESETS.find((x) => x.id === form.preset);
      m.cfg = { ...form, loginIsPayoutAddress: p.loginIsPayoutAddress, url: p.solo ? 'http://127.0.0.1:8225' : form.url };
      m.bin = form.binary && !form.binary.includes('\\') ? form.binary : form.binary ? form.binary.split(/[\\/]/).pop().replace(/\.exe$/i, '') : 'cpuminer-avx2-sha';
      m.history = []; m.stats = blankStats(); m.base = blankStats(); m.uptimeCarry = 0;
      Object.assign(settings.miner, form);
      launch();
    },
    miner_pause: () => { if (m.running) halt('paused', '-- paused --'); },
    miner_resume: () => {
      if (m.state !== 'paused') throw new Error('Nothing to resume.');
      m.base = { ...m.stats }; launch();
    },
    miner_stop: () => { if (m.running) halt('stopped', '-- stopped --'); else if (m.state !== 'idle') setState('stopped'); },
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
    setSpeed(x) { speed = x; },
    forceShare(kind = 'acc') { if (m.running) share(kind); },
    crash() { if (m.running) { log(`${ts()} SW_ERR: simulated crash`); clearTimers(); m.uptimeCarry += Date.now() - m.runStart; m.running = false; m.stats.lastError = 'SW_ERR: simulated crash'; log('-- miner exited (code 3) --'); setState('error'); emit('miner:message', { text: m.stats.lastError, error: true }); statsOut(); } },
    node, settings,
  };
}
