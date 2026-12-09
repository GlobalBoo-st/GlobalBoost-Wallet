// Animated mining stage (canvas 2D).
//
// Rendering per state:  sprite frames (assets/stage/manifest.json, optional)
//                     → procedural scene (always available)
//                     → static poster frame when animations are off,
//                       prefers-reduced-motion is set, or the page is hidden.
// State changes cross-fade over 420 ms; static mode hard-cuts.
// The rAF loop runs only while visible; 60 fps when live, 20 fps when calm.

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
    // Don't animate while scrolled out of view.
    this.onScreen = true;
    this.io = typeof IntersectionObserver === 'function' ? new IntersectionObserver(([e]) => { this.onScreen = e.isIntersecting; this.schedule(); }) : null;
    this.io?.observe(canvas);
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
    const run = this.animated && this.onScreen && document.visibilityState === 'visible' && this.canvas.isConnected;
    if (run && !this.raf) this.raf = requestAnimationFrame((ts) => this.frame(ts));
    if (!run && this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
  }
  frame(ts) {
    this.raf = 0;
    if (!this.canvas.isConnected) return;
    const calm = ['idle', 'stopped', 'paused'].includes(this.cur) && ts - this.fadeStart > FADE_MS;
    if (ts - this.lastFrame >= (calm ? 1000 / 20 : 1000 / 60) - 2) { this.lastFrame = ts; this.draw(ts); }
    this.schedule();
  }
  destroy() {
    this.ro.disconnect();
    this.io?.disconnect();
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

    const live = this.animated;
    const sc = live
      ? { t: ts / 1000, enter: (ts - this.enteredAt) / 1000, pulse: (ts - this.pulseAt) / 1000, work: (ts - this.workAt) / 1000 }
      : { t: 0.85, enter: 10, pulse: 0.32, work: 0.4 }; // deterministic poster
    const blend = live ? Math.min(1, (ts - this.fadeStart) / FADE_MS) : 1;
    const ease = 1 - Math.pow(1 - blend, 3);
    if (ease < 1) this.paintVisual(this.prev, sc, 1 - ease);
    this.paintVisual(this.cur, sc, ease);
    const dt = live ? Math.min(0.1, Math.max(0, (ts - (this._lastDraw || ts)) / 1000)) : 0;
    this._lastDraw = ts;
    if (live) this.stepParticles(dt); else this.parts = [];
    if (this._readout) { ctx.save(); ctx.globalAlpha = ease; this._readout(); ctx.restore(); this._readout = null; }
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

  // ── particles (bursts on shares / blocks), stepped once per frame ──
  burst(x, y, color, n, speed, life, gravity = 40) {
    if (!this.animated) return;
    this.parts ||= [];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = speed * (0.35 + Math.random() * 0.75);
      this.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life, age: 0, color, g: gravity, r: 1 + Math.random() * 1.8 });
    }
    if (this.parts.length > 700) this.parts.splice(0, this.parts.length - 700);
  }
  stepParticles(dt) {
    const ctx = this.ctx;
    if (!this.parts?.length) return;
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    this.parts = this.parts.filter((p) => {
      p.age += dt; if (p.age >= p.life) return false;
      p.vx *= 0.985; p.vy = p.vy * 0.985 + p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      const k = 1 - p.age / p.life;
      ctx.fillStyle = rgba(p.color, k);
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (0.6 + k), 0, 7); ctx.fill();
      ctx.strokeStyle = rgba(p.color, k * 0.5); ctx.lineWidth = p.r * 0.8;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.05, p.y - p.vy * 0.05); ctx.stroke();
      return true;
    });
    ctx.restore();
  }

  geometry() {
    const r = { l: 16, t: 34, w: this.w - 32, h: this.h - 64 };
    const R = Math.max(22, Math.min(r.w * 0.62, r.h) * 0.24);
    const cx = r.l + r.w / 2 + R * 0.55, cy = r.t + r.h / 2;
    return { r, R, cx, cy, ringR: R * 1.55, pool: { x: r.l + Math.max(28, (cx - r.l) * 0.18), y: cy } };
  }

  // Stars and hash-rain columns are generated once per size so frames stay cheap.
  scenery() {
    const key = `${this.w}x${this.h}`;
    if (this._sceneKey === key) return this._scene;
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const stars = Array.from({ length: Math.round(this.w * this.h / 2600) }, () => ({ x: rnd() * this.w, y: rnd() * this.h, z: 0.2 + rnd() * 0.8, tw: rnd() * 6.28 }));
    const cols = Array.from({ length: Math.ceil(this.w / 16) }, (_, i) => ({ x: 8 + i * 16, off: rnd() * 400, sp: 0.6 + rnd() * 0.9, chars: Array.from({ length: 24 }, () => '0123456789abcdef'[(rnd() * 16) | 0]) }));
    this._sceneKey = key; this._scene = { stars, cols };
    return this._scene;
  }

  paintBackdrop(v, sc, ac) {
    const { ctx, t, w, h } = this;
    const { cx, cy, R } = this.geometry();
    const moving = v === 'active' || v === 'accepted' || v === 'dispatch';
    const speed = moving ? 1 + Math.log10(1 + this.hashrate / 500) : 0.15;
    const { stars, cols } = this.scenery();
    // accent nebula behind the core
    const neb = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, Math.max(w, h) * 0.75);
    neb.addColorStop(0, rgba(ac, v === 'idle' || v === 'stopped' ? 0.10 : 0.22)); neb.addColorStop(0.45, rgba(ac, 0.05)); neb.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = neb; ctx.fillRect(0, 0, w, h);
    // drifting starfield (parallax by depth, faster with hashrate)
    for (const s of stars) {
      const x = ((s.x - sc.t * 14 * speed * s.z) % w + w) % w;
      const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(sc.t * 2 + s.tw));
      ctx.fillStyle = rgba(s.z > 0.75 ? t.brand : t.text, 0.12 + 0.45 * s.z * tw);
      ctx.fillRect(x, s.y, s.z * 1.6, s.z * 1.6);
      if (moving && s.z > 0.85) { ctx.fillStyle = rgba(t.brand, 0.12 * s.z); ctx.fillRect(x, s.y + 0.4, 10 * speed * s.z, 0.8); }
    }
    // hash rain while mining
    if (v === 'active' || v === 'accepted') {
      ctx.font = `10px ${t.mono}`; ctx.textAlign = 'center';
      for (const c of cols) {
        const head = (c.off + sc.t * 42 * c.sp * speed) % (h + 240) - 120;
        for (let k = 0; k < 9; k++) {
          const y = head - k * 12; if (y < 30 || y > h - 26) continue;
          const dx = c.x - cx, dy = y - cy; if (dx * dx + dy * dy < (R * 2.2) ** 2) continue;
          ctx.fillStyle = rgba(k === 0 ? t.text : ac, k === 0 ? 0.35 : 0.16 * (1 - k / 9));
          ctx.fillText(c.chars[(k + Math.floor(sc.t * 6 * c.sp)) % 24], c.x, y);
        }
      }
    }
    // perspective grid floor
    const hz = h * 0.72, vp = cx;
    ctx.save(); ctx.beginPath(); ctx.rect(0, hz, w, h - hz); ctx.clip();
    const fl = ctx.createLinearGradient(0, hz, 0, h); fl.addColorStop(0, rgba(ac, 0)); fl.addColorStop(1, rgba(ac, 0.08));
    ctx.fillStyle = fl; ctx.fillRect(0, hz, w, h - hz);
    ctx.strokeStyle = rgba(ac, 0.16); ctx.lineWidth = 1;
    for (let i = -14; i <= 14; i++) { ctx.beginPath(); ctx.moveTo(vp + i * 8, hz); ctx.lineTo(vp + i * 90, h); ctx.stroke(); }
    const ph = (sc.t * 0.6 * speed) % 1;
    for (let k = 0; k < 8; k++) {
      const z = (k + ph) / 8; const y = hz + (h - hz) * z * z;
      ctx.strokeStyle = rgba(ac, 0.05 + 0.18 * z); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    ctx.restore();
  }

  paintProcedural(v, sc) {
    const { ctx, t } = this;
    const ac = this.accent(v);
    const { R, cx, cy, ringR, pool } = this.geometry();
    const n = Math.max(4, Math.min(32, this.threads));
    const tt = sc.t;
    const moving = v === 'dispatch' || v === 'active' || v === 'accepted';
    const calm = v === 'idle' || v === 'stopped';
    const gold = '#FACC15';
    const solved = v === 'accepted' && this.blockSolved;
    const core = solved ? gold : ac;

    this.paintBackdrop(v, sc, core);

    // fiber link pool/node -> block: a gentle arc with travelling light packets
    const a = { x: pool.x + 12, y: cy }, b = { x: cx - ringR - 6, y: cy };
    const mid = { x: (a.x + b.x) / 2, y: cy - Math.min(40, (b.x - a.x) * 0.18) };
    const at = (p) => ({ x: (1 - p) ** 2 * a.x + 2 * (1 - p) * p * mid.x + p * p * b.x, y: (1 - p) ** 2 * a.y + 2 * (1 - p) * p * mid.y + p * p * b.y });
    ctx.lineWidth = 1.4; ctx.strokeStyle = rgba(ac, calm ? 0.25 : 0.5);
    ctx.setLineDash(v === 'dispatch' || v === 'error' || v === 'idle' ? [5, 4] : []);
    ctx.lineDashOffset = v === 'dispatch' && this.animated ? -tt * 14 : 0;
    if (v === 'error') {
      // severed link, sparking at the break
      const p1 = at(0.42), p2 = at(0.58);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo((a.x + p1.x) / 2, p1.y, p1.x, p1.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p2.x, p2.y); ctx.quadraticCurveTo((p2.x + b.x) / 2, p2.y, b.x, b.y); ctx.stroke();
      ctx.setLineDash([]); ctx.strokeStyle = ac; ctx.lineWidth = 1.6; const m = at(0.5);
      ctx.beginPath(); ctx.moveTo(m.x - 5, m.y - 5); ctx.lineTo(m.x + 5, m.y + 5); ctx.moveTo(m.x - 5, m.y + 5); ctx.lineTo(m.x + 5, m.y - 5); ctx.stroke();
      if (this.animated && Math.random() < 0.25) this.burst(m.x, m.y, t.danger, 2, 60, 0.4, 120);
    } else {
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(mid.x, mid.y, b.x, b.y); ctx.stroke();
    }
    ctx.setLineDash([]);
    if (moving) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      const k = v === 'dispatch' ? 4 : 3;
      for (let i = 0; i < k; i++) {
        const ph = ((tt * (v === 'dispatch' ? 0.9 : 0.55) + i / k) % 1 + 1) % 1;
        for (let tr = 0; tr < 6; tr++) {
          const q = Math.max(0, ph - tr * 0.018), p = at(q);
          ctx.fillStyle = rgba(ac, (0.9 - tr * 0.14) * Math.sin(ph * Math.PI));
          ctx.beginPath(); ctx.arc(p.x, p.y, 3 - tr * 0.35, 0, 7); ctx.fill();
        }
      }
      if (sc.work >= 0 && sc.work < 0.9) { // new work: a bright comet
        const ph = sc.work / 0.9;
        for (let tr = 0; tr < 10; tr++) {
          const p = at(Math.max(0, ph - tr * 0.025));
          ctx.fillStyle = rgba(t.brand, (1 - ph) * (1 - tr / 10)); ctx.beginPath(); ctx.arc(p.x, p.y, 6 - tr * 0.5, 0, 7); ctx.fill();
        }
      }
      ctx.restore();
    }
    // pool node
    ctx.fillStyle = t.panel; ctx.strokeStyle = rgba(ac, 0.8); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(pool.x - 12, cy - 12, 24, 24, 5); ctx.fill(); ctx.stroke();
    ctx.fillStyle = rgba(ac, 0.85);
    for (let i = 0; i < 3; i++) ctx.fillRect(pool.x - 6, cy - 6 + i * 5, 12, 2);
    ctx.font = `9px ${t.mono}`; ctx.fillStyle = t.muted; ctx.textAlign = 'center';
    ctx.fillText(this.endpoint, pool.x, cy + 27);

    // god rays when a block is solved
    if (solved) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.translate(cx, cy); ctx.rotate(tt * 0.4);
      for (let i = 0; i < 12; i++) {
        ctx.rotate(Math.PI / 6);
        const g = ctx.createLinearGradient(0, 0, 0, -R * 4.5); g.addColorStop(0, rgba(gold, 0.28)); g.addColorStop(1, rgba(gold, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(-R * 0.12, 0); ctx.lineTo(R * 0.12, 0); ctx.lineTo(R * 0.5, -R * 4.5); ctx.lineTo(-R * 0.5, -R * 4.5); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }

    // thread ring: one glowing segment per CPU thread + an equaliser spike showing its effort
    const rot = v === 'active' || v === 'accepted' ? tt * (18 + 30 * Math.log10(1 + this.hashrate / 1000)) : 0;
    const step = 360 / n, span = step * 0.68, sweep = Math.floor(tt * 9) % n;
    ctx.save(); if (!calm) ctx.globalCompositeOperation = 'lighter';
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
      else { ctx.strokeStyle = rgba(core, lvl); ctx.lineWidth = Math.max(3, R * 0.12); ctx.lineCap = 'round'; }
      ctx.stroke();
      if (v === 'active' || v === 'accepted') {
        const mid2 = s0 + span * Math.PI / 360;
        const e = 0.5 + 0.5 * Math.sin(tt * 7.3 + i * 1.9) * Math.sin(tt * 3.1 + i * 0.6);
        const len = R * (0.12 + 0.42 * e);
        const r0 = ringR + R * 0.14;
        ctx.strokeStyle = rgba(core, 0.25 + 0.5 * e); ctx.lineWidth = Math.max(2, R * 0.05);
        ctx.beginPath(); ctx.moveTo(cx + r0 * Math.cos(mid2), cy + r0 * Math.sin(mid2)); ctx.lineTo(cx + (r0 + len) * Math.cos(mid2), cy + (r0 + len) * Math.sin(mid2)); ctx.stroke();
      }
    }
    ctx.restore();
    ctx.strokeStyle = rgba(ac, 0.18); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, ringR + R * 0.1, 0, 7); ctx.stroke();

    // orbiting nonce electrons on tilted orbits, with trails
    if (v === 'active' || v === 'accepted' || v === 'dispatch') {
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      const orbits = 3, per = Math.min(6, Math.ceil(n / 3));
      const spd = 0.8 + Math.log10(1 + this.hashrate / 1000);
      for (let o = 0; o < orbits; o++) {
        const tilt = o * Math.PI / 3 + tt * 0.08, rx = R * 1.25, ry = R * 0.42;
        ctx.strokeStyle = rgba(core, 0.12); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, tilt, 0, 7); ctx.stroke();
        for (let e = 0; e < per; e++) {
          for (let tr = 0; tr < 7; tr++) {
            const ang = tt * spd * (1 + o * 0.25) + (e / per) * Math.PI * 2 - tr * 0.07;
            const x0 = rx * Math.cos(ang), y0 = ry * Math.sin(ang);
            const x = cx + x0 * Math.cos(tilt) - y0 * Math.sin(tilt), y = cy + x0 * Math.sin(tilt) + y0 * Math.cos(tilt);
            ctx.fillStyle = rgba(tr ? core : t.text, (tr ? 0.5 : 0.95) * (1 - tr / 7));
            ctx.beginPath(); ctx.arc(x, y, (tr ? 2.2 : 2.6) - tr * 0.25, 0, 7); ctx.fill();
          }
        }
      }
      ctx.restore();
    }

    // accepted shockwaves
    if (v === 'accepted') {
      for (let k = 0; k < (solved ? 5 : 3); k++) {
        const ph = sc.pulse * (solved ? 0.8 : 1.15) - k * 0.17;
        if (ph <= 0 || ph >= 1) continue;
        ctx.strokeStyle = rgba(core, (1 - ph) * 0.85); ctx.lineWidth = (solved ? 3.5 : 2) * (1 - ph) + 0.5;
        hexPath(ctx, cx, cy, R * (1 + ph * (solved ? 3.4 : 2)), 30 + ph * 40); ctx.stroke();
      }
    }

    // the block: a faceted crystal that turns while mining
    const spin = moving ? tt * (0.6 + 0.4 * Math.log10(1 + this.hashrate / 1000)) : 0;
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.6);
    const gi = calm ? 0.12 : v === 'accepted' ? 0.55 * Math.max(0.35, 1 - sc.pulse) : 0.28 + (this.animated ? 0.08 * Math.sin(tt * 2.2) : 0);
    glow.addColorStop(0, rgba(core, gi)); glow.addColorStop(1, rgba(core, 0));
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(cx, cy, R * 1.6, 0, 7); ctx.fill();
    let fill = 0.06;
    if (v === 'active') fill = 0.1 + (this.animated ? 0.05 * Math.sin(tt * 2.2) : 0);
    if (v === 'accepted') fill = 0.18 + 0.22 * Math.max(0, 1 - sc.pulse * 1.4);
    if (v === 'dispatch') fill = 0.08;
    const pop = v === 'accepted' ? 1 + 0.12 * Math.max(0, 1 - sc.pulse * 2.5) * Math.sin(sc.pulse * 20) : 1;
    const RR = R * pop;
    ctx.fillStyle = rgba(core, fill); ctx.strokeStyle = rgba(core, calm ? 0.55 : 0.95); ctx.lineWidth = 1.8;
    if (v === 'error') ctx.setLineDash([5, 4]);
    const rotDeg = 30 + spin * 57.3 * 0.25;
    hexPath(ctx, cx, cy, RR, rotDeg); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
    // inner facets: lines from centre to alternate vertices give a 3D cube look
    ctx.strokeStyle = rgba(core, calm ? 0.18 : 0.38); ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 3; i++) { const an = (rotDeg + 90 + 120 * i) * Math.PI / 180; ctx.moveTo(cx, cy); ctx.lineTo(cx + RR * Math.cos(an), cy + RR * Math.sin(an)); }
    ctx.stroke();
    ctx.strokeStyle = rgba(core, 0.3); hexPath(ctx, cx, cy, RR * 0.72, -rotDeg * 0.6); ctx.stroke();

    // bursts are spawned when a new share/block pulse starts
    if (this.animated && v === 'accepted' && this._burstFor !== this.pulseAt) {
      this._burstFor = this.pulseAt;
      if (solved) { for (let k = 0; k < 5; k++) setTimeout(() => this.burst(cx + (Math.random() - 0.5) * R * 5, cy + (Math.random() - 0.7) * R * 2.2, [gold, t.share, t.brand, t.positive, '#F472B6'][k], 70, 220, 1.6, 70), k * 220); }
      else this.burst(cx, cy, t.share, 46, 170, 1.0, 30);
    }

    // glitch slices on error
    if (v === 'error' && this.animated && Math.random() < 0.18) {
      const y = cy - R * 1.6 + Math.random() * R * 3.2, hh = 3 + Math.random() * 10;
      try { const img = ctx.getImageData(0, y * (this.canvas.width / this.w), this.canvas.width, hh * (this.canvas.width / this.w)); ctx.putImageData(img, (Math.random() - 0.5) * 24 * (this.canvas.width / this.w), y * (this.canvas.width / this.w)); } catch { /* tainted canvas: skip */ }
      ctx.fillStyle = rgba(t.danger, 0.08); ctx.fillRect(0, y, this.w, hh);
    }

    // readout: drawn after the particles so it stays readable through fireworks
    const readout = () => {
      if (solved) { ctx.fillStyle = 'rgba(6,9,14,.72)'; ctx.beginPath(); ctx.roundRect(cx - R * 0.95, cy - R * 0.42, R * 1.9, R * 0.95, 10); ctx.fill(); }
      const big = { idle: 'IDLE', dispatch: 'DISPATCH', active: formatRate(this.hashrate), accepted: solved ? 'BLOCK!' : '+1 SHARE', paused: '', stopped: 'STOPPED', error: '!' }[v];
      const small = { idle: 'ready', dispatch: 'waiting for hashrate', active: 'YESCRYPT', accepted: solved ? 'YOU FOUND A BLOCK' : formatRate(this.hashrate) }[v] || '';
      if (v === 'paused') {
        ctx.fillStyle = ac; const bw = R * 0.16, bh = R * 0.62;
        ctx.beginPath(); ctx.roundRect(cx - bw * 1.6, cy - bh / 2, bw, bh, 2); ctx.roundRect(cx + bw * 0.6, cy - bh / 2, bw, bh, 2); ctx.fill();
      } else {
        const size = Math.max(10, Math.min(40, R * (v === 'error' ? 0.75 : big.length > 8 ? 0.26 : 0.32) * pop));
        ctx.font = `700 ${size}px ${t.mono}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.shadowColor = calm ? 'transparent' : rgba(core, 0.8); ctx.shadowBlur = calm ? 0 : 12;
        ctx.fillStyle = calm ? t.muted : t.text; ctx.fillText(big, cx, cy - R * 0.12);
        ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
        if (small) {
          ctx.font = `${Math.max(8, Math.min(13, R * 0.14))}px ${t.mono}`; ctx.fillStyle = rgba(core, 0.95);
          ctx.letterSpacing = '1.2px'; ctx.fillText(small, cx, cy + R * 0.3); ctx.letterSpacing = '0px';
        }
        ctx.textBaseline = 'alphabetic';
      }
    };
    if (v === this.cur) this._readout = readout; else readout();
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
