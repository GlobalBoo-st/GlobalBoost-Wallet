// GlobalBoost Wallet popup: the wallet itself, and the approval windows websites open.
import qrcode from './vendor/qrcode.js';
const app = document.getElementById('app');
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const SAT = 100_000_000;
const EXPLORER = 'https://xxplorer.globalboo.st/tx/';
const ORD_SITE = 'https://ordinals.globalboo.st';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const code = (e) => (String(e?.message ?? e).match(/^([A-Z]+):/) || [])[1] || '';
const msg = (e) => String(e?.message || e).replace(/^[A-Z]+:\s*/, '');
const short = (s, n = 8) => (String(s).length > n * 2 + 1 ? `${String(s).slice(0, n)}…${String(s).slice(-n)}` : String(s));
const chunks = (a) => String(a).match(/.{1,4}/g).map((g) => `<span class="g">${esc(g)}</span>`).join('<wbr>');
const num = (n) => (n === null || n === undefined ? '' : `#${Number(n).toLocaleString()}`);

function bsty(sats, { sign = false } = {}) {
  const neg = sats < 0; const v = Math.abs(sats) / SAT;
  let s = v.toFixed(8).replace(/0{1,6}$/, '');
  const [i, f] = s.split('.');
  s = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? '.' + f : '');
  return (neg ? '−' : sign ? '+' : '') + s;
}
function bigBsty(sats) { const [i, f] = bsty(sats).split('.'); return `${esc(i)}${f ? `<span class="dec">.${esc(f)}</span>` : ''}`; }
function usd(sats) {
  if (!S.price?.usd) return '';
  const v = (sats / SAT) * S.price.usd;
  return v.toLocaleString(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: v < 1 ? 4 : 2, maximumFractionDigits: v < 1 ? 4 : 2 });
}
const tokenAmt = (s) => { const n = Number(s); return Number.isFinite(n) ? n.toLocaleString(undefined, { maximumFractionDigits: 8 }) : esc(s); };

// Commands that sign or send: the spark speeds up (a second light joins) while they run and the
// window's edge flashes green when one succeeds.
const SPARK_BUSY = new Set(['send', 'sendInscriptions', 'inscribe', 'finishInscription', 'brc20Transfer', 'vaultMove', 'replace', 'approval:run', 'signMessage', 'create', 'addWallet']);
let busyCount = 0;
function sparkFlash() { document.body.classList.remove('flash-ok'); void document.body.offsetWidth; document.body.classList.add('flash-ok'); setTimeout(() => document.body.classList.remove('flash-ok'), 950); }
function call(cmd, args = {}) {
  if (!SPARK_BUSY.has(cmd)) return callRaw(cmd, args);
  busyCount++; document.body.classList.add('busy');
  return callRaw(cmd, args).then((r) => { sparkFlash(); return r; }).finally(() => { if (--busyCount === 0) document.body.classList.remove('busy'); });
}
function callRaw(cmd, args = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ cmd, args }, (r) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      if (!r) return reject(new Error('No answer from the wallet.'));
      if (r.error) reject(new Error(r.error)); else resolve(r.result);
    });
  });
}

const ICONS = {
  in: '<path d="M12 5v14M6 13l6 6 6-6"/>', out: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  wait: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2"/>', refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/>',
  back: '<path d="M15 5l-7 7 7 7"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', ext: '<path d="M14 5h5v5M19 5l-8 8M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', copy: '<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a1 1 0 0 0-1-1H6a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h2"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/>', key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2"/>',
  server: '<rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/><path d="M8 7.5h.01M8 16.5h.01"/>', trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',
  timer: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 2M9.5 3h5"/>', paste: '<rect x="6" y="5" width="12" height="15" rx="2"/><path d="M9 5V4h6v1M9 11h6M9 15h4"/>',
  no: '<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  hide: '<path d="M4 4l16 16M9.9 6A9.6 9.6 0 0 1 12 5.5C18 5.5 21.5 12 21.5 12a17 17 0 0 1-3 3.7M6.3 7.7A16.4 16.4 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4-.9"/>',
  vault: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M12 9v-1M12 16v-1M7 19v1.5M17 19v1.5"/>',
  book: '<path d="M5 4.5h11a2 2 0 0 1 2 2V20H7a2 2 0 0 1-2-2z"/><path d="M5 18a2 2 0 0 1 2-2h11"/>', coins: '<ellipse cx="9" cy="7" rx="5.5" ry="2.5"/><path d="M3.5 7v4c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5V7"/><path d="M9.5 16.4c.9 1 2.9 1.6 5 1.6 3 0 5.5-1.1 5.5-2.5v-4c0-1.2-1.8-2.2-4.3-2.4"/>',
  pen: '<path d="M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10z"/><path d="M14 7l3 3"/>', shield: '<path d="M12 3.5l7 3v5c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9v-5z"/><path d="M9 12l2 2 4-4"/>',
  chart: '<path d="M4 19h16M6.5 15l4-4.5 3 3 5-6"/>', user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5c1-3.5 3.8-5 7-5s6 1.5 7 5"/>',
  bolt: '<path d="M13 3L5.5 13H12l-1 8 7.5-10H12z"/>', image: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.7"/><path d="M4.5 17l5-4.5 3.5 3 2.5-2 4 3.5"/>',
};
const icon = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
const spinOr = (busy, n) => (busy ? '<span class="spin"></span>' : icon(n));
const top = (title, { back = '', tools = '', mark = false } = {}) =>
  `<header class="top">${back ? `<button class="btn icon" id="${back}" aria-label="Back">${icon('back')}</button>` : ''}${mark ? '<img class="mark" src="img/globalboost-g.svg" alt="">' : ''}<h1>${esc(title)}</h1>${tools}</header>`;
const working = (text) => `<div class="working"><span class="spin"></span><p>${esc(text)}</p></div>`;

let toastTimer;
function toast(text, kind = 'ok') {
  const t = $('#toast');
  t.className = `toast ${kind}`;
  t.innerHTML = `${kind === 'err' ? '' : icon('check')}<span>${esc(text)}</span>`;
  void t.offsetWidth; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), kind === 'err' ? 4200 : 2400);
}
/** Copy, and let the button itself say so for a moment (falls back to a toast). */
async function copy(text, what = 'Copied', btn = null) {
  try { await navigator.clipboard.writeText(text); }
  catch { return toast('Copy failed', 'err'); }
  if (!btn) return toast(what);
  if (!btn.dataset.label) btn.dataset.label = btn.innerHTML;
  btn.classList.add('copied'); btn.innerHTML = `${icon('check')}Copied`;
  clearTimeout(btn._t); btn._t = setTimeout(() => { btn.classList.remove('copied'); btn.innerHTML = btn.dataset.label; }, 1600);
}
function qrSvg(text) { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); }
const openTab = (url) => chrome.tabs.create({ url });

function sheet(html, onMount) {
  return new Promise((resolve) => {
    const prev = document.activeElement;
    const scrim = document.createElement('div');
    scrim.className = 'scrim';
    scrim.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
    document.body.appendChild(scrim);
    const box = scrim.firstElementChild;
    const h = box.querySelector('h2');
    if (h) { h.id = 'sheet-title'; box.setAttribute('aria-labelledby', 'sheet-title'); }
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(null); }
      if (e.key === 'Tab') {
        const f = $$('button:not([disabled]),input:not([type=hidden]),textarea,select,a[href],summary', box);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
        else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
      }
    };
    const close = (v) => { scrim.remove(); document.removeEventListener('keydown', onKey, true); prev?.focus?.(); resolve(v); };
    document.addEventListener('keydown', onKey, true);
    scrim.addEventListener('click', (e) => { if (e.target === scrim) close(null); });
    $$('[data-x]', box).forEach((b) => b.addEventListener('click', () => close(null)));
    onMount?.(box, close);
    if (!box.contains(document.activeElement)) (box.querySelector('input:not([readonly]),textarea') || box).focus();
  });
}
const closeSheets = () => $$('.scrim').forEach((s) => s.remove());

function doneScreen({ title, text, rows, buttons }) {
  return `<div class="done"><div class="tick">${icon('check')}</div><h1>${esc(title)}</h1><p class="muted">${text}</p></div>
    <div class="after"><dl class="kv">${rows}</dl></div>${buttons}`;
}

function feeSeg(current, fees) {
  const names = { economy: 'Slow', normal: 'Normal', fast: 'Fast' };
  return `<div class="seg" role="group" aria-label="Network fee">${['economy', 'normal', 'fast'].map((f) => `<button type="button" data-fee="${f}" aria-pressed="${current === f}">${names[f]}<small>${fees ? `${fees[f]} sat/vB` : '&nbsp;'}</small></button>`).join('')}</div>`;
}
function bindFees(root, onPick) {
  $$('[data-fee]', root).forEach((x) => x.addEventListener('click', () => { $$('[data-fee]', root).forEach((y) => y.setAttribute('aria-pressed', String(y === x))); onPick(x.dataset.fee); }));
}

// ------------------------------------------------------------------ 3D splash (as in the Android wallet)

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
  return `<div class="splash${compact ? ' compact' : ''}" aria-hidden="true"><div class="sp-glow"></div><div class="sp-stars"></div><div class="sp-stage">
    ${compact ? '' : `<div class="sp-card left"><div class="sp-media brc"><b>BSTY</b><span class="op">mint</span><small>1,000</small></div><div class="sp-cap"><b>#2,002</b><small>BRC-20</small></div></div>
    <div class="sp-card right"><div class="sp-media">${pixelArt()}</div><div class="sp-cap"><b>#1,337</b><small>image</small></div></div>`}
    <div class="sp-coin"><div class="coin"><div class="face front"><img src="img/globalboost-g.svg" alt=""></div>${edge}<div class="face back"><span>BSTY</span></div></div></div><div class="sp-floor"></div></div></div>`;
}
function tiltSplash() {
  const st = $('.sp-stage'); if (!st || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.addEventListener('pointermove', (e) => {
    st.style.setProperty('--tx', `${(e.clientX / innerWidth * 2 - 1) * 9}deg`); st.style.setProperty('--ty', `${(e.clientY / innerHeight * 2 - 1) * 7}deg`);
  });
}

// ------------------------------------------------------------------ navigation

const S = { status: null, data: null, tab: 'home', syncing: false, syncError: '', price: null, contacts: null };
function showTabs(on) { $('#tabs').hidden = !on; document.body.classList.toggle('no-tabs', !on); }
const SCREENS = {};
function go(tab, ...args) {
  $('#toast').classList.remove('show');
  closeSheets();
  S.tab = tab; showTabs(!['send', 'receive'].includes(tab));
  $$('#tabs [data-tab]').forEach((b, i) => { b.setAttribute('aria-current', b.dataset.tab === tab ? 'page' : 'false'); if (b.dataset.tab === tab) $('#tabs').style.setProperty('--ti', i); });
  SCREENS[tab](...args);
  window.scrollTo(0, 0);
}
$$('#tabs [data-tab]').forEach((b) => b.addEventListener('click', () => go(b.dataset.tab)));

function applySpark() { document.body.classList.toggle('no-spark', !S.sparkOn); }
async function boot() {
  S.sparkOn = (await chrome.storage.local.get('spark')).spark !== false;
  applySpark();
  S.status = await call('status');
  const m = location.hash.match(/^#approve=([\w-]+)$/);
  if (m) { document.body.classList.add('window'); return approve(m[1]); }
  if (!S.status.exists) return welcome();
  if (!S.status.unlocked) return unlockScreen();
  enter();
}
function enter() { tok.data = null; tok.runes = {}; tok.error = ''; gal.filter = 'all'; go('home'); refresh(); }
const rerender = () => { if (['home', 'ins', 'tokens'].includes(S.tab)) SCREENS[S.tab](); };

async function refresh() {
  S.syncing = true; S.syncError = '';
  rerender();
  call('price').then((p) => { S.price = p; if (S.tab === 'home') home(); }).catch(() => {});
  const acct = S.status?.account?.address;
  let data = null;
  try { data = await call('sync'); }
  catch (e) { if (code(e) === 'LOCKED') return unlockScreen(); if (acct === S.status?.account?.address) S.syncError = msg(e); }
  if (acct !== S.status?.account?.address) return; // the account changed while this was loading
  if (data) S.data = data;
  S.syncing = false;
  rerender();
}

// ------------------------------------------------------------------ setup

let newWords = null;
function welcome() {
  showTabs(false);
  app.innerHTML = `${splash()}<div class="splash-copy"><h1 class="splash-title"><span class="grad">BSTY in your browser</span></h1>
    <p>Send and receive BSTY, and connect to GlobalBoost websites. Your keys are made here and never leave your browser.</p></div>
    <div class="stack"><button class="btn primary block" id="w-new">Create a wallet</button><button class="btn block" id="w-restore">I already have a wallet</button></div>`;
  tiltSplash();
  $('#w-new').addEventListener('click', showWords);
  $('#w-restore').addEventListener('click', restoreScreen);
}

async function showWords() {
  newWords ||= (await chrome.storage.session.get('newWords')).newWords || null;
  if (!newWords) { newWords = await call('newWords'); await chrome.storage.session.set({ newWords }); }
  app.innerHTML = `${top('Write these down', { back: 'x-back' })}
    <p class="lead small">Copy all 12 words onto paper, in order, and keep it somewhere safe.</p>
    <div class="note warn">Anyone with these words can take your BSTY. Never type them into a website, send them to anyone, or take a screenshot.</div>
    <ol class="words">${newWords.split(' ').map((w) => `<li>${esc(w)}</li>`).join('')}</ol>
    <label class="check"><input type="checkbox" id="w-ok"> I wrote down all 12 words, in order</label>
    <button class="btn primary block" id="w-next" disabled>Continue</button>`;
  $('#x-back').addEventListener('click', welcome);
  $('#w-ok').addEventListener('change', (e) => { $('#w-next').disabled = !e.target.checked; });
  $('#w-next').addEventListener('click', verifyWords);
}

function verifyWords() {
  const words = newWords.split(' ');
  const pick = [];
  while (pick.length < 3) { const i = crypto.getRandomValues(new Uint32Array(1))[0] % 12; if (!pick.includes(i)) pick.push(i); }
  pick.sort((a, b) => a - b);
  app.innerHTML = `${top('Check your paper', { back: 'x-back' })}<p class="lead small">Type these three words from what you wrote down.</p>
    ${pick.map((i) => `<div class="field"><label class="lbl" for="v${i}">Word ${i + 1}</label><input id="v${i}" type="text" autocomplete="off" autocapitalize="none" spellcheck="false"></div>`).join('')}
    <div class="err" id="v-err"></div>
    <div class="row"><button class="btn" id="v-back">See words</button><button class="btn primary grow" id="v-ok">Check</button></div>`;
  $('#x-back').addEventListener('click', showWords); $('#v-back').addEventListener('click', showWords);
  $('#v-ok').addEventListener('click', () => {
    if (pick.every((i) => $(`#v${i}`).value.trim().toLowerCase() === words[i])) setPassword(null);
    else $('#v-err').textContent = 'That doesn\u2019t match. Check your paper and try again.';
  });
}

