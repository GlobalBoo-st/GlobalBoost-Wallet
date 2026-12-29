// GlobalBoost Wallet for Android: phone UI.
import qrcode from './vendor/qrcode.js';

const T = window.__TAURI__;
const backend = T?.core?.invoke ? { invoke: T.core.invoke } : await import('./mock.js').then((m) => m.default);
// Commands that sign or send: a second light joins the border spark while they run, and the
// screen's edge flashes green when one succeeds.
const SPARK_BUSY = new Set(['send', 'send_inscription', 'inscribe', 'finish_inscription', 'vault_move', 'create_wallet']);
let busyCount = 0;
function sparkFlash() { const b = document.body; b.classList.remove('flash-ok'); void b.offsetWidth; b.classList.add('flash-ok'); setTimeout(() => b.classList.remove('flash-ok'), 950); }
const invoke = (cmd, args) => {
  if (!SPARK_BUSY.has(cmd)) return backend.invoke(cmd, args);
  busyCount++; document.body.classList.add('busy');
  return backend.invoke(cmd, args).then((r) => { sparkFlash(); return r; }).finally(() => { if (--busyCount === 0) document.body.classList.remove('busy'); });
};
const openUrl = (u) => (T?.opener?.openUrl ? T.opener.openUrl(u) : (window.__opened = [...(window.__opened || []), u]));

const SAT = 1e8;
const EXPLORER = 'https://xxplorer.globalboo.st/tx/';
const AUTO_LOCK_MS = 2 * 60 * 1000;
const app = document.getElementById('app');
const tabs = document.getElementById('tabs');
const $ = (s, r = app) => r.querySelector(s);
const $$ = (s, r = app) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const code = (e) => (String(e?.message ?? e).match(/^([A-Z]+):\s*/) || [])[1] || '';
const msg = (e) => String(e?.message || e).replace(/^[A-Z]+:\s*/, '');

function bsty(sats, { sign = false } = {}) {
  const neg = sats < 0; const v = Math.abs(sats) / SAT;
  let s = v.toFixed(8).replace(/0{1,6}$/, '');
  const [i, f] = s.split('.');
  s = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? '.' + f : '');
  return (neg ? '−' : sign ? '+' : '') + s;
}
const usd = (v) => (v == null ? '' : v >= 1 ? `$${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : `$${v.toPrecision(3)}`);
const short = (s, n = 8) => (s.length > n * 2 + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);
const ago = (t) => { if (!t) return ''; const s = Date.now() / 1000 - t; return s < 90 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(t * 1000).toLocaleDateString(); };
const ICONS = {
  in: '<path d="M12 5v14M6 13l6 6 6-6"/>', out: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  wait: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2"/>', refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.5 2.5M15.2 15.2l2.5 2.5M6.3 17.7l2.5-2.5M15.2 8.8l2.5-2.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  coins: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>',
  stats: '<path d="M5 20V11M10 20V5M15 20v-7M20 20V9"/>',
  pulse: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>',
  back: '<path d="M15 5l-7 7 7 7"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', ext: '<path d="M14 5h5v5M19 5l-8 8M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', chart: '<path d="M4 19h16M7 15l4-4 3 3 5-6"/>', key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', server: '<rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/><path d="M8 7.5h.01M8 16.5h.01"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/>', trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 12h8"/>',
  person: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5c1.2-3.3 3.8-5 7-5s5.8 1.7 7 5"/>', paste: '<rect x="6" y="5" width="12" height="15" rx="2"/><path d="M9 5V4h6v1M9 11h6M9 15h4"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>', eyeoff: '<path d="M4 4l16 16M9.9 6A9.6 9.6 0 0 1 12 5.5C18 5.5 21.5 12 21.5 12a17 17 0 0 1-3 3.7M6.3 7.7A16.4 16.4 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4-.9M9.9 10a2.8 2.8 0 0 0 4 4"/>',
  vault: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M12 9v-1M12 16v-1M7 19v1.5M17 19v1.5"/>',
  hide: '<path d="M4 4l16 16M9.9 6A9.6 9.6 0 0 1 12 5.5C18 5.5 21.5 12 21.5 12a17 17 0 0 1-3 3.7M6.3 7.7A16.4 16.4 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4-.9"/>',
  select: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  copy: '<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a1 1 0 0 0-1-1H6a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h2"/>', share: '<path d="M12 4v11M7 9l5-5 5 5M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/>',
};
const icon = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
const spinOr = (busy, n) => (busy ? '<span class="spin"></span>' : icon(n));
function top(title, { back = '', tools = '', mark = false } = {}) {
  return `<header class="top">${back ? `<button class="btn icon" id="${back}" aria-label="Back">${icon('back')}</button>` : ''}${mark ? '<img class="mark" src="img/globalboost-g.svg" alt="">' : ''}<h1>${esc(title)}</h1>${tools}</header>`;
}
// Big number: whole part large, decimals smaller so the eye lands on the size of the balance.
function bigBsty(sats) { const [i, f] = bsty(sats).split('.'); return `${esc(i)}${f ? `<span class="dec">.${esc(f)}</span>` : ''}`; }
const chunks = (a) => String(a).match(/.{1,4}/g).map((g) => `<span class="g">${esc(g)}</span>`).join('<wbr>');
const sentence = (t) => { t = String(t || '').trim(); return t ? t[0].toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.') : t; };
// Payment links: "globalboost:<address>?amount=1.5" (the bsty: scheme is accepted too).
function parsePayment(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  const m = t.match(/^(?:globalboost|bsty):(?:\/\/)?([^?#]+)(?:\?([^#]*))?/i);
  let address = (m ? m[1] : t).trim(), amount = '';
  if (m) { const a = new URLSearchParams(m[2] || '').get('amount'); if (a && /^\d+(\.\d{1,8})?$/.test(a) && Number(a) > 0) amount = a; }
  if (/^GB1/.test(address)) address = address.toLowerCase(); // QR codes may carry addresses in capitals
  return { address, amount };
}
const payLink = (address, amount) => `globalboost:${address}${amount ? `?amount=${amount}` : ''}`;
const contactFor = (a) => (S.contacts || []).find((c) => c.address === a);
async function loadContacts() { try { S.contacts = await invoke('contacts'); } catch { S.contacts = S.contacts || []; } return S.contacts; }

// Camera scan through the barcode-scanner plugin. Returns the text, or null if cancelled.
async function scanQr() {
  try {
    let cam = (await invoke('plugin:barcode-scanner|check_permissions'))?.camera;
    if (cam !== 'granted') cam = (await invoke('plugin:barcode-scanner|request_permissions'))?.camera;
    if (cam !== 'granted') {
      const open = await sheet(`<h2>Camera is off for this app</h2><p class="muted">To scan QR codes, allow camera access for GlobalBoost Wallet in your phone\u2019s settings.</p>
        <div class="actions"><button class="btn" data-x>Not now</button><button class="btn primary" id="cam-set">Open settings</button></div>`,
      (box, close) => { $('[data-x]', box).addEventListener('click', () => close(false)); $('#cam-set', box).addEventListener('click', () => close(true)); });
      if (open) invoke('plugin:barcode-scanner|open_app_settings').catch(() => {});
      return null;
    }
    const r = await invoke('plugin:barcode-scanner|scan', { windowed: false, formats: ['QR_CODE'] });
    return r?.content || null;
  } catch (e) {
    if (/cancel/i.test(String(e?.message ?? e))) return null;
    toast('Couldn\u2019t scan. Try again, or paste the address.');
    return null;
  }
}
const working = (text) => `<div class="working"><span class="spin"></span><p>${esc(text)}</p></div>`;
function dayName(t) {
  if (!t) return 'Waiting for a block';
  const d = new Date(t * 1000), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}
const clock = (t) => new Date(t * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
function feeSeg(attr, current) {
  const names = { economy: 'Slow', normal: 'Normal', fast: 'Fast' };
  return `<div class="seg" role="group" aria-label="Network fee">${['economy', 'normal', 'fast'].map((f) => `<button type="button" data-${attr}="${f}" aria-pressed="${current === f}">${names[f]}<small>${S.fees ? `${S.fees[f]} sat/vB` : '&nbsp;'}</small></button>`).join('')}</div>`;
}
function doneScreen({ title, text, rows, buttons }) {
  return `<div class="done"><div class="tick">${icon('check')}</div><h1>${esc(title)}</h1><p class="muted">${text}</p></div>
    <div class="after"><dl class="kv">${rows}</dl></div>${buttons}`;
}

function qrSvg(text) { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); }

let toastTimer;
function toast(text) { const t = document.getElementById('toast'); t.textContent = text; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600); }
async function copy(text, what = 'Copied') { try { await navigator.clipboard.writeText(text); toast(what); } catch { toast('Copy failed'); } }

function sheet(html, onMount) {
  return new Promise((resolve) => {
    const scrim = document.createElement('div');
    scrim.className = 'scrim';
    scrim.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
    document.body.appendChild(scrim);
    const box = scrim.firstElementChild;
    const close = (v) => { scrim.remove(); resolve(v); };
    scrim.addEventListener('click', (e) => { if (e.target === scrim) close(null); });
    box.querySelector('input, button')?.focus();
    onMount?.(box, close);
  });
}

function askPassword(title, why) {
  return sheet(`<h2>${esc(title)}</h2><p class="muted">${esc(why)}</p>
    <div class="field"><label class="lbl" for="pw">Password</label><input id="pw" type="password" autocomplete="current-password"><div class="err" id="pw-err"></div></div>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="pw-ok">Continue</button></div>`,
  (box, close) => {
    const go = () => close($('#pw', box).value);
    $('#pw-ok', box).addEventListener('click', go);
    $('#pw', box).addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    $('[data-x]', box).addEventListener('click', () => close(null));
    $('#pw', box).focus();
  });
}

// ------------------------------------------------------------------ state

const S = { status: null, data: null, ticker: null, fees: null, tab: 'home', syncing: false, syncError: '', contacts: [], hide: false, hidden: [] };
const gal = { filter: 'all', select: false, picked: new Set() };
try { S.hide = localStorage.getItem('gb.hideBalance') === '1'; } catch { /* storage unavailable */ }
try { S.sparkOn = localStorage.getItem('gb.spark') !== '0'; S.sparkForce = localStorage.getItem('gb.sparkForce') === '1'; } catch { S.sparkOn = true; S.sparkForce = false; }
// Android reports "reduce motion" when animations are off (Remove animations, some battery savers,
// animation scale 0). The spark respects that unless the person chooses to show it anyway.
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
function applySpark() {
  document.body.classList.toggle('no-spark', !S.sparkOn);
  document.body.classList.toggle('spark-force', S.sparkOn && S.sparkForce);
}
applySpark();
// Lay the spark's rectangles along the screen edge in px and tell the CSS how long the edge is.
function layoutSpark() {
  const svg = document.getElementById('spark');
  if (!svg) return;
  const w = window.innerWidth, h = window.innerHeight, inset = 1.5, rx = Math.min(26, w / 4);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.querySelectorAll('rect').forEach((r) => {
    r.setAttribute('x', inset); r.setAttribute('y', inset); r.setAttribute('width', w - 2 * inset); r.setAttribute('height', h - 2 * inset); r.setAttribute('rx', rx);
  });
  const rw = w - 2 * inset, rh = h - 2 * inset, len = 2 * (rw + rh) - (8 - 2 * Math.PI) * rx;
  svg.style.setProperty('--u', `${(len / 100).toFixed(3)}px`);
}
layoutSpark();
window.addEventListener('resize', layoutSpark);
reduceMotion.addEventListener?.('change', () => { if (S.tab === 'settings') settings(); });

function showTabs(on) { tabs.hidden = !on; document.body.classList.toggle('no-tabs', !on); }
tabs.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) go(b.dataset.tab); });
function go(tab) {
  S.tab = tab;
  $$('[data-tab]', tabs).forEach((b) => (b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  ({ home, send, receive, inscriptions, markets, settings, contacts: contactsView })[tab]();
  window.scrollTo(0, 0);
  if (tab === 'home') refresh();
}

async function boot() {
  S.status = await invoke('status');
  if (!S.status.exists) return welcome();
  if (!S.status.unlocked) return lockScreen();
  enter();
}

function enter() {
  S.data = S.status?.cache || S.data;
  showTabs(true);
  go('home');
  loadTicker();
  loadContacts();
  invoke('hidden').then((h) => { S.hidden = h || []; }).catch(() => {});
}

async function refresh() {
  if (S.syncing) return;
  S.syncing = true; S.syncError = '';
  if (S.tab === 'home') home();
  try { S.data = await invoke('sync'); }
  catch (e) { if (code(e) === 'LOCKED') return lockScreen(); S.syncError = sentence(msg(e)); }
  finally { S.syncing = false; }
  if (S.tab === 'home') home();
  if (S.tab === 'inscriptions') inscriptions();
}

async function loadTicker() {
  try { S.ticker = await invoke('ticker'); if (S.tab === 'home' || S.tab === 'markets' || S.tab === 'stats') ({ home, markets, stats: statsPaint })[S.tab](); } catch { /* offline */ }
}

// ------------------------------------------------------------------ onboarding

// ------------------------------------------------------------------ 3D splash (like the BSTY Ordinals site hero)

// A small original pixel artwork: a mirrored 8x8 pattern in brand colours, the same every time.
function pixelArt() {
  const pal = ['#0D1E45', '#E1051D', '#7CC4FF', '#F3F6FC', '#003180'];
  let seed = 20141225, rects = '';
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) {
    const r = rnd(); if (r < 0.34) continue;
    const c = pal[1 + Math.floor(rnd() * 4)];
    rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${c}"/><rect x="${7 - x}" y="${y}" width="1" height="1" fill="${c}"/>`;
  }
  return `<svg viewBox="-1 -1 10 10" shape-rendering="crispEdges"><rect x="-1" y="-1" width="10" height="10" fill="${pal[0]}"/>${rects}</svg>`;
}
function splash(compact = false) {
  const edge = Array.from({ length: 12 }, (_, i) => `<i style="--z:${i - 5.5}"></i>`).join('');
  const coin = `<div class="sp-coin"><div class="coin"><div class="face front"><img src="img/globalboost-g.svg" alt=""></div>${edge}<div class="face back"><span>BSTY</span></div></div></div>`;
  return `<div class="splash${compact ? ' compact' : ''}" aria-hidden="true"><div class="sp-glow"></div><div class="sp-stars"></div>
    <div class="sp-stage">
      ${compact ? '' : `<div class="sp-card left"><div class="sp-media brc"><b>BSTY</b><span class="op">mint</span><small>1,000</small></div><div class="sp-cap"><b>#2,002</b><small>BRC-20</small></div></div>
      <div class="sp-card right"><div class="sp-media">${pixelArt()}</div><div class="sp-cap"><b>#1,337</b><small>image</small></div></div>`}
      ${coin}<div class="sp-floor"></div>
    </div></div>`;
}
// Tilt the scene a little with the phone (or the pointer), like looking around it.
function tiltSplash() {
  const st = $('.sp-stage'); if (!st || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const set = (x, y) => { st.style.setProperty('--tx', `${Math.max(-1, Math.min(1, x)) * 9}deg`); st.style.setProperty('--ty', `${Math.max(-1, Math.min(1, y)) * 7}deg`); };
  const onTilt = (e) => { if (!document.contains(st)) return window.removeEventListener('deviceorientation', onTilt); if (e.gamma != null) set(e.gamma / 30, (e.beta - 45) / 40); };
  const onMove = (e) => { if (!document.contains(st)) return window.removeEventListener('pointermove', onMove); set(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1); };
  window.addEventListener('deviceorientation', onTilt); window.addEventListener('pointermove', onMove);
}

function welcome() {
  showTabs(false);
  app.innerHTML = `${splash()}
    <div class="splash-copy"><h1 class="splash-title"><span class="grad">Your BSTY, in your pocket</span></h1>
    <p>Send, receive and inscribe on GlobalBoost. Your keys are made on this phone and never leave it.</p></div>
    <div class="stack"><button class="btn primary block" id="w-new">Create a wallet</button>
    <button class="btn block" id="w-restore">I already have a wallet</button>
    <p class="muted small">A new wallet gives you 12 recovery words to write down. Already have them? Restore your wallet with those words.</p></div>`;
  tiltSplash();
  $('#w-new').addEventListener('click', showWords);
  $('#w-restore').addEventListener('click', restoreView);
}

let WORDLIST = null;
async function restoreView() {
  showTabs(false);
  WORDLIST ||= (await import('./vendor/bip39-english.js')).default;
  const known = new Set(WORDLIST);
  app.innerHTML = `${top('Restore a wallet', { back: 'rs-back' })}
    <p class="lead">Type the 12 recovery words from your paper, in order. Or paste all 12 into the first box.</p>
    <ol class="wordin">${Array.from({ length: 12 }, (_, i) => `<li><label class="sr" for="rw${i}">Word ${i + 1}</label><input id="rw${i}" type="text" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="${i < 11 ? 'next' : 'done'}"></li>`).join('')}</ol>
    <div class="suggest" id="rs-sug" aria-label="Suggestions"></div>
    <div class="err" id="rs-err"></div>
    <button class="btn primary block" id="rs-go" disabled>Continue</button>
    <p class="hint">Your words are checked on this phone and saved encrypted with the password you choose next. They never leave the phone.</p>`;
  const inputs = $$('.wordin input');
  let current = 0;
  const done = () => inputs.every((x) => known.has(x.value.trim()));
  const mark = (x) => x.parentElement.classList.toggle('bad', !!x.value.trim() && !known.has(x.value.trim()));
  const suggest = () => {
    const v = inputs[current].value.trim().toLowerCase();
    const hits = v ? WORDLIST.filter((w) => w.startsWith(v)).slice(0, 4) : [];
    $('#rs-sug').innerHTML = hits.length && !(hits.length === 1 && hits[0] === v) ? hits.map((w) => `<button type="button" data-w="${w}">${w}</button>`).join('') : '';
  };
  const fill = (i, w) => { inputs[i].value = w; mark(inputs[i]); if (i < 11) inputs[i + 1].focus(); else inputs[i].blur(); $('#rs-sug').innerHTML = ''; update(); };
  const update = () => { $('#rs-go').disabled = !done(); $('#rs-err').textContent = ''; };
  inputs.forEach((x, i) => {
    x.addEventListener('focus', () => { current = i; suggest(); });
    x.addEventListener('blur', () => mark(x));
    x.addEventListener('input', () => {
      const parts = x.value.toLowerCase().split(/[\s,]+/).filter(Boolean);
      if (parts.length > 1) { // pasted several words: spread them out
        parts.slice(0, 12 - i).forEach((w, k) => { inputs[i + k].value = w; mark(inputs[i + k]); });
        inputs[Math.min(11, i + parts.length - 1)].focus(); $('#rs-sug').innerHTML = ''; update(); return;
      }
      x.value = x.value.toLowerCase().replace(/[^a-z]/g, ''); x.parentElement.classList.remove('bad'); suggest(); update();
    });
    x.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      const v = x.value.trim(), hits = WORDLIST.filter((w) => w.startsWith(v));
      if (v && !known.has(v) && hits.length === 1) return fill(i, hits[0]);
      mark(x); if (i < 11) inputs[i + 1].focus(); else if (done()) $('#rs-go').click();
    });
  });
  $('#rs-sug').addEventListener('mousedown', (ev) => ev.preventDefault()); // keep the keyboard open
  $('#rs-sug').addEventListener('click', (ev) => { const b = ev.target.closest('[data-w]'); if (b) fill(current, b.dataset.w); });
  $('#rs-back').addEventListener('click', welcome);
  $('#rs-go').addEventListener('click', async () => {
    try { await invoke('restore_words', { words: inputs.map((x) => x.value.trim()).join(' ') }); }
    catch (e) {
      $('#rs-err').textContent = code(e) === 'WORDS' && !/12 words/.test(msg(e)) ? 'These words don\u2019t make a valid recovery phrase. Check each word, and their order, against your paper.' : msg(e);
      return;
    }
    inputs.forEach((x) => { x.value = ''; });
    setPassword(true);
  });
  inputs[0].focus();
}

let newWords = null;
async function showWords() {
  try { newWords = (newWords || (await invoke('new_words'))).split(' '); } catch (e) { toast(msg(e)); return; }
  app.innerHTML = `<h1>Write these down</h1>
    <p class="lead">Copy all 12 words onto paper, in order, and keep it somewhere safe.</p>
    <div class="note warn">Anyone with these words can take your BSTY. Never type them into a website, send them to anyone, or take a screenshot.</div>
    <ol class="words">${newWords.map((w) => `<li>${esc(w)}</li>`).join('')}</ol>
    <label class="check"><input type="checkbox" id="w-ok"> I've written down all 12 words, in order</label>
    <button class="btn primary block" id="w-next" disabled>Continue</button>`;
  $('#w-ok').addEventListener('change', (e) => { $('#w-next').disabled = !e.target.checked; });
  $('#w-next').addEventListener('click', verifyWords);
}

function verifyWords() {
  const pos = []; while (pos.length < 3) { const p = Math.floor(Math.random() * 12); if (!pos.includes(p)) pos.push(p); } pos.sort((a, b) => a - b);
  app.innerHTML = `<h1>Check your paper</h1><p class="lead">Type these three words from what you wrote down.</p>
    ${pos.map((p) => `<div class="field"><label class="lbl" for="v${p}">Word ${p + 1}</label><input id="v${p}" class="mono" type="text" autocomplete="off" autocapitalize="none" spellcheck="false"><div class="err"></div></div>`).join('')}
    <div class="row"><button class="btn" id="v-back">See words</button><button class="btn primary grow" id="v-ok">Check</button></div>`;
  $(`#v${pos[0]}`).focus();
  $('#v-back').addEventListener('click', showWords);
  $('#v-ok').addEventListener('click', () => {
    let ok = true;
    for (const p of pos) { const f = $(`#v${p}`); const good = f.value.trim().toLowerCase() === newWords[p]; f.closest('.field').classList.toggle('invalid', !good); $('.err', f.closest('.field')).textContent = good ? '' : 'Doesn\u2019t match'; ok = ok && good; }
    if (ok) setPassword();
  });
}

