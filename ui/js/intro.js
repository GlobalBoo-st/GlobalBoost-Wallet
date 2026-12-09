// Startup intro: the spinning G coin rides a rocket up through a star field.
// About 4 seconds; any key, click or the Skip button ends it at once. It is
// skipped when animations are off (Settings → Display), with the OS
// "reduce motion" setting, and under automated testing (unless ?intro=1).

const COIN_FACE = `<svg viewBox="0 0 100 100" aria-hidden="true">
  <defs>
    <radialGradient id="ci-silver" cx="38%" cy="32%" r="75%"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#d9dee6"/><stop offset=".8" stop-color="#9aa3b1"/><stop offset="1" stop-color="#6c7584"/></radialGradient>
    <radialGradient id="ci-red" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#ff5a5f"/><stop offset="1" stop-color="#b3151c"/></radialGradient>
    <radialGradient id="ci-blue" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#3f7fe0"/><stop offset="1" stop-color="#143a7c"/></radialGradient>
    <linearGradient id="ci-shine" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient>
  </defs>
  <circle cx="50" cy="50" r="50" fill="url(#ci-silver)"/>
  <circle cx="50" cy="50" r="47.5" fill="none" stroke="#7d8696" stroke-width="2.4" stroke-dasharray="1.6 1.4"/>
  <circle cx="50" cy="50" r="43" fill="url(#ci-blue)"/>
  <circle cx="50" cy="50" r="36" fill="#f7f9fc"/>
  <circle cx="50" cy="50" r="30" fill="url(#ci-red)"/>
  <path d="M63.2 36.2 A19 19 0 1 0 68.8 53.4" fill="none" stroke="#fff" stroke-width="8.5" stroke-linecap="butt"/>
  <path d="M50 51.2 H70.5 V58" fill="none" stroke="#fff" stroke-width="7.5" stroke-linejoin="miter"/>
  <circle cx="50" cy="50" r="50" fill="url(#ci-shine)"/>
</svg>`;

const ROCKET = `<svg viewBox="0 0 120 240" aria-hidden="true">
  <defs>
    <linearGradient id="ri-body" x1="0" x2="1"><stop offset="0" stop-color="#9aa5b6"/><stop offset=".3" stop-color="#ffffff"/><stop offset=".62" stop-color="#e3e8ef"/><stop offset="1" stop-color="#8a95a6"/></linearGradient>
    <linearGradient id="ri-red" x1="0" x2="1"><stop offset="0" stop-color="#8f1016"/><stop offset=".35" stop-color="#ff4b52"/><stop offset="1" stop-color="#9c1219"/></linearGradient>
    <linearGradient id="ri-blue" x1="0" x2="1"><stop offset="0" stop-color="#123372"/><stop offset=".4" stop-color="#3a78db"/><stop offset="1" stop-color="#123372"/></linearGradient>
    <radialGradient id="ri-glass" cx="35%" cy="30%" r="80%"><stop offset="0" stop-color="#bfe8ff"/><stop offset=".45" stop-color="#38bdf8"/><stop offset="1" stop-color="#0b2a55"/></radialGradient>
    <clipPath id="ri-clip"><path d="M60 8 C84 30 93 62 92 96 L88 192 H32 L28 96 C27 62 36 30 60 8Z"/></clipPath>
  </defs>
  <path d="M30 148 L6 198 L8 224 L34 196Z" fill="url(#ri-red)"/>
  <path d="M90 148 L114 198 L112 224 L86 196Z" fill="url(#ri-red)"/>
  <path d="M60 8 C84 30 93 62 92 96 L88 192 H32 L28 96 C27 62 36 30 60 8Z" fill="url(#ri-body)"/>
  <g clip-path="url(#ri-clip)">
    <rect x="0" y="0" width="120" height="54" fill="url(#ri-red)"/>
    <rect x="0" y="54" width="120" height="5" fill="url(#ri-blue)"/>
    <rect x="0" y="150" width="120" height="12" fill="url(#ri-blue)"/>
    <rect x="0" y="166" width="120" height="4" fill="url(#ri-red)"/>
  </g>
  <circle cx="60" cy="104" r="19" fill="#dfe5ee" stroke="#7d8798" stroke-width="2"/>
  <circle cx="60" cy="104" r="14" fill="url(#ri-glass)"/>
  <path d="M51 98 a11 11 0 0 1 9 -6" stroke="#fff" stroke-opacity=".8" stroke-width="2.5" fill="none" stroke-linecap="round"/>
  <g fill="#7d8798"><circle cx="60" cy="81" r="1.6"/><circle cx="60" cy="127" r="1.6"/><circle cx="37" cy="104" r="1.6"/><circle cx="83" cy="104" r="1.6"/></g>
  <path d="M54 150 L60 140 L66 150 L64 214 L56 214Z" fill="url(#ri-red)"/>
  <path d="M42 192 H78 L72 210 H48Z" fill="#4a5363"/>
  <path d="M46 192 H74 L71 199 H49Z" fill="#6b7586"/>
</svg>`;