function restoreScreen() {
  app.innerHTML = `${top('Restore a wallet', { back: 'x-back' })}
    <p class="lead small">Type or paste your 12 recovery words, in order, separated by spaces. It\u2019s the same wallet as on your phone.</p>
    <div class="field"><label class="lbl" for="r-words">Recovery words</label><textarea id="r-words" class="wordsbox" rows="4" autocomplete="off" autocapitalize="none" spellcheck="false"></textarea><div class="err" id="r-err"></div></div>
    <button class="btn primary block" id="r-go">Continue</button>
    <p class="hint">Your words are checked here and saved encrypted with the password you choose next. They never leave your browser.</p>`;
  $('#x-back').addEventListener('click', welcome);
  $('#r-words').focus();
  $('#r-go').addEventListener('click', async () => {
    const words = $('#r-words').value;
    try { await call('checkWords', { words }); setPassword(words); }
    catch (e) { $('#r-err').textContent = msg(e); }
  });
}

function setPassword(restoreWords) {
  const restoring = restoreWords !== null;
  app.innerHTML = `${top('Choose a password', { back: 'x-back' })}<p class="lead small">You\u2019ll use it to open the wallet in this browser. If you forget it, your 12 words still bring your BSTY back.</p>
    <div class="field"><label class="lbl" for="p1">Password</label><input id="p1" type="password" autocomplete="new-password"><div class="hint">At least 8 characters.</div></div>
    <div class="field"><label class="lbl" for="p2">Type it again</label><input id="p2" type="password" autocomplete="new-password"></div>
    <div class="err" id="p-err"></div>
    <button class="btn primary block" id="p-ok">${restoring ? 'Restore wallet' : 'Create wallet'}</button>`;
  $('#x-back').addEventListener('click', restoring ? restoreScreen : showWords);
  $('#p1').focus();
  $('#p-ok').addEventListener('click', async (ev) => {
    const a = $('#p1').value, b = $('#p2').value, err = $('#p-err');
    if (a.length < 8) { err.textContent = 'Use at least 8 characters.'; return; }
    if (a !== b) { err.textContent = 'The two passwords don\u2019t match.'; return; }
    const btn = ev.currentTarget; btn.disabled = true; btn.innerHTML = `<span class="spin"></span> ${restoring ? 'Restoring…' : 'Creating…'}`;
    try {
      // Pass the words from this screen: Chrome stops the background worker when it's idle,
      // so it may not remember words it made a few minutes ago.
      const words = restoring ? restoreWords : newWords;
      if (!words) throw new Error('Start again: the recovery words were cleared.');
      await call('create', { password: a, words });
      newWords = null; await chrome.storage.session.remove('newWords'); S.status = await call('status');
      toast(restoring ? 'Wallet restored' : 'Wallet created'); enter();
    } catch (e) { err.textContent = msg(e); btn.disabled = false; btn.textContent = restoring ? 'Restore wallet' : 'Create wallet'; }
  });
}

function unlockForm(after) {
  return (root = app) => {
    const go2 = async () => {
      const b = $('#u-go', root); b.disabled = true; b.innerHTML = '<span class="spin"></span> Unlocking…';
      try { await call('unlock', { password: $('#u-pw', root).value }); S.status = await call('status'); after(); }
      catch (e) { $('#u-err', root).textContent = msg(e); b.disabled = false; b.textContent = 'Unlock'; $('#u-pw', root).select(); }
    };
    $('#u-go', root).addEventListener('click', go2);
    $('#u-pw', root).addEventListener('keydown', (e) => { if (e.key === 'Enter') go2(); });
    $('#u-pw', root).focus();
  };
}
const unlockFields = `<div class="field"><label class="lbl" for="u-pw">Password</label><input id="u-pw" type="password" autocomplete="current-password"><div class="err" id="u-err"></div></div>
  <button class="btn primary block" id="u-go">Unlock</button>`;

function unlockScreen() {
  S.tab = 'locked'; S.data = null; showTabs(false);
  app.innerHTML = `${splash(true)}<div class="splash-copy"><h1 class="splash-title"><span class="grad">Welcome back</span></h1><p>Enter your password to open your wallet.</p></div>${unlockFields}`;
  tiltSplash();
  unlockForm(enter)();
}

// ------------------------------------------------------------------ wallet

function dayName(t) {
  if (!t) return 'Waiting for a block';
  const d = new Date(t * 1000), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
}

const strayNote = (n) => `<div class="note warn vaultnote"><b>${n === 1 ? 'One inscription isn\u2019t' : `${n} inscriptions aren\u2019t`} in your vault.</b> ${n === 1 ? 'It\u2019s' : 'They\u2019re'} in your payment wallet. Move ${n === 1 ? 'it' : 'them'} to the vault so ${n === 1 ? 'it\u2019s' : 'they\u2019re'} never spent by accident.<br><button class="btn small primary" data-vault="in">${icon('vault')}Move to vault</button></div>`;

function acctChip() {
  const a = S.status?.account;
  if (!a) return '';
  return `<button class="acct" id="h-acct" aria-label="Switch account"><span class="avatar" aria-hidden="true">${esc([...(a.name || 'A')][0].toUpperCase())}</span><span class="lab"><b>${esc(a.name)}</b><small class="mono">${esc(short(a.address, 6))}</small></span><svg class="i chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5"/></svg></button>`;
}

function home() {
  const d = S.data, b = d?.balance, hist = d?.history || [], hide = S.status?.hideBalance;
  // a change since the last time the balance was shown (shown once, as a small chip)
  const acctNow = S.status?.account?.address;
  if (b && S.seen && S.seen.acct === acctNow && S.seen.sats !== b.spendable) S.chip = { sats: b.spendable - S.seen.sats, at: Date.now() };
  if (b) S.seen = { acct: acctNow, sats: b.spendable };
  const chipAge = S.chip ? (Date.now() - S.chip.at) / 1000 : 9;
  const delta = chipAge < 4 && S.seen?.acct === acctNow ? S.chip.sats : 0;
  const groups = [];
  for (const t of hist) { const k = dayName(t.confirmations ? t.time : 0); (groups.at(-1)?.k === k ? groups.at(-1) : groups[groups.push({ k, items: [] }) - 1]).items.push(t); }
  const single = S.status?.account?.type === 'key';
  app.innerHTML = `<header class="top">${acctChip()}<span class="grow"></span><button class="btn icon" id="h-ref" aria-label="Refresh. ${esc(syncText())}" title="${esc(syncText())}">${spinOr(S.syncing, 'refresh')}<span class="sync-dot ${S.syncing ? 'busy' : S.syncError ? 'err' : S.data ? 'ok' : 'busy'}" aria-hidden="true"></span></button><button class="btn icon" id="h-lock" aria-label="Lock">${icon('lock')}</button></header>
    ${S.syncError ? `<div class="note err">Couldn\u2019t refresh. ${esc(S.syncError)}</div>` : ''}
    <section class="balance" aria-label="Balance"><span class="label">Available to send <button class="btn icon eye" id="h-eye" aria-label="${hide ? 'Show balance' : 'Hide balance'}">${icon(hide ? 'hide' : 'eye')}</button></span>
      ${delta && !hide ? `<span class="delta-chip ${delta > 0 ? 'up' : 'down'}" style="animation-delay:-${chipAge.toFixed(2)}s" aria-hidden="true">${esc(bsty(delta, { sign: true }))}</span>` : ''}<span class="amount${b && !hide && bsty(b.spendable).split('.')[0].length > 7 ? ' long' : ''}" style="display:block">${b ? (hide ? '••••' : bigBsty(b.spendable)) : '<span class="skel"></span>'}<span class="unit">BSTY</span></span>
      ${b && !hide && S.price?.usd ? `<span class="fiat">≈ ${esc(usd(b.spendable))}</span>` : ''}
      <div class="extra">${b?.pending && !hide ? `<span class="wait">${esc(bsty(b.pending))} BSTY confirming</span>` : ''}${b?.inAssets && !hide ? `<span>${esc(bsty(b.inAssets))} BSTY held by inscriptions</span>` : ''}${b?.held && !hide ? `<span>${esc(bsty(b.held))} BSTY marked “don’t spend”</span>` : ''}</div>
      <div class="quick"><button class="btn primary" data-go="send">${icon('out')}Send</button><button class="btn light" data-go="receive">${icon('in')}Receive</button></div></section>
    ${b?.strayAssets && !single ? strayNote(b.strayAssets) : ''}
    ${b?.inVault ? `<div class="note vaultnote">${hide ? 'Some BSTY' : `<b>${esc(bsty(b.inVault))} BSTY</b>`} is in your inscription vault, where it isn\u2019t spent. <button class="btn small" data-vault="out">Move to wallet</button></div>` : ''}
    ${hist.length ? groups.map((g) => `<h3 class="day">${esc(g.k)}</h3><div class="group">${g.items.map(txRow).join('')}</div>`).join('')
      : d ? `<div class="empty">${icon('wait')}<b>No activity yet</b>Tap Receive to get your address, then send some BSTY to it.</div>`
      : S.syncing ? `<h3 class="day"><span class="skel" style="width:9ch"></span></h3><div class="group" aria-label="Loading activity">${'<div class="tx"><div class="ico skelbox"></div><div class="mid"><span class="skel" style="width:12ch"></span><span class="skel" style="width:8ch"></span></div><div class="amt"><span class="skel" style="width:7ch"></span></div></div>'.repeat(3)}</div>`
      : `<div class="empty">${icon('refresh')}<b>Couldn\u2019t load</b>Tap refresh to try again.</div>`}`;
  $('#h-ref').addEventListener('click', refresh);
  $('#h-lock').addEventListener('click', async () => { await call('lock'); unlockScreen(); });
  $('#h-eye').addEventListener('click', async () => { S.status = await call('settings', { hideBalance: !hide }); home(); });
  $('#h-acct')?.addEventListener('click', accountsSheet);
  $$('[data-go]').forEach((x) => x.addEventListener('click', () => go(x.dataset.go)));
  $$('[data-tx]').forEach((x) => x.addEventListener('click', () => txSheet(hist.find((t) => t.txid === x.dataset.tx))));
  $$('[data-vault]').forEach((x) => x.addEventListener('click', () => vaultFlow(x.dataset.vault)));
}