function setPassword(restoring = false) {
  app.innerHTML = `<h1>Choose a password</h1><p class="lead">You'll use it to open the wallet on this phone. If you forget it, your 12 words still bring your BSTY back.</p>
    <div class="field"><label class="lbl" for="p1">Password (at least 8 characters)</label><input id="p1" type="password" autocomplete="new-password"></div>
    <div class="field"><label class="lbl" for="p2">Type it again</label><input id="p2" type="password" autocomplete="new-password"><div class="err" id="p-err"></div></div>
    <button class="btn primary block" id="p-ok">${restoring ? 'Restore wallet' : 'Create wallet'}</button>`;
  $('#p1').focus();
  $('#p-ok').addEventListener('click', async (ev) => {
    const a = $('#p1').value, b = $('#p2').value, err = $('#p-err');
    if (a.length < 8) { err.textContent = 'Use at least 8 characters.'; return; }
    if (a !== b) { err.textContent = 'The passwords don\u2019t match.'; return; }
    const btn = ev.currentTarget;
    btn.disabled = true; btn.innerHTML = `<span class="spin"></span> ${restoring ? 'Restoring…' : 'Creating…'}`;
    try { await invoke('create_wallet', { password: a }); newWords = null; S.status = await invoke('status'); toast(restoring ? 'Wallet restored. Looking for your BSTY…' : 'Wallet created'); enter(); }
    catch (e) { err.textContent = msg(e); btn.disabled = false; btn.textContent = restoring ? 'Restore wallet' : 'Create wallet'; }
  });
}