function shouldPlay() {
  const q = new URLSearchParams(location.search);
  if (q.has('intro')) return q.get('intro') !== '0';
  if (navigator.webdriver) return false;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  try { if (localStorage.getItem('gb-intro') === 'off') return false; } catch { /* no storage */ }
  return true;
}

export function playIntro() {
  if (!shouldPlay()) return Promise.resolve(false);
  const root = document.createElement('div');
  root.className = 'intro';
  root.setAttribute('role', 'img');
  root.setAttribute('aria-label', 'GlobalBoost: a spinning G coin rides a rocket into space');
  root.innerHTML = `
    <canvas class="intro-sky"></canvas>
    <div class="intro-nebula"></div>
    <div class="intro-planet" aria-hidden="true"></div>
    <div class="intro-ship">
      <div class="intro-halo"></div>
      <div class="intro-coin"><div class="coin3d">
        ${Array.from({ length: 9 }, (_, i) => `<i class="edge" style="transform:translateZ(${(i - 4) * 0.9}px)"></i>`).join('')}
        <div class="face front">${COIN_FACE}</div><div class="face back">${COIN_FACE}</div>
      </div></div>
      <div class="intro-rocket">${ROCKET}</div>
    </div>
    <canvas class="intro-fx"></canvas>
    <div class="intro-title"><b>GlobalBoost</b><span>Wallet · Miner · BSTY</span></div>
    <button class="intro-skip" type="button">Skip ›</button>`;
  document.body.appendChild(root);

  const sky = root.querySelector('.intro-sky'), fx = root.querySelector('.intro-fx');
  const sctx = sky.getContext('2d'), fctx = fx.getContext('2d');
  const ship = root.querySelector('.intro-ship'), rocket = root.querySelector('.intro-rocket');
  let W = 0, H = 0, dpr = 1;
  const size = () => {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = innerWidth; H = innerHeight;
    for (const c of [sky, fx]) { c.width = W * dpr; c.height = H * dpr; c.style.width = `${W}px`; c.style.height = `${H}px`; }
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0); fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  size();
  addEventListener('resize', size);

  // three depths of stars; nearer ones are bigger, brighter and faster
  const stars = Array.from({ length: 260 }, () => {
    const z = Math.random();
    return { x: Math.random(), y: Math.random(), z, r: 0.4 + z * 1.6, tw: Math.random() * 6.28, hue: Math.random() < 0.15 ? 200 + Math.random() * 60 : 0 };
  });
  const parts = [];
  const T_RISE = [0.25, 1.7], T_BOOST = 2.75, T_FADE = 3.55, T_END = 4.1;
  const easeOut = (x) => 1 - (1 - x) ** 3;
  let start = 0, raf = 0, done = false, lastT = 0;
  let resolveDone;
  const finished = new Promise((r) => { resolveDone = r; });

  const end = () => {
    if (done) return; done = true;
    cancelAnimationFrame(raf);
    removeEventListener('resize', size);
    removeEventListener('keydown', onKey, true);
    root.classList.add('out');
    setTimeout(() => { root.remove(); resolveDone(true); }, 380);
  };
  const onKey = (e) => { e.preventDefault(); e.stopPropagation(); end(); };
  addEventListener('keydown', onKey, true);
  root.addEventListener('pointerdown', end);

  function frame(now) {
    if (!start) start = now;
    const t = (now - start) / 1000, dt = Math.min(0.05, t - lastT); lastT = t;

    // rocket path: rise into view, hover, then boost off the top
    const rise = easeOut(Math.min(1, Math.max(0, (t - T_RISE[0]) / (T_RISE[1] - T_RISE[0]))));
    let y = (1 - rise) * (H * 0.75);
    if (t > T_BOOST) y -= ((t - T_BOOST) ** 2) * H * 2.2;
    const shake = t < T_BOOST ? Math.sin(t * 47) * 1.2 * (1 - rise * 0.6) : Math.sin(t * 80) * 2;
    const drift = Math.sin(t * 1.7) * 6;
    ship.style.transform = `translate(calc(-50% + ${(shake + drift).toFixed(1)}px), ${y.toFixed(1)}px) rotate(${(Math.sin(t * 1.3) * 1.5).toFixed(2)}deg)`;

    // star speed: drifting, climbing, then warp
    const speed = t < T_RISE[0] ? 20 : t < T_BOOST ? 20 + rise * 140 : 160 + ((t - T_BOOST) ** 2) * 5200;
    const streak = Math.min(240, Math.max(0, speed - 120) * 0.05); // dots while climbing, streaks at warp
    sctx.clearRect(0, 0, W, H);
    for (const s of stars) {
      s.y += (speed * (0.25 + s.z) * dt) / H;
      if (s.y > 1.05) { s.y -= 1.1; s.x = Math.random(); }
      const px = s.x * W, py = s.y * H;
      const a = 0.35 + s.z * 0.65 * (0.7 + 0.3 * Math.sin(t * 3 + s.tw));
      sctx.strokeStyle = sctx.fillStyle = s.hue ? `hsla(${s.hue},90%,80%,${a})` : `rgba(255,255,255,${a})`;
      const len = streak * (0.3 + s.z);
      if (len > 2) { sctx.lineWidth = s.r; sctx.beginPath(); sctx.moveTo(px, py); sctx.lineTo(px, py - len); sctx.stroke(); }
      else { sctx.beginPath(); sctx.arc(px, py, s.r, 0, 6.283); sctx.fill(); }
    }

    // exhaust from the nozzle
    const rb = rocket.getBoundingClientRect();
    const nx = rb.left + rb.width / 2, ny = rb.top + rb.height * 0.875;
    const power = t < T_RISE[0] ? 0.4 : t < T_BOOST ? 1 : 2.2;
    for (let i = 0; i < 7 * power; i++) {
      const smoke = Math.random() < 0.28;
      parts.push({ x: nx + (Math.random() - 0.5) * rb.width * 0.16, y: ny, vx: (Math.random() - 0.5) * (smoke ? 60 : 40), vy: (smoke ? 120 : 260) + Math.random() * 180 * power, life: 0, max: smoke ? 1.1 : 0.42 + Math.random() * 0.25, r: smoke ? 6 + Math.random() * 6 : 5 + Math.random() * 6 * power, smoke });
    }
    fctx.clearRect(0, 0, W, H);
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life += dt; if (p.life > p.max) { parts.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      const k = p.life / p.max;
      if (p.smoke) {
        fctx.globalCompositeOperation = 'source-over';
        fctx.fillStyle = `rgba(150,165,190,${0.16 * (1 - k)})`;
        fctx.beginPath(); fctx.arc(p.x, p.y, p.r * (1 + k * 3), 0, 6.283); fctx.fill();
      } else {
        fctx.globalCompositeOperation = 'lighter';
        const g = fctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * (1.6 - k));
        g.addColorStop(0, `rgba(255,255,220,${0.95 * (1 - k)})`);
        g.addColorStop(0.35, `rgba(255,170,40,${0.75 * (1 - k)})`);
        g.addColorStop(1, 'rgba(255,60,20,0)');
        fctx.fillStyle = g;
        fctx.beginPath(); fctx.arc(p.x, p.y, p.r * (1.6 - k), 0, 6.283); fctx.fill();
      }
    }
    // hot glow right under the nozzle
    fctx.globalCompositeOperation = 'lighter';
    const gw = rb.width * (0.32 + 0.08 * Math.sin(t * 40)) * (power > 1.5 ? 1.5 : 1);
    const core = fctx.createRadialGradient(nx, ny + 6, 0, nx, ny + 6, gw);
    core.addColorStop(0, 'rgba(255,255,230,.9)'); core.addColorStop(0.4, 'rgba(255,180,60,.45)'); core.addColorStop(1, 'rgba(255,80,20,0)');
    fctx.fillStyle = core; fctx.beginPath(); fctx.arc(nx, ny + 6, gw, 0, 6.283); fctx.fill();
    fctx.globalCompositeOperation = 'source-over';

    if (t > 1.35) root.classList.add('titled');
    if (t > T_BOOST) root.classList.add('boost');
    if (t > T_FADE) root.classList.add('fade');
    if (t > T_END) { end(); return; }
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
  return finished;
}

playIntro();
