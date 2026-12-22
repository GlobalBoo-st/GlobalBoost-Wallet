// Learning and play on the mining page: the hash lab (an illustration of what
// the CPU is doing), the live chain feed, "did you know" facts, and
// achievements with lifetime totals that persist in settings.progress.
import { esc, int, ago, human } from './util.js';
import { tick } from './celebrate.js';
import { formatRate } from './stage.js';

// ── achievements ─────────────────────────────────────────────
export const ACHIEVEMENTS = [
  { id: 'first-share', badge: 'spark', title: 'First share', desc: 'The pool accepted your first proof of work.', need: (p) => [p.shares, 1] },
  { id: 'shares-100', badge: 'cube', title: 'Century', desc: '100 accepted shares.', need: (p) => [p.shares, 100] },
  { id: 'shares-1000', badge: 'bolt', title: 'Share machine', desc: '1,000 accepted shares.', need: (p) => [p.shares, 1000] },
  { id: 'hour-1', badge: 'clock', title: 'Warmed up', desc: 'Mine for one hour in total.', need: (p) => [p.miningSeconds, 3600] },
  { id: 'hours-24', badge: 'fire', title: 'Marathon', desc: 'Mine for 24 hours in total.', need: (p) => [p.miningSeconds, 86400] },
  { id: 'billion', badge: 'star', title: 'A billion guesses', desc: 'Compute 1,000,000,000 hashes.', need: (p) => [p.hashes, 1e9] },
  { id: 'block-1', badge: 'crown', title: 'Block finder', desc: 'Your miner solved a whole block.', need: (p) => [p.blocks, 1] },
  { id: 'student', badge: 'book', title: 'Student of the chain', desc: 'Read “How mining works”.', need: (p) => [p.achievements?.student ? 1 : 0, 1] },
];
const badgeUrl = (b) => `assets/art/badge-${b}.svg`;

export function renderAchievements(box, progress) {
  const p = { shares: 0, blocks: 0, miningSeconds: 0, hashes: 0, achievements: {}, ...progress };
  box.innerHTML = ACHIEVEMENTS.map((a) => {
    const [have, need] = a.need(p);
    const got = !!p.achievements[a.id];
    const pct = Math.min(100, (100 * have) / need);
    return `<div class="ach ${got ? 'got' : ''}" data-ach="${a.id}" title="${esc(a.desc)}">
      <img src="${badgeUrl(a.badge)}" alt="">
      <div style="min-width:0;flex:1"><b>${esc(a.title)}</b><span>${got ? `Unlocked ${ago(p.achievements[a.id])}` : esc(a.desc)}</span>
      ${got ? '' : `<div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>`}</div></div>`;
  }).join('');
}

function showUnlock(a, volume) {
  const d = document.createElement('div');
  d.className = 'unlock';
  d.setAttribute('role', 'status');
  d.innerHTML = `<img src="${badgeUrl(a.badge)}" alt=""><div><div class="t">Achievement unlocked</div><b>${esc(a.title)}</b><span class="muted" style="font-size:12.5px">${esc(a.desc)}</span></div><button class="x" type="button" aria-label="Close">✕</button>`;
  document.body.appendChild(d);
  tick({ volume });
  // stays while the pointer is on it; closes after 5 s otherwise, or with ✕
  let t = setTimeout(() => d.remove(), 5200);
  d.addEventListener('mouseenter', () => clearTimeout(t));
  d.addEventListener('mouseleave', () => { t = setTimeout(() => d.remove(), 2000); });
  d.querySelector('.x').addEventListener('click', () => d.remove());
}