function ago(t) {
  const s = Math.max(0, Date.now() / 1000 - t);
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 6 * 3600) return `${Math.floor(s / 3600)} h ago`;
  return new Date(t * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
function syncText() {
  if (S.syncing) return 'Updating';
  if (S.syncError) return 'Couldn\u2019t update';
  return S.data?.tip ? `Up to date, block ${S.data.tip.toLocaleString()}` : 'Not loaded yet';
}
function txRow(t) {
  const inn = t.delta >= 0, wait = !t.confirmations;
  const status = wait ? (t.replaceable ? 'Waiting for a block, can speed up' : 'Waiting for a block') : t.confirmations < 3 ? `${t.confirmations} confirmation${t.confirmations > 1 ? 's' : ''}` : ago(t.time);
  return `<button class="link" data-tx="${esc(t.txid)}"><div class="tx"><div class="ico ${wait ? 'wait' : inn ? 'in' : 'out'}">${icon(wait ? 'wait' : inn ? 'in' : 'out')}</div>
    <div class="mid"><b>${inn ? 'Received' : 'Sent'}</b><span>${esc(status)}</span></div><div class="amt ${inn ? 'in' : ''}">${S.status?.hideBalance ? '•••' : esc(bsty(t.delta, { sign: true }))}</div></div></button>`;
}

function txSheet(t) {
  if (!t) return;
  const inn = t.delta >= 0;
  const hidden = S.status?.hideBalance;
  sheet(`<h2>${inn ? 'Received' : 'Sent'}${hidden ? '' : ` ${esc(bsty(Math.abs(t.delta)))} BSTY`}</h2>
    <dl class="kv"><dt>Status</dt><dd>${t.confirmations ? `${t.confirmations.toLocaleString()} confirmation${t.confirmations > 1 ? 's' : ''}` : 'Waiting for a block'}</dd>
      ${t.time ? `<dt>Time</dt><dd>${esc(new Date(t.time * 1000).toLocaleString())}</dd>` : ''}${usd(Math.abs(t.delta)) && !hidden ? `<dt>Value now</dt><dd>${esc(usd(Math.abs(t.delta)))}</dd>` : ''}
      <dt>Transaction</dt><dd class="mono small">${esc(short(t.txid, 12))}</dd></dl>
    ${t.replaceable ? '<p class="muted small">Still waiting? Pay a higher fee so it confirms sooner, or cancel it and keep your BSTY.</p><div class="actions"><button class="btn" id="tx-cancel">Cancel payment</button><button class="btn primary" id="tx-speed">' + icon('bolt') + 'Speed up</button></div>' : ''}
    <div class="actions"><button class="btn" id="tx-copy">${icon('copy')}Copy ID</button><button class="btn" id="tx-open">${icon('ext')}Explorer</button></div>`,
  (box, close) => {
    $('#tx-copy', box).addEventListener('click', (e) => copy(t.txid, 'Transaction ID copied', e.currentTarget));
    $('#tx-open', box).addEventListener('click', () => openTab(EXPLORER + t.txid));
    $('#tx-speed', box)?.addEventListener('click', () => { close(); replaceSheet(t, false); });
    $('#tx-cancel', box)?.addEventListener('click', () => { close(); replaceSheet(t, true); });
  });
}

function replaceSheet(t, cancel) {
  const fees = S.data?.fees || {};
  let rate = Math.max(fees.fast || 2, 2);
  sheet(`<h2>${cancel ? 'Cancel this payment?' : 'Speed up this payment?'}</h2>
    <p class="muted">${cancel ? 'A replacement sends the BSTY back to your own wallet instead. It only works while the payment is still waiting for a block.' : 'A replacement with a higher fee goes out in place of the waiting one. The recipient and amount stay the same.'}</p>
    <div class="field"><label class="lbl" for="rp-rate">New fee rate (sat/vB)</label><input id="rp-rate" type="number" min="1" max="1000" step="1" value="${rate}"></div>
    <div id="rp-sum" class="muted small">&nbsp;</div><div class="err" id="rp-err"></div>
    <div class="actions"><button class="btn" data-x>Back</button><button class="btn primary" id="rp-ok" disabled>${cancel ? 'Cancel payment' : 'Speed up'}</button></div>`,
  (box, close) => {
    const check = async () => {
      rate = Number($('#rp-rate', box).value); $('#rp-ok', box).disabled = true; $('#rp-err', box).textContent = '';
      try {
        const p = await call('replacePreview', { txid: t.txid, fee: rate, cancel });
        $('#rp-sum', box).innerHTML = `Fee goes from ${esc(bsty(p.oldFee))} to <b>${esc(bsty(p.fee))} BSTY</b> (${p.oldRate} → ${p.feeRate} sat/vB).`;
        $('#rp-ok', box).disabled = false;
      } catch (e) { $('#rp-sum', box).innerHTML = '&nbsp;'; $('#rp-err', box).textContent = msg(e); }
    };
    $('#rp-rate', box).addEventListener('input', check); check();
    $('#rp-ok', box).addEventListener('click', async () => {
      $('#rp-ok', box).disabled = true; $('#rp-ok', box).innerHTML = '<span class="spin"></span>';
      try { await call('replace', { txid: t.txid, fee: rate, cancel }); close(); toast(cancel ? 'Cancelled' : 'Sped up'); refresh(); }
      catch (e) { $('#rp-err', box).textContent = msg(e); $('#rp-ok', box).disabled = false; $('#rp-ok', box).textContent = cancel ? 'Cancel payment' : 'Speed up'; }
    });
  });
}

async function vaultFlow(dir) {
  let fee = 'normal', p;
  const body = async (box) => {
    $('#vf-body', box).innerHTML = working('Checking…');
    try {
      p = await call('vaultPreview', { dir, fee });
      $('#vf-body', box).innerHTML = `<dl class="kv">${dir === 'in' ? `<dt>Inscriptions</dt><dd>${p.count}</dd>` : `<dt>Amount</dt><dd>${esc(bsty(p.amount))} BSTY</dd>`}<dt>Network fee</dt><dd>${esc(bsty(p.fee))} BSTY</dd></dl>`;
      $('#vf-ok', box).disabled = false;
    } catch (e) { $('#vf-body', box).innerHTML = `<div class="note err">${esc(msg(e))}</div>`; $('#vf-ok', box).disabled = true; }
  };
  await sheet(`<div class="who"><span class="avatar big vaulty" aria-hidden="true">${icon('vault')}</span><h2 style="margin:0">${dir === 'in' ? 'Move inscriptions to the vault?' : 'Move BSTY to your wallet?'}</h2></div>
    <p class="muted">${dir === 'in' ? 'Your vault is a separate address only for inscriptions, BRC-20 and runes. Coins there are never used to pay.' : 'Plain BSTY that landed in your vault goes back to your wallet so you can spend it. Inscriptions stay in the vault.'}</p>
    <label class="lbl">Network fee</label>${feeSeg(fee, S.data?.fees)}<div id="vf-body" style="margin-top:12px"></div>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="vf-ok" disabled>Move</button></div>`,
  (box, close) => {
    bindFees(box, (f) => { fee = f; body(box); }); body(box);
    $('#vf-ok', box).addEventListener('click', async () => {
      $('#vf-ok', box).disabled = true; $('#vf-ok', box).innerHTML = '<span class="spin"></span>';
      try { await call('vaultMove', { dir, fee }); close(); toast(dir === 'in' ? 'Moving to vault' : 'Moving to wallet'); refresh(); }
      catch (e) { $('#vf-body', box).innerHTML = `<div class="note err">${esc(msg(e))}</div>`; $('#vf-ok', box).textContent = 'Move'; $('#vf-ok', box).disabled = false; }
    });
  });
}

// ------------------------------------------------------------------ accounts

function accountsSheet() {
  const st = S.status, cur = st.account;
  sheet(`<h2>Accounts</h2>
    ${st.wallets.map((w) => `<h3 class="wname">${esc(w.name)}${w.type === 'key' ? ' <small>imported key</small>' : ''}</h3><div class="list accts">
      ${w.accounts.map((a) => `<button class="item${w.id === cur.wallet && a.index === cur.account ? ' current' : ''}" data-acct="${esc(w.id)}:${a.index}"><span class="avatar" aria-hidden="true">${esc([...a.name][0].toUpperCase())}</span><span class="lab"><b>${esc(a.name)}</b><span class="mono">${esc(short(a.address, 6))}</span></span>${w.id === cur.wallet && a.index === cur.account ? icon('check') : ''}</button>`).join('')}
      ${w.type === 'words' ? `<button class="item add" data-addacct="${esc(w.id)}">${icon('plus')}Add an account</button>` : ''}</div>`).join('')}
    <div class="actions"><button class="btn" id="ac-rename">${icon('pen')}Rename</button><button class="btn" id="ac-new">${icon('plus')}Add wallet</button></div>`,
  (box, close) => {
    $$('[data-acct]', box).forEach((b) => b.addEventListener('click', async () => {
      const [w, i] = b.dataset.acct.split(':');
      S.status = await call('switchAccount', { wallet: w, account: Number(i) }); S.data = null; close(); toast(`Switched to ${S.status.account.name}`); enter();
    }));
    $$('[data-addacct]', box).forEach((b) => b.addEventListener('click', async () => {
      try { S.status = await call('addAccount', { wallet: b.dataset.addacct }); S.data = null; close(); toast(`${S.status.account.name} added`); enter(); }
      catch (e) { if (code(e) === 'LOCKED') { close(); unlockScreen(); } else toast(msg(e), 'err'); }
    }));
    $('#ac-rename', box).addEventListener('click', () => { close(); renameSheet(); });
    $('#ac-new', box).addEventListener('click', () => { close(); addWalletSheet(); });
  });
}

function renameSheet() {
  const a = S.status.account;
  sheet(`<h2>Rename</h2><div class="field"><label class="lbl" for="rn-a">Account name</label><input id="rn-a" type="text" maxlength="40" value="${esc(a.name)}"></div>
    <div class="field"><label class="lbl" for="rn-w">Wallet name</label><input id="rn-w" type="text" maxlength="40" value="${esc(a.walletName)}"></div>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="rn-ok">Save</button></div>`,
  (box, close) => $('#rn-ok', box).addEventListener('click', async () => {
    S.status = await call('renameAccount', { wallet: a.wallet, account: a.account, name: $('#rn-a', box).value, walletName: $('#rn-w', box).value });
    close(); toast('Saved'); home();
  }));
}

function addWalletSheet() {
  let mode = 'words';
  sheet(`<h2>Add a wallet</h2>
    <div class="seg thin" role="group"><button type="button" data-aw="words" aria-pressed="true">Recovery words</button><button type="button" data-aw="key" aria-pressed="false">Private key</button></div>
    <div class="field"><label class="lbl" for="aw-secret" id="aw-lbl">12 recovery words</label><textarea id="aw-secret" class="wordsbox" rows="3" autocomplete="off" autocapitalize="none" spellcheck="false"></textarea></div>
    <div class="field"><label class="lbl" for="aw-name">Name (optional)</label><input id="aw-name" type="text" maxlength="40"></div>
    <div class="field"><label class="lbl" for="aw-pw">Your password</label><input id="aw-pw" type="password" autocomplete="current-password"><div class="err" id="aw-err"></div></div>
    <p class="hint" id="aw-hint">Another wallet you already have. It\u2019s saved encrypted with your password, next to your first one.</p>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="aw-ok">Add</button></div>`,
  (box, close) => {
    $$('[data-aw]', box).forEach((b) => b.addEventListener('click', () => {
      mode = b.dataset.aw; $$('[data-aw]', box).forEach((y) => y.setAttribute('aria-pressed', String(y === b)));
      $('#aw-lbl', box).textContent = mode === 'key' ? 'Private key (64 hex characters or WIF)' : '12 recovery words';
      $('#aw-hint', box).textContent = mode === 'key' ? 'An imported key is one Taproot address with no inscription vault. Change comes back to the same address.' : 'Another wallet you already have. It\u2019s saved encrypted with your password, next to your first one.';
    }));
    $('#aw-ok', box).addEventListener('click', async () => {
      const b = $('#aw-ok', box); b.disabled = true; b.innerHTML = '<span class="spin"></span>';
      try {
        const v = $('#aw-secret', box).value;
        S.status = await call('addWallet', { password: $('#aw-pw', box).value, name: $('#aw-name', box).value, ...(mode === 'key' ? { key: v } : { words: v }) });
        S.data = null; close(); toast(`${S.status.account.walletName} added`); enter();
      } catch (e) { $('#aw-err', box).textContent = msg(e); b.disabled = false; b.textContent = 'Add'; }
    });
  });
}

// ------------------------------------------------------------------ receive

async function receive(kind = 'bsty', fresh = false) {
  const single = S.status?.account?.type === 'key';
  const vault = kind === 'vault';
  app.innerHTML = `${top('Receive', { back: 'r-back' })}
    ${single ? '' : `<div class="seg thin rkind" role="group" aria-label="What are you receiving?"><button type="button" data-rk="bsty" aria-pressed="${!vault}">BSTY</button><button type="button" data-rk="vault" aria-pressed="${vault}">${icon('vault')}Inscriptions</button></div>`}
    <div class="qr" id="r-qr"><span class="spin"></span></div><div class="addr" id="r-addr"></div>
    <p class="addr-help">${vault ? 'Your vault address, for inscriptions, BRC-20 and runes. Coins here are never spent by accident.' : 'Whoever pays you should see these same characters.'}</p>
    <button class="btn primary block" id="r-copy" disabled>${icon('copy')}Copy address</button>
    ${vault || single ? '' : `<button class="btn ghost block" id="r-new" style="margin-top:6px">${fresh ? 'Use my main address' : 'Use a new address'}</button>`}
    <p class="foot">${vault ? 'Only send inscriptions, BRC-20 and runes here.' : 'Only send BSTY (GlobalBoost) here. Websites you connect see your main address.'}</p>`;
  $('#r-back').addEventListener('click', () => go('home'));
  $$('[data-rk]').forEach((b) => b.addEventListener('click', () => receive(b.dataset.rk)));
  $('#r-new')?.addEventListener('click', () => receive('bsty', !fresh));
  try {
    const a = await call('receiveAddress', { fresh, vault });
    $('#r-qr').innerHTML = qrSvg(a) + '<img src="img/globalboost-g.svg" alt="">';
    $('#r-addr').innerHTML = chunks(a); $('#r-addr').setAttribute('aria-label', a);
    $('#r-copy').disabled = false; $('#r-copy').addEventListener('click', (e) => copy(a, 'Address copied', e.currentTarget));
    $('#r-addr').addEventListener('click', () => copy(a, 'Address copied', $('#r-copy')));
  } catch (e) { if (code(e) === 'LOCKED') return unlockScreen(); $('#r-addr').textContent = msg(e); }
}

// ------------------------------------------------------------------ send

const sendForm = { to: '', amount: '', fee: 'normal' };
async function contactsList() { S.contacts = await call('contacts').catch(() => []); return S.contacts; }
const contactName = (a) => (S.contacts || []).find((c) => c.address === a)?.name;

async function pickContact() {
  const list = await contactsList();
  return sheet(`<h2>Contacts</h2>${list.length ? `<div class="list contacts">${list.map((c) => `<button class="item" data-c="${esc(c.address)}"><span class="avatar" aria-hidden="true">${esc([...c.name][0].toUpperCase())}</span><span class="lab"><b>${esc(c.name)}</b><span class="mono">${esc(short(c.address, 6))}</span></span></button>`).join('')}</div>` : '<p class="muted">No contacts yet. After you send to an address you can save it here.</p>'}
    <div class="actions"><button class="btn" data-x>Close</button></div>`,
  (box, close) => $$('[data-c]', box).forEach((b) => b.addEventListener('click', () => close(b.dataset.c))));
}

function addressField(id, value) {
  return `<div class="field"><label class="lbl" for="${id}">To</label><input id="${id}" class="mono" type="text" placeholder="gb1… address" autocomplete="off" autocapitalize="none" spellcheck="false" value="${esc(value)}">
    <div class="err" id="${id}-err"></div><div class="tools"><button class="btn small" id="${id}-paste">${icon('paste')}Paste</button><button class="btn small" id="${id}-book">${icon('book')}Contacts</button></div></div>`;
}
function bindAddress(id, root, onChange) {
  const inp = $(`#${id}`, root);
  inp.addEventListener('input', () => { onChange(inp.value.trim()); $(`#${id}-err`, root).textContent = ''; });
  $(`#${id}-paste`, root).addEventListener('click', async () => { try { inp.value = (await navigator.clipboard.readText()).trim().replace(/^(globalboost|bsty):/i, '').split('?')[0]; inp.dispatchEvent(new Event('input')); } catch { toast('Nothing to paste'); } });
  $(`#${id}-book`, root).addEventListener('click', async () => { const a = await pickContact(); if (a) { inp.value = a; inp.dispatchEvent(new Event('input')); } });
}

function send() {
  const b = S.data?.balance;
  contactsList();
  app.innerHTML = `${top('Send', { back: 's-back' })}
    <div class="field"><label class="lbl" for="s-amt">Amount</label><div class="amountbox"><input id="s-amt" type="text" inputmode="decimal" placeholder="0" autocomplete="off" value="${esc(sendForm.amount === 'max' ? '' : sendForm.amount)}"><span class="unit">BSTY</span></div>
      <div class="amountmeta"><span id="s-avail">${b && !S.status?.hideBalance ? `${esc(bsty(b.spendable))} BSTY available` : '&nbsp;'}</span><button class="btn small" id="s-max">Send all</button></div><div class="err" id="s-amt-err"></div></div>
    ${addressField('s-to', sendForm.to)}
    <label class="lbl">Network fee</label>${feeSeg(sendForm.fee, S.data?.fees)}
    <button class="btn primary block" id="s-review" style="margin-top:18px">Review</button>`;
  $('#s-back').addEventListener('click', () => go('home'));
  const amt = $('#s-amt');
  bindAddress('s-to', app, (v) => { sendForm.to = v; });
  amt.addEventListener('input', () => { sendForm.amount = amt.value.trim(); amt.placeholder = '0'; amt.classList.toggle('long', amt.value.length > 10); $('#s-amt-err').textContent = ''; });
  const allNote = () => { amt.value = ''; amt.placeholder = 'All'; $('#s-amt-err').textContent = ''; if (b && !S.status?.hideBalance) $('#s-avail').textContent = `Sends all ${bsty(b.spendable)} BSTY, minus the fee`; };
  if (sendForm.amount === 'max') allNote();
  $('#s-max').addEventListener('click', () => { sendForm.amount = 'max'; allNote(); });
  bindFees(app, (f) => { sendForm.fee = f; });
  $('#s-review').addEventListener('click', review);
}

async function review() {
  if (!sendForm.amount) { $('#s-amt-err').textContent = 'Enter an amount, or tap Send all.'; return; }
  if (!sendForm.to) { $('#s-to-err').textContent = 'Enter the address to send to.'; return; }
  const btn = $('#s-review'); btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Checking…';
  let p;
  try { p = await call('preview', sendForm); }
  catch (e) {
    btn.disabled = false; btn.textContent = 'Review';
    if (code(e) === 'LOCKED') return unlockScreen();
    (code(e) === 'ADDRESS' ? $('#s-to-err') : $('#s-amt-err')).textContent = msg(e);
    return;
  }
  btn.disabled = false; btn.textContent = 'Review';
  const named = contactName(p.to);
  const ok = await sheet(`<h2>Send ${esc(bsty(p.amount))} BSTY?</h2>
    <dl class="kv"><dt>To</dt><dd class="chunks">${named ? `<b class="cname">${esc(named)}</b><br>` : ''}${chunks(p.to)}</dd><dt>Amount</dt><dd>${esc(bsty(p.amount))} BSTY${usd(p.amount) ? `<br><small class="muted">≈ ${esc(usd(p.amount))}</small>` : ''}</dd><dt>Network fee</dt><dd>${esc(bsty(p.fee))} BSTY</dd>
    <div class="sep"></div><dt>Total</dt><dd class="tot">${esc(bsty(p.amount + p.fee))} BSTY</dd></dl>
    <div class="note warn">Check the address. A payment can\u2019t be reversed.</div>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="c-send">Send</button></div>`,
  (box, close) => $('#c-send', box).addEventListener('click', () => close(true)));
  if (!ok) return;
  showTabs(false); app.innerHTML = working('Signing and sending…');
  try {
    const r = await call('send', sendForm);
    sendForm.to = ''; sendForm.amount = '';
    showTabs(true);
    const known = contactName(r.to);
    app.innerHTML = doneScreen({ title: 'Sent', text: `${esc(bsty(r.amount))} BSTY is on its way. It confirms with the next block, usually in about 10 minutes.`,
      rows: `<dt>Network fee</dt><dd>${esc(bsty(r.fee))} BSTY</dd><dt>Transaction</dt><dd class="mono small">${esc(short(r.txid, 10))}</dd>`,
      buttons: `${known ? '' : `<button class="btn ghost block" id="d-save">${icon('book')}Save address to contacts</button>`}<div class="row"><button class="btn grow" id="d-open">${icon('ext')}Explorer</button><button class="btn primary grow" id="d-home">Done</button></div>` });
    $('#d-open').addEventListener('click', () => openTab(EXPLORER + r.txid));
    $('#d-home').addEventListener('click', enter);
    $('#d-save')?.addEventListener('click', () => contactSheet({ address: r.to, name: '' }, () => { $('#d-save')?.remove(); }));
  } catch (e) {
    if (code(e) === 'LOCKED') return unlockScreen();
    go('send'); toast(msg(e), 'err');
  }
}

function contactSheet(c, after) {
  sheet(`<h2>${c.name ? 'Edit contact' : 'Save contact'}</h2><div class="field"><label class="lbl" for="ct-name">Name</label><input id="ct-name" type="text" maxlength="40" value="${esc(c.name)}"></div>
    <div class="field"><label class="lbl" for="ct-addr">Address</label><input id="ct-addr" type="text" class="mono" value="${esc(c.address)}" ${c.address ? 'readonly' : ''} autocomplete="off" spellcheck="false"><div class="err" id="ct-err"></div></div>
    <div class="actions">${c.name ? '<button class="btn danger" id="ct-del">Delete</button>' : '<button class="btn" data-x>Cancel</button>'}<button class="btn primary" id="ct-ok">Save</button></div>`,
  (box, close) => {
    $('#ct-ok', box).addEventListener('click', async () => {
      try { S.contacts = await call('saveContact', { name: $('#ct-name', box).value, address: $('#ct-addr', box).value }); close(); toast('Contact saved'); after?.(); }
      catch (e) { $('#ct-err', box).textContent = msg(e); }
    });
    $('#ct-del', box)?.addEventListener('click', async () => { S.contacts = await call('deleteContact', { address: c.address }); close(); toast('Deleted'); after?.(); });
  });
}

// ------------------------------------------------------------------ inscriptions

const gal = { filter: 'all', meta: new Map(), text: new Map(), base: null };
const INS_FILTERS = [['all', 'All'], ['image', 'Images'], ['text', 'Text'], ['brc20', 'BRC-20'], ['other', 'Other']];
function kindOf(i) {
  const ct = gal.meta.get(i.id)?.contentType || '';
  if (ct.startsWith('image/')) return 'image';
  if (ct.startsWith('text/') || ct.includes('json')) return /"p"\s*:\s*"brc-20"/i.test(gal.text.get(i.id) || '') ? 'brc20' : 'text';
  return ct ? 'other' : 'other';
}
function thumbHtml(i, big = false) {
  const m = gal.meta.get(i.id), ct = m?.contentType || '';
  if (!m) return '<span class="spin"></span>';
  if (ct.startsWith('image/') && gal.base) return `<img src="${esc(gal.base)}/content/${esc(i.id)}" alt="" loading="lazy" class="${/png|gif|webp|bmp/.test(ct) ? 'pix' : ''}" data-fallback>`;
  if (ct.startsWith('text/') || ct.includes('json')) { const t = gal.text.get(i.id); return t === undefined ? '<span class="spin"></span>' : `<pre class="ttext">${esc(big ? t : t.slice(0, 300))}</pre>`; }
  return `<div class="ttype">${esc((ct.split(';')[0].split('/').pop() || 'file').toUpperCase().slice(0, 10))}</div>`;
}
function wireFallbacks(root = app) {
  $$('img[data-fallback]', root).forEach((img) => img.addEventListener('error', () => { img.replaceWith(Object.assign(document.createElement('div'), { className: 'ttype', textContent: 'No preview' })); }, { once: true }));
}

async function loadMeta(list) {
  gal.base ||= await call('contentBase').catch(() => null);
  const want = list.map((i) => i.id).filter((id) => !gal.meta.has(id));
  if (want.length) {
    const m = await call('inscriptionMeta', { ids: want }).catch(() => ({}));
    for (const [id, v] of Object.entries(m)) if (v) gal.meta.set(id, v);
  }
  const texts = list.filter((i) => { const ct = gal.meta.get(i.id)?.contentType || ''; return (ct.startsWith('text/') || ct.includes('json')) && !gal.text.has(i.id); }).slice(0, 30);
  await Promise.all(texts.map(async (i) => gal.text.set(i.id, await call('inscriptionText', { id: i.id }).catch(() => ''))));
  return want.length + texts.length > 0;
}

function insScreen() {
  const all = S.data?.inscriptions || [], pr = S.data?.pendingReveal;
  const counts = {}; for (const i of all) { const k = kindOf(i); counts[k] = (counts[k] || 0) + 1; }
  const list = gal.filter === 'all' ? all : all.filter((i) => kindOf(i) === gal.filter);
  const inVault = all.filter((i) => i.vault).length;
  const single = S.status?.account?.type === 'key';
  app.innerHTML = `${top('Inscriptions', { tools: `<button class="btn small primary" id="i-new">${icon('plus')}Inscribe</button>` })}
    ${pr ? `<div class="note warn"><b>An inscription is half done.</b> The first transaction went out; the second didn\u2019t (${esc(String(pr.error).replace(/^[A-Z]+: /, ''))}). Your BSTY is safe. <br><button class="btn small primary" id="i-finish">Finish inscribing</button></div>` : ''}
    ${S.data?.balance?.strayAssets && !single ? strayNote(S.data.balance.strayAssets) : ''}
    ${!S.data ? `<div class="empty">${S.syncing ? '<b>Loading</b>' : '<b>Couldn\u2019t load</b>Go to Wallet and tap refresh.'}</div>` : all.length ? `<div class="countrow"><p class="count">${icon('vault')}${single ? `${all.length} inscription${all.length === 1 ? '' : 's'}` : inVault === all.length ? (all.length === 1 ? 'One inscription, in your vault' : `${all.length} inscriptions, all in your vault`) : `${all.length} inscription${all.length === 1 ? '' : 's'}, ${inVault} in your vault`}</p></div>
      <div class="chips filters" role="group" aria-label="Show">${INS_FILTERS.filter(([k]) => k === 'all' || counts[k]).map(([k, label]) => `<button type="button" data-f="${k}" aria-pressed="${gal.filter === k}">${label} <span>${k === 'all' ? all.length : counts[k] || 0}</span></button>`).join('')}</div>
      ${list.length ? `<div class="igrid">${list.map(insCard).join('')}</div>` : '<div class="empty">Nothing here.</div>'}`
    : `<div class="empty"><b>No inscriptions yet</b>Inscribe one here, or receive one: tap Receive on the Wallet tab and choose Inscriptions.</div>`}`;
  $('#i-new').addEventListener('click', () => inscribeScreen());
  $('#i-finish')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try { const r = await call('finishInscription'); toast('Inscribed'); openDoneIns(r.id); } catch (er) { toast(msg(er), 'err'); refresh(); }
  });
  $$('[data-vault]').forEach((x) => x.addEventListener('click', () => vaultFlow(x.dataset.vault)));
  $$('[data-f]').forEach((b) => b.addEventListener('click', () => { gal.filter = b.dataset.f; insScreen(); }));
  $$('[data-ins]').forEach((b) => b.addEventListener('click', () => insSheet(all.find((i) => i.id === b.dataset.ins))));
  wireFallbacks();
  if (all.length) loadMeta(all).then((changed) => { if (changed && S.tab === 'ins') insScreen(); });
}