function lockScreen() {
  showTabs(false);
  app.innerHTML = `${splash(true)}<div class="splash-copy"><h1 class="splash-title"><span class="grad">Welcome back</span></h1><p>Enter your password to open your wallet.</p></div>
    <div class="field"><label class="lbl" for="u-pw">Password</label><input id="u-pw" type="password" autocomplete="current-password"><div class="err" id="u-err"></div></div>
    <button class="btn primary block" id="u-go">Unlock</button>`;
  const go = async () => {
    const b = $('#u-go'); b.disabled = true; b.innerHTML = '<span class="spin"></span> Unlocking…';
    try { await invoke('unlock', { password: $('#u-pw').value }); S.status = await invoke('status'); enter(); }
    catch (e) { $('#u-err').textContent = msg(e); b.disabled = false; b.textContent = 'Unlock'; $('#u-pw').select(); }
  };
  tiltSplash();
  $('#u-go').addEventListener('click', go);
  $('#u-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  $('#u-pw').focus();
}

// ------------------------------------------------------------------ home

function home() {
  const d = S.data, b = d?.balance;
  const px = S.ticker?.lastUsd;
  const hist = d?.history || [];
  const groups = [];
  for (const t of hist.slice(0, 60)) { const k = dayName(t.confirmations ? t.time : 0); (groups.at(-1)?.k === k ? groups.at(-1) : groups[groups.push({ k, items: [] }) - 1]).items.push(t); }
  app.innerHTML = `${top('Wallet', { mark: true, tools: `<button class="btn icon" id="h-ref" aria-label="Refresh">${spinOr(S.syncing, 'refresh')}</button>` })}
    ${S.syncError ? `<div class="note err">Couldn\u2019t refresh. ${esc(S.syncError)}</div>` : ''}
    <section class="balance" aria-label="Balance">
      <button class="reveal" id="h-hide" aria-pressed="${S.hide}" aria-label="${S.hide ? 'Show balance' : 'Hide balance'}">
        <span class="label">Available to send ${icon(S.hide ? 'eyeoff' : 'eye')}</span>
        <span class="amount">${!b ? '<span class="skel"></span>' : S.hide ? '<span class="masked">••••••</span>' : bigBsty(b.spendable)}<span class="unit">BSTY</span></span>
        <span class="fiat">${S.hide ? 'Tap to show' : b && px ? `About ${usd((b.spendable / SAT) * px)}` : px ? '' : '&nbsp;'}</span>
      </button>
      <div class="extra">${b?.pending ? `<span class="wait">${S.hide ? 'Some BSTY' : `${esc(bsty(b.pending))} BSTY`} confirming</span>` : ''}${b?.inAssets && !S.hide ? `<span>${esc(bsty(b.inAssets))} BSTY held by inscriptions</span>` : ''}</div>
      <div class="quick"><button class="btn primary" data-go="send">${icon('out')}Send</button><button class="btn light" data-go="receive">${icon('in')}Receive</button></div>
    </section>
    ${b?.strayAssets ? strayNote(b.strayAssets) : ''}
    ${b?.held ? `<div class="note">${S.hide ? 'Some BSTY' : `<b>${esc(bsty(b.held))} BSTY</b>`} is set aside and won\u2019t be used to pay. <button class="btn small" id="h-coins">Coins</button></div>` : ''}
    ${b?.inVault ? `<div class="note vaultnote">${S.hide ? 'Some BSTY' : `<b>${esc(bsty(b.inVault))} BSTY</b>`} is in your inscription vault, where you can’t spend it. <button class="btn small" data-vault="sweep">Move to wallet</button></div>` : ''}
    ${hist.length ? groups.map((g) => `<h3 class="day">${esc(g.k)}</h3><div class="group">${g.items.map(txRow).join('')}</div>`).join('')
      : `<div class="empty">${d ? '<b>No activity yet</b>Tap Receive to get your address, then send some BSTY to it.' : S.syncing ? '<b>Loading your wallet</b>This takes a few seconds the first time.' : '<b>Couldn\u2019t load</b>Tap refresh to try again.'}</div>`}
    ${d?.historyFrom ? `<p class="foot">Activity is listed from block ${Number(d.historyFrom).toLocaleString()} on. Your balance always counts everything.</p>` : ''}
    ${px ? `<p class="foot">1 BSTY is about ${usd(px)}.</p>` : ''}`;
  $('#h-ref').addEventListener('click', refresh);
  $$('[data-vault]').forEach((x) => x.addEventListener('click', () => vaultAction(x.dataset.vault)));
  $('#h-coins')?.addEventListener('click', () => { window.scrollTo(0, 0); coinsView(); });
  $('#h-hide').addEventListener('click', () => { S.hide = !S.hide; try { localStorage.setItem('gb.hideBalance', S.hide ? '1' : '0'); } catch { /* ignore */ } home(); });
  $$('[data-go]').forEach((x) => x.addEventListener('click', () => go(x.dataset.go)));
  $$('[data-tx]').forEach((x) => x.addEventListener('click', () => txSheet(hist.find((t) => t.txid === x.dataset.tx))));
}

function txRow(t) {
  const inn = t.delta >= 0, wait = !t.confirmations;
  const status = wait ? 'Waiting for a block' : t.confirmations < 3 ? `${t.confirmations} confirmation${t.confirmations > 1 ? 's' : ''}` : t.time ? clock(t.time) : '';
  return `<button class="link" data-tx="${esc(t.txid)}"><div class="tx"><div class="ico ${wait ? 'wait' : inn ? 'in' : 'out'}">${icon(wait ? 'wait' : inn ? 'in' : 'out')}</div>
    <div class="mid"><b>${inn ? 'Received' : 'Sent'}</b><span>${esc(status)}</span></div>
    <div class="amt ${inn ? 'in' : ''}">${S.hide ? (inn ? '+•••' : '−•••') : esc(bsty(t.delta, { sign: true }))}</div></div></button>`;
}

function txSheet(t) {
  if (!t) return;
  sheet(`<h2>${t.delta >= 0 ? 'Received' : 'Sent'}</h2>
    <dl class="kv"><dt>Amount</dt><dd class="tot">${esc(bsty(t.delta, { sign: true }))} BSTY</dd>
      <dt>Status</dt><dd>${t.confirmations ? `${t.confirmations.toLocaleString()} confirmation${t.confirmations === 1 ? '' : 's'}` : 'Waiting for a block'}</dd>
      ${t.time ? `<dt>When</dt><dd>${esc(new Date(t.time * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))}</dd>` : ''}
      ${t.height ? `<dt>Block</dt><dd>${Number(t.height).toLocaleString()}</dd>` : ''}
      <dt>Transaction</dt><dd class="mono small">${esc(short(t.txid, 10))}</dd></dl>
    <div class="actions"><button class="btn" id="t-copy">${icon('copy')}Copy ID</button><button class="btn" id="t-open">${icon('ext')}Explorer</button></div>`,
  (box, close) => {
    $('#t-copy', box).addEventListener('click', () => copy(t.txid, 'Transaction ID copied'));
    $('#t-open', box).addEventListener('click', () => { openUrl(EXPLORER + t.txid); close(); });
  });
}

// ------------------------------------------------------------------ receive

const recv = { address: '', amount: '', kind: 'bsty', vault: '' };
function drawReceive() {
  if (S.tab !== 'receive') return;
  if (recv.kind === 'vault') {
    const v = recv.vault; if (!v) return;
    $('#r-qr').innerHTML = qrSvg(v) + '<img src="img/globalboost-g.svg" alt="">';
    $('#r-addr').innerHTML = chunks(v); $('#r-addr').setAttribute('aria-label', v);
    $('#r-req-line').innerHTML = '';
    return;
  }
  const a = recv.address; if (!a) return;
  const link = payLink(a, recv.amount);
  $('#r-qr').innerHTML = qrSvg(recv.amount ? link : a) + '<img src="img/globalboost-g.svg" alt="">';
  // Groups of four, alternating tone, so the address is easy to compare by eye.
  $('#r-addr').innerHTML = chunks(a);
  $('#r-addr').setAttribute('aria-label', a);
  $('#r-req-line').innerHTML = recv.amount
    ? `<div class="reqline"><span>Asking for <b>${esc(bsty(Math.round(Number(recv.amount) * SAT)))} BSTY</b>${S.ticker?.lastUsd ? `, about ${usd(Number(recv.amount) * S.ticker.lastUsd)}` : ''}</span><button class="btn small" id="r-clear">Clear</button></div>` : '';
  $('#r-clear')?.addEventListener('click', () => { recv.amount = ''; drawReceive(); });
  $('#r-req').textContent = recv.amount ? 'Change amount' : 'Ask for an amount';
}
async function receive(fresh = false) {
  const vaultMode = recv.kind === 'vault';
  app.innerHTML = `${top('Receive')}
    <div class="seg thin rkind" role="group" aria-label="What are you receiving?"><button type="button" data-rk="bsty" aria-pressed="${!vaultMode}">BSTY</button><button type="button" data-rk="vault" aria-pressed="${vaultMode}">${icon('vault')}Inscriptions</button></div>
    <div class="qr" id="r-qr"><span class="spin"></span></div>
    <div class="addr" id="r-addr" aria-live="polite"></div>
    <p class="addr-help">${vaultMode ? 'Your vault address, for inscriptions, BRC-20 and runes.' : 'Whoever pays you should see these same characters.'}</p>
    <div id="r-req-line"></div>
    <div class="row"><button class="btn primary grow" id="r-copy" disabled>${icon('copy')}${vaultMode ? 'Copy vault address' : 'Copy address'}</button><button class="btn icon outline" id="r-share" aria-label="Share" disabled>${icon('share')}</button></div>
    ${vaultMode ? `<p class="foot">Inscriptions sent here stay in your vault, apart from your BSTY, so a payment or a fee can never spend them. This address doesn\u2019t change. For BSTY payments, use the BSTY address.</p>`
      : `<div class="row" style="margin-top:6px"><button class="btn ghost grow" id="r-req">Ask for an amount</button><button class="btn ghost grow" id="r-new">New address</button></div>
    <p class="foot">Only send BSTY (GlobalBoost) to this address. To receive inscriptions, switch to Inscriptions above.</p>`}`;
  $$('[data-rk]').forEach((b) => b.addEventListener('click', () => { if (recv.kind !== b.dataset.rk) { recv.kind = b.dataset.rk; receive(); } }));
  const current = () => (recv.kind === 'vault' ? recv.vault : recv.address);
  if (vaultMode) {
    try { recv.vault = await invoke('vault_address'); }
    catch (e) { if (code(e) === 'LOCKED') return lockScreen(); $('#r-addr').textContent = msg(e); return; }
    if (S.tab !== 'receive' || recv.kind !== 'vault') return;
    drawReceive();
  } else {
    $('#r-new').addEventListener('click', () => { recv.amount = ''; receive(true); });
    $('#r-req').addEventListener('click', () => sheet(`<h2>Ask for an amount</h2><p class="muted">The QR code will include the amount, so the person paying doesn\u2019t have to type it.</p>
      <div class="field"><label class="lbl" for="rq-amt">Amount</label><div class="amountbox"><input id="rq-amt" type="text" inputmode="decimal" placeholder="0" autocomplete="off" value="${esc(recv.amount)}"><span class="unit">BSTY</span></div><div class="err" id="rq-err"></div></div>
      <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="rq-ok">Show code</button></div>`,
    (box, close) => {
      const inp = $('#rq-amt', box); setTimeout(() => inp.focus(), 50);
      $('[data-x]', box).addEventListener('click', () => close());
      $('#rq-ok', box).addEventListener('click', () => {
        const v = inp.value.trim().replace(/,/g, '');
        if (!/^\d+(\.\d{1,8})?$/.test(v) || Number(v) <= 0) { $('#rq-err', box).textContent = 'Enter an amount like 25 or 0.5 (up to 8 decimals).'; return; }
        recv.amount = String(Number(v)); close(); drawReceive();
      });
    }));
    try {
      const a = await invoke('receive_address', { fresh });
      if (S.tab !== 'receive' || recv.kind !== 'bsty') return;
      if (a !== recv.address) recv.amount = '';
      recv.address = a;
      drawReceive();
    } catch (e) { if (code(e) === 'LOCKED') return lockScreen(); $('#r-addr').textContent = msg(e); return; }
  }
  $('#r-copy').disabled = false; $('#r-share').disabled = !navigator.share;
  $('#r-copy').addEventListener('click', () => copy(current(), recv.kind === 'vault' ? 'Vault address copied' : 'Address copied'));
  $('#r-share').addEventListener('click', () => navigator.share?.({ text: recv.kind === 'bsty' && recv.amount ? payLink(recv.address, recv.amount) : current() }).catch(() => {}));
}

// ------------------------------------------------------------------ send

const sendForm = { to: '', amount: '', fee: 'normal' };
async function send() {
  const b = S.data?.balance, px = S.ticker?.lastUsd;
  app.innerHTML = `${top('Send')}
    <div class="field"><label class="lbl" for="s-amt">Amount</label>
      <div class="amountbox"><input id="s-amt" type="text" inputmode="decimal" placeholder="0" autocomplete="off" value="${esc(sendForm.amount)}" aria-describedby="s-avail s-fiat"><span class="unit">BSTY</span></div>
      <div class="amountmeta"><span><span id="s-avail">${b ? `${esc(bsty(b.spendable))} BSTY available` : '&nbsp;'}</span><br><span id="s-fiat" class="hint" style="margin:0"></span></span><button class="btn small" id="s-max">Send all</button></div>
      <div class="err" id="s-amt-err"></div></div>
    <div class="field"><label class="lbl" for="s-to">To</label><input id="s-to" class="mono" type="text" placeholder="gb1… address" autocomplete="off" autocapitalize="none" spellcheck="false" value="${esc(sendForm.to)}">
      <div class="wholine" id="s-who">${contactFor(sendForm.to) ? `${icon('person')}${esc(contactFor(sendForm.to).name)}` : ''}</div>
      <div class="tools"><button class="btn small" id="s-paste">${icon('paste')}Paste</button><button class="btn small" id="s-scan">${icon('scan')}Scan</button><button class="btn small" id="s-pick">${icon('person')}Contacts</button></div>
      <div class="err" id="s-to-err"></div></div>
    <label class="lbl">Network fee</label>
    ${feeSeg('fee', sendForm.fee)}
    <p class="hint">Slow can take hours when blocks are full. Fast aims for the next block or two.</p>
    <button class="btn primary block" id="s-review" style="margin-top:18px">Review</button>`;
  const to = $('#s-to'), amt = $('#s-amt');
  const fiat = () => { const v = parseFloat(amt.value.replace(/,/g, '')); $('#s-fiat').textContent = amt.value === 'max' ? 'Everything, minus the network fee' : px && v > 0 ? `About ${usd(v * px)}` : ''; };
  const who = () => { const c = contactFor(sendForm.to); $('#s-who').innerHTML = c ? `${icon('person')}${esc(c.name)}` : ''; };
  // A pasted or scanned payment link fills in the amount too.
  const apply = (text) => {
    const p = parsePayment(text); if (!p) return;
    sendForm.to = p.address; to.value = p.address;
    if (p.amount) { sendForm.amount = p.amount; amt.value = p.amount; fiat(); toast(`Amount filled in: ${p.amount} BSTY`); }
    $('#s-to-err').textContent = ''; to.closest('.field').classList.remove('invalid'); who();
  };
  to.addEventListener('input', () => {
    if (/^(globalboost|bsty):/i.test(to.value.trim())) return apply(to.value);
    sendForm.to = to.value.trim(); $('#s-to-err').textContent = ''; to.closest('.field').classList.remove('invalid'); who();
  });
  $('#s-scan').addEventListener('click', async () => { const t = await scanQr(); if (t) apply(t); });
  $('#s-pick').addEventListener('click', () => pickContact((c) => apply(c.address)));
  amt.addEventListener('input', () => { sendForm.amount = amt.value.trim(); $('#s-amt-err').textContent = ''; fiat(); });
  fiat();
  $('#s-paste').addEventListener('click', async () => { try { const t = (await navigator.clipboard.readText()).trim(); if (!t) throw 0; apply(t); } catch { toast('Nothing to paste'); } });
  $('#s-max').addEventListener('click', () => { amt.value = 'max'; sendForm.amount = 'max'; fiat(); $('#s-amt-err').textContent = ''; });
  $$('[data-fee]').forEach((x) => x.addEventListener('click', () => { sendForm.fee = x.dataset.fee; $$('[data-fee]').forEach((y) => y.setAttribute('aria-pressed', String(y === x))); }));
  $('#s-review').addEventListener('click', review);
  if (!S.fees) { try { S.fees = await invoke('fees'); if (S.tab === 'send') send(); } catch { /* keep defaults */ } }
}

async function review() {
  const btn = $('#s-review');
  if (!sendForm.to) { $('#s-to-err').textContent = 'Enter the address to send to.'; return; }
  try { await invoke('check_address', { address: sendForm.to }); } catch (e) { $('#s-to-err').textContent = msg(e); $('#s-to').closest('.field').classList.add('invalid'); return; }
  if (!sendForm.amount) { $('#s-amt-err').textContent = 'Enter an amount, or tap Send all.'; return; }
  const feeRate = S.fees?.[sendForm.fee] || { economy: 1, normal: 2, fast: 3 }[sendForm.fee];
  btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
  let p;
  try { p = await invoke('preview_send', { request: { to: sendForm.to, amount: sendForm.amount, feeRate } }); }
  catch (e) { (code(e) === 'ADDRESS' ? $('#s-to-err') : $('#s-amt-err')).textContent = msg(e); btn.disabled = false; btn.textContent = 'Review'; return; }
  btn.disabled = false; btn.textContent = 'Review';
  const px = S.ticker?.lastUsd;
  const named = contactFor(p.to);
  const ok = await sheet(`<h2>Send ${esc(bsty(p.amount))} BSTY${named ? ` to ${esc(named.name)}` : ''}?</h2>
    <dl class="kv"><dt>To</dt><dd class="chunks">${named ? `<b class="cname">${esc(named.name)}</b><br>` : ''}${chunks(p.to)}</dd>
      <dt>Amount</dt><dd>${esc(bsty(p.amount))} BSTY</dd>
      <dt>Network fee</dt><dd>${esc(bsty(p.fee))} BSTY</dd>
      <div class="sep"></div>
      <dt>Total</dt><dd class="tot">${esc(bsty(p.total))} BSTY${px ? `<br><span class="muted">about ${usd((p.total / SAT) * px)}</span>` : ''}</dd></dl>
    <div class="note warn">Check the address. A payment can\u2019t be reversed.</div>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="c-send">Send</button></div>`,
  (box, close) => { $('[data-x]', box).addEventListener('click', () => close(false)); $('#c-send', box).addEventListener('click', () => close(true)); });
  if (!ok) return;
  showTabs(false); app.innerHTML = working('Signing and sending…');
  try {
    const r = await invoke('send', { request: { to: sendForm.to, amount: sendForm.amount, feeRate } });
    const paid = sendForm.to;
    sendForm.to = ''; sendForm.amount = '';
    showTabs(true);
    app.innerHTML = doneScreen({ title: 'Sent', text: `${esc(bsty(r.amount))} BSTY is on its way${named ? ` to ${esc(named.name)}` : ''}. It confirms with the next block, usually in about 10 minutes.`,
      rows: `<dt>Network fee</dt><dd>${esc(bsty(r.fee))} BSTY</dd><dt>Transaction</dt><dd class="mono small">${esc(short(r.txid, 10))}</dd>`,
      buttons: `${named ? '' : `<button class="btn block" id="d-save" style="margin-bottom:10px">${icon('person')}Save as a contact</button>`}
        <div class="row"><button class="btn grow" id="d-open">${icon('ext')}Explorer</button><button class="btn primary grow" id="d-home">Done</button></div>` });
    $('#d-save')?.addEventListener('click', () => editContact({ address: paid }, () => { const b = $('#d-save'); if (b) { b.disabled = true; b.innerHTML = `${icon('check')}Saved`; } }));
    $('#d-open').addEventListener('click', () => openUrl(EXPLORER + r.txid));
    $('#d-home').addEventListener('click', () => go('home'));
    refresh();
  } catch (e) {
    if (code(e) === 'LOCKED') return lockScreen();
    showTabs(true); send(); setTimeout(() => { const el = $('#s-amt-err'); if (el) el.textContent = msg(e); }, 0);
  }
}

// ------------------------------------------------------------------ inscriptions

const SITE = 'https://ordinals.globalboo.st';
const insDetails = new Map(), insThumbs = new Map(), insSending = new Map();
const num = (n) => (n == null ? '' : `#${Number(n).toLocaleString()}`);
function thumbHtml(t, alt) {
  if (!t) return '<div class="ph" aria-hidden="true"></div>';
  if (t.kind === 'image') return `<img src="${esc(t.src)}" alt="${esc(alt)}" decoding="async">`;
  if (t.kind === 'text') return `<pre class="ttext">${esc(t.text)}</pre>`;
  if (t.kind === 'hidden') return '<div class="ttype">Hidden</div>';
  if (t.kind === 'error') return '<div class="ttype">No preview</div>';
  return `<div class="ttype">${esc((String(t.type || '').split(';')[0].split('/').pop() || 'file').toUpperCase().slice(0, 10))}</div>`;
}
function pixelate(root) {
  root.querySelectorAll('img:not([data-px])').forEach((img) => {
    img.dataset.px = '1';
    const set = () => { if (img.naturalWidth && img.naturalWidth <= 128) img.classList.add('pix'); };
    if (img.complete) set(); else img.addEventListener('load', set, { once: true });
  });
}

// What kind of inscription this is, for the gallery filters.
function kindOf(i) {
  const ct = String(insDetails.get(i.id)?.contentType || '').toLowerCase(), t = insThumbs.get(i.id);
  if (!ct) return 'unknown';
  if (ct.startsWith('image/')) return 'image';
  if (ct.startsWith('text/') || ct.includes('json')) return t?.kind === 'text' && /"p"\s*:\s*"brc-20"/i.test(t.text || '') ? 'brc20' : 'text';
  return 'other';
}
const FILTERS = [['all', 'All'], ['image', 'Images'], ['text', 'Text'], ['brc20', 'BRC-20'], ['other', 'Other'], ['hidden', 'Hidden']];

let insObserver = null;
function inscriptions() {
  const all = (S.data?.inscriptions || []).slice().sort((a, b) => (insDetails.get(b.id)?.number ?? 0) - (insDetails.get(a.id)?.number ?? 0));
  for (const id of [...insSending.keys()]) if (!all.some((i) => i.id === id)) insSending.delete(id);
  for (const id of [...gal.picked]) if (!all.some((i) => i.id === id)) gal.picked.delete(id);
  const hidden = new Set(S.hidden || []);
  const shown = all.filter((i) => !hidden.has(i.id));
  const counts = { all: shown.length, hidden: all.length - shown.length };
  for (const i of shown) { const k = kindOf(i); counts[k] = (counts[k] || 0) + 1; }
  if (gal.filter !== 'all' && !counts[gal.filter]) gal.filter = 'all';
  const list = gal.filter === 'all' ? shown : gal.filter === 'hidden' ? all.filter((i) => hidden.has(i.id)) : shown.filter((i) => kindOf(i) === gal.filter);
  const inVault = all.filter((i) => i.vault).length;
  const pr = S.status?.pendingReveal, stray = S.data?.balance?.strayAssets || 0;
  const tools = gal.select
    ? `<button class="btn small" id="i-done">Cancel</button>`
    : `<button class="btn icon" id="i-ref" aria-label="Refresh">${spinOr(S.syncing, 'refresh')}</button><button class="btn small primary" id="i-new" aria-label="Inscribe">${icon('plus')}<span class="lbl-wide">Inscribe</span></button>`;
  app.innerHTML = `${top(gal.select ? (gal.picked.size ? `${gal.picked.size} selected` : 'Select') : 'Inscriptions', { tools })}
    ${S.syncError ? `<div class="note err">Couldn\u2019t refresh. ${esc(S.syncError)}</div>` : ''}
    ${pr ? `<div class="note warn"><b>One inscription isn\u2019t finished.</b> Its first transaction went out but the second didn\u2019t (${esc(pr.error)}). Your BSTY is safe.<br><button class="btn small primary" id="i-finish">Finish inscribing</button></div>` : ''}
    ${stray && !gal.select ? strayNote(stray) : ''}
    ${all.length ? `<div class="countrow"><p class="count">${icon('vault')}${inVault === all.length ? (all.length === 1 ? 'One inscription, in your vault' : `${all.length} inscriptions, all in your vault`) : `${all.length} inscription${all.length === 1 ? '' : 's'}, ${inVault} in your vault`}</p>${gal.select ? '' : `<button class="btn small" id="i-sel">${icon('select')}Select</button>`}</div>
      <div class="chips filters" role="group" aria-label="Show">${FILTERS.filter(([k]) => k === 'all' || counts[k]).map(([k, label]) => `<button type="button" data-f="${k}" aria-pressed="${gal.filter === k}">${label} <span>${counts[k] || 0}</span></button>`).join('')}</div>
      ${list.length ? `<div class="igrid${gal.select ? ' selecting' : ''}">${list.map(insCard).join('')}</div>` : '<div class="empty">Nothing here yet.</div>'}
      ${gal.filter === 'hidden' ? '<p class="foot">Hidden inscriptions are still yours and still in your wallet. Hiding only keeps them out of the gallery.</p>' : ''}`
      : `<div class="empty">${S.data ? '<b>No inscriptions yet</b>To receive one, open Receive and switch to Inscriptions: that\u2019s your vault address. Or tap Inscribe to make your own.' : '<span class="spin"></span>'}</div>`}
    ${gal.select ? `<div class="selbar"><button class="btn" id="i-hide" ${gal.picked.size ? '' : 'disabled'}>${icon('hide')}${gal.filter === 'hidden' ? 'Show' : 'Hide'}</button><button class="btn primary grow" id="i-send" ${gal.picked.size ? '' : 'disabled'}>Transfer ${gal.picked.size || ''}</button></div>` : ''}`;
  $('#i-ref')?.addEventListener('click', refresh);
  $('#i-new')?.addEventListener('click', () => { S.tab = 'inscribe'; inscribeView(); window.scrollTo(0, 0); });
  $('#i-sel')?.addEventListener('click', () => { gal.select = true; gal.picked.clear(); inscriptions(); });
  $('#i-done')?.addEventListener('click', () => { gal.select = false; gal.picked.clear(); inscriptions(); });
  $('#i-finish')?.addEventListener('click', finishInscription);
  $$('[data-vault]').forEach((x) => x.addEventListener('click', () => vaultAction(x.dataset.vault)));
  $$('[data-f]').forEach((b) => b.addEventListener('click', () => {
    gal.filter = b.dataset.f;
    if (gal.filter === 'brc20' || gal.filter === 'text') shown.forEach((i) => { if (kindOf(i) === 'text') wantThumb(i.id); });
    inscriptions();
  }));
  $('#i-send')?.addEventListener('click', () => transfer([...gal.picked]));
  $('#i-hide')?.addEventListener('click', async () => {
    const hide = gal.filter !== 'hidden', n = gal.picked.size;
    for (const id of gal.picked) S.hidden = await invoke('set_hidden', { id, hide });
    gal.select = false; gal.picked.clear(); toast(hide ? `Hid ${n === 1 ? 'one inscription' : `${n} inscriptions`}` : `Showing ${n === 1 ? 'one inscription' : `${n} inscriptions`} again`); inscriptions();
  });
  $$('[data-ins]').forEach((c) => c.addEventListener('click', () => cardTap(c.dataset.ins)));
  pixelate(app);
  insObserver?.disconnect();
  insObserver = new IntersectionObserver((es) => es.forEach((en) => { if (en.isIntersecting) { insObserver.unobserve(en.target); wantThumb(en.target.dataset.ins); } }), { rootMargin: '300px' });
  $$('[data-ins]').forEach((c) => { if (!insThumbs.has(c.dataset.ins)) insObserver.observe(c); });
  const missing = all.map((i) => i.id).filter((id) => !insDetails.has(id));
  if (missing.length) loadDetails(missing);
}

function cardTap(id) {
  if (!gal.select) return insSheet(id);
  const i = (S.data?.inscriptions || []).find((x) => x.id === id);
  if (!i || !i.confirmations || insSending.has(id)) { toast(insSending.has(id) ? 'That one is already being sent.' : 'Wait for it to confirm first.'); return; }
  if (gal.picked.has(id)) gal.picked.delete(id); else gal.picked.add(id);
  inscriptions();
}

function insCard(i) {
  const d = insDetails.get(i.id), out = insSending.has(i.id), pend = !i.confirmations, picked = gal.picked.has(i.id);
  const badge = out ? '<span class="ibadge">Sending…</span>' : pend ? '<span class="ibadge">Confirming…</span>' : !i.vault ? '<span class="ibadge warn">Not in vault</span>' : '';
  return `<button class="icard${out ? ' out' : ''}${picked ? ' picked' : ''}" data-ins="${esc(i.id)}" aria-label="${esc(num(d?.number) || 'Inscription')}"${gal.select ? ` aria-pressed="${picked}"` : ''}>
    <div class="ithumb">${thumbHtml(insThumbs.get(i.id), num(d?.number) || 'Inscription')}${badge}${gal.select ? `<span class="tickmark" aria-hidden="true">${picked ? icon('check') : ''}</span>` : ''}</div>
    <div class="imeta"><b>${esc(num(d?.number) || short(i.id, 5))}</b><span>${esc(String(d?.contentType || '').split(';')[0] || '…')}</span></div></button>`;
}

let detailsBusy = false;
async function loadDetails(ids) {
  if (detailsBusy) return; detailsBusy = true;
  try { for (let k = 0; k < ids.length; k += 60) (await invoke('ins_details', { ids: ids.slice(k, k + 60) })).forEach((d) => insDetails.set(d.id, d)); }
  catch { /* shown without details */ }
  detailsBusy = false;
  if (S.tab === 'inscriptions') inscriptions();
}

const thumbQueue = []; let thumbRunning = 0;
function wantThumb(id) { if (insThumbs.has(id) || thumbQueue.includes(id)) return; thumbQueue.push(id); pumpThumbs(); }
function pumpThumbs() {
  while (thumbRunning < 3 && thumbQueue.length) {
    const id = thumbQueue.shift(); thumbRunning++;
    invoke('ins_thumb', { id }).then((t) => insThumbs.set(id, t)).catch(() => insThumbs.set(id, { kind: 'error' })).finally(() => {
      thumbRunning--;
      const c = app.querySelector(`[data-ins="${CSS.escape(id)}"] .ithumb`);
      if (c && S.tab === 'inscriptions') { const i = (S.data?.inscriptions || []).find((x) => x.id === id); if (i) { c.parentElement.outerHTML = insCard(i); const n = app.querySelector(`[data-ins="${CSS.escape(id)}"]`); n?.addEventListener('click', () => cardTap(id)); if (n) pixelate(n); } }
      pumpThumbs();
    });
  }
}

function insSheet(id) {
  const i = (S.data?.inscriptions || []).find((x) => x.id === id); if (!i) return;
  const d = insDetails.get(id) || {}, t = insThumbs.get(id);
  const kb = (n) => (n == null ? '—' : n < 1000 ? `${n} bytes` : `${(n / 1000).toFixed(n < 10000 ? 1 : 0)} KB`);
  sheet(`<h2>${esc(num(d.number) || 'Inscription')}</h2>
    <div class="ibig">${thumbHtml(t, num(d.number) || 'Inscription')}</div>
    <dl class="kv"><dt>Type</dt><dd>${esc(d.contentType || '—')}</dd><dt>Size</dt><dd>${esc(kb(d.contentLength))}</dd>
      <dt>Block</dt><dd>${d.height != null ? Number(d.height).toLocaleString() : '—'}</dd>
      <dt>Inscribed</dt><dd>${d.timestamp ? esc(new Date(d.timestamp * 1000).toLocaleDateString()) : '—'}</dd>
      <dt>Postage</dt><dd>${esc(bsty(i.value))} BSTY</dd>
      <dt>Kept in</dt><dd>${i.vault ? `<span class="okline">${icon('vault')}Your vault</span>` : '<span class="warnline">Payment wallet</span>'}</dd>
      <dt>ID</dt><dd class="mono small">${esc(short(id, 10))}</dd></dl>
    ${!i.vault && i.confirmations ? `<div class="note warn">This inscription is in your payment wallet. Move it to your vault so it can never be spent by mistake.<br><button class="btn small primary" id="is-vault">${icon('vault')}Move to vault</button></div>` : ''}
    ${i.onOutput > 1 ? `<div class="note">This output holds ${i.onOutput} inscriptions. They always move together, so transferring this one sends the other${i.onOutput > 2 ? 's' : ''} too.</div>` : ''}
    ${insSending.has(id) ? '<div class="note">A transfer is waiting for the next block.</div>' : ''}
    ${!i.confirmations ? '<div class="note">Still confirming. You can transfer it after the next block.</div>' : ''}
    <div class="actions"><button class="btn" id="is-copy">${icon('copy')}Copy ID</button><button class="btn" id="is-view">${icon('ext')}View</button></div>
    <button class="btn primary block" id="is-xfer" style="margin-top:10px" ${insSending.has(id) || !i.confirmations ? 'disabled' : ''}>Transfer</button>
    <button class="btn ghost block" id="is-hide" style="margin-top:6px">${icon('hide')}${(S.hidden || []).includes(id) ? 'Show in gallery' : 'Hide from gallery'}</button>`,
  (box, close) => {
    pixelate(box);
    $('#is-vault', box)?.addEventListener('click', () => { close(); vaultAction('move'); });
    $('#is-hide', box).addEventListener('click', async () => {
      const hide = !(S.hidden || []).includes(id);
      S.hidden = await invoke('set_hidden', { id, hide }); close(); toast(hide ? 'Hidden. Find it under Hidden.' : 'Showing it in the gallery again'); inscriptions();
    });
    $('#is-copy', box).addEventListener('click', () => copy(id, 'Inscription ID copied'));
    $('#is-view', box).addEventListener('click', () => openUrl(`${SITE}/inscription/${id}`));
    $('#is-xfer', box).addEventListener('click', () => { close(); transfer(id); });
  });
}

async function transfer(idOrIds) {
  const ids = Array.isArray(idOrIds) ? idOrIds : [idOrIds];
  if (!ids.length) return;
  const one = ids.length === 1, id = ids[0], d = insDetails.get(id) || {};
  const what = one ? (num(d.number) || 'inscription') : `${ids.length} inscriptions`;
  const thumbs = `<div class="thumbrow">${ids.slice(0, 5).map((x) => `<div class="ismall">${thumbHtml(insThumbs.get(x), num(insDetails.get(x)?.number))}</div>`).join('')}${ids.length > 5 ? `<span class="more">+${ids.length - 5}</span>` : ''}</div>`;
  const request = (to, feeRate) => (one ? { id, to, feeRate } : { ids, to, feeRate });
  if (!S.fees) { try { S.fees = await invoke('fees'); } catch { /* defaults */ } }
  let fee = 'normal';
  const to = await sheet(`<h2>Transfer ${esc(what)}</h2>
    <div class="field"><label class="lbl" for="x-to">To</label><input id="x-to" class="mono" type="text" placeholder="gb1p… address" autocomplete="off" autocapitalize="none" spellcheck="false">
      <div class="wholine" id="x-who"></div>
      <div class="tools"><button class="btn small" id="x-paste">${icon('paste')}Paste</button><button class="btn small" id="x-scan">${icon('scan')}Scan</button><button class="btn small" id="x-pick">${icon('person')}Contacts</button></div>
      <div class="err" id="x-err"></div>
      <div class="hint">Sending to another GlobalBoost wallet? On that phone, open Receive, switch to Inscriptions and copy the vault address.</div></div>
    <label class="lbl">Network fee</label>
    ${feeSeg('xfee', fee)}
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="x-next">Review</button></div>`,
  (box, close) => {
    const inp = $('#x-to', box), err = $('#x-err', box);
    const set = (t) => { const p = parsePayment(t); if (p) inp.value = p.address; err.textContent = ''; who(); };
    const who = () => { const c = contactFor(inp.value.trim()); $('#x-who', box).innerHTML = c ? `${icon('person')}${esc(c.name)}` : ''; };
    inp.addEventListener('input', () => { err.textContent = ''; who(); });
    $('#x-paste', box).addEventListener('click', async () => { try { set(await navigator.clipboard.readText()); } catch { toast('Nothing to paste'); } });
    $('#x-scan', box).addEventListener('click', async () => { const t = await scanQr(); if (t) set(t); });
    $('#x-pick', box).addEventListener('click', async () => {
      const list = await loadContacts();
      if (!list.length) { toast('No contacts yet'); return; }
      const holder = document.createElement('div'); holder.className = 'list contacts pickinline';
      holder.innerHTML = list.map(contactRow).join('');
      $('#x-pick', box).closest('.field').appendChild(holder);
      $$('[data-c]', holder).forEach((b) => b.addEventListener('click', () => { set(b.dataset.c); holder.remove(); }));
    });
    $$('[data-xfee]', box).forEach((b) => b.addEventListener('click', () => { fee = b.dataset.xfee; $$('[data-xfee]', box).forEach((y) => y.setAttribute('aria-pressed', String(y === b))); }));
    $('[data-x]', box).addEventListener('click', () => close(null));
    $('#x-next', box).addEventListener('click', async (ev) => {
      const v = parsePayment(inp.value)?.address || '';
      if (!v) { err.textContent = 'Enter the address to send to.'; return; }
      const btn = ev.currentTarget; btn.disabled = true;
      try { const p = await invoke('preview_send_inscription', { request: request(v, S.fees?.[fee] || { economy: 1, normal: 2, fast: 3 }[fee]) }); close({ to: v, p }); }
      catch (e2) { err.textContent = msg(e2); btn.disabled = false; }
    });
  });
  if (!to) return;
  const feeRate = S.fees?.[fee] || { economy: 1, normal: 2, fast: 3 }[fee];
  const named = contactFor(to.to), also = to.p.alsoMoves || [];
  const ok = await sheet(`${thumbs}<h2>Transfer ${esc(what)}${named ? ` to ${esc(named.name)}` : ''}?</h2>
    <dl class="kv"><dt>To</dt><dd class="chunks">${named ? `<b class="cname">${esc(named.name)}</b><br>` : ''}${chunks(to.p.to)}</dd>
      <dt>Network fee</dt><dd>${esc(bsty(to.p.fee))} BSTY</dd></dl>
    ${also.length ? `<div class="note warn"><b>${also.length === 1 ? 'One more inscription moves too.' : `${also.length} more inscriptions move too.`}</b> ${also.length === 1 ? 'It shares' : 'They share'} an output with what you picked, and an output always moves whole: ${also.slice(0, 4).map((x) => esc(num(insDetails.get(x)?.number) || short(x, 4))).join(', ')}${also.length > 4 ? '…' : ''}</div>` : ''}
    ${!to.p.taproot ? '<div class="note warn"><b>This isn\u2019t a gb1p address.</b> Some wallets don\u2019t show inscriptions sent to other address types. Send only if you know this wallet supports inscriptions.</div>' : ''}
    <div class="note warn">Check the address. A transfer can\u2019t be undone: ${one && !also.length ? 'the inscription and the' : 'the inscriptions and the'} ${esc(bsty(to.p.postage))} BSTY ${one && !also.length ? 'it carries go' : 'they carry go'} to whoever holds that address.</div>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="x-go">Transfer</button></div>`,
  (box, close) => { pixelate(box); $('[data-x]', box).addEventListener('click', () => close(false)); $('#x-go', box).addEventListener('click', () => close(true)); });
  if (!ok) return;
  showTabs(false); app.innerHTML = working('Signing and sending…');
  try {
    const r = await invoke('send_inscription', { request: request(to.to, feeRate) });
    [...ids, ...also].forEach((x) => insSending.set(x, r.txid));
    gal.select = false; gal.picked.clear();
    S.tab = 'ins-done'; // keep this screen while the refresh runs
    showTabs(true);
    app.innerHTML = doneScreen({ title: 'Transferred', text: `${one && !also.length ? 'The inscription leaves' : 'The inscriptions leave'} this wallet with the next block, usually in about 10 minutes.`,
      rows: `<dt>Network fee</dt><dd>${esc(bsty(r.fee))} BSTY</dd><dt>Transaction</dt><dd class="mono small">${esc(short(r.txid, 10))}</dd>`,
      buttons: `<div class="row"><button class="btn grow" id="d-open">${icon('ext')}Explorer</button><button class="btn primary grow" id="d-back">Done</button></div>` });
    $('#d-open').addEventListener('click', () => openUrl(EXPLORER + r.txid));
    $('#d-back').addEventListener('click', () => go('inscriptions'));
    refresh();
  } catch (e) {
    showTabs(true);
    if (code(e) === 'LOCKED') return lockScreen();
    go('inscriptions'); toast(msg(e));
  }
}

// ------------------------------------------------------------------ inscribe

const EXT_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml',
  txt: 'text/plain;charset=utf-8', md: 'text/markdown;charset=utf-8', html: 'text/html;charset=utf-8', json: 'application/json', pdf: 'application/pdf',
  mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', mp4: 'video/mp4', webm: 'video/webm', glb: 'model/gltf-binary', stl: 'model/stl' };
const MAX_INS = 389000;
const ins = { source: 'file', file: null, text: '', fee: 'normal' };
function b64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
const kb = (n) => (n < 1000 ? `${n} bytes` : `${(n / 1000).toFixed(n < 10000 ? 1 : 0)} KB`);

function inscribeView() {
  const tb = new TextEncoder().encode(ins.text).length;
  app.innerHTML = `${top('Inscribe', { back: 'n-back' })}
    <p class="lead">Put a file or some text on the BSTY blockchain for good. It goes straight to your vault and appears in your gallery after the next block.</p>
    <div class="seg thin" role="group" aria-label="What to inscribe"><button type="button" data-src="file" aria-pressed="${ins.source === 'file'}">File</button><button type="button" data-src="text" aria-pressed="${ins.source === 'text'}">Text</button></div>
    <div style="margin-top:18px">${ins.source === 'file' ? `
      <input type="file" id="n-file" hidden accept="image/*,text/*,audio/*,video/*,application/json,application/pdf,.glb,.stl,.md">
      ${ins.file ? `<div class="filecard"><div class="ismall">${ins.file.preview ? `<img src="${esc(ins.file.preview)}" alt="">` : `<div class="ttype">${esc((ins.file.name.split('.').pop() || '').toUpperCase().slice(0, 5))}</div>`}</div>
        <div style="min-width:0"><b>${esc(ins.file.name)}</b><div class="muted small">${esc(kb(ins.file.size))}, ${esc(ins.file.type.split(';')[0])}</div></div></div>` : ''}
      <button class="btn ${ins.file ? '' : 'primary '}block" id="n-pick">${ins.file ? 'Choose a different file' : 'Choose a file'}</button>
      <p class="hint">Images, text, audio, video, 3D models or PDFs, up to 389 KB. Smaller files cost less.</p>` : `
      <div class="field"><label class="lbl" for="n-text">Text</label><textarea id="n-text" rows="6" placeholder="Type or paste text">${esc(ins.text)}</textarea>
        <div class="hint"><span id="n-bytes">${kb(tb)}</span> of 389 KB. A BRC-20 mint is text too, for example <span class="mono">{"p":"brc-20","op":"mint","tick":"bst","amt":"1000"}</span></div></div>`}
    </div>
    <div class="err" id="n-err" style="margin:4px 0 14px"></div>
    <label class="lbl" style="margin-top:18px">Network fee</label>
    ${feeSeg('nfee', ins.fee)}
    <button class="btn primary block" id="n-review" style="margin-top:20px">Review cost</button>`;
  $('#n-back').addEventListener('click', () => go('inscriptions'));
  $$('[data-src]').forEach((b) => b.addEventListener('click', () => { ins.source = b.dataset.src; inscribeView(); }));
  $$('[data-nfee]').forEach((b) => b.addEventListener('click', () => { ins.fee = b.dataset.nfee; $$('[data-nfee]').forEach((y) => y.setAttribute('aria-pressed', String(y === b))); }));
  $('#n-pick')?.addEventListener('click', () => $('#n-file').click());
  $('#n-file')?.addEventListener('change', (ev) => {
    const f = ev.target.files?.[0]; if (!f) return;
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    const type = EXT_TYPES[ext] || f.type;
    if (!type) { $('#n-err').textContent = 'That kind of file can\u2019t be inscribed.'; return; }
    if (f.size > MAX_INS) { $('#n-err').textContent = `That file is ${kb(f.size)}. The most one inscription can hold is 389 KB.`; return; }
    if (!f.size) { $('#n-err').textContent = 'That file is empty.'; return; }
    const r = new FileReader();
    r.onload = () => { const bytes = new Uint8Array(r.result); const data = b64(bytes); ins.file = { name: f.name, size: f.size, type, data, preview: type.startsWith('image/') ? `data:${type};base64,${data}` : null }; inscribeView(); };
    r.onerror = () => { $('#n-err').textContent = 'Couldn\u2019t read that file.'; };
    r.readAsArrayBuffer(f);
  });
  $('#n-text')?.addEventListener('input', (ev) => { ins.text = ev.target.value; const n = new TextEncoder().encode(ins.text).length; $('#n-bytes').textContent = kb(n); });
  $('#n-review').addEventListener('click', reviewInscription);
  if (!S.fees) invoke('fees').then((f) => { S.fees = f; if (S.tab === 'inscribe') inscribeView(); }).catch(() => {});
}

async function reviewInscription() {
  const err = $('#n-err'); err.textContent = '';
  let contentType, data, label;
  if (ins.source === 'file') {
    if (!ins.file) { err.textContent = 'Choose a file first.'; return; }
    ({ type: contentType, data } = ins.file); label = `${ins.file.name}, ${kb(ins.file.size)}`;
  } else {
    const bytes = new TextEncoder().encode(ins.text.trimEnd());
    if (!bytes.length) { err.textContent = 'Type the text to inscribe.'; return; }
    if (bytes.length > MAX_INS) { err.textContent = 'That text is longer than 389 KB.'; return; }
    contentType = 'text/plain;charset=utf-8';
    data = b64(bytes); label = `Text, ${kb(bytes.length)}`;
  }
  const feeRate = S.fees?.[ins.fee] || { economy: 1, normal: 2, fast: 3 }[ins.fee];
  const btn = $('#n-review'); btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
  let p;
  try { p = await invoke('inscribe_preview', { request: { contentType, data, feeRate } }); }
  catch (e) { if (code(e) === 'LOCKED') return lockScreen(); err.textContent = msg(e); btn.disabled = false; btn.textContent = 'Review cost'; return; }
  btn.disabled = false; btn.textContent = 'Review cost';
  const ok = await sheet(`<h2>Inscribe for ${esc(bsty(p.total))} BSTY?</h2>
    <dl class="kv"><dt>Inscribing</dt><dd style="word-break:break-all">${esc(label)}</dd><dt>Type</dt><dd>${esc(p.contentType)}</dd>
      <dt>Network fees</dt><dd>${esc(bsty(p.commitFee + p.revealFee))} BSTY</dd>
      <dt>Postage</dt><dd>${esc(bsty(p.postage))} BSTY<br><span class="muted">stays with the inscription</span></dd>
      <div class="sep"></div>
      <dt>Total</dt><dd class="tot">${esc(bsty(p.total))} BSTY</dd></dl>
    <div class="note warn"><b>Permanent and public.</b> Anyone can see this content forever and no one can delete it. Don\u2019t inscribe anything private, illegal, or that you don\u2019t have the rights to.</div>
    <label class="check"><input type="checkbox" id="n-agree"> I understand this is permanent and public</label>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="n-go" disabled>Inscribe</button></div>`,
  (box, close) => {
    $('#n-agree', box).addEventListener('change', (ev) => { $('#n-go', box).disabled = !ev.target.checked; });
    $('[data-x]', box).addEventListener('click', () => close(false));
    $('#n-go', box).addEventListener('click', () => close(true));
  });
  if (!ok) return;
  showTabs(false); app.innerHTML = working('Building, signing and sending the two inscription transactions…');
  try {
    const r = await invoke('inscribe', { request: { contentType, data, feeRate } });
    ins.file = null; ins.text = '';
    insDone(r.id, r.total);
  } catch (e) {
    S.status = await invoke('status').catch(() => S.status);
    showTabs(true);
    if (code(e) === 'LOCKED') return lockScreen();
    if (code(e) === 'REVEAL') { go('inscriptions'); return; }
    S.tab = 'inscribe'; inscribeView(); $('#n-err').textContent = msg(e);
  }
}

function insDone(id, total) {
  S.tab = 'ins-done'; showTabs(true);
  app.innerHTML = doneScreen({ title: 'Inscribed', text: 'It appears in your gallery and on BSTY Ordinals after the next block, usually in about 10 minutes.',
    rows: `<dt>Inscription</dt><dd class="mono small">${esc(short(id, 10))}</dd>${total ? `<dt>Total paid</dt><dd>${esc(bsty(total))} BSTY</dd>` : ''}`,
    buttons: `<div class="row"><button class="btn grow" id="d-copy">${icon('copy')}Copy ID</button><button class="btn grow" id="d-view">${icon('ext')}View</button></div>
    <button class="btn primary block" id="d-done" style="margin-top:10px">Done</button>` });
  $('#d-copy').addEventListener('click', () => copy(id, 'Inscription ID copied'));
  $('#d-view').addEventListener('click', () => openUrl(`${SITE}/inscription/${id}`));
  $('#d-done').addEventListener('click', () => go('inscriptions'));
  refresh();
}

async function finishInscription(ev) {
  ev.currentTarget.disabled = true; ev.currentTarget.innerHTML = '<span class="spin"></span>';
  try { const r = await invoke('finish_inscription'); S.status = await invoke('status'); insDone(r.id); }
  catch (e) { S.status = await invoke('status').catch(() => S.status); toast(msg(e)); inscriptions(); }
}

// ------------------------------------------------------------------ markets

function markets() {
  const t = S.ticker;
  app.innerHTML = `${top('Markets', { back: 'm-back', tools: `<button class="btn icon" id="m-ref" aria-label="Refresh">${icon('refresh')}</button>` })}
    ${t ? `<div class="label muted">1 BSTY</div><div class="price">${usd(t.lastUsd) || '—'}</div>
      <dl class="kv"><dt>24-hour average</dt><dd>${usd(t.avgUsd) || '—'}</dd><dt>24-hour volume</dt><dd>${Math.round(t.volumeBsty).toLocaleString()} BSTY${t.volumeUsd ? `<br><span class="muted">${usd(t.volumeUsd)}</span>` : ''}</dd></dl>
      <h3>Where to trade</h3>
      <div class="group">${(t.markets || []).map((m) => `<button class="link" data-url="${esc(m.url)}"><div class="mkt"><div class="mid"><b>${esc(m.pair)}</b><span>${esc(m.exchange)}, ${Math.round(m.volumeBsty).toLocaleString()} BSTY traded</span></div>
        <div class="end"><div>${esc(m.quote === 'USDT' ? usd(m.last) : m.quote === 'BTC' ? `${Math.round(m.last * 1e8).toLocaleString()} sats` : `${m.last.toPrecision(4)} ${m.quote}`)}</div>${m.changePct != null ? `<div class="small ${m.changePct >= 0 ? 'chg-up' : 'chg-down'}">${m.changePct >= 0 ? '+' : ''}${m.changePct.toFixed(2)}%</div>` : ''}</div></div></button>`).join('') || '<div class="empty">No markets right now.</div>'}</div>
      ${t.errors?.length ? `<p class="foot">${t.errors.map(esc).join('<br>')}</p>` : ''}` : '<div class="empty"><span class="spin"></span></div>'}`;
  $('#m-ref').addEventListener('click', () => { S.ticker = null; markets(); loadTicker(); });
  $('#m-back').addEventListener('click', () => go('settings'));
  $$('[data-url]').forEach((x) => x.addEventListener('click', () => openUrl(x.dataset.url)));
}

// ------------------------------------------------------------------ network

function hashFmt(h) {
  if (h == null) return '—';
  const u = ['H/s', 'kH/s', 'MH/s', 'GH/s', 'TH/s', 'PH/s', 'EH/s'];
  let i = 0;
  while (h >= 1000 && i < u.length - 1) { h /= 1000; i++; }
  return `${h.toLocaleString(undefined, { maximumFractionDigits: h < 10 ? 2 : h < 100 ? 1 : 0 })} ${u[i]}`;
}
function sinceShort(ts) {
  if (!ts) return '—';
  const s = Math.max(0, Date.now() / 1000 - ts);
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min` : s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} days`;
}
let netTimer = null;
const compact = (n, d = 2) => (n == null ? '—' : Math.abs(n) >= 1e9 ? `${(n / 1e9).toFixed(d)}B` : Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(d)}M` : Math.abs(n) >= 1e4 ? `${(n / 1e3).toFixed(1)}k` : n.toLocaleString(undefined, { maximumFractionDigits: d }));
const bstyC = (sats) => (sats == null ? '—' : `${compact(sats / SAT)} BSTY`);
const nf = (n, d = 0) => (n == null ? '—' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d }));
const bytesH = (n) => (n == null ? '—' : n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} KB` : `${n} B`);
const dur = (s) => (s == null ? '—' : s < 120 ? `${Math.round(s)} s` : s < 7200 ? `${Math.round(s / 60)} min` : s < 172800 ? `${(s / 3600).toFixed(1)} h` : `${Math.round(s / 86400)} days`);
const row = (k, v, note = '') => `<dt>${k}</dt><dd>${v}${note ? `<br><span class="muted">${note}</span>` : ''}</dd>`;