/** Lifetime totals + unlock checks. Call once from the app shell. */
export function startProgress({ store, saveSettings, listen }) {
  let dirty = false;
  const prog = () => ({ shares: 0, blocks: 0, miningSeconds: 0, hashes: 0, achievements: {}, ...(store.get().settings?.progress || {}) });
  let p = prog();
  const check = () => {
    for (const a of ACHIEVEMENTS) {
      if (p.achievements[a.id]) continue;
      const [have, need] = a.need(p);
      if (have >= need) {
        p.achievements = { ...p.achievements, [a.id]: Date.now() / 1000 | 0 };
        dirty = true;
        const d = store.get().settings?.display || {};
        showUnlock(a, d.soundOnReward === false ? 0 : (d.volume ?? 0.7));
      }
    }
  };
  const flush = async () => {
    if (!dirty) return;
    dirty = false;
    try { await saveSettings({ progress: p }); } catch { dirty = true; }
  };
  listen('miner:share', ({ blockSolved, count }) => {
    p = { ...prog(), ...p };
    p.shares += Math.max(1, count || 1); // the backend batches lines, so one event can carry several shares
    if (blockSolved) p.blocks += 1;
    dirty = true;
    check();
    store.set({ progress: p });
  });
  let last = Date.now();
  setInterval(() => {
    const now = Date.now();
    const dt = (now - last) / 1000;
    last = now;
    const m = store.get().miner;
    if (m.running && m.state !== 'paused') {
      p.miningSeconds += Math.round(dt);
      p.hashes += (m.hashrate || 0) * dt;
      dirty = true;
      check();
      store.set({ progress: p });
    }
  }, 5000);
  setInterval(flush, 30000);
  window.addEventListener('beforeunload', flush);
  return {
    /** Unlock a one-off achievement such as reading the guide. */
    award(id) {
      const a = ACHIEVEMENTS.find((x) => x.id === id);
      if (!a || p.achievements[id]) return;
      p.achievements = { ...p.achievements, [id]: Date.now() / 1000 | 0 };
      dirty = true;
      const d = store.get().settings?.display || {};
      showUnlock(a, d.soundOnReward === false ? 0 : (d.volume ?? 0.7));
      store.set({ progress: p });
      flush();
    },
    get: () => p,
    flush,
  };
}

// ── "did you know?" facts ────────────────────────────────────
export const FACTS = [
  ['A hash is a fingerprint.', 'Change a single character of the input and the hash comes out completely different. That is why the only way to find a winning hash is to keep guessing.'],
  ['Every extra leading zero is 16× rarer.', 'A hash starting with 0000 is 16 times harder to find than one starting with 000. Difficulty is just “how many zeros” in a finer-grained form.'],
  ['GlobalBoost uses yescrypt.', 'It is memory-hard: each guess needs a chunk of RAM, which keeps ordinary computer processors competitive with specialised hardware.'],
  ['Blocks are chained by their hashes.', 'Each block contains the hash of the one before it. Changing an old block would break every block after it, which is what makes history tamper-proof.'],
  ['Difficulty keeps time steady.', 'When more miners join, blocks come faster, so the network raises the difficulty. When miners leave, it lowers it again.'],
  ['Mining is a lottery with fair odds.', 'Your chance of finding the next block equals your share of the total network hashrate. Twice the hashrate, twice the tickets.'],
  ['Shares are near-misses.', 'A pool sets an easier target than the network. Hashes that hit it prove you are working; the pool splits rewards by those shares.'],
  ['New coins need to mature.', 'A mined block reward can be spent after 100 more blocks are added on top of it. Until then it shows as “immature”.'],
  ['Your node checks everything.', 'This wallet runs a full node: it verifies every block and transaction itself instead of trusting a server.'],
  ['Addresses tell their type.', 'BSTY addresses starting with X or Y are classic (legacy); gb1… addresses are the newer bech32 kind with built-in typo detection.'],
];

export function factsWidget(box) {
  let i = Math.floor(Math.random() * FACTS.length);
  const show = () => {
    const [t, d] = FACTS[i];
    box.querySelector('[data-fact]').innerHTML = `<b>${esc(t)}</b> ${esc(d)}`;
    box.querySelector('[data-count]').textContent = `${i + 1}/${FACTS.length}`;
  };
  box.innerHTML = `<div class="facts"><span class="bulb">💡</span><div data-fact style="flex:1"></div></div>
    <div class="row" style="align-items:center;margin-top:8px"><span class="muted mono" style="font-size:11.5px" data-count></span><span class="grow" style="flex:1"></span>
    <button class="btn ghost small fixed" data-prev aria-label="Previous fact">‹</button><button class="btn ghost small fixed" data-next aria-label="Next fact">›</button></div>`;
  box.querySelector('[data-prev]').addEventListener('click', () => { i = (i + FACTS.length - 1) % FACTS.length; show(); });
  box.querySelector('[data-next]').addEventListener('click', () => { i = (i + 1) % FACTS.length; show(); });
  show();
  const t = setInterval(() => { i = (i + 1) % FACTS.length; show(); }, 20000);
  return () => clearInterval(t);
}