function insCard(i) {
  const m = gal.meta.get(i.id);
  const badge = !i.confirmations ? '<span class="ibadge">Confirming…</span>' : !i.vault && S.status?.account?.type !== 'key' ? '<span class="ibadge warn">Not in vault</span>' : '';
  return `<button class="icard" data-ins="${esc(i.id)}" aria-label="${esc(num(m?.number) || 'Inscription')}"><div class="ithumb">${thumbHtml(i)}${badge}</div>
    <div class="imeta"><b>${esc(num(m?.number) || short(i.id, 5))}</b><span>${esc((String(m?.contentType || '').split(';')[0].split('/').pop() || '…').toUpperCase())}</span></div></button>`;
}

function insSheet(i) {
  if (!i) return;
  const m = gal.meta.get(i.id) || {};
  sheet(`<div class="ibig">${thumbHtml(i, true)}</div><h2>${esc(num(m.number) || 'Inscription')}</h2>
    <dl class="kv"><dt>Type</dt><dd>${esc(String(m.contentType || '…').split(';')[0])}</dd>${m.length ? `<dt>Size</dt><dd>${m.length < 1000 ? `${m.length.toLocaleString()} bytes` : `${(m.length / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB`}</dd>` : ''}
      <dt>Where</dt><dd>${i.vault ? 'Your vault' : S.status?.account?.type === 'key' ? 'This address' : 'Your payment wallet'}</dd><dt>Output value</dt><dd>${esc(bsty(i.value))} BSTY</dd>
      <dt>ID</dt><dd class="mono small">${esc(short(i.id, 10))}</dd></dl>
    ${i.shared ? '<div class="note warn">This output holds more than one inscription. Sending one sends them all.</div>' : ''}
    <div class="actions"><button class="btn" id="is-site">${icon('ext')}View</button><button class="btn primary" id="is-send" ${i.confirmations ? '' : 'disabled'}>${icon('out')}Send</button></div>
    ${!i.vault && S.status?.account?.type !== 'key' ? `<button class="btn ghost block" id="is-vault">${icon('vault')}Move to vault</button>` : ''}`,
  (box, close) => {
    wireFallbacks(box);
    $('#is-site', box).addEventListener('click', () => openTab(`${ORD_SITE}/inscription/${i.id}`));
    $('#is-send', box).addEventListener('click', () => { close(); sendInsScreen(i); });
    $('#is-vault', box)?.addEventListener('click', () => { close(); vaultFlow('in'); });
  });
}