// Coin facts published on globalboo.st (the server sends the same).
const COIN_FACTS = { algorithm: 'Yescrypt (proof of work)', target_block_seconds: 600, genesis_date: '2014-07-20', max_supply_approx: 30000000, premine: 'None (mining-led launch, no ICO)' };

/** Turn the public explorer's raw numbers (explorer_stats) into the shape of the server's /api/wallet/chain. */
function explorerChain(x) {
  const mi = x.mining || {}, sm = x.summary || {}, r = (x.recent || []).filter((b) => b.time);
  const f = (v) => (v == null || v === '' || v === '-' ? null : Number(v));
  const diff = f(mi.difficulty) ?? f(sm.difficulty);
  const hps = f(mi.networkhashps) ?? (f(sm.hashrate) != null ? f(sm.hashrate) * 1000 : null);
  const tipB = r[0], last = r.at(-1);
  const span = tipB && last ? tipB.time - last.time : 0;
  const day = r.length > 1 ? {
    blocks: r.length, block_seconds: span > 0 ? Math.round(span / (r.length - 1)) : null,
    transactions: r.reduce((a, b) => a + Math.max(0, b.txs - 1), 0),
    avg_block_bytes: Math.round(r.reduce((a, b) => a + (b.size || 0), 0) / r.length),
    busiest_block_txs: Math.max(...r.map((b) => Math.max(0, b.txs - 1))), empty_blocks: r.filter((b) => b.txs <= 1).length,
  } : null;
  const d = x.distribution;
  const groups = [['t_1_25', 'Top 1-25'], ['t_26_50', '26-50'], ['t_51_75', '51-75'], ['t_76_100', '76-100'], ['t_101plus', 'Everyone else']];
  const versions = {};
  (x.versions || []).forEach((p) => { const v = p.version || 'Unknown'; versions[v] = (versions[v] || 0) + 1; });
  // hash rate from difficulty at the 10-minute target, one sample a day
  const hist = (x.samples || []).filter((b) => b.difficulty != null).sort((a, b) => a.height - b.height).map((b) => ({ height: b.height, hashrate: b.difficulty * 4294967296 / 600 }));
  const explorer = {
    source: x.source, height: x.tip, difficulty: diff, hashrate: f(sm.hashrate) != null ? f(sm.hashrate) * 1000 : hps,
    supply: f(sm.supply), connections: f(sm.connections),
    distribution: d ? groups.filter(([k]) => d[k]).map(([k, g]) => ({ group: g, percent: Number(d[k].percent), amount: Number(d[k].total) })) : null,
    peers: x.versions || null,
  };
  return {
    from: 'explorer', chain: 'main', height: x.tip, headers: x.tip, best_time: tipB?.time ?? null,
    difficulty: diff, hashrate: hps, hashrate_history: hist, hashrate_estimated: true,
    mempool: { count: mi.pooledtx ?? null }, connections: { total: f(sm.connections) }, peers: null,
    day, week: null, difficulty_day_ago: last?.difficulty ?? null,
    reward: x.subsidy ? { subsidy: x.subsidy, eras: null, next: null } : null,
    supply: null, explorer,
    versions: Object.entries(versions).map(([version, peers]) => ({ version, peers })).sort((a, b) => b.peers - a.peers),
    recent_blocks: r.slice(0, 12).map((b) => ({ height: b.height, time: b.time, txs: Math.max(0, b.txs - 1), size: b.size })),
    facts: COIN_FACTS,
  };
}