// ── live chain feed ──────────────────────────────────────────
export function chainFeed(box, { invoke, store }) {
  const blocks = []; // {height, time, nTx, mine}
  let lastHeight = null, alive = true, mineNext = false;
  const draw = () => {
    if (!blocks.length) { box.innerHTML = '<div class="muted" style="font-size:13px;padding:20px 4px">Blocks appear here as the network adds them (about every 10 minutes).</div>'; return; }
    box.innerHTML = blocks.slice(-8).map((b, i, a) => `<div class="blk ${b.mine ? 'mine' : i === a.length - 1 && b.fresh ? 'new' : ''}" title="Block ${int(b.height)}${b.nTx ? ` · ${b.nTx} transactions` : ''}">
      <b>#${int(b.height)}</b><span>${b.nTx ? `${b.nTx} tx` : ''}</span><span>${b.time ? ago(b.time) : ''}</span></div>`).join('');
  };
  const header = async (h) => {
    try {
      const hash = await invoke('rpc', { method: 'getblockhash', params: [h] });
      const hd = await invoke('rpc', { method: 'getblockheader', params: [hash] });
      return { height: h, time: hd.time, nTx: hd.nTx };
    } catch { return { height: h }; }
  };
  const seed = async (tip) => {
    const hs = [];
    for (let h = Math.max(0, tip - 5); h <= tip; h++) hs.push(h);
    const got = await Promise.all(hs.map(header));
    if (!alive) return;
    blocks.splice(0, blocks.length, ...got);
    draw();
  };
  const onStore = async (s) => {
    const bc = s.node?.online ? s.node.blockchain : null;
    if (!bc || bc.initialblockdownload) return;
    const h = bc.blocks;
    if (lastHeight === null) { lastHeight = h; seed(h); return; }
    if (h <= lastHeight) return;
    // Claim the range before awaiting, so an update arriving meanwhile can't
    // fetch (and show) the same blocks again.
    const from = lastHeight + 1;
    lastHeight = h;
    for (let x = Math.max(from, h - 29); x <= h; x++) {
      const b = await header(x);
      if (!alive) return;
      if (blocks.some((o) => o.height === b.height)) continue;
      b.fresh = true;
      if (mineNext) { b.mine = true; mineNext = false; }
      blocks.forEach((o) => { o.fresh = false; });
      blocks.push(b);
      if (blocks.length > 30) blocks.shift();
    }
    draw();
  };
  const unsub = store.sub(onStore);
  onStore(store.get());
  draw();
  const t = setInterval(() => alive && draw(), 30000); // refresh "x min ago"
  return { markMine() { mineNext = true; }, destroy() { alive = false; unsub(); clearInterval(t); } };
}

// ── hash lab: an illustration of the guessing game ────────────
const HEX = '0123456789abcdef';
function sampleHash(minZeros = 0) {
  let s = '0'.repeat(minZeros);
  // natural distribution after the forced zeros: each next char is 0 with p=1/16
  while (s.length < 64) s += HEX[(Math.random() * 16) | 0];
  return s;
}
const zeros = (h) => { let n = 0; while (n < h.length && h[n] === '0') n++; return n; };