function sendInsScreen(i) {
  S.tab = 'sub'; showTabs(false);
  const f = { to: '', fee: 'normal' };
  const m = gal.meta.get(i.id) || {};
  contactsList();
  app.innerHTML = `${top('Send inscription', { back: 'si-back' })}
    <div class="filecard"><div class="ismall">${thumbHtml(i)}</div><div><b>${esc(num(m.number) || short(i.id, 6))}</b><span class="muted small">${esc(String(m.contentType || '').split(';')[0])}</span></div></div>
    ${addressField('si-to', '')}
    <label class="lbl">Network fee</label>${feeSeg(f.fee, S.data?.fees)}
    <p class="hint">The fee is paid from your BSTY. The inscription keeps its own ${esc(bsty(i.value))} BSTY.</p>
    <button class="btn primary block" id="si-review" style="margin-top:14px">Review</button>`;
  wireFallbacks();
  $('#si-back').addEventListener('click', () => go('ins'));
  bindAddress('si-to', app, (v) => { f.to = v; });
  bindFees(app, (x) => { f.fee = x; });
  $('#si-review').addEventListener('click', async () => {
    if (!f.to) { $('#si-to-err').textContent = 'Enter the address to send to.'; return; }
    const btn = $('#si-review'); btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Checking…';
    let p;
    try { p = await call('inscriptionsPreview', { ids: [i.id], to: f.to, fee: f.fee }); }
    catch (e) { btn.disabled = false; btn.textContent = 'Review'; (code(e) === 'ADDRESS' ? $('#si-to-err') : $('#si-to-err')).textContent = msg(e); return; }
    btn.disabled = false; btn.textContent = 'Review';
    const named = contactName(p.to);
    const ok = await sheet(`<h2>Send this inscription?</h2><dl class="kv"><dt>To</dt><dd class="chunks">${named ? `<b class="cname">${esc(named)}</b><br>` : ''}${chunks(p.to)}</dd><dt>Network fee</dt><dd>${esc(bsty(p.fee))} BSTY</dd></dl>
      ${/^gb1p/.test(p.to) ? '' : '<div class="note warn">This isn\u2019t a Taproot (gb1p) address. Make sure the recipient\u2019s wallet supports inscriptions.</div>'}
      <div class="note warn">Once it\u2019s sent, only the recipient can send it back.</div>
      <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="ci-send">Send</button></div>`, (box, close) => $('#ci-send', box).addEventListener('click', () => close(true)));
    if (!ok) return;
    showTabs(false); app.innerHTML = working('Signing and sending…');
    try {
      const r = await call('sendInscriptions', { ids: [i.id], to: f.to, fee: f.fee });
      showTabs(true);
      app.innerHTML = doneScreen({ title: 'Sent', text: 'The inscription is on its way. It moves with the next block.', rows: `<dt>Network fee</dt><dd>${esc(bsty(r.fee))} BSTY</dd><dt>Transaction</dt><dd class="mono small">${esc(short(r.txid, 10))}</dd>`,
        buttons: `<div class="row"><button class="btn grow" id="d-open">${icon('ext')}Explorer</button><button class="btn primary grow" id="d-home">Done</button></div>` });
      $('#d-open').addEventListener('click', () => openTab(EXPLORER + r.txid));
      $('#d-home').addEventListener('click', () => { go('ins'); refresh(); });
    } catch (e) { if (code(e) === 'LOCKED') return unlockScreen(); go('ins'); toast(msg(e), 'err'); }
  });
}

// ------------------------------------------------------------------ inscribe

const insForm = { mode: 'text', text: '', file: null, fee: 'normal' };
const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

function inscribeScreen() {
  S.tab = 'sub'; showTabs(false);
  const f = insForm;
  app.innerHTML = `${top('Inscribe', { back: 'n-back' })}
    <p class="lead small">Put text or a file on the GlobalBoost chain for good. It lands in your ${S.status?.account?.type === 'key' ? 'address' : 'vault'}.</p>
    <div class="seg thin" role="group"><button type="button" data-nm="text" aria-pressed="${f.mode === 'text'}">Text</button><button type="button" data-nm="file" aria-pressed="${f.mode === 'file'}">${icon('image')}File</button></div>
    ${f.mode === 'text' ? `<div class="field"><label class="lbl" for="n-text">Text</label><textarea id="n-text" rows="6" spellcheck="false">${esc(f.text)}</textarea>
        <div class="err" id="n-err"></div><div class="hint"><span id="n-bytes">${new TextEncoder().encode(f.text).length.toLocaleString()} bytes</span> of 389 KB. A BRC-20 mint is text too, for example <span class="mono">{"p":"brc-20","op":"mint","tick":"bst","amt":"1000"}</span></div></div>`
      : `<div class="field"><label class="lbl" for="n-file">File</label><input id="n-file" class="sr" type="file" accept="image/*,text/*,application/json,audio/*,video/*,model/*,application/pdf"><label for="n-file" class="btn block filebtn">${icon('image')}${f.file ? 'Choose a different file' : 'Choose a file'}</label>
        ${f.file ? `<div class="filecard"><div class="ismall">${f.file.preview ? `<img src="${esc(f.file.preview)}" alt="">` : `<div class="ttype">${esc((f.file.name.split('.').pop() || '').toUpperCase().slice(0, 5))}</div>`}</div><div><b>${esc(f.file.name)}</b><span class="muted small">${esc(f.file.type)}, ${(f.file.size / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB</span></div></div>` : '<div class="hint">Up to 389 KB. Images, text, audio, video, 3D models, PDFs.</div>'}<div class="err" id="n-err"></div></div>`}
    <label class="lbl">Network fee</label>${feeSeg(f.fee, S.data?.fees)}
    <div class="err" id="n-err2"></div>
    <button class="btn primary block" id="n-review" style="margin-top:16px">Review</button>`;
  $('#n-back').addEventListener('click', () => go('ins'));
  $$('[data-nm]').forEach((b) => b.addEventListener('click', () => { f.mode = b.dataset.nm; inscribeScreen(); }));
  $('#n-text')?.addEventListener('input', (e) => { f.text = e.target.value; $('#n-bytes').textContent = `${new TextEncoder().encode(f.text).length.toLocaleString()} bytes`; });
  $('#n-file')?.addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    if (file.size > 389_000) { $('#n-err').textContent = `That\u2019s ${Math.ceil(file.size / 1000)} KB. The most one inscription can hold is 389 KB.`; return; }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = file.type || (/\.txt$/i.test(file.name) ? 'text/plain;charset=utf-8' : /\.json$/i.test(file.name) ? 'application/json' : /\.svg$/i.test(file.name) ? 'image/svg+xml' : '');
    if (!type) { $('#n-err').textContent = 'Unknown file type. Use an image, text, audio, video or PDF file.'; return; }
    f.file = { name: file.name, type: type.startsWith('text/') && !type.includes('charset') ? `${type};charset=utf-8` : type, size: bytes.length, data: b64(bytes), preview: type.startsWith('image/') ? URL.createObjectURL(file) : null };
    inscribeScreen();
  });
  bindFees(app, (x) => { f.fee = x; });
  $('#n-review').addEventListener('click', reviewInscribe);
}

function inscribeRequest() {
  const f = insForm;
  if (f.mode === 'text') {
    if (!f.text.trim()) throw new Error('Type something to inscribe.');
    return { contentType: 'text/plain;charset=utf-8', data: b64(new TextEncoder().encode(f.text)), fee: f.fee };
  }
  if (!f.file) throw new Error('Choose a file.');
  return { contentType: f.file.type, data: f.file.data, fee: f.fee };
}

async function reviewInscribe() {
  let req;
  try { req = inscribeRequest(); } catch (e) { $('#n-err').textContent = msg(e); return; }
  const btn = $('#n-review'); btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Working out the cost…';
  let p;
  try { p = await call('inscribePreview', req); }
  catch (e) { btn.disabled = false; btn.textContent = 'Review'; if (code(e) === 'LOCKED') return unlockScreen(); $('#n-err2').textContent = msg(e); return; }
  btn.disabled = false; btn.textContent = 'Review';
  const ok = await sheet(`<h2>Inscribe for ${esc(bsty(p.total))} BSTY?</h2>
    <dl class="kv"><dt>Size</dt><dd>${p.size.toLocaleString()} bytes</dd><dt>Network fees</dt><dd>${esc(bsty(p.commitFee + p.revealFee))} BSTY</dd><dt>Kept with it</dt><dd>${esc(bsty(p.postage))} BSTY</dd>
      <div class="sep"></div><dt>Total</dt><dd class="tot">${esc(bsty(p.total))} BSTY</dd><dt>Lands at</dt><dd class="mono small">${esc(short(p.destination, 8))}</dd></dl>
    <p class="hint">Two transactions go out: one locks in the content, the next writes it. Inscriptions are permanent and public.</p>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="cn-go">Inscribe</button></div>`, (box, close) => $('#cn-go', box).addEventListener('click', () => close(true)));
  if (!ok) return;
  showTabs(false); app.innerHTML = working('Signing and sending two transactions…');
  try {
    const r = await call('inscribe', req);
    insForm.text = ''; insForm.file = null;
    openDoneIns(r.id, r.total);
  } catch (e) { if (code(e) === 'LOCKED') return unlockScreen(); go('ins'); toast(msg(e), 'err'); refresh(); }
}

function openDoneIns(id, total) {
  showTabs(true);
  app.innerHTML = doneScreen({ title: 'Inscribed', text: 'Your inscription goes on chain with the next block. It shows up here once it does.',
    rows: `${total ? `<dt>Cost</dt><dd>${esc(bsty(total))} BSTY</dd>` : ''}<dt>Inscription</dt><dd class="mono small">${esc(short(id, 10))}</dd>`,
    buttons: `<div class="row"><button class="btn grow" id="d-open">${icon('ext')}View</button><button class="btn primary grow" id="d-home">Done</button></div>` });
  $('#d-open').addEventListener('click', () => openTab(`${ORD_SITE}/inscription/${id}`));
  $('#d-home').addEventListener('click', () => { go('ins'); refresh(); });
}

// ------------------------------------------------------------------ tokens: BRC-20 and runes

const tok = { data: null, loading: false, error: '', runes: {} };
const tickName = (t) => (tok.data?.labels?.[t] || t);

async function loadTokens(force = false) {
  if (tok.loading || (tok.data && !force)) return;
  tok.loading = true; tok.error = '';
  try { tok.data = await call('brc20'); } catch (e) { if (code(e) === 'LOCKED') return unlockScreen(); tok.error = msg(e); }
  const ids = (S.data?.runes || []).map((r) => r.id).filter((id) => !(id in tok.runes));
  if (ids.length) Object.assign(tok.runes, await call('runeInfo', { ids }).catch(() => ({})));
  tok.loading = false;
  if (S.tab === 'tokens') tokens();
}

function runeAmount(r) {
  const info = tok.runes[r.id];
  const d = info?.divisibility || 0;
  const s = String(r.amount).padStart(d + 1, '0');
  const v = d ? `${s.slice(0, -d)}.${s.slice(-d)}`.replace(/\.?0+$/, '') : s;
  return Number(v).toLocaleString(undefined, { maximumFractionDigits: d });
}

function tokens() {
  const d = tok.data, runes = S.data?.runes || [];
  const tip = S.data?.tip || 0;
  app.innerHTML = `${top('Tokens', { tools: `<button class="btn icon" id="t-ref" aria-label="Refresh">${spinOr(tok.loading, 'refresh')}</button>` })}
    <h3 style="margin-top:4px">BRC-20</h3>
    ${tok.error ? `<div class="note err">${esc(tok.error)}</div>` : ''}
    ${!d ? (tok.loading ? '<div class="empty"><b>Loading balances</b></div>' : '') : d.tokens.length ? `<div class="group">${d.tokens.map((t) => `<button class="link" data-tick="${esc(t.tick)}"><div class="tx"><div class="ico tok" aria-hidden="true">${esc([...tickName(t.tick)][0].toUpperCase())}</div>
        <div class="mid"><b title="${esc(tickName(t.tick))}">${esc(tickName(t.tick))}</b><span>${tokenAmt(t.available)} available${t.transferable ? `, ${tokenAmt(t.transferable)} ready to send` : ''}</span></div><div class="amt">${tokenAmt(t.total)}</div></div></button>`).join('')}</div>`
      : '<div class="empty"><b>No BRC-20 tokens yet</b>Mint one by inscribing its mint text, or receive some at your vault address.</div>'}
    <h3>Runes</h3>
    ${runes.length ? `<div class="group">${runes.map((r) => { const info = tok.runes[r.id]; return `<div class="tx"><div class="ico tok" aria-hidden="true">${esc(info?.symbol || 'ᚱ')}</div><div class="mid"><b>${esc(info?.name || r.id)}</b><span class="mono">${esc(r.id)}</span></div><div class="amt">${runeAmount(r)}</div></div>`; }).join('')}</div>`
      : `<p class="muted small">${tip && tip < 625000 ? `Runes switch on at block 625,000 (${(625000 - tip).toLocaleString()} blocks to go). Runes you receive will show here.` : 'No runes here yet.'}</p>`}`;
  $('#t-ref').addEventListener('click', () => loadTokens(true));
  $$('[data-tick]').forEach((b) => b.addEventListener('click', () => tokenSheet(d.tokens.find((t) => t.tick === b.dataset.tick))));
  loadTokens();
}