/** Stats from the wallet server; when it can't give them (or is an older version), from the public explorer. */
async function loadChain() {
  let server = null, err = '';
  try { server = await invoke('chain_info'); } catch (e) { err = msg(e); }
  if (server && server.day && server.explorer && server.supply) return server;
  let ex = null, exErr = '';
  try { ex = explorerChain(await invoke('explorer_stats')); } catch (e) { exErr = msg(e); }
  if (!server && !ex) throw new Error(`${err} ${exErr}`.trim());
  if (!server) return { ...ex, serverError: err };
  if (!ex) return server;
  const out = { ...server, from: 'both' };
  for (const [k, v] of Object.entries(ex)) if (out[k] == null && k !== 'from') out[k] = v;
  return out;
}

/** Both stats screens share one load. Paints, and refreshes every 30 seconds while open. */
async function chainScreen(tab, paint, fresh) {
  S.tab = tab;
  if (fresh || !S.chain) {
    if (!S.chain) paint();
    try { S.chain = await loadChain(); S.chainErr = ''; } catch (e) { S.chainErr = msg(e); if (S.chain) toast(`Couldn\u2019t update: ${S.chainErr}`); }
    if (S.tab !== tab) return;
  }
  paint();
  if (!S.ticker) loadTicker();
  clearInterval(netTimer);
  netTimer = setInterval(() => { if (S.tab !== tab || document.hidden) return; loadChain().then((c) => { S.chain = c; S.chainErr = ''; if (S.tab === tab) paint(); }).catch(() => {}); }, 30000);
}
const networkView = (fresh = false) => chainScreen('network', networkPaint, fresh);
const statsView = (fresh = false) => chainScreen('stats', statsPaint, fresh);
function chainShell(title, id, body) {
  const sy = window.scrollY;
  app.innerHTML = `${top(title, { back: `${id}-back`, tools: `<button class="btn icon" id="${id}-ref" aria-label="Refresh">${icon('refresh')}</button>` })}
    ${!S.chain ? (S.chainErr ? `<div class="empty"><b>Couldn\u2019t load the stats</b>${esc(S.chainErr)}</div>` : '<div class="empty"><span class="spin"></span></div>') : body()}`;
  $(`#${id}-back`).addEventListener('click', () => { clearInterval(netTimer); go('settings'); });
  $(`#${id}-ref`).addEventListener('click', () => (id === 'n' ? networkView(true) : statsView(true)));
  window.scrollTo(0, sy);
}
const tile = (v, l, note = '') => `<div class="net-tile"><b>${v}</b><span>${l}</span>${note ? `<small>${note}</small>` : ''}</div>`;
const sourceNote = (c) => c.from === 'explorer'
  ? `From the public GlobalBoost explorer (${esc((c.explorer?.source || '').replace(/^https?:\/\//, ''))}), because your wallet server isn\u2019t sharing network stats${c.serverError ? ` (${esc(c.serverError.replace(/\.$/, ''))})` : ''}. Coin facts from globalboo.st, prices from CoinPaprika and the exchanges.`
  : `Live from your wallet server\u2019s node (${esc((S.status?.server || '').replace(/^https?:\/\//, ''))})${c.explorer ? `, the explorer at ${esc(c.explorer.source.replace(/^https?:\/\//, ''))}` : ''}, coin facts from globalboo.st and prices from CoinPaprika and the exchanges.`;

function statsPaint() {
  chainShell('Chain stats', 's', () => {
    const c = S.chain, t = S.ticker, price = t?.lastUsd;
    const supplySats = c.supply?.circulating ?? (c.explorer?.supply != null ? Math.round(c.explorer.supply * SAT) : null);
    const maxSats = (c.facts?.max_supply_approx || 30e6) * SAT;
    const mined = supplySats != null ? supplySats / maxSats : null;
    const rw = c.reward, day = c.day, week = c.week;
    const blockSec = day?.block_seconds || 630, perDay = 86400 / blockSec;
    const issuedYear = rw ? rw.subsidy * perDay * 365 : null;
    const halvingEta = rw?.next ? (rw.next.height - c.height) * blockSec : null;
    const dChange = c.difficulty_day_ago ? (c.difficulty / c.difficulty_day_ago - 1) * 100 : null;
    const mcap = price && supplySats ? price * supplySats / SAT : null;
    const dist = c.explorer?.distribution;
    return `
    <div class="net-tiles three">
      ${tile(price ? usd(price) : '—', 'Price')}
      ${tile(mcap ? `$${compact(mcap)}` : '—', 'Market cap')}
      ${tile(supplySats != null ? compact(supplySats / SAT) : '—', 'Supply, BSTY')}
      ${tile(nf(c.height), 'Block height')}
      ${tile(hashFmt(c.hashrate), 'Hash rate')}
      ${tile(c.difficulty != null ? nf(c.difficulty, c.difficulty < 10 ? 4 : 2) : '—', 'Difficulty')}
    </div>

    <h3>Supply</h3>
    ${mined != null ? `<div class="meter" role="img" aria-label="${(mined * 100).toFixed(1)}% of about ${compact(maxSats / SAT, 0)} BSTY mined"><i style="width:${Math.min(100, mined * 100).toFixed(2)}%"></i></div><p class="meter-l"><b>${(mined * 100).toFixed(1)}%</b> of about ${compact(maxSats / SAT, 0)} BSTY mined</p>` : ''}
    <dl class="kv">
      ${row('Circulating', supplySats != null ? `${nf(supplySats / SAT)} BSTY` : '—', c.supply ? `Counted from every unspent coin${c.supply.utxos ? ` (${nf(c.supply.utxos)} outputs)` : ''}` : 'From the explorer')}
      ${c.explorer?.supply != null && c.supply ? row('Explorer\u2019s count', `${nf(c.explorer.supply)} BSTY`) : ''}
      ${row('Left to mine', supplySats != null ? `About ${compact(Math.max(0, maxSats - supplySats) / SAT)} BSTY` : '—')}
      ${row('New coins a year', issuedYear != null ? `${compact(issuedYear / SAT)} BSTY` : '—', issuedYear != null && supplySats ? `${(issuedYear / supplySats * 100).toFixed(2)}% of the supply` : '')}
      ${row('Maximum supply', `About ${compact(maxSats / SAT, 0)} BSTY`, 'As published on globalboo.st')}
    </dl>

    <h3>Mining</h3>
    <dl class="kv">
      ${row('Block reward', rw ? `${bsty(rw.subsidy)} BSTY` : '—')}
      ${row('Next halving', rw?.next ? `Block ${nf(rw.next.height)}` : rw?.eras ? 'Not scheduled' : '—', rw?.next ? `In ${dur(halvingEta)}, then ${bsty(rw.next.subsidy)} BSTY a block` : rw?.eras?.length === 1 ? 'The reward hasn\u2019t changed since the first block' : rw && !rw.eras ? 'Your wallet server works this out' : '')}
      ${row('Mined per day', rw ? `${compact(rw.subsidy * perDay / SAT)} BSTY` : '—', day ? `${nf(day.blocks)} blocks in the last 24 hours` : '')}
      ${row('Block time', day?.block_seconds ? `${dur(day.block_seconds)}` : '—', `24-hour average, target ${dur(c.facts?.target_block_seconds || 600)}${week?.block_seconds ? `. 7-day average ${dur(week.block_seconds)}` : ''}`)}
      ${row('Difficulty change', dChange != null ? `${dChange >= 0 ? '+' : ''}${dChange.toFixed(1)}%` : '—', 'Over the last 24 hours')}
      ${row('Hash rate, 7 days', hashFmt(c.hashrate_week))}
      ${c.explorer?.hashrate != null ? row('Explorer\u2019s hash rate', hashFmt(c.explorer.hashrate)) : ''}
      ${row('Algorithm', esc(c.facts?.algorithm || 'Yescrypt'))}
    </dl>
    <h3>Hash rate, last month${c.hashrate_estimated ? ' <span class="muted">from difficulty</span>' : ''}</h3>
    <figure class="net-chart" id="n-chart"><div class="net-plot"></div><figcaption class="net-pick" aria-live="polite"></figcaption></figure>

    <h3>Activity</h3>
    <div class="cols2"><div></div><b>24 hours</b><b>7 days</b>
      ${[['Transactions', (w) => nf(w?.transactions)], ['BSTY moved', (w) => (w?.volume != null ? compact(w.volume / SAT) : '—')], ['Fees paid', (w) => (w?.fees != null ? `${bsty(w.fees)}` : '—')],
         ['Average fee', (w) => (w?.avg_fee_rate != null ? `${w.avg_fee_rate} sat/vB` : '—')], ['Average block', (w) => bytesH(w?.avg_block_bytes)], ['Empty blocks', (w) => (w ? `${nf(w.empty_blocks)} of ${nf(w.blocks)}` : '—')]]
        .filter(([, f]) => f(day) !== '—' || f(week) !== '—').map(([k, f]) => `<span>${k}</span><span>${f(day)}</span><span>${f(week)}</span>`).join('')}
    </div>

    <h3>Waiting to be mined</h3>
    <dl class="kv">
      ${row('Transactions', nf(c.mempool?.count), c.mempool?.bytes != null ? bytesH(c.mempool.bytes) : '')}
      ${row('Fees waiting', c.mempool?.total_fee != null ? `${bsty(c.mempool.total_fee)} BSTY` : '—')}
      ${row('Fee to get in', c.fees ? `${c.fees.fast} / ${c.fees.normal} / ${c.fees.economy} sat/vB` : '—', 'Fast, normal and slow')}
    </dl>

    ${t ? `<h3>Market</h3><dl class="kv">
      ${row('Price', usd(price) || '—', t.avgUsd ? `24-hour average ${usd(t.avgUsd)}` : '')}
      ${row('Market cap', mcap ? `$${nf(mcap)}` : '—', 'Price \u00d7 circulating supply')}
      ${row('Fully diluted', price ? `$${nf(price * maxSats / SAT)}` : '—', 'Price \u00d7 about 30M')}
      ${row('24-hour volume', t.volumeBsty != null ? `${nf(t.volumeBsty)} BSTY` : '—', t.volumeUsd ? usd(t.volumeUsd) : '')}
      ${(() => { const b = (t.markets || []).find((m) => m.quote === 'BTC'); return b ? row('In bitcoin', `${nf(b.last * 1e8, 1)} sats`) : ''; })()}
    </dl>` : ''}

    ${dist?.length ? `<h3>Who holds BSTY</h3>
    <div class="distbar" role="img" aria-label="${dist.map((d) => `${d.group}: ${d.percent}%`).join(', ')}">${dist.map((d, i) => `<i class="d${i}" style="width:${d.percent}%"></i>`).join('')}</div>
    <div class="group">${dist.map((d, i) => `<div class="dist"><span class="sw d${i}"></span><span class="mid">${d.group === 'Everyone else' ? 'Everyone else' : `Addresses ${d.group.replace('Top ', '')}`}</span><span class="end"><b>${d.percent.toFixed(1)}%</b><span class="muted small">${compact(d.amount)} BSTY</span></span></div>`).join('')}</div>
    <p class="foot" style="margin-top:8px">Richest addresses, ranked, from the explorer. One person or exchange can own many addresses.</p>` : ''}

    ${c.recent_blocks?.length ? `<h3>Latest blocks</h3><div class="group">${c.recent_blocks.map((b) => `<div class="blk"><b>${nf(b.height)}</b><span class="mid">${ago(b.time)}</span><span class="end">${nf(b.txs)} tx<span class="muted small">${bytesH(b.size)}</span></span></div>`).join('')}</div>` : ''}

    <h3>About the coin</h3>
    <dl class="kv">
      ${row('Algorithm', esc(c.facts?.algorithm || 'Yescrypt'))}
      ${row('Block target', dur(c.facts?.target_block_seconds || 600))}
      ${row('Running since', c.facts?.genesis_date ? new Date(c.facts.genesis_date + 'T00:00:00Z').toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }) : '—')}
      ${row('Premine', esc(c.facts?.premine || '—'))}
      ${row('Upgrades active', c.node?.deployments?.length ? esc(c.node.deployments.map((d) => ({ segwit: 'SegWit', taproot: 'Taproot', csv: 'CSV', bip34: 'BIP34', bip65: 'BIP65', bip66: 'BIP66' })[d] || d).join(', ')) : '—')}
      ${row('Transactions ever', nf(c.transactions))}
      ${row('Chain size', bytesH(c.size_on_disk))}
    </dl>
    <p class="foot">${sourceNote(c)}</p>`;
  });
  if (S.chain) netChart($('#n-chart'), S.chain.hashrate_history || []);
}

function networkPaint() {
  chainShell('Network', 'n', () => {
    const c = S.chain, ex = c.explorer;
    const behind = c.headers > c.height ? c.headers - c.height : 0;
    const agree = ex?.height != null ? ex.height - c.height : null;
    const maxV = Math.max(1, ...(c.versions || []).map((v) => v.peers));
    if (c.from === 'explorer') return `
    <div class="notice">${icon('info')}<span>Your wallet server isn\u2019t sharing network stats, so this is the public explorer\u2019s view of the network.</span></div>
    <div class="net-tiles">
      ${tile(ex?.connections != null ? nf(ex.connections) : '—', 'Explorer\u2019s peers')}
      ${tile(nf(c.height), 'Block height')}
      ${tile(hashFmt(c.hashrate), 'Hash rate')}
      ${tile(c.best_time ? ago(c.best_time) : '—', 'Last block')}
    </div>
    ${c.versions?.length ? `<h3>Software on the network</h3><div class="group">${c.versions.map((v) => `<div class="ver"><span class="mid">${esc(v.version)}</span><span class="bar"><i style="width:${(v.peers / maxV) * 100}%"></i></span><b>${v.peers}</b></div>`).join('')}</div>
    <p class="foot" style="margin-top:8px">Counted across the explorer\u2019s peers.</p>` : ''}
    <h3>The explorer\u2019s view</h3><dl class="kv">
      ${row('Block height', nf(ex?.height))}
      ${row('Difficulty', ex?.difficulty != null ? nf(ex.difficulty, 4) : '—')}
      ${row('Supply', ex?.supply != null ? `${nf(ex.supply)} BSTY` : '—')}
      ${row('Waiting transactions', nf(c.mempool?.count))}
    </dl>
    <p class="foot">${sourceNote(c)}</p>`;
    return `
    <div class="net-tiles">
      ${tile(nf(c.connections?.total), 'Peers', `${nf(c.connections?.outbound)} out, ${nf(c.connections?.inbound)} in`)}
      ${tile(ex?.connections != null ? nf(ex.connections) : '—', 'Explorer\u2019s peers')}
      ${tile(behind ? `${nf(behind)} behind` : 'In sync', 'Your server', agree != null ? (Math.abs(agree) <= 1 ? 'Agrees with the explorer' : `Explorer is ${Math.abs(agree)} blocks ${agree > 0 ? 'ahead' : 'behind'}`) : '')}
      ${tile(c.best_time ? ago(c.best_time) : '—', 'Last block')}
    </div>

    <h3>Your wallet server\u2019s node</h3>
    <dl class="kv">
      ${row('Software', esc((c.node?.version || '—').replace(/^\/|\/$/g, '')), c.node?.protocol ? `Protocol ${c.node.protocol}` : '')}
      ${row('Running for', dur(c.node?.uptime))}
      ${row('Data', c.node?.received != null ? `${bytesH(c.node.received)} in, ${bytesH(c.node.sent)} out` : '—', 'Since it started')}
      ${row('Reachable on', esc((c.node?.networks || []).map((n) => ({ ipv4: 'IPv4', ipv6: 'IPv6', onion: 'Tor', i2p: 'I2P', cjdns: 'CJDNS' })[n] || n).join(', ') || '—'))}
      ${row('Relay fee', c.node?.relay_fee != null ? `${nf(c.node.relay_fee * 1e5, 2)} sat/vB` : '—')}
      ${c.node?.indexes?.length ? row('Indexes', esc(c.node.indexes.join(', '))) : ''}
    </dl>

    ${c.versions?.length ? `<h3>Software on the network</h3><div class="group">${c.versions.map((v) => `<div class="ver"><span class="mid">${esc(v.version)}</span><span class="bar"><i style="width:${(v.peers / maxV) * 100}%"></i></span><b>${v.peers}</b></div>`).join('')}</div>
    <p class="foot" style="margin-top:8px">Counted across your server\u2019s peers${ex?.peers ? ' and the explorer\u2019s' : ''}.</p>` : ''}

    ${ex ? `<h3>The explorer\u2019s view</h3><dl class="kv">
      ${row('Block height', nf(ex.height))}
      ${row('Hash rate', hashFmt(ex.hashrate))}
      ${row('Difficulty', ex.difficulty != null ? nf(ex.difficulty, 4) : '—')}
      ${row('Supply', ex.supply != null ? `${nf(ex.supply)} BSTY` : '—')}
    </dl>` : ''}

    <h3>Peers <span class="muted">${c.connections?.outbound ?? 0} out, ${c.connections?.inbound ?? 0} in</span></h3>
    <div class="group">${(c.peers || []).map((x) => `<div class="peer"><div class="mid"><b>${esc(x.address)}</b><span>${esc(x.client || 'Unknown software')}${x.height != null && x.height >= 0 ? `, block ${x.height.toLocaleString()}` : ''}${x.connected ? `, ${dur(Date.now() / 1000 - x.connected)}` : ''}</span></div>
      <div class="end"><span class="dir ${x.inbound ? 'in' : 'out'}">${x.inbound ? 'In' : 'Out'}</span><span class="small muted">${x.ping_ms != null ? `${x.ping_ms} ms` : ''}</span></div></div>`).join('') || '<div class="empty">No peers right now.</div>'}</div>
    <p class="foot">${sourceNote(c)} Inbound addresses are shortened to protect the people running them.</p>`;
  });
}

/** One line of hash rate. Touch or drag to read a point; the caption shows the latest by default. */
function netChart(fig, pts) {
  const plot = $('.net-plot', fig), cap = $('.net-pick', fig);
  if (pts.length < 2) { plot.innerHTML = '<div class="empty">Not enough blocks yet.</div>'; return; }
  const W = Math.max(260, plot.clientWidth), H = 150, T = 10, B = 6;
  const max = Math.max(...pts.map((p) => p.hashrate)) * 1.1 || 1;
  const x = (i) => (i / (pts.length - 1)) * (W - 8) + 4, y = (v) => T + (1 - v / max) * (H - T - B);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.hashrate).toFixed(1)}`).join('');
  plot.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Hash rate from ${hashFmt(pts[0].hashrate)} to ${hashFmt(pts.at(-1).hashrate)}">
    <line class="g" x1="0" x2="${W}" y1="${y(max / 1.1)}" y2="${y(max / 1.1)}"/><line class="g" x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}"/>
    <path class="a" d="${d}L${x(pts.length - 1)},${y(0)}L${x(0)},${y(0)}Z"/><path class="l" d="${d}"/>
    <line class="x" y1="${T}" y2="${H - B}"/><circle class="p" r="5"/></svg>`;
  const svg = $('svg', plot), xl = $('.x', svg), dot = $('.p', svg);
  const pick = (i) => {
    const p = pts[i];
    xl.setAttribute('x1', x(i)); xl.setAttribute('x2', x(i)); dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(p.hashrate));
    xl.style.visibility = i === pts.length - 1 ? 'hidden' : 'visible';
    cap.innerHTML = `<b>${hashFmt(p.hashrate)}</b> at block ${p.height.toLocaleString()}${i === pts.length - 1 ? ' (latest)' : ''}`;
  };
  const at = (e) => { const r = svg.getBoundingClientRect(); return Math.max(0, Math.min(pts.length - 1, Math.round(((e.clientX - r.left - 4) / (W - 8)) * (pts.length - 1)))); };
  svg.addEventListener('pointerdown', (e) => pick(at(e)));
  svg.addEventListener('pointermove', (e) => { if (e.buttons || e.pointerType === 'mouse') pick(at(e)); });
  svg.addEventListener('pointerleave', () => pick(pts.length - 1));
  pick(pts.length - 1);
}