export class HashLab {
  constructor(canvas, { reduced = false } = {}) {
    this.c = canvas; this.g = canvas.getContext('2d');
    this.rows = []; this.nonce = (Math.random() * 0xffffffff) >>> 0;
    this.running = false; this.rate = 0; this.best = 0; this.shown = 0; this.reduced = reduced;
    this.acc = 0; this.last = performance.now(); this.scroll = 0;
    this.raf = 0;
    for (let i = 0; i < 9; i++) this.push();
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(canvas); this.resize();
    this.onVis = () => this.wake(); document.addEventListener('visibilitychange', this.onVis);
  }
  /** Run frames only while there is something to animate or draw. */
  wake() {
    if (this.raf || this.dead) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }
  get busy() { return (this.running && !this.reduced && !document.hidden) || this.scroll > 0 || this.dirty; }
  resize() {
    const r = this.c.getBoundingClientRect(); const dpr = (window.devicePixelRatio || 1) * (parseFloat(document.documentElement.style.zoom) || 1);
    this.c.width = Math.max(1, r.width * dpr); this.c.height = Math.max(1, r.height * dpr); this.dpr = dpr; this.w = r.width; this.h = r.height;
    this.dirty = true;
  }
  push(kind, minZeros = 0) {
    const h = sampleHash(minZeros);
    this.nonce = (this.nonce + 1 + ((Math.random() * 5000) | 0)) >>> 0;
    const z = zeros(h);
    if (!kind && z > this.best) this.best = z;
    this.rows.push({ h, n: this.nonce, z, kind, born: performance.now() });
    if (this.rows.length > 14) this.rows.shift();
    this.shown++;
    this.scroll = this.reduced ? 0 : 1;
    this.dirty = true;
    this.wake?.();
  }
  share(block) { this.push(block ? 'block' : 'share', block ? 9 : 5 + ((Math.random() * 2) | 0)); }
  set(running, rate) { if (running !== this.running) this.dirty = true; this.running = running; this.rate = rate || 0; if (this.busy) this.wake(); }
  /** Static mode (animations off / reduced motion): no sample stream, only real shares and blocks. */
  setAnimations(on) { this.reduced = !on; this.scroll = 0; this.dirty = true; this.wake(); }
  frame(t) {
    const dt = Math.min(250, t - this.last); this.last = t;
    if (this.running && !this.reduced && !document.hidden) {
      this.acc += dt;
      while (this.acc > 110) { this.acc -= 110; this.push(); }
    }
    if (this.scroll > 0) { this.scroll = Math.max(0, this.scroll - dt / 110); this.dirty = true; }
    if (this.dirty) { this.dirty = false; this.draw(); }
    this.raf = this.busy && !this.dead ? requestAnimationFrame((x) => this.frame(x)) : 0;
  }
  draw() {
    const { g, w, h } = this; if (!w) return;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const lh = 20, fs = 12.5;
    g.font = `${fs}px "JetBrains Mono", "Cascadia Mono", Consolas, monospace`;
    g.textBaseline = 'middle';
    const charW = g.measureText('0').width;
    const maxChars = Math.max(16, Math.floor((w - 150) / charW));
    const base = h - 12 + this.scroll * lh;
    for (let i = this.rows.length - 1, k = 0; i >= 0; i--, k++) {
      const r = this.rows[i]; const y = base - k * lh;
      if (y < -lh) break;
      const fade = Math.max(0.15, 1 - k * 0.09) * (this.running || r.kind ? 1 : 0.45);
      g.globalAlpha = fade;
      if (r.kind) {
        g.fillStyle = r.kind === 'block' ? 'rgba(234,179,8,.16)' : 'rgba(168,85,247,.16)';
        g.fillRect(0, y - lh / 2, w, lh);
      }
      g.fillStyle = '#5b6779';
      g.fillText(`#${r.n.toString(16).padStart(8, '0')}`, 10, y);
      let x = 104;
      const txt = r.h.slice(0, maxChars);
      const lead = txt.slice(0, r.z);
      g.fillStyle = r.kind === 'block' ? '#facc15' : r.kind === 'share' ? '#c084fc' : '#22c55e';
      g.fillText(lead, x, y); x += lead.length * charW;
      g.fillStyle = r.kind ? '#e2e8f0' : '#64748b';
      g.fillText(txt.slice(r.z), x, y);
      if (r.kind) {
        g.fillStyle = r.kind === 'block' ? '#facc15' : '#c084fc';
        g.textAlign = 'right'; g.fillText(r.kind === 'block' ? 'BLOCK!' : 'SHARE ✓', w - 10, y); g.textAlign = 'left';
      }
    }
    g.globalAlpha = 1;
    // top legend
    const grad = g.createLinearGradient(0, 0, 0, 34); grad.addColorStop(0, '#06090e'); grad.addColorStop(1, 'rgba(6,9,14,0)');
    g.fillStyle = grad; g.fillRect(0, 0, w, 34);
    g.fillStyle = '#94a3b8'; g.font = `600 11px Inter, "Segoe UI", sans-serif`;
    g.fillText(!this.running ? 'Start mining to watch your CPU guess' : this.reduced ? 'Animations are off: only real shares and blocks appear here' : 'NONCE        HASH  (green = leading zeros)', 10, 12);
    if (!this.running) {
      g.fillStyle = 'rgba(6,9,14,.35)'; g.fillRect(0, 22, w, h);
    }
  }
  destroy() { this.dead = true; cancelAnimationFrame(this.raf); this.ro.disconnect(); document.removeEventListener("visibilitychange", this.onVis); }
}

/** Footer line for the hash lab, from live and lifetime totals. */
export function hashLabFoot(m, progress, lab) {
  const session = (m.meanHashrate || m.hashrate || 0) * (m.uptimeSecs || 0);
  const per = m.running && m.hashrate > 0 && !lab.reduced ? Math.max(1, Math.round(m.hashrate * 0.11)) : 0;
  // The rows are an illustration (made-up hashes at a readable pace), not real miner output.
  return `<span>Guesses this session <b>${bigNum(session)}</b></span><span>Lifetime <b>${bigNum(progress?.hashes || 0)}</b></span>`
    + (per ? `<span>Illustration · 1 row ≈ <b>${int(per)}</b> real hashes at ${formatRate(m.hashrate)}</span>` : '<span>Illustration of what the miner does</span>')
    + `<span>Mined for <b>${human(progress?.miningSeconds || 0)}</b> in total</span>`;
}
export function bigNum(n) {
  if (!(n > 0)) return '0';
  const u = [['T', 1e12], ['B', 1e9], ['M', 1e6], ['k', 1e3]];
  for (const [s, v] of u) if (n >= v) return `${(n / v).toFixed(n / v >= 100 ? 0 : 1)}${s}`;
  return String(Math.round(n));
}