function tokenSheet(t) {
  const ready = (tok.data?.transferable || []).filter((x) => x.tick.toLowerCase() === t.tick.toLowerCase());
  sheet(`<div class="who"><span class="avatar big" aria-hidden="true">${esc([...tickName(t.tick)][0].toUpperCase())}</span><h2 style="margin:0">${esc(tickName(t.tick))}</h2></div>
    <dl class="kv"><dt>Available</dt><dd>${tokenAmt(t.available)}</dd><dt>Ready to send</dt><dd>${tokenAmt(t.transferable)}</dd><dt>Total</dt><dd class="tot">${tokenAmt(t.total)}</dd></dl>
    <p class="muted small">Sending BRC-20 takes two steps. First inscribe a transfer for the amount; once that confirms, send the transfer inscription to anyone.</p>
    ${ready.length ? `<h3>Ready to send</h3><div class="list">${ready.map((x) => `<div class="item"><span class="lab"><b>${tokenAmt(x.amount)} ${esc(tickName(t.tick))}</b><small>${x.confirmations ? 'Confirmed' : 'Confirming…'}</small></span><button class="btn small primary" data-send="${esc(x.id)}" ${x.confirmations ? '' : 'disabled'} style="margin-left:auto">Send</button></div>`).join('')}</div>` : ''}
    <div class="actions"><button class="btn" data-x>Close</button><button class="btn primary" id="tk-tr" ${Number(t.available) > 0 ? '' : 'disabled'}>Inscribe transfer</button></div>`,
  (box, close) => {
    $('#tk-tr', box).addEventListener('click', () => { close(); transferScreen(t); });
    $$('[data-send]', box).forEach((b) => b.addEventListener('click', () => {
      const i = (S.data?.inscriptions || []).find((x) => x.id === b.dataset.send);
      close(); if (i) sendInsScreen(i);
    }));
  });
}

function transferScreen(t) {
  S.tab = 'sub'; showTabs(false);
  const f = { amount: '', fee: 'normal' };
  app.innerHTML = `${top(`Transfer ${tickName(t.tick)}`, { back: 'tr-back' })}
    <div class="field"><label class="lbl" for="tr-amt">Amount</label><div class="amountbox"><input id="tr-amt" type="text" inputmode="decimal" placeholder="0" autocomplete="off"><span class="unit">${esc(tickName(t.tick))}</span></div>
      <div class="amountmeta"><span>${tokenAmt(t.available)} available</span><button class="btn small" id="tr-max">All</button></div><div class="err" id="tr-err"></div></div>
    <label class="lbl">Network fee</label>${feeSeg(f.fee, S.data?.fees)}
    <p class="hint">This inscribes <span class="mono">{"p":"brc-20","op":"transfer",…}</span> to the address that holds your ${esc(tickName(t.tick))}. When it confirms, send it from Tokens.</p>
    <button class="btn primary block" id="tr-review" style="margin-top:14px">Review</button>`;
  $('#tr-back').addEventListener('click', () => go('tokens'));
  $('#tr-amt').addEventListener('input', (e) => { f.amount = e.target.value.trim(); $('#tr-err').textContent = ''; });
  $('#tr-max').addEventListener('click', () => { $('#tr-amt').value = String(t.available); f.amount = String(t.available); });
  bindFees(app, (x) => { f.fee = x; });
  $('#tr-review').addEventListener('click', async () => {
    const btn = $('#tr-review'); btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Checking…';
    let p;
    try { p = await call('brc20TransferPreview', { tick: t.tick, amount: f.amount, fee: f.fee }); }
    catch (e) { btn.disabled = false; btn.textContent = 'Review'; $('#tr-err').textContent = msg(e); return; }
    btn.disabled = false; btn.textContent = 'Review';
    const ok = await sheet(`<h2>Inscribe a transfer of ${tokenAmt(f.amount)} ${esc(tickName(t.tick))}?</h2><dl class="kv"><dt>Cost</dt><dd class="tot">${esc(bsty(p.total))} BSTY</dd><dt>Inscribed to</dt><dd class="mono small">${esc(short(p.destination, 8))}</dd></dl>
      <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="ctr-go">Inscribe</button></div>`, (box, close) => $('#ctr-go', box).addEventListener('click', () => close(true)));
    if (!ok) return;
    showTabs(false); app.innerHTML = working('Signing and sending two transactions…');
    try { const r = await call('brc20Transfer', { tick: t.tick, amount: f.amount, fee: f.fee }); tok.data = null; openDoneIns(r.id, r.total); }
    catch (e) { if (code(e) === 'LOCKED') return unlockScreen(); go('tokens'); toast(msg(e), 'err'); }
  });
}

// ------------------------------------------------------------------ more

async function settings() {
  const st = S.status || await call('status');
  const sites = await call('sites').catch(() => []);
  const single = st.account?.type === 'key';
  app.innerHTML = `${top('More')}
    <h3 style="margin-top:6px">Wallet</h3>
    <div class="list">
      <button class="item" id="st-accts">${icon('user')}<span class="lab">Accounts</span><span class="end">${esc(st.account?.name || '')}</span></button>
      <button class="item" id="st-contacts">${icon('book')}Address book</button>
      <button class="item" id="st-coins">${icon('coins')}Coins</button>
      <button class="item" id="st-price">${icon('chart')}<span class="lab">BSTY price</span><span class="end">${S.price?.usd ? esc(usd(SAT)) : ''}</span></button>
    </div>
    <h3>Sign</h3>
    <div class="list"><button class="item" id="st-sign">${icon('pen')}Sign a message</button><button class="item" id="st-verify">${icon('shield')}Check a signature</button></div>
    <h3>Connected sites</h3>
    ${sites.length ? `<div class="list sites">${sites.map((s) => `<div class="item"><span class="lab"><b>${esc(s.origin.replace(/^https:\/\//, ''))}</b><small>Connected ${esc(new Date(s.at).toLocaleDateString())}</small></span><button class="btn small" data-dis="${esc(s.origin)}" style="margin-left:auto">Disconnect</button></div>`).join('')}</div>`
      : '<p class="muted small">No sites yet. When a website asks to connect, you\u2019ll be asked first.</p>'}
    <h3>Security</h3>
    <div class="list">
      ${single ? '' : `<button class="item" id="st-words">${icon('eye')}See recovery words</button>`}
      <button class="item" id="st-key">${icon('key')}Export private key</button>
      <button class="item" id="st-lock">${icon('lock')}Lock now</button>
      <div class="item">${icon('timer')}<span class="lab">Lock after</span></div>
    </div>
    <div class="seg thin" role="group" aria-label="Lock after">${[[5, '5 min'], [15, '15 min'], [60, '1 hour'], [0, 'Never']].map(([m, l]) => `<button type="button" data-lockm="${m}" aria-pressed="${st.autoLock === m}">${l}</button>`).join('')}</div>
    <h3>Appearance</h3>
    <div class="list"><label class="item switchrow" for="st-spark">${icon('bolt')}<span class="lab">Spark around the edge</span><input type="checkbox" role="switch" id="st-spark" class="switch" ${S.sparkOn ? 'checked' : ''}></label></div>
    <h3>Connection</h3>
    <div class="list"><button class="item" id="st-server">${icon('server')}<span class="lab">Wallet server</span><span class="end">${esc(st.server.replace(/^https?:\/\//, ''))}</span></button>
      <button class="item" id="st-site">${icon('globe')}BSTY Ordinals website</button></div>
    <h3>This browser</h3>
    <div class="list">${st.wallets.length > 1 ? `<button class="item danger" id="st-delw">${icon('trash')}Remove ${esc(st.account.walletName)}</button>` : ''}<button class="item danger" id="st-del">${icon('trash')}Remove wallet from this browser</button></div>
    <p class="foot">GlobalBoost Wallet ${esc(st.version)} for Chrome and Brave. Your keys never leave this browser.</p>`;
  $$('[data-dis]').forEach((b) => b.addEventListener('click', async () => { await call('disconnect', { origin: b.dataset.dis }); toast('Disconnected'); settings(); }));
  $$('[data-lockm]').forEach((b) => b.addEventListener('click', async () => { S.status = await call('settings', { autoLock: Number(b.dataset.lockm) }); settings(); toast('Saved'); }));
  $('#st-accts').addEventListener('click', accountsSheet);
  $('#st-spark').addEventListener('change', async (e) => { S.sparkOn = e.currentTarget.checked; await chrome.storage.local.set({ spark: S.sparkOn }); applySpark(); });
  $('#st-contacts').addEventListener('click', addressBook);
  $('#st-coins').addEventListener('click', coinsScreen);
  $('#st-price').addEventListener('click', priceSheet);
  $('#st-sign').addEventListener('click', signScreen);
  $('#st-verify').addEventListener('click', verifyScreen);
  $('#st-lock').addEventListener('click', async () => { await call('lock'); unlockScreen(); });
  $('#st-site').addEventListener('click', () => openTab(ORD_SITE + '/'));
  $('#st-words')?.addEventListener('click', async () => {
    const words = await askPassword('See recovery words', 'Make sure no one can see your screen.', (pw) => call('revealWords', { password: pw }));
    if (!words) return;
    {
      sheet(`<h2>Your recovery words</h2><div class="note warn">Anyone with these words can take your BSTY.</div><ol class="words">${words.split(' ').map((w) => `<li>${esc(w)}</li>`).join('')}</ol><div class="actions"><button class="btn primary" data-x>Done</button></div>`);
    }
  });
  $('#st-key').addEventListener('click', async () => {
    const k = await askPassword('Export private key', 'This key controls this account\u2019s main address. Anyone who sees it can take what\u2019s there.', (pw) => call('exportKey', { password: pw }));
    if (!k) return;
    {
      sheet(`<h2>Private key</h2><div class="note warn">Never paste this into a website or send it to anyone.</div><p class="muted small">For ${esc(short(st.account.address, 8))}. Import it into a Taproot (BIP86) wallet to get the same address.</p>
        <div class="addr mono small" style="word-break:break-all">${esc(k)}</div><div class="actions"><button class="btn" id="pk-copy">${icon('copy')}Copy</button><button class="btn primary" data-x>Done</button></div>`,
      (box) => $('#pk-copy', box).addEventListener('click', (e) => copy(k, 'Key copied', e.currentTarget)));
    }
  });
  $('#st-server').addEventListener('click', () => sheet(`<h2>Wallet server</h2><p class="muted">It reads the blockchain for this wallet and passes on the transactions you sign. It never sees your keys.</p>
    <div class="field"><label class="lbl" for="sv-url">Server address</label><input id="sv-url" type="url" class="mono" value="${esc(st.server)}"><div class="err" id="sv-err"></div></div>
    <div class="actions"><button class="btn" id="sv-reset">Use default</button><button class="btn primary" id="sv-ok">Save</button></div>`,
  (box, close) => {
    const save = async (url) => {
      try {
        const u = url.replace(/\/+$/, '');
        if (u && !/^https:\/\/[^/\s]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(u)) throw new Error('Use an https:// address, for example https://ordinals.globalboo.st');
        if (u) { const ok = await chrome.permissions.request({ origins: [u + '/*'] }); if (!ok) throw new Error('The extension needs permission to reach that server.'); }
        S.status = await call('settings', { server: url }); close(); toast('Saved'); settings(); refresh();
      } catch (e) { $('#sv-err', box).textContent = msg(e); }
    };
    $('#sv-ok', box).addEventListener('click', () => save($('#sv-url', box).value.trim()));
    $('#sv-reset', box).addEventListener('click', () => save(''));
  }));
  $('#st-delw')?.addEventListener('click', async () => {
    const r = await askPassword(`Remove ${st.account.walletName}`, 'This removes this wallet and its accounts from the extension. Your other wallets stay. Make sure you have its recovery words or key.', (pw) => call('removeWallet', { password: pw, wallet: st.account.wallet }));
    if (!r) return;
    S.status = r; S.data = null; toast('Removed'); enter();
  });
  $('#st-del').addEventListener('click', async () => {
    const r = await askPassword('Remove wallet', 'This removes every wallet from this browser. You can restore them any time with their recovery words. Without them, your BSTY is gone for good.', (pw) => call('remove', { password: pw }));
    if (!r) return;
    S.data = null; S.status = await call('status'); toast('Wallet removed'); welcome();
  });
}

/** Ask for the password and run `run(password)` in the sheet: a wrong password shows there, the sheet stays. */
function askPassword(title, text, run) {
  return sheet(`<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p>
    <div class="field"><label class="lbl" for="ap-pw">Password</label><input id="ap-pw" type="password" autocomplete="current-password"><div class="err" id="ap-err"></div></div>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="ap-ok">Continue</button></div>`,
  (box, close) => {
    const inp = $('#ap-pw', box), b = $('#ap-ok', box);
    const go2 = async () => {
      b.disabled = true;
      try { close(await run(inp.value)); } catch (e) { $('#ap-err', box).textContent = msg(e); b.disabled = false; inp.select(); }
    };
    b.addEventListener('click', go2);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go2(); });
  });
}

async function addressBook() {
  S.tab = 'sub'; showTabs(false);
  const list = await contactsList();
  app.innerHTML = `${top('Address book', { back: 'ab-back', tools: `<button class="btn small" id="ab-add">${icon('plus')}Add</button>` })}
    ${list.length ? `<div class="list contacts">${list.map((c) => `<button class="item" data-c="${esc(c.address)}"><span class="avatar" aria-hidden="true">${esc([...c.name][0].toUpperCase())}</span><span class="lab"><b>${esc(c.name)}</b><span class="mono">${esc(short(c.address, 6))}</span></span></button>`).join('')}</div>`
      : '<div class="empty"><b>No contacts yet</b>Save the addresses you send to often. They show up when you send.</div>'}`;
  $('#ab-back').addEventListener('click', () => go('settings'));
  $('#ab-add').addEventListener('click', () => contactSheet({ name: '', address: '' }, addressBook));
  $$('[data-c]').forEach((b) => b.addEventListener('click', () => contactSheet(list.find((c) => c.address === b.dataset.c), addressBook)));
}

