// Animated mining stage (canvas 2D).
//
// Rendering per state:  sprite frames (assets/stage/manifest.json, optional)
//                     → procedural scene (always available)
//                     → static poster frame when animations are off,
//                       prefers-reduced-motion is set, or the page is hidden.
// State changes cross-fade over 420 ms; static mode hard-cuts.
// The rAF loop runs only while visible; 30 fps when live, 12 fps when calm.

const VISUAL = { idle: 'idle', starting: 'dispatch', dispatch: 'dispatch', mining: 'active', accepted: 'accepted', paused: 'paused', stopped: 'stopped', error: 'error' };
const LABEL = { idle: 'IDLE', dispatch: 'WORK DISPATCHED', active: 'ACTIVE MINING', accepted: 'SHARE ACCEPTED', paused: 'PAUSED', stopped: 'STOPPED', error: 'ERROR' };
const FADE_MS = 420;
const SPRITE_FPS = 24;

function tokens() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  return { console: v('--console'), panel: v('--panel'), border: v('--border'), text: v('--text'), muted: v('--muted'), brand: v('--brand'), positive: v('--positive'), share: v('--share'), warning: v('--warning'), danger: v('--danger'), mono: v('--mono') };
}
function rgba(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}
function hexPath(ctx, cx, cy, r, rot = 30) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (rot + 60 * i) * Math.PI / 180;
    const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.closePath();
}
export function formatRate(h) {
  if (!(h > 0)) return '0.00 H/s';
  const u = ['H/s', 'kH/s', 'MH/s', 'GH/s', 'TH/s']; let i = 0;
  while (h >= 1000 && i < u.length - 1) { h /= 1000; i++; }
  return `${h.toFixed(2)} ${u[i]}`;
}

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.t = tokens();
    this.cur = 'idle'; this.prev = 'idle'; this.blockSolved = false;
    this.fadeStart = -1e9; this.enteredAt = 0; this.pulseAt = -1e9; this.workAt = -1e9;
    this.hashrate = 0; this.threads = 8; this.caption = ''; this.endpoint = 'POOL';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.animEnabled = true;
    this.sprites = {}; // visual -> HTMLImageElement[] (only complete sets)
    this.raf = 0; this.lastFrame = 0;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.onVis = () => this.schedule();
    document.addEventListener('visibilitychange', this.onVis);
    this.reduced.addEventListener?.('change', this.onVis);
    this.resize();
    this.loadSprites();
  }

  get animated() { return this.animEnabled && !this.reduced.matches; }

  async loadSprites() {
    try {
      const res = await fetch('assets/stage/manifest.json', { cache: 'no-store' });
      if (!res.ok) return;
      const manifest = await res.json();
      for (const [visual, files] of Object.entries(manifest)) {
        if (!Array.isArray(files) || !files.length) continue;
        const imgs = await Promise.all(files.map((f) => new Promise((ok) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => ok(null); im.src = `assets/stage/${f}`; })));
        if (imgs.every(Boolean)) this.sprites[visual] = imgs; // partial/corrupt set -> procedural
      }
      this.draw();
    } catch { /* no manifest: procedural only */ }
  }

  resize() {
    // CSS zoom (text-size setting) enlarges the canvas on screen; render at that density.
    const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
    const dpr = (window.devicePixelRatio || 1) * zoom;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = w; this.h = h;
    this.draw();
  }

  setAnimations(on) { this.animEnabled = !!on; this.schedule(); this.draw(); }
  setState(key) {
    const v = VISUAL[key] || 'idle';
    if (v === this.cur) return;
    const now = performance.now();
    this.prev = this.cur; this.cur = v; this.enteredAt = now;
    if (v === 'accepted') this.pulseAt = now; else this.blockSolved = false;
    this.fadeStart = this.animated && document.visibilityState === 'visible' ? now : -1e9;
    this.schedule(); this.draw();
  }
  // Setters redraw only on a real change (static mode has no loop to pick them up).
  set_(key, v) { if (this[key] === v) return; this[key] = v; if (!this.raf) this.draw(); }
  setHashrate(h) { this.set_('hashrate', h || 0); }
  setThreads(n) { this.set_('threads', Math.max(1, Math.min(64, n | 0))); }
  setCaption(s) { this.set_('caption', s || ''); }
  setEndpoint(s) { this.set_('endpoint', s); }
  pulseShare(block) { this.pulseAt = performance.now(); this.blockSolved ||= !!block; if (!this.raf) this.draw(); }
  pulseWork() { this.workAt = performance.now(); }

  schedule() {
    const run = this.animated && document.visibilityState === 'visible' && this.canvas.isConnected;
    if (run && !this.raf) this.raf = requestAnimationFrame((ts) => this.frame(ts));
    if (!run && this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
  }
  frame(ts) {
    this.raf = 0;
    if (!this.canvas.isConnected) return;
    const calm = ['idle', 'stopped', 'paused'].includes(this.cur) && ts - this.fadeStart > FADE_MS;
    if (ts - this.lastFrame >= (calm ? 1000 / 12 : 1000 / 30) - 2) { this.lastFrame = ts; this.draw(ts); }
    this.schedule();
  }
  destroy() {
    this.ro.disconnect();
    document.removeEventListener('visibilitychange', this.onVis);
    this.reduced.removeEventListener?.('change', this.onVis);
    if (this.raf) cancelAnimationFrame(this.raf);
  }

  // ── drawing ─────────────────────────────────────────────
  accent(v) { const t = this.t; return { idle: t.muted, dispatch: t.brand, active: t.positive, accepted: t.share, paused: t.warning, stopped: t.muted, error: t.danger }[v]; }

  draw(ts = performance.now()) {
    const { ctx, w, h, t } = this;
    if (!w) return;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = t.console; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = rgba(t.muted, 0.07);
    for (let y = 14; y < h; y += 18) for (let x = 14; x < w; x += 18) { ctx.beginPath(); ctx.arc(x, y, 0.9, 0, 7); ctx.fill(); }

    const live = this.animated;
    const sc = live
      ? { t: ts / 1000, enter: (ts - this.enteredAt) / 1000, pulse: (ts - this.pulseAt) / 1000, work: (ts - this.workAt) / 1000 }
      : { t: 0.85, enter: 10, pulse: 0.32, work: 0.4 }; // deterministic poster
    const blend = live ? Math.min(1, (ts - this.fadeStart) / FADE_MS) : 1;
    const ease = 1 - Math.pow(1 - blend, 3);
    if (ease < 1) this.paintVisual(this.prev, sc, 1 - ease);
    this.paintVisual(this.cur, sc, ease);
    this.paintChrome(ts);
  }

  paintVisual(v, sc, alpha) {
    if (alpha <= 0.001) return;
    const ctx = this.ctx;
    ctx.save(); ctx.globalAlpha = alpha;
    const frames = this.sprites[v];
    if (frames) {
      const im = frames[this.animated ? Math.floor(sc.enter * SPRITE_FPS) % frames.length : 0];
      const aw = this.w - 32, ah = this.h - 64, k = Math.min(aw / im.width, ah / im.height);
      ctx.drawImage(im, (this.w - im.width * k) / 2, 34 + (ah - im.height * k) / 2, im.width * k, im.height * k);
    } else this.paintProcedural(v, sc);
    ctx.restore();
  }

  paintProcedural(v, sc) {
    const { ctx, t } = this;
    const ac = this.accent(v);
    const r = { l: 16, t: 34, w: this.w - 32, h: this.h - 64 };
    const R = Math.max(22, Math.min(r.w * 0.62, r.h) * 0.24);
    const cx = r.l + r.w / 2 + R * 0.55, cy = r.t + r.h / 2;
    const pool = { x: r.l + Math.max(28, (cx - r.l) * 0.18), y: cy };
    const ringR = R * 1.55;
    const n = Math.max(4, Math.min(32, this.threads));
    const tt = sc.t;
    const moving = v === 'dispatch' || v === 'active' || v === 'accepted';
    const calm = v === 'idle' || v === 'stopped';

    // link pool/node -> block
    const a = { x: pool.x + 12, y: cy }, b = { x: cx - ringR - 6, y: cy };
    ctx.lineWidth = 1.4; ctx.strokeStyle = rgba(ac, calm ? 0.25 : 0.55);
    ctx.setLineDash(v === 'dispatch' || v === 'error' || v === 'idle' ? [5, 4] : []);
    ctx.lineDashOffset = v === 'dispatch' && this.animated ? -tt * 14 : 0;
    ctx.beginPath();
    if (v === 'error') {
      const mx = (a.x + b.x) / 2;
      ctx.moveTo(a.x, a.y); ctx.lineTo(mx - 10, cy); ctx.moveTo(mx + 10, cy); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.setLineDash([]); ctx.strokeStyle = ac; ctx.lineWidth = 1.6; ctx.beginPath();
      ctx.moveTo(mx - 5, cy - 5); ctx.lineTo(mx + 5, cy + 5); ctx.moveTo(mx - 5, cy + 5); ctx.lineTo(mx + 5, cy - 5);
    } else { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
    ctx.stroke(); ctx.setLineDash([]);
    if (moving) {
      const k = v === 'dispatch' ? 3 : 2;
      for (let i = 0; i < k; i++) {
        const ph = ((tt * (v === 'dispatch' ? 0.9 : 0.5) + i / k) % 1 + 1) % 1;
        ctx.fillStyle = rgba(ac, 0.9 * Math.sin(ph * Math.PI));
        ctx.fillRect(a.x + (b.x - a.x) * ph - 3, cy - 2, 6, 4);
      }
      if (sc.work >= 0 && sc.work < 0.9) {
        const ph = sc.work / 0.9; ctx.fillStyle = rgba(t.brand, 1 - ph);
        ctx.beginPath(); ctx.arc(a.x + (b.x - a.x) * ph, cy, 4, 0, 7); ctx.fill();
      }
    }
    // pool node
    ctx.fillStyle = t.panel; ctx.strokeStyle = rgba(ac, 0.8); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(pool.x - 12, cy - 12, 24, 24, 5); ctx.fill(); ctx.stroke();
    ctx.fillStyle = rgba(ac, 0.85);
    for (let i = 0; i < 3; i++) ctx.fillRect(pool.x - 6, cy - 6 + i * 5, 12, 2);
    ctx.font = `9px ${t.mono}`; ctx.fillStyle = t.muted; ctx.textAlign = 'center';
    ctx.fillText(this.endpoint, pool.x, cy + 27);

    // thread ring
    const rot = v === 'active' || v === 'accepted' ? tt * (18 + 30 * Math.log10(1 + this.hashrate / 1000)) : 0;
    const step = 360 / n, span = step * 0.68, sweep = Math.floor(tt * 9) % n;
    for (let i = 0; i < n; i++) {
      let lvl;
      if (v === 'dispatch') lvl = Math.max(0.12, 1 - (((i - sweep) % n + n) % n) / (n * 0.4));
      else if (v === 'active') lvl = 0.55 + 0.45 * Math.sin(tt * 3.2 + i * 0.7);
      else if (v === 'accepted') lvl = 0.75 + 0.25 * Math.sin(tt * 6 + i);
      else if (v === 'idle') lvl = 0.22 + (this.animated ? 0.1 * Math.sin(tt * 1.3) : 0);
      else if (v === 'error') lvl = 0.35 + (this.animated ? 0.35 * (0.5 + 0.5 * Math.sin(tt * 4)) : 0.2);
      else lvl = 0.35;
      const s0 = (i * step + rot - span / 2 - 90) * Math.PI / 180;
      ctx.beginPath(); ctx.arc(cx, cy, ringR, s0, s0 + span * Math.PI / 180);
      if (v === 'paused' || v === 'stopped') { ctx.strokeStyle = rgba(ac, 0.45); ctx.lineWidth = 1.2; ctx.lineCap = 'butt'; }
      else { ctx.strokeStyle = rgba(ac, lvl); ctx.lineWidth = Math.max(3, R * 0.12); ctx.lineCap = 'butt'; }
      ctx.stroke();
    }
    ctx.strokeStyle = t.border; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, ringR + R * 0.16, 0, 7); ctx.stroke();

    // nonce particles
    if (v === 'active' || v === 'accepted') {
      for (let i = 0; i < 22; i++) {
        const ph = ((tt * 0.32 + i / 22) % 1 + 1) % 1;
        const ang = i * 2.399963 + tt * (0.5 + (i % 3) * 0.2);
        const rr = ringR * 1.05 - ph * (ringR - R * 0.95);
        ctx.fillStyle = rgba(ac, 0.75 * Math.sin(ph * Math.PI));
        ctx.beginPath(); ctx.arc(cx + rr * Math.cos(ang), cy + rr * Math.sin(ang), 1.6, 0, 7); ctx.fill();
      }
    }
    // accepted shockwaves
    if (v === 'accepted') {
      for (let k = 0; k < 3; k++) {
        const ph = sc.pulse * 1.15 - k * 0.17;
        if (ph <= 0 || ph >= 1) continue;
        ctx.strokeStyle = rgba(t.share, (1 - ph) * 0.85); ctx.lineWidth = 2 - ph;
        hexPath(ctx, cx, cy, R * (1 + ph * 2)); ctx.stroke();
      }
    }
    // block
    let fill = 0.06;
    if (v === 'active') fill = 0.1 + (this.animated ? 0.05 * Math.sin(tt * 2.2) : 0);
    if (v === 'accepted') fill = 0.18 + 0.22 * Math.max(0, 1 - sc.pulse * 1.4);
    if (v === 'dispatch') fill = 0.08;
    ctx.fillStyle = rgba(ac, fill); ctx.strokeStyle = rgba(ac, calm ? 0.55 : 0.95); ctx.lineWidth = 1.6;
    if (v === 'error') ctx.setLineDash([5, 4]);
    hexPath(ctx, cx, cy, R); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeStyle = rgba(ac, 0.3); ctx.lineWidth = 1; hexPath(ctx, cx, cy, R * 0.72); ctx.stroke();

    // readout
    const big = { idle: 'IDLE', dispatch: 'DISPATCH', active: formatRate(this.hashrate), accepted: this.blockSolved ? 'BLOCK!' : '+1 SHARE', paused: '', stopped: 'STOPPED', error: '!' }[v];
    const small = { idle: 'ready', dispatch: 'waiting for hashrate', active: 'YESCRYPT', accepted: formatRate(this.hashrate) }[v] || '';
    if (v === 'paused') {
      ctx.fillStyle = ac; const bw = R * 0.16, bh = R * 0.62;
      ctx.beginPath(); ctx.roundRect(cx - bw * 1.6, cy - bh / 2, bw, bh, 2); ctx.roundRect(cx + bw * 0.6, cy - bh / 2, bw, bh, 2); ctx.fill();
    } else {
      const size = Math.max(10, Math.min(40, R * (v === 'error' ? 0.75 : big.length > 8 ? 0.26 : 0.32)));
      ctx.font = `700 ${size}px ${t.mono}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = calm ? t.muted : t.text; ctx.fillText(big, cx, cy - R * 0.12);
      if (small) {
        ctx.font = `${Math.max(8, Math.min(13, R * 0.14))}px ${t.mono}`; ctx.fillStyle = rgba(ac, 0.95);
        ctx.letterSpacing = '1.2px'; ctx.fillText(small, cx, cy + R * 0.3); ctx.letterSpacing = '0px';
      }
      ctx.textBaseline = 'alphabetic';
    }
  }

  paintChrome(ts) {
    const { ctx, t } = this; const v = this.cur; const ac = this.accent(v);
    const live = v === 'active' || v === 'accepted' || v === 'dispatch';
    const dotA = live && this.animated ? 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(ts / 1000 * 5)) : 1;
    ctx.fillStyle = rgba(ac, dotA); ctx.beginPath(); ctx.arc(20, 20, 3.5, 0, 7); ctx.fill();
    ctx.font = `700 11px ${t.mono}`; ctx.textAlign = 'left'; ctx.letterSpacing = '1.4px';
    ctx.fillStyle = t.muted; ctx.fillText('STAGE /', 31, 24);
    const x2 = 31 + ctx.measureText('STAGE / ').width;
    ctx.fillStyle = ac === t.muted ? t.text : ac;
    ctx.fillText(v === 'accepted' && this.blockSolved ? 'BLOCK SOLVED' : LABEL[v], x2, 24);
    ctx.letterSpacing = '0px';
    ctx.font = `11px ${t.mono}`; ctx.fillStyle = t.muted; ctx.textAlign = 'right';
    ctx.fillText(`${this.threads} thr`, this.w - 16, 24);
    if (this.caption) {
      ctx.textAlign = 'left';
      let c = this.caption; const max = this.w - 32;
      while (ctx.measureText(c).width > max && c.length > 8) c = c.slice(0, Math.floor(c.length / 2) - 2) + '…' + c.slice(Math.ceil(c.length / 2) + 2);
      ctx.fillText(c, 16, this.h - 12);
    }
  }
}
