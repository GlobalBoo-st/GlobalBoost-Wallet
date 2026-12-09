// Reward feedback: a synthesized bell ring (WebAudio, no sound files) and a
// full-window success card with confetti. Respects the sound settings and
// prefers-reduced-motion (no confetti, card only).
import { esc, bsty } from './util.js';

let ctx = null;
const audio = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)());

/** Bell: inharmonic partials with exponential decay, struck `strikes` times. */
export function ring({ volume = 0.7, strikes = 3 } = {}) {
  try {
    const ac = audio();
    if (ac.state === 'suspended') ac.resume();
    const master = ac.createGain();
    master.gain.value = Math.max(0, Math.min(1, volume)) * 0.35;
    master.connect(ac.destination);
    const partials = [[1, 1], [2.0, 0.6], [2.76, 0.42], [5.4, 0.22], [8.93, 0.12]];
    const base = [880, 1046.5, 1318.5]; // A5, C6, E6: a bright chime
    for (let s = 0; s < strikes; s++) {
      const t0 = ac.currentTime + s * 0.32;
      const f0 = base[s % base.length];
      for (const [ratio, amp] of partials) {
        const o = ac.createOscillator();
        const g = ac.createGain();
        o.type = 'sine';
        o.frequency.value = f0 * ratio;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(amp, t0 + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.6 / Math.sqrt(ratio));
        o.connect(g).connect(master);
        o.start(t0);
        o.stop(t0 + 1.8);
      }
    }
  } catch { /* audio unavailable: silent */ }
}

/** Soft tick for accepted shares (optional setting). */
export function tick({ volume = 0.7 } = {}) {
  try {
    const ac = audio();
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'triangle'; o.frequency.value = 1568;
    g.gain.setValueAtTime(0.0001, ac.currentTime);
    g.gain.exponentialRampToValueAtTime(0.12 * volume, ac.currentTime + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.18);
    o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.2);
  } catch { /* silent */ }
}

function confetti(canvas) {
  // Honour both the OS setting and the app's own Settings → Display → Animations.
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('no-anim');
  if (reduced) return () => {};
  const c = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const resize = () => { canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr; c.setTransform(dpr, 0, 0, dpr, 0, 0); };
  resize();
  const colors = ['#A855F7', '#22C55E', '#38BDF8', '#F59E0B', '#F8FAFC'];
  const parts = Array.from({ length: 160 }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * 120, y: innerHeight * 0.42,
    vx: (Math.random() - 0.5) * 14, vy: -Math.random() * 13 - 4,
    r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
    w: 5 + Math.random() * 6, h: 8 + Math.random() * 8, col: colors[Math.random() * colors.length | 0],
  }));
  let raf, t0 = performance.now();
  const frame = (t) => {
    c.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vy += 0.32; p.vx *= 0.992; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      c.save(); c.translate(p.x, p.y); c.rotate(p.r); c.fillStyle = p.col;
      c.globalAlpha = Math.max(0, 1 - (t - t0) / 4200); c.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); c.restore();
    }
    if (t - t0 < 4200) raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}

let open = null;
/**
 * Show the success card. kind: 'block' | 'payout' | 'mined'.
 * amount (BSTY, optional), detail (string), sound settings.
 */
export function celebrate({ kind = 'block', amount = null, detail = '', sound = true, volume = 0.7, pool = false } = {}) {
  if (sound && volume > 0) ring({ volume });
  open?.();
  const titles = { block: pool ? 'Your pool found a block!' : 'Block found!', payout: 'Mining payout received!', mined: 'Mining reward received!' };
  const blurb = {
    block: pool ? 'A share from your miner helped your pool solve a block. Your part of the reward is paid out by the pool under its own rules.' : 'Your miner solved a block. The reward appears in your wallet as “Mined” and can be spent after 100 confirmations.',
    payout: 'Your pool sent a payout to your mining address.',
    mined: 'A new mined reward arrived in your wallet. It becomes spendable after it matures (100 confirmations).',
  };
  const el = document.createElement('div');
  el.className = 'celebrate';
  el.setAttribute('role', 'alertdialog');
  el.setAttribute('aria-label', titles[kind]);
  el.innerHTML = `<canvas></canvas><div class="card">
      <div class="medal">${kind === 'payout' ? '💰' : '🏆'}</div>
      <h2>${titles[kind]}</h2>
      ${amount != null ? `<div class="amt">+${esc(bsty(amount, { mask: false }))}</div>` : ''}
      <p>${esc(detail || blurb[kind])}</p>
      <button class="btn primary" autofocus>Awesome</button></div>`;
  document.body.appendChild(el);
  const stop = confetti(el.querySelector('canvas'));
  let auto = null, closed = false;
  const close = () => {
    if (closed) return; closed = true;
    clearTimeout(auto); stop(); el.remove(); document.removeEventListener('keydown', onKey);
    if (open === closeThis) open = null; // only forget it if it's still the one on screen
  };
  const closeThis = () => close();
  const onKey = (e) => { if (e.key === 'Escape' || e.key === 'Enter') close(); };
  el.querySelector('button').addEventListener('click', close);
  el.addEventListener('click', (e) => { if (e.target === el) close(); });
  document.addEventListener('keydown', onKey);
  el.querySelector('button').focus();
  auto = setTimeout(close, 15000);
  open = closeThis;
  return close;
}