async function coinsScreen() {
  S.tab = 'sub'; showTabs(false);
  app.innerHTML = `${top('Coins', { back: 'co-back' })}${working('Loading…')}`;
  $('#co-back').addEventListener('click', () => go('settings'));
  let coins;
  try { coins = await call('coins'); } catch (e) { if (code(e) === 'LOCKED') return unlockScreen(); app.innerHTML += `<div class="note err">${esc(msg(e))}</div>`; return; }
  // the same rule the wallet uses to pay: "spendable" comes from the wallet itself
  const kind = (c) => (c.vault ? 'vault' : (c.inscriptions || c.runes) ? 'stray' : c.locked ? 'aside' : c.spendable ? 'spend' : 'wait');
  const meta = S.insMeta || (S.insMeta = {});
  const what = (c) => {
    const chips = c.ids.map((id) => `<span class="cchip ins">Inscription${meta[id]?.number != null ? ` #${Number(meta[id].number).toLocaleString()}` : ''}</span>`);
    if (c.runes) chips.push('<span class="cchip rune">Runes</span>');
    if (!chips.length) chips.push(c.vault ? (c.unknown && !c.confirmations ? 'New, waiting to be indexed' : 'Plain BSTY in your vault') : kind(c) === 'wait' ? (c.confirmations ? 'Not checked yet' : 'Waiting for a block') : 'Just BSTY');
    return chips.join(' ');
  };
  const act = (c) => {
    const k = kind(c);
    if (k === 'stray') return c.confirmations ? `<button class="btn small primary" data-cvault style="margin-left:auto">Move to vault</button>` : '';
    if (k === 'vault') return '<span class="cchip ok" style="margin-left:auto">In vault</span>';
    if (k === 'aside' || k === 'spend') return `<button class="btn small${c.locked ? ' primary' : ''}" data-lockc="${esc(c.outpoint)}" data-on="${c.locked ? '0' : '1'}" style="margin-left:auto">${c.locked ? 'Allow spending' : 'Don\u2019t spend'}</button>`;
    return '';
  };
  const sum = (...ks) => coins.filter((c) => ks.includes(kind(c))).reduce((n, c) => n + c.value, 0);
  const hide = S.status?.hideBalance;
  const amt = (v) => (hide ? '\u2022\u2022\u2022\u2022' : (v / 1e8).toLocaleString('en-US', { maximumFractionDigits: 4 }));
  app.innerHTML = `${top('Coins', { back: 'co-back' })}
    <div class="coin-tiles"><div><b>${amt(sum('spend'))}</b><span>Spendable, BSTY</span></div><div><b>${amt(coins.filter((c) => c.inscriptions || c.runes || (c.vault && c.unknown)).reduce((n, c) => n + c.value, 0))}</b><span>With inscriptions or runes</span></div><div><b>${amt(sum('aside'))}</b><span>Set aside, BSTY</span></div></div>
    ${coins.some((c) => kind(c) === 'stray' && c.confirmations) ? `<div class="note warn vaultnote">Some coins with inscriptions or runes are in your payment wallet. They\u2019re never spent there, but your vault is safer. <button class="btn small primary" data-cvault>Move to vault</button></div>` : ''}
    ${coins.length ? `<div class="list coins">${coins.map((c) => `<div class="item" data-k="${kind(c)}"><span class="lab"><b>${hide ? '\u2022\u2022\u2022\u2022' : `${esc(bsty(c.value))} BSTY`}</b><small>${what(c)}</small><small class="mono">${esc(short(c.outpoint, 6))}${c.confirmations ? '' : ', unconfirmed'}</small></span>${act(c)}</div>`).join('')}</div>` : '<div class="empty">No coins yet.</div>'}
    <p class="muted small">Coins with inscriptions or runes, and vault coins, are never used to pay. Mark any other coin \u201cDon\u2019t spend\u201d to keep it out of payments too.</p>`;
  $('#co-back').addEventListener('click', () => go('settings'));
  $$('[data-cvault]').forEach((b) => b.addEventListener('click', () => vaultFlow('in')));
  $$('[data-lockc]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try { await call('lockCoin', { outpoint: b.dataset.lockc, locked: b.dataset.on === '1' }); }
    catch (e) { b.disabled = false; if (code(e) === 'LOCKED') return unlockScreen(); return toast(msg(e), 'err'); }
    toast(b.dataset.on === '1' ? 'This coin won\u2019t be spent' : 'Coin can be spent');
    await refreshQuiet().catch(() => {});
    if ($('#co-back')) coinsScreen();
  }));
  const want = coins.flatMap((c) => c.ids).filter((id) => !(id in meta));
  if (want.length) {
    want.forEach((id) => { meta[id] = meta[id] || null; });
    call('inscriptionMeta', { ids: want.slice(0, 40) }).then((m) => { let got = false; for (const [id, v] of Object.entries(m || {})) if (v) { meta[id] = v; got = true; } if (got && $('#co-back')) coinsScreen(); }).catch(() => {});
  }
}
async function refreshQuiet() { try { S.data = await call('sync'); } catch { /* ignore */ } }

async function priceSheet() {
  S.price = await call('price').catch(() => S.price);
  const p = S.price;
  sheet(`<h2>BSTY price</h2>${p?.usd ? `<div class="label muted">1 BSTY</div><div class="price">${esc(usd(SAT))}</div>
      ${p.change !== null && p.change !== undefined ? `<p class="${p.change >= 0 ? 'chg-up' : 'chg-down'}">${p.change >= 0 ? '+' : ''}${p.change.toFixed(2)}% in 24 hours</p>` : ''}
      <p class="muted small">From ${esc(p.source)}, ${esc(new Date(p.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))}. Your balance: ${S.data?.balance ? esc(usd(S.data.balance.spendable + S.data.balance.pending)) : '…'}</p>`
    : '<p class="muted">The markets couldn\u2019t be reached just now.</p>'}
    <h3>Trade BSTY</h3><div class="group">
      <button class="link" data-url="https://globalboo.st/"><div class="mkt"><div class="mid"><b>globalboo.st</b><span>Price chart and markets</span></div>${icon('ext')}</div></button>
      <button class="link" data-url="https://www.biconomy.com/exchange/BSTY_USDT"><div class="mkt"><div class="mid"><b>BSTY/USDT</b><span>Biconomy</span></div>${icon('ext')}</div></button>
      <button class="link" data-url="https://freiexchange.com/market/BSTY/BTC"><div class="mkt"><div class="mid"><b>BSTY/BTC</b><span>FreiExchange</span></div>${icon('ext')}</div></button></div>
    <div class="actions"><button class="btn primary" data-x>Done</button></div>`,
  (box) => $$('[data-url]', box).forEach((b) => b.addEventListener('click', () => openTab(b.dataset.url))));
}

function signScreen() {
  S.tab = 'sub'; showTabs(false);
  let type = 'ecdsa';
  app.innerHTML = `${top('Sign a message', { back: 'sg-back' })}
    <p class="muted small">Prove you control ${esc(short(S.status.account.address, 8))} without moving any BSTY. Only sign messages you wrote or understand.</p>
    <div class="field"><label class="lbl" for="sg-msg">Message</label><textarea id="sg-msg" rows="4"></textarea></div>
    <div class="seg thin" role="group" aria-label="Signature type"><button type="button" data-st="ecdsa" aria-pressed="true">Standard</button><button type="button" data-st="bip322-simple" aria-pressed="false">BIP-322</button></div>
    <button class="btn primary block" id="sg-go" style="margin-top:14px">Sign</button><div class="err" id="sg-err"></div><div id="sg-out"></div>`;
  $('#sg-back').addEventListener('click', () => go('settings'));
  $$('[data-st]').forEach((b) => b.addEventListener('click', () => { type = b.dataset.st; $$('[data-st]').forEach((y) => y.setAttribute('aria-pressed', String(y === b))); }));
  $('#sg-go').addEventListener('click', async () => {
    const m = $('#sg-msg').value;
    if (!m) { $('#sg-err').textContent = 'Type the message to sign.'; return; }
    try {
      const sig = await call('signMessage', { message: m, type });
      $('#sg-out').innerHTML = `<label class="lbl" style="margin-top:14px">Signature</label><div class="addr mono small" id="sg-sig" style="word-break:break-all">${esc(sig)}</div><button class="btn block" id="sg-copy">${icon('copy')}Copy signature</button>`;
      $('#sg-copy').addEventListener('click', (e) => copy(sig, 'Signature copied', e.currentTarget));
    } catch (e) { if (code(e) === 'LOCKED') return unlockScreen(); $('#sg-err').textContent = msg(e); }
  });
}

function verifyScreen() {
  S.tab = 'sub'; showTabs(false);
  app.innerHTML = `${top('Check a signature', { back: 'vf-back' })}
    <div class="field"><label class="lbl" for="vf-addr">Address</label><input id="vf-addr" type="text" class="mono" autocomplete="off" spellcheck="false"></div>
    <div class="field"><label class="lbl" for="vf-msg">Message</label><textarea id="vf-msg" rows="3"></textarea></div>
    <div class="field"><label class="lbl" for="vf-sig">Signature</label><textarea id="vf-sig" class="mono" rows="3" spellcheck="false"></textarea></div>
    <button class="btn primary block" id="vf-go">Check</button><div id="vf-out" style="margin-top:12px"></div>`;
  $('#vf-back').addEventListener('click', () => go('settings'));
  $('#vf-go').addEventListener('click', async () => {
    try {
      const r = await call('verifyMessage', { address: $('#vf-addr').value.trim(), message: $('#vf-msg').value, signature: $('#vf-sig').value.trim() });
      $('#vf-out').innerHTML = r.ok ? `<div class="note ok">${icon('check')} Valid ${esc(r.type)} signature by this address.</div>` : '<div class="note err">This signature doesn\u2019t match the address and message.</div>';
    } catch (e) { $('#vf-out').innerHTML = `<div class="note err">${esc(msg(e))}</div>`; }
  });
}

Object.assign(SCREENS, { home, send, receive, ins: insScreen, tokens, settings });

// ------------------------------------------------------------------ website approvals

/** Keep the background worker awake while an approval window is open; reconnect if Chrome restarted it. */
function keepAlive() {
  let port = null;
  const connect = () => { port = chrome.runtime.connect({ name: 'approval' }); port.onDisconnect.addListener(() => { port = null; }); };
  connect();
  setInterval(() => { try { if (!port) connect(); port.postMessage('ping'); } catch { port = null; } }, 20000);
}

/** Text from a website, shown so nothing can hide: invisible and direction-changing characters become visible codes. */
const reveal = (t) => esc(t).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, (c) => `<span class="ctl">[U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}]</span>`);

let A = null; // the open request: { id, origin, kind, params, accountName, sameAccount }

async function approve(id) {
  showTabs(false);
  keepAlive();
  try { A = await call('approval:get', { id }); }
  catch (e) { app.innerHTML = `${top('GlobalBoost Wallet')}<div class="note err">${esc(msg(e))}</div><button class="btn block" id="a-close">Close</button>`; $('#a-close').addEventListener('click', () => window.close()); return; }
  const a = A;
  const host = a.origin.replace(/^https?:\/\//, '');
  const letter = /^[\d.:[\]]+$/.test(host) ? '#' : host.replace(/^www\./, '')[0].toUpperCase();
  const acct = a.accountName ? `<p class="muted small acctline">From <b>${esc(a.accountName)}</b></p>` : '';
  const site = `<div class="site"><span class="fav" aria-hidden="true">${esc(letter)}</span><span><b>${esc(host)}</b><small>${a.origin.startsWith('https://') ? 'Secure connection' : 'Local test site'}</small></span></div>${a.kind === 'connect' || a.kind === 'unlock' ? '' : acct}
    ${a.sameAccount === false ? `<div class="note warn">You switched account after this request came in. Switch back to ${esc(a.accountName || 'that account')} to continue, or reject it.</div>` : ''}`;
  const reject = async () => { await call('approval:answer', { id, ok: false }).catch(() => {}); window.close(); };

  if (a.kind === 'connect') {
    const st = S.status.account;
    app.innerHTML = `${top('Connect to this site?', { mark: true })}${site}
      ${st ? `<p class="muted small" style="margin:-4px 0 10px">As <b>${esc(st.name)}</b> <span class="mono">${esc(short(st.address, 6))}</span></p>` : ''}
      <ul class="perm"><li>${icon('check')}<span>See your main BSTY address and public key</span></li><li>${icon('check')}<span>See your balance and inscriptions, when the wallet is unlocked</span></li>
        <li>${icon('check')}<span>Ask you to send, sign or inscribe. You approve each request here</span></li><li class="no">${icon('no')}<span>It can never move anything without your approval or see your recovery words</span></li></ul>
      <p class="muted small">Only connect to sites you trust. You can disconnect any time in More.</p>
      <div class="row stick"><button class="btn grow" id="a-no">Cancel</button><button class="btn primary grow" id="a-yes">Connect</button></div>`;
    $('#a-no').addEventListener('click', reject);
    $('#a-yes').addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      const ok = await call('approval:answer', { id, ok: true }).catch(() => false);
      if (ok) window.close(); else failScreen('This request has expired. Try again from the website.');
    });
    return;
  }

  const locked = !(await call('status')).unlocked;
  const what = { send: 'send BSTY', sendInscription: 'send an inscription', inscribeTransfer: 'inscribe a BRC-20 transfer', signMessage: 'sign a message', signPsbt: 'sign a transaction', unlock: 'read your wallet' }[a.kind] || 'use your wallet';
  const continueWith = async () => {
    if (a.kind === 'unlock') {
      const ok = await call('approval:answer', { id, ok: true }).catch(() => false);
      return ok ? window.close() : failScreen('This request has expired. Try again from the website.');
    }
    return Promise.resolve(({ send: approveSend, sendInscription: approveSendInscription, inscribeTransfer: approveTransfer, signMessage: approveSign, signPsbt: approvePsbt })[a.kind](id, a, site, reject))
      .catch((e) => failScreen(msg(e)));
  };
  if (locked) {
    app.innerHTML = `${top('Unlock to continue', { mark: true })}${site}<p class="muted">This site wants to ${esc(what)}. Unlock your wallet to ${a.kind === 'unlock' ? 'continue' : 'review it'}.</p>
      ${unlockFields}<button class="btn ghost block" id="a-no" style="margin-top:8px">Cancel</button>`;
    $('#a-no').addEventListener('click', reject);
    unlockForm(async () => { S.status = await call('status'); continueWith(); })();
    return;
  }
  continueWith();
}