// ------------------------------------------------------------------ coins

/** Every coin (output) in the wallet: what it holds, and plain coins can be set aside. */
async function coinsView() {
  S.tab = 'coins';
  const sy = window.scrollY;
  let list;
  try { list = await invoke('coins'); } catch (e) {
    if (code(e) === 'LOCKED') return lockScreen();
    if (code(e) === 'SYNC') {
      for (let i = 0; i < 40 && S.syncing; i++) await new Promise((r) => setTimeout(r, 500)); // a refresh is already running
      await refresh().catch(() => {});
      try { list = await invoke('coins'); } catch (er) { list = null; S.coinsErr = msg(er); }
    } else { list = null; S.coinsErr = msg(e); }
  }
  if (S.tab !== 'coins') return;
  // Same rules as the wallet itself: "spendable" and "change" come from the wallet core.
  const assets = (c) => !!(c.inscriptions?.length || c.runes);
  const kind = (c) => (c.vault ? (c.inscriptions === null && !c.confirmations ? 'newvault' : 'vault') : assets(c) ? 'stray' : c.locked ? 'aside' : c.spendable ? 'spend' : 'wait');
  const sum = (k) => (list || []).filter((c) => kind(c) === k).reduce((a, c) => a + c.value, 0);
  const B = (v) => (S.hide ? '••••' : `${bsty(v)} BSTY`);
  const what = (c) => {
    const chips = [];
    for (const id of c.inscriptions || []) { const d = insDetails.get(id); chips.push(`<span class="cchip ins">Inscription ${d?.number != null ? `#${Number(d.number).toLocaleString()}` : ''}</span>`); }
    if (c.runes) chips.push('<span class="cchip rune">Runes</span>');
    if (!chips.length && kind(c) === 'newvault') chips.push('<span class="cchip">New, waiting to be indexed</span>');
    if (c.vault && !chips.length) chips.push('<span class="cchip">Plain BSTY in your vault</span>');
    if (!chips.length && kind(c) === 'wait') chips.push(c.confirmations ? '<span class="cchip">Not checked yet</span>' : '<span class="cchip">Waiting for a block</span>');
    if (!chips.length) chips.push('<span class="muted">Just BSTY</span>');
    return chips.join(' ');
  };
  const act = (c) => {
    const k = kind(c);
    if (k === 'stray') return c.confirmations ? `<button class="btn small primary" data-cvault>${icon('vault')}Move to vault</button>` : '';
    if (k === 'vault' || k === 'newvault') return '<span class="cchip ok">Safe in vault</span>';
    if (k === 'aside') return `<button class="btn small" data-cunlock="${esc(c.outpoint)}">Allow spending</button>`;
    if (k === 'spend') return `<button class="btn small ghost" data-clock="${esc(c.outpoint)}">Set aside</button>`;
    return '';
  };
  app.innerHTML = `${top('Coins', { back: 'co-back' })}
    ${!list ? `<div class="empty"><b>Couldn\u2019t load your coins</b>${esc(S.coinsErr || '')}<br><button class="btn small" id="co-retry" style="margin-top:12px">Try again</button></div>` : `
    <div class="net-tiles three">
      ${tile(S.hide ? '••••' : compact(sum('spend') / SAT, 4), 'Spendable, BSTY')}
      ${tile(S.hide ? '••••' : compact(list.filter((c) => assets(c) || kind(c) === 'newvault').reduce((a, c) => a + c.value, 0) / SAT, 4), 'With inscriptions or runes')}
      ${tile(S.hide ? '••••' : compact(sum('aside') / SAT, 4), 'Set aside, BSTY')}
    </div>
    ${list.some((c) => kind(c) === 'stray' && c.confirmations) ? `<div class="note warn vaultnote">Some coins with inscriptions or runes are in your payment wallet. They\u2019re never spent there, but your vault is safer. <button class="btn small primary" data-cvault>${icon('vault')}Move to vault</button></div>` : ''}
    <div class="group">${list.map((c) => `<div class="coinrow" data-k="${kind(c)}"><div class="mid"><b>${esc(B(c.value))}</b><span>${what(c)}</span><span class="small muted mono">${esc(short(c.address, 8))} \u00b7 ${c.confirmations ? `${c.confirmations.toLocaleString()} conf.` : 'unconfirmed'}</span></div><div class="end">${act(c)}</div></div>`).join('') || '<div class="empty">No coins yet. Receive some BSTY to see them here.</div>'}</div>
    <p class="foot">Coins with inscriptions or runes, and everything in your vault, are never used to pay. Set aside any other coin to keep it out of payments too.</p>`}`;
  $('#co-back').addEventListener('click', () => go('settings'));
  $('#co-retry')?.addEventListener('click', () => coinsView());
  $$('[data-cvault]').forEach((b) => b.addEventListener('click', () => vaultAction('move')));
  $$('[data-clock],[data-cunlock]').forEach((b) => b.addEventListener('click', async () => {
    const lock = !!b.dataset.clock;
    try { await invoke('lock_coin', { outpoint: b.dataset.clock || b.dataset.cunlock, locked: lock }); toast(lock ? 'Set aside: payments won\u2019t use this coin' : 'This coin can be spent again'); coinsView(); }
    catch (e) { toast(msg(e)); }
  }));
  window.scrollTo(0, sy);
  // inscription numbers, asked for once each
  S.insAsked ||= new Set();
  const missing = (list || []).flatMap((c) => c.inscriptions || []).filter((id) => !insDetails.has(id) && !S.insAsked.has(id)).slice(0, 60);
  missing.forEach((id) => S.insAsked.add(id));
  if (missing.length) invoke('ins_details', { ids: missing }).then((ds) => { const got = (ds || []).filter((d) => d?.id && !insDetails.has(d.id)); got.forEach((d) => insDetails.set(d.id, d)); if (got.length && S.tab === 'coins') coinsView(); }).catch(() => {});
}

// ------------------------------------------------------------------ settings

function settings() {
  const t = S.ticker;
  app.innerHTML = `${top('More')}
    <div class="list">
      <button class="item" id="st-contacts">${icon('person')}Contacts<span class="end">${S.contacts?.length || ''}</span></button>
      <button class="item" id="st-coins">${icon('coins')}Coins</button>
      <button class="item" id="st-stats">${icon('stats')}Chain stats<span class="end">${S.chain?.height ? `Block ${S.chain.height.toLocaleString()}` : ''}</span></button>
      <button class="item" id="st-net">${icon('pulse')}Network<span class="end">${S.chain?.connections?.total != null ? `${S.chain.connections.total} peers` : ''}</span></button>
      <button class="item" id="st-mkt">${icon('chart')}Price and markets<span class="end">${t?.lastUsd ? usd(t.lastUsd) : ''}</span></button>
      <button class="item" id="st-site">${icon('globe')}BSTY Ordinals website</button>
    </div>
    <h3>Security</h3>
    <div class="list">
      <button class="item" id="st-words">${icon('key')}See recovery words</button>
      <button class="item" id="st-lock">${icon('lock')}Lock now</button>
    </div>
    <h3>Appearance</h3>
    <div class="list"><label class="item switchrow" for="st-spark">${icon('spark')}<span class="lab">Spark around the edge</span><input type="checkbox" role="switch" id="st-spark" class="switch" ${S.sparkOn ? 'checked' : ''}></label>
      ${S.sparkOn && reduceMotion.matches ? `<label class="item switchrow sub" for="st-spark-force"><span class="lab2"><b>Show it while animations are off</b><span>Animations are turned off on this phone (in accessibility, battery saver or developer settings), so the spark is ${S.sparkForce ? 'shown because of this switch' : 'hidden'}.</span></span><input type="checkbox" role="switch" id="st-spark-force" class="switch" ${S.sparkForce ? 'checked' : ''}></label>` : ''}</div>
    <h3>Connection</h3>
    <div class="list"><button class="item" id="st-server">${icon('server')}<span class="lab">Wallet server</span><span class="end">${esc((S.status?.server || '').replace(/^https?:\/\//, ''))}</span></button></div>
    <h3>This phone</h3>
    <div class="list"><button class="item danger" id="st-del">${icon('trash')}Remove wallet from this phone</button></div>
    <p class="foot">GlobalBoost Wallet ${esc(S.status?.version || '')}. Your keys never leave this phone.</p>`;
  $('#st-mkt').addEventListener('click', () => { S.tab = 'markets'; markets(); window.scrollTo(0, 0); });
  $('#st-net').addEventListener('click', () => { window.scrollTo(0, 0); networkView(true); });
  $('#st-coins').addEventListener('click', () => { window.scrollTo(0, 0); coinsView(); });
  $('#st-stats').addEventListener('click', () => { window.scrollTo(0, 0); statsView(true); });
  $('#st-contacts').addEventListener('click', () => { contactsView(); window.scrollTo(0, 0); });
  $('#st-lock').addEventListener('click', async () => { await invoke('lock'); lockScreen(); });
  $('#st-spark').addEventListener('change', (e) => { S.sparkOn = e.currentTarget.checked; try { localStorage.setItem('gb.spark', S.sparkOn ? '1' : '0'); } catch { /* ignore */ } applySpark(); settings(); });
  $('#st-spark-force')?.addEventListener('change', (e) => { S.sparkForce = e.currentTarget.checked; try { localStorage.setItem('gb.sparkForce', S.sparkForce ? '1' : '0'); } catch { /* ignore */ } applySpark(); settings(); });
  $('#st-site').addEventListener('click', () => openUrl('https://ordinals.globalboo.st'));
  $('#st-words').addEventListener('click', async () => {
    const pw = await askPassword('See recovery words', 'Make sure no one can see your screen.');
    if (pw == null) return;
    try {
      const w = (await invoke('reveal_words', { password: pw })).split(' ');
      sheet(`<h2>Recovery words</h2><ol class="words">${w.map((x) => `<li>${esc(x)}</li>`).join('')}</ol><div class="actions"><button class="btn primary" data-x>Done</button></div>`,
        (box, close) => $('[data-x]', box).addEventListener('click', () => close()));
    } catch (e) { toast(msg(e)); }
  });
  $('#st-server').addEventListener('click', () => sheet(`<h2>Wallet server</h2><p class="muted">It reads the blockchain for this wallet and passes on the transactions you sign. It never sees your keys.</p>
    <div class="field"><input id="sv" type="url" class="mono" value="${esc(S.status?.server || '')}"><div class="err" id="sv-err"></div></div>
    <div class="actions"><button class="btn" id="sv-reset">Use default</button><button class="btn primary" id="sv-ok">Save</button></div>`,
  (box, close) => {
    const save = async (url) => { try { await invoke('set_server', { url }); S.status = await invoke('status'); close(); settings(); refresh(); toast('Saved'); } catch (e) { $('#sv-err', box).textContent = msg(e); } };
    $('#sv-ok', box).addEventListener('click', () => save($('#sv', box).value));
    $('#sv-reset', box).addEventListener('click', () => save(''));
  }));
  $('#st-del').addEventListener('click', async () => {
    const pw = await askPassword('Remove wallet', 'Your BSTY stays on the blockchain. You can only get it back with your 12 recovery words. Enter your password to remove the wallet from this phone.');
    if (pw == null) return;
    try { await invoke('delete_wallet', { password: pw }); S.data = null; S.contacts = []; toast('Wallet removed'); boot(); } catch (e) { toast(msg(e)); }
  });
}

// ------------------------------------------------------------------ inscription vault

// "move": inscriptions in the payment wallet → vault. "sweep": plain BSTY in the vault → wallet.
async function vaultAction(kind) {
  if (S.vaultBusy) return; // a second tap while the sheet is being prepared
  S.vaultBusy = true;
  try { return await vaultActionInner(kind); } finally { S.vaultBusy = false; }
}
async function vaultActionInner(kind) {
  if (!S.fees) { try { S.fees = await invoke('fees'); } catch { /* defaults */ } }
  const feeRate = S.fees?.normal || 2;
  let p;
  try { p = await invoke('preview_vault', { request: { kind, feeRate } }); }
  catch (e) {
    if (code(e) === 'LOCKED') return lockScreen();
    toast(code(e) === 'FUNDS' && kind === 'move' ? 'You need a little BSTY in your wallet to pay the network fee.' : msg(e));
    return;
  }
  const ok = await sheet(kind === 'move'
    ? `<div class="who"><span class="avatar big vaulty" aria-hidden="true">${icon('vault')}</span><h2 style="margin:0">Move ${p.inscriptions === 1 ? 'your inscription' : `${p.inscriptions} inscriptions`} to the vault?</h2></div>
      <p class="muted">They\u2019re in your payment wallet now. In the vault, a payment or a fee can never spend them. Each one keeps its postage, and the network fee is paid from your BSTY.</p>
      <dl class="kv"><dt>Moving</dt><dd>${p.inscriptions === 1 ? 'One inscription' : `${p.inscriptions} inscriptions`}${p.outputs !== p.inscriptions ? `, on ${p.outputs} outputs` : ''}</dd><dt>Network fee</dt><dd>${esc(bsty(p.fee))} BSTY</dd></dl>`
    : `<h2>Move ${esc(bsty(p.amount + p.fee))} BSTY to your wallet?</h2>
      <p class="muted">This BSTY was sent to your inscription vault, so you can\u2019t spend it yet. Moving it puts it with the rest of your BSTY. Your inscriptions stay in the vault.</p>
      <dl class="kv"><dt>You get</dt><dd class="tot">${esc(bsty(p.amount))} BSTY</dd><dt>Network fee</dt><dd>${esc(bsty(p.fee))} BSTY</dd></dl>`,
  (box, close) => {
    box.insertAdjacentHTML('beforeend', `<div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="v-go">${kind === 'move' ? 'Move to vault' : 'Move to wallet'}</button></div>`);
    $('[data-x]', box).addEventListener('click', () => close(false)); $('#v-go', box).addEventListener('click', () => close(true));
  });
  if (!ok) return;
  const back = S.tab;
  showTabs(false); app.innerHTML = working(kind === 'move' ? 'Moving your inscriptions into the vault…' : 'Moving BSTY to your wallet…');
  try {
    const r = await invoke('vault_move', { request: { kind, feeRate } });
    S.tab = 'vault-done'; showTabs(true);
    app.innerHTML = doneScreen({ title: kind === 'move' ? 'On the way to the vault' : 'Moved to your wallet',
      text: kind === 'move' ? 'Your inscriptions arrive in the vault with the next block, usually in about 10 minutes.' : 'It\u2019s spendable after the next block, usually in about 10 minutes.',
      rows: `<dt>Network fee</dt><dd>${esc(bsty(r.fee))} BSTY</dd><dt>Transaction</dt><dd class="mono small">${esc(short(r.txid, 10))}</dd>`,
      buttons: `<button class="btn primary block" id="d-back">Done</button>` });
    $('#d-back').addEventListener('click', () => go(back === 'inscriptions' ? 'inscriptions' : 'home'));
    refresh();
  } catch (e) {
    showTabs(true);
    if (code(e) === 'LOCKED') return lockScreen();
    go(back === 'inscriptions' ? 'inscriptions' : 'home'); toast(msg(e));
  }
}
const strayNote = (n) => `<div class="note warn vaultnote"><b>${n === 1 ? 'One inscription isn\u2019t' : `${n} inscriptions aren\u2019t`} in your vault.</b> ${n === 1 ? 'It\u2019s' : 'They\u2019re'} in your payment wallet, where you could lose ${n === 1 ? 'it' : 'them'} by mistake. Move ${n === 1 ? 'it' : 'them'} to the vault so ${n === 1 ? 'it\u2019s' : 'they\u2019re'} never spent.<br><button class="btn small primary" data-vault="move">${icon('vault')}Move to vault</button></div>`;

// ------------------------------------------------------------------ contacts

function contactRow(c) {
  return `<button class="item" data-c="${esc(c.address)}"><span class="avatar" aria-hidden="true">${esc([...c.name][0].toUpperCase())}</span><span class="lab"><b>${esc(c.name)}</b><span class="mono">${esc(short(c.address, 6))}</span></span></button>`;
}

async function pickContact(onPick) {
  const list = await loadContacts();
  sheet(`<h2>Pay a contact</h2>
    ${list.length ? `<div class="list contacts">${list.map(contactRow).join('')}</div>`
      : '<div class="empty"><b>No contacts yet</b>After you send to an address you can save it as a contact. You can also add one in More, Contacts.</div>'}
    <div class="actions"><button class="btn" data-x>Close</button></div>`,
  (box, close) => {
    $('[data-x]', box).addEventListener('click', () => close());
    $$('[data-c]', box).forEach((b) => b.addEventListener('click', () => { close(); onPick(list.find((c) => c.address === b.dataset.c)); }));
  });
}

// Add or change a contact. `c` = { name?, address? }; editing when c.name is set.
function editContact(c, after) {
  const editing = !!c.name;
  sheet(`<h2>${editing ? 'Edit contact' : 'New contact'}</h2>
    <div class="field"><label class="lbl" for="ct-name">Name</label><input id="ct-name" type="text" maxlength="40" autocomplete="off" value="${esc(c.name || '')}"><div class="err" id="ct-name-err"></div></div>
    <div class="field"><label class="lbl" for="ct-addr">Address</label><input id="ct-addr" class="mono" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="gb1… address" value="${esc(c.address || '')}">
      <div class="tools"><button class="btn small" id="ct-paste">${icon('paste')}Paste</button><button class="btn small" id="ct-scan">${icon('scan')}Scan</button></div><div class="err" id="ct-addr-err"></div></div>
    ${editing ? `<button class="btn danger block" id="ct-del" style="margin-top:4px">${icon('trash')}Delete contact</button>` : ''}
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="ct-ok">Save</button></div>`,
  (box, close) => {
    const name = $('#ct-name', box), addr = $('#ct-addr', box);
    setTimeout(() => (c.address && !editing ? name : name).focus(), 50);
    const setAddr = (t) => { const p = parsePayment(t); if (p) addr.value = p.address; $('#ct-addr-err', box).textContent = ''; };
    $('#ct-paste', box).addEventListener('click', async () => { try { setAddr(await navigator.clipboard.readText()); } catch { toast('Nothing to paste'); } });
    $('#ct-scan', box).addEventListener('click', async () => { const t = await scanQr(); if (t) setAddr(t); });
    $('[data-x]', box).addEventListener('click', () => close());
    $('#ct-del', box)?.addEventListener('click', async () => {
      S.contacts = await invoke('delete_contact', { address: c.address }); close(); toast(`Deleted ${c.name}`); after?.();
    });
    $('#ct-ok', box).addEventListener('click', async () => {
      $('#ct-name-err', box).textContent = ''; $('#ct-addr-err', box).textContent = '';
      try {
        S.contacts = await invoke('save_contact', { name: name.value, address: parsePayment(addr.value)?.address || '', replace: editing ? c.address : null });
        close(); toast(editing ? 'Contact saved' : `Saved ${name.value.trim()}`); after?.();
      } catch (e) {
        if (code(e) === 'LOCKED') { close(); return lockScreen(); }
        (code(e) === 'NAME' ? $('#ct-name-err', box) : $('#ct-addr-err', box)).textContent = msg(e);
      }
    });
  });
}

async function contactsView() {
  S.tab = 'contacts';
  const list = await loadContacts();
  if (S.tab !== 'contacts') return;
  app.innerHTML = `${top('Contacts', { back: 'c-back', tools: `<button class="btn small primary" id="c-add">${icon('plus')}Add</button>` })}
    ${list.length ? `<div class="list contacts">${list.map(contactRow).join('')}</div><p class="foot">Contacts are kept on this phone with your wallet.</p>`
      : '<div class="empty"><b>No contacts yet</b>Save the people you pay often, so you don\u2019t have to paste their address each time.</div>'}`;
  $('#c-back').addEventListener('click', () => go('settings'));
  $('#c-add').addEventListener('click', () => editContact({}, contactsView));
  $$('[data-c]').forEach((b) => b.addEventListener('click', () => {
    const c = list.find((x) => x.address === b.dataset.c);
    sheet(`<div class="who"><span class="avatar big" aria-hidden="true">${esc([...c.name][0].toUpperCase())}</span><h2 style="margin:0">${esc(c.name)}</h2></div>
      <dl class="kv"><dt>Address</dt><dd class="chunks">${chunks(c.address)}</dd></dl>
      <div class="actions"><button class="btn" id="cs-edit">Edit</button><button class="btn" id="cs-copy">${icon('copy')}Copy</button></div>
      <button class="btn primary block" id="cs-pay" style="margin-top:10px">${icon('out')}Pay ${esc(c.name)}</button>`,
    (box, close) => {
      $('#cs-edit', box).addEventListener('click', () => { close(); editContact(c, contactsView); });
      $('#cs-copy', box).addEventListener('click', () => copy(c.address, 'Address copied'));
      $('#cs-pay', box).addEventListener('click', () => { close(); sendForm.to = c.address; go('send'); });
    });
  }));
}

// ------------------------------------------------------------------ auto-lock

let hiddenAt = 0;
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (hiddenAt && Date.now() - hiddenAt > AUTO_LOCK_MS && S.status?.exists) { await invoke('lock'); lockScreen(); }
  else if (!tabs.hidden) refresh();
});

window.__gbm = { S, invoke };
boot().catch((e) => { app.innerHTML = `<div class="note err">${esc(msg(e))}</div>`; });