/** Something went wrong after the user looked at the request: tell the site what, not "rejected". */
function failScreen(text) {
  app.innerHTML = `${top('GlobalBoost Wallet', { mark: true })}<div class="note err">${esc(text)}</div><button class="btn primary block" id="a-x">Close and tell the site</button>`;
  $('#a-x').addEventListener('click', async () => { await call('approval:fail', { id: A.id, message: text }).catch(() => {}); window.close(); });
}
function failBody(e) {
  if (code(e) === 'BUSY') return;
  if (code(e) === 'ACCOUNT') { $('#a-body').innerHTML = `<div class="note warn">${esc(msg(e))}</div><button class="btn block" id="a-no2">Reject</button>`; $('#a-no2').addEventListener('click', async () => { await call('approval:answer', { id: A.id, ok: false }).catch(() => {}); window.close(); }); return; }
  failScreen(msg(e));
}

function approvedScreen(title, text, rows) {
  app.innerHTML = doneScreen({ title, text, rows, buttons: '<button class="btn primary block" id="a-done">Close</button>' });
  $('#a-done').addEventListener('click', () => window.close());
}

/** Requests that cost a fee: fee speed first, then what it costs; changing the fee updates the numbers in place. */
function feeApproval({ id, a, site, reject, title, lead, big, previewRows, warn, yes, working: workText, done, after }) {
  const opts = a.params[2] || {};
  let fee = opts.feeRate || 'normal';
  app.innerHTML = `${top(title, { mark: true })}${site}<p class="muted" style="margin-top:-6px">${lead}</p>${big || ''}<div id="a-fee"></div><div id="a-body">${working('Checking…')}</div>`;
  after?.();
  let fees = null;
  const seg = () => { $('#a-fee').innerHTML = typeof fee === 'number' ? `<p class="hint">Fee rate set by the site: ${fee} sat/vB.</p>` : `<label class="lbl" style="margin-top:12px">Fee speed</label>${feeSeg(fee, fees)}`; bindFees($('#a-fee'), (f) => { fee = f; body(); }); };
  const body = async () => {
    $('#a-body').querySelector('dl')?.classList.add('dim');
    try {
      const p = await call('approval:preview', { id, fee });
      $('#a-body').innerHTML = `<dl class="kv" style="margin-top:12px">${previewRows(p)}</dl><div class="note warn">${warn}</div>
        <div class="row stick"><button class="btn grow" id="a-no">Reject</button><button class="btn primary grow" id="a-yes">${yes}</button></div>`;
      $('#a-no').addEventListener('click', reject);
      $('#a-yes').addEventListener('click', async (e) => {
        e.currentTarget.disabled = true;
        $('#a-body').innerHTML = working(workText); $('#a-fee').innerHTML = '';
        try { done(await call('approval:run', { id, fee })); } catch (er) { failBody(er); }
      });
    } catch (e) { failBody(e); }
  };
  call('sync').then((st) => { fees = st.fees; seg(); }).catch(() => seg());
  body();
}

function approveSend(id, a, site, reject) {
  const [, sats, opts = {}] = a.params;
  feeApproval({ id, a, site, reject, title: 'Send BSTY?', lead: opts.label ? `This site is asking you to send, for <b>${reveal(opts.label)}</b> <span class="muted small">(name given by the site)</span>:` : 'This site is asking you to send:',
    big: `<div class="big-amt${bsty(sats).length > 12 ? ' long' : ''}">${esc(bsty(sats))} <span class="muted">BSTY</span></div>${usd(sats) ? `<p class="muted small" style="margin:-6px 0 0">≈ ${esc(usd(sats))}</p>` : ''}`,
    previewRows: (p) => `<dt>To</dt><dd class="chunks">${chunks(p.to)}</dd><dt>Network fee</dt><dd>${esc(bsty(p.fee))} BSTY</dd><div class="sep"></div><dt>Total</dt><dd class="tot">${esc(bsty(p.amount + p.fee))} BSTY</dd>`,
    warn: 'Only approve if you expected this payment. It can\u2019t be reversed.', yes: 'Send', working: 'Signing and sending…',
    done: (r) => approvedScreen('Sent', `${esc(bsty(r.amount))} BSTY is on its way to the address the site gave. The site has been told the transaction ID.`, `<dt>Network fee</dt><dd>${esc(bsty(r.fee))} BSTY</dd><dt>Transaction</dt><dd class="mono small">${esc(short(r.txid, 10))}</dd>`) });
}

function approveSendInscription(id, a, site, reject) {
  const [, insId] = a.params;
  const i = { id: insId };
  feeApproval({ id, a, site, reject, title: 'Send an inscription?', lead: 'This site is asking you to send this inscription:',
    big: `<div class="filecard" id="a-ins"><div class="ismall">${thumbHtml(i)}</div><div><b>Inscription</b><span class="muted small mono">${esc(short(insId, 8))}</span></div></div>`,
    after: async () => {
      gal.base ||= await call('contentBase').catch(() => null);
      const meta = await call('inscriptionMeta', { ids: [insId] }).catch(() => ({}));
      if (meta[insId]) gal.meta.set(insId, meta[insId]);
      const ct = gal.meta.get(insId)?.contentType || '';
      if ((ct.startsWith('text/') || ct.includes('json')) && !gal.text.has(insId)) gal.text.set(insId, await call('inscriptionText', { id: insId }).catch(() => ''));
      const m = gal.meta.get(insId) || {};
      const card = $('#a-ins');
      if (card) { card.innerHTML = `<div class="ismall">${thumbHtml(i)}</div><div><b>${esc(num(m.number) || 'Inscription')}</b><span class="muted small">${esc(String(m.contentType || '').split(';')[0])}, <span class="mono">${esc(short(insId, 8))}</span></span></div>`; wireFallbacks(card); }
    },
    previewRows: (p) => `<dt>To</dt><dd class="chunks">${chunks(p.to)}</dd><dt>Network fee</dt><dd>${esc(bsty(p.fee))} BSTY</dd>`,
    warn: 'Once it\u2019s sent, only the recipient can send it back. Approve only if you meant to sell or give it away.', yes: 'Send', working: 'Signing and sending…',
    done: (r) => approvedScreen('Sent', 'The inscription is on its way. The site has been told the transaction ID.', `<dt>Network fee</dt><dd>${esc(bsty(r.fee))} BSTY</dd><dt>Transaction</dt><dd class="mono small">${esc(short(r.txid, 10))}</dd>`) });
}

function approveTransfer(id, a, site, reject) {
  const [tick, amount] = a.params;
  const odd = /[^\x21-\x7e]/.test(tick);
  feeApproval({ id, a, site, reject, title: 'Inscribe a transfer?', lead: 'This site is asking you to make this BRC-20 amount ready to send:',
    big: `<div class="big-amt">${tokenAmt(amount)} <span class="muted">${reveal(tick)}</span></div>${odd ? '<div class="note warn">This ticker has unusual letters. Check it\u2019s the token you mean.</div>' : ''}`,
    previewRows: (p) => `<dt>Total</dt><dd class="tot">${esc(bsty(p.total))} BSTY</dd><dt>Inscribed to</dt><dd class="mono small">${esc(short(p.destination, 8))}</dd>`,
    warn: 'This inscribes a transfer to your own address. Nothing leaves your wallet until you send it.', yes: 'Inscribe', working: 'Signing and sending two transactions…',
    done: (r) => approvedScreen('Inscribed', 'The transfer is inscribed. It\u2019s ready to send once it confirms.', `<dt>Total</dt><dd>${esc(bsty(r.total))} BSTY</dd><dt>Inscription</dt><dd class="mono small">${esc(short(r.id, 10))}</dd>`) });
}

function approveSign(id, a, site, reject) {
  const [message, type] = a.params;
  app.innerHTML = `${top('Sign this message?', { mark: true })}${site}
    <p class="muted" style="margin-top:-6px">Signing proves you control ${esc(short(S.status.account.address, 6))}. It doesn\u2019t move any BSTY.</p>
    <pre class="msgbox" id="a-msg" tabindex="0">${reveal(message)}</pre><p class="hint" id="a-hint">${type === 'bip322-simple' ? 'BIP-322 signature' : 'Standard signature'}, ${message.split('\n').length.toLocaleString()} line${message.includes('\n') ? 's' : ''}</p>
    <div id="a-body"><div class="note warn">Only sign messages you understand. Never sign something that looks like a transaction or a promise you didn\u2019t make.</div>
    <div class="row stick"><button class="btn grow" id="a-no">Reject</button><button class="btn primary grow" id="a-yes">Sign</button></div></div>`;
  const box = $('#a-msg'), yes = $('#a-yes');
  const atEnd = () => box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
  if (!atEnd()) { yes.disabled = true; $('#a-hint').textContent += '. Scroll to the end to sign.'; box.addEventListener('scroll', () => { if (atEnd()) yes.disabled = false; }); }
  $('#a-no').addEventListener('click', reject);
  yes.addEventListener('click', async () => {
    yes.disabled = true;
    try { await call('approval:run', { id }); approvedScreen('Signed', 'The site has the signature.', ''); } catch (e) { failBody(e); }
  });
}

async function approvePsbt(id, a, site, reject) {
  const [hexs, , many] = a.params;
  app.innerHTML = `${top(many ? `Sign ${hexs.length} transactions?` : 'Sign this transaction?', { mark: true })}${site}<div id="a-body">${working('Reading it…')}</div>`;
  let views;
  try { views = await call('approval:preview', { id }); } catch (e) { return failBody(e); }
  const sh = (t) => (!t ? '' : { 1: 'ALL', 0x81: 'ALL|ANYONECANPAY', 0x83: 'SINGLE|ANYONECANPAY' }[t] || `0x${t.toString(16)}`);
  const row = (x, side) => `<div class="pio${x.mine ? ' mine' : ''}"><span class="lab"><b>${x.value === null ? '?' : esc(bsty(x.value))} BSTY</b><small class="mono">${x.address ? esc(short(x.address, 6)) : side === 'in' ? esc(short(`${x.txid}:${x.vout}`, 6)) : 'no address'}</small></span>
    <span class="tags">${x.signs ? '<span class="tag you">You sign</span>' : x.mine ? '<span class="tag">Yours</span>' : ''}${x.script ? '<span class="tag">script path</span>' : ''}${x.inscriptions?.length ? `<span class="tag warn">${x.inscriptions.length} inscription${x.inscriptions.length > 1 ? 's' : ''}</span>` : ''}${x.runes ? '<span class="tag warn">runes</span>' : ''}${x.unknownAssets ? '<span class="tag warn">contents unknown</span>' : ''}${x.signs && sh(x.sighash) ? `<span class="tag">${sh(x.sighash)}</span>` : ''}</span></div>`;
  const anyAssets = views.some((v) => v.assets), anyUnknown = views.some((v) => v.unknown), listing = views.some((v) => v.listing);
  $('#a-body').innerHTML = `${views.map((v, n) => `${many ? `<h3>Transaction ${n + 1}</h3>` : ''}
    <dl class="kv"><dt>Your balance change</dt><dd class="tot ${v.net >= 0 ? 'chg-up' : ''}">${esc(bsty(v.net, { sign: true }))} BSTY</dd>${v.fee !== null ? `<dt>Network fee</dt><dd>${esc(bsty(v.fee))} BSTY</dd>` : ''}<dt>You sign</dt><dd>${v.signs} input${v.signs === 1 ? '' : 's'}</dd></dl>
    <details class="pdetails"><summary>Inputs and outputs</summary><h4>Spends</h4>${v.inputs.map((x) => row(x, 'in')).join('')}<h4>Pays</h4>${v.outputs.map((x) => row(x, 'out')).join('')}</details>`).join('')}
    ${anyAssets ? '<div class="note warn"><b>This signs coins that hold inscriptions or runes.</b> That is normal when you list or sell one on a marketplace. If you didn\u2019t mean to, reject it.</div>' : ''}
    ${anyUnknown ? '<div class="note warn">The wallet can\u2019t confirm whether some coins you sign hold inscriptions. Refresh your wallet first if you\u2019re unsure.</div>' : ''}
    ${listing ? '<div class="note warn">This is a listing-style signature (ANYONECANPAY): others can add their own coins to the transaction. What you sign stays fixed: your coins can only pay the outputs your signature covers.</div>' : ''}
    <div class="note warn">Only sign if you understand what this does. Signed transactions can\u2019t be taken back.</div>
    <div class="row stick"><button class="btn grow" id="a-no">Reject</button><button class="btn primary grow" id="a-yes">Sign</button></div>`;
  $('#a-no').addEventListener('click', reject);
  $('#a-yes').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    $('#a-body').innerHTML = working('Signing…');
    try { await call('approval:run', { id }); approvedScreen('Signed', 'The site has the signed transaction. It goes out only when the site sends it.', ''); } catch (er) { failBody(er); }
  });
}

// Locked elsewhere (auto-lock, another window): stop showing the wallet.
chrome.storage.session.onChanged.addListener(async (ch) => {
  if (!ch.unlocked || ch.unlocked.newValue) return;
  const st = await call('status').catch(() => null);
  if (!st || !st.exists || st.unlocked) return; // removed, or unlocked again meanwhile
  S.status = st;
  if (document.body.classList.contains('window')) location.reload();
  else if (S.tab !== 'locked') { closeSheets(); unlockScreen(); }
});

boot().catch((e) => { app.innerHTML = `<div class="note err">${esc(msg(e))}</div>`; });
