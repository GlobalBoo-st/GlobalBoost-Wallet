// GlobalBoost Wallet popup: the wallet itself, and the approval window websites open.
import qrcode from './vendor/qrcode.js';
const app = document.getElementById('app');
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const SAT = 100_000_000;
const EXPLORER = 'https://xxplorer.globalboo.st/tx/';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const code = (e) => (String(e?.message ?? e).match(/^([A-Z]+):/) || [])[1] || '';
const msg = (e) => String(e?.message || e).replace(/^[A-Z]+:\s*/, '');
const short = (s, n = 8) => (s.length > n * 2 + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);
const chunks = (a) => String(a).match(/.{1,4}/g).map((g) => `<span class="g">${esc(g)}</span>`).join('<wbr>');

function bsty(sats, { sign = false } = {}) {
  const neg = sats < 0; const v = Math.abs(sats) / SAT;
  let s = v.toFixed(8).replace(/0{1,6}$/, '');
  const [i, f] = s.split('.');
  s = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? '.' + f : '');
  return (neg ? '−' : sign ? '+' : '') + s;
}
function bigBsty(sats) { const [i, f] = bsty(sats).split('.'); return `${esc(i)}${f ? `<span class="dec">.${esc(f)}</span>` : ''}`; }

function call(cmd, args = {}) {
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
  no: '<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>',
};
const icon = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
const spinOr = (busy, n) => (busy ? '<span class="spin"></span>' : icon(n));
const top = (title, { back = '', tools = '', mark = false } = {}) =>
  `<header class="top">${back ? `<button class="btn icon" id="${back}" aria-label="Back">${icon('back')}</button>` : ''}${mark ? '<img class="mark" src="img/globalboost-g.svg" alt="">' : ''}<h1>${esc(title)}</h1>${tools}</header>`;
const working = (text) => `<div class="working"><span class="spin"></span><p>${esc(text)}</p></div>`;

let toastTimer;
function toast(text) { const t = $('#toast'); t.textContent = text; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600); }
async function copy(text, what = 'Copied') { try { await navigator.clipboard.writeText(text); toast(what); } catch { toast('Copy failed'); } }
function qrSvg(text) { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); }
const openTab = (url) => chrome.tabs.create({ url });

function sheet(html, onMount) {
  return new Promise((resolve) => {
    const scrim = document.createElement('div');
    scrim.className = 'scrim';
    scrim.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
    document.body.appendChild(scrim);
    const box = scrim.firstElementChild;
    const close = (v) => { scrim.remove(); resolve(v); };
    scrim.addEventListener('click', (e) => { if (e.target === scrim) close(null); });
    onMount?.(box, close);
  });
}

function doneScreen({ title, text, rows, buttons }) {
  return `<div class="done"><div class="tick">${icon('check')}</div><h1>${esc(title)}</h1><p class="muted">${text}</p></div>
    <div class="after"><dl class="kv">${rows}</dl></div>${buttons}`;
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

const S = { status: null, data: null, tab: 'home', syncing: false, syncError: '' };
function showTabs(on) { $('#tabs').hidden = !on; document.body.classList.toggle('no-tabs', !on); }
function go(tab) {
  $('#toast').classList.remove('show');
  S.tab = tab; showTabs(true);
  $$('#tabs [data-tab]').forEach((b) => b.setAttribute('aria-current', b.dataset.tab === tab ? 'page' : 'false'));
  ({ home, send, receive, settings })[tab]();
  window.scrollTo(0, 0);
}
$$('#tabs [data-tab]').forEach((b) => b.addEventListener('click', () => go(b.dataset.tab)));

async function boot() {
  S.status = await call('status');
  const m = location.hash.match(/^#approve=([\w-]+)$/);
  if (m) { document.body.classList.add('window'); return approve(m[1]); }
  if (!S.status.exists) return welcome();
  if (!S.status.unlocked) return unlockScreen();
  enter();
}
function enter() { go('home'); refresh(); }

async function refresh() {
  S.syncing = true; S.syncError = '';
  if (S.tab === 'home') home();
  try { S.data = await call('sync'); }
  catch (e) { if (code(e) === 'LOCKED') return unlockScreen(); S.syncError = msg(e); }
  S.syncing = false;
  if (S.tab === 'home') home();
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
  newWords ||= await call('newWords');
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
      await call('create', restoring ? { password: a, words: restoreWords } : { password: a });
      newWords = null; S.status = await call('status');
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

function home() {
  const d = S.data, b = d?.balance, hist = d?.history || [];
  const groups = [];
  for (const t of hist) { const k = dayName(t.confirmations ? t.time : 0); (groups.at(-1)?.k === k ? groups.at(-1) : groups[groups.push({ k, items: [] }) - 1]).items.push(t); }
  app.innerHTML = `${top('Wallet', { mark: true, tools: `<button class="btn icon" id="h-ref" aria-label="Refresh">${spinOr(S.syncing, 'refresh')}</button><button class="btn icon" id="h-lock" aria-label="Lock">${icon('lock')}</button>` })}
    ${S.syncError ? `<div class="note err">Couldn\u2019t refresh. ${esc(S.syncError)}</div>` : ''}
    <section class="balance" aria-label="Balance"><span class="label">Available to send</span>
      <span class="amount" style="display:block">${b ? bigBsty(b.spendable) : '<span class="skel"></span>'}<span class="unit">BSTY</span></span>
      <div class="extra">${b?.pending ? `<span class="wait">${esc(bsty(b.pending))} BSTY confirming</span>` : ''}${b?.inAssets ? `<span>${esc(bsty(b.inAssets))} BSTY held by inscriptions</span>` : ''}</div>
      <div class="quick"><button class="btn primary" data-go="send">${icon('out')}Send</button><button class="btn light" data-go="receive">${icon('in')}Receive</button></div></section>
    ${b?.inVault ? `<div class="note">${esc(bsty(b.inVault))} BSTY is in your inscription vault. Move it to your wallet with the GlobalBoost app on your phone.</div>` : ''}
    ${hist.length ? groups.map((g) => `<h3 class="day">${esc(g.k)}</h3><div class="group">${g.items.map(txRow).join('')}</div>`).join('')
      : `<div class="empty">${d ? '<b>No activity yet</b>Tap Receive to get your address, then send some BSTY to it.' : S.syncing ? '<b>Loading your wallet</b>This takes a few seconds the first time.' : '<b>Couldn\u2019t load</b>Tap refresh to try again.'}</div>`}`;
  $('#h-ref').addEventListener('click', refresh);
  $('#h-lock').addEventListener('click', async () => { await call('lock'); unlockScreen(); });
  $$('[data-go]').forEach((x) => x.addEventListener('click', () => go(x.dataset.go)));
  $$('[data-tx]').forEach((x) => x.addEventListener('click', () => openTab(EXPLORER + x.dataset.tx)));
}

function txRow(t) {
  const inn = t.delta >= 0, wait = !t.confirmations;
  const status = wait ? 'Waiting for a block' : t.confirmations < 3 ? `${t.confirmations} confirmation${t.confirmations > 1 ? 's' : ''}` : new Date(t.time * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `<button class="link" data-tx="${esc(t.txid)}" title="Open in the explorer"><div class="tx"><div class="ico ${wait ? 'wait' : inn ? 'in' : 'out'}">${icon(wait ? 'wait' : inn ? 'in' : 'out')}</div>
    <div class="mid"><b>${inn ? 'Received' : 'Sent'}</b><span>${esc(status)}</span></div><div class="amt ${inn ? 'in' : ''}">${esc(bsty(t.delta, { sign: true }))}</div></div></button>`;
}

async function receive(fresh = false) {
  app.innerHTML = `${top('Receive')}<div class="qr" id="r-qr"><span class="spin"></span></div><div class="addr" id="r-addr"></div>
    <p class="addr-help">Whoever pays you should see these same characters.</p>
    <button class="btn primary block" id="r-copy" disabled>${icon('copy')}Copy address</button>
    <button class="btn ghost block" id="r-new" style="margin-top:6px">${fresh ? 'Use my main address' : 'Use a new address'}</button>
    <p class="foot">Only send BSTY (GlobalBoost) here. Websites you connect see your main address. To receive inscriptions, use the vault address in the GlobalBoost app on your phone.</p>`;
  $('#r-new').addEventListener('click', () => receive(!fresh));
  try {
    const a = await call('receiveAddress', { fresh });
    $('#r-qr').innerHTML = qrSvg(a) + '<img src="img/globalboost-g.svg" alt="">';
    $('#r-addr').innerHTML = chunks(a); $('#r-addr').setAttribute('aria-label', a);
    $('#r-copy').disabled = false; $('#r-copy').addEventListener('click', () => copy(a, 'Address copied'));
  } catch (e) { if (code(e) === 'LOCKED') return unlockScreen(); $('#r-addr').textContent = msg(e); }
}

const sendForm = { to: '', amount: '', fee: 'normal' };
function feeSeg(current, fees) {
  const names = { economy: 'Slow', normal: 'Normal', fast: 'Fast' };
  return `<div class="seg" role="group" aria-label="Network fee">${['economy', 'normal', 'fast'].map((f) => `<button type="button" data-fee="${f}" aria-pressed="${current === f}">${names[f]}<small>${fees ? `${fees[f]} sat/vB` : '&nbsp;'}</small></button>`).join('')}</div>`;
}

function send() {
  const b = S.data?.balance;
  app.innerHTML = `${top('Send')}
    <div class="field"><label class="lbl" for="s-amt">Amount</label><div class="amountbox"><input id="s-amt" type="text" inputmode="decimal" placeholder="0" autocomplete="off" value="${esc(sendForm.amount)}"><span class="unit">BSTY</span></div>
      <div class="amountmeta"><span id="s-avail">${b ? `${esc(bsty(b.spendable))} BSTY available` : '&nbsp;'}</span><button class="btn small" id="s-max">Send all</button></div><div class="err" id="s-amt-err"></div></div>
    <div class="field"><label class="lbl" for="s-to">To</label><input id="s-to" class="mono" type="text" placeholder="gb1… address" autocomplete="off" autocapitalize="none" spellcheck="false" value="${esc(sendForm.to)}">
      <div class="tools"><button class="btn small" id="s-paste">${icon('paste')}Paste</button></div><div class="err" id="s-to-err"></div></div>
    <label class="lbl">Network fee</label>${feeSeg(sendForm.fee, S.data?.fees)}
    <button class="btn primary block" id="s-review" style="margin-top:18px">Review</button>`;
  const to = $('#s-to'), amt = $('#s-amt');
  to.addEventListener('input', () => { sendForm.to = to.value.trim(); $('#s-to-err').textContent = ''; });
  amt.addEventListener('input', () => { sendForm.amount = amt.value.trim(); $('#s-amt-err').textContent = ''; });
  $('#s-max').addEventListener('click', () => { amt.value = 'max'; sendForm.amount = 'max'; });
  $('#s-paste').addEventListener('click', async () => { try { to.value = (await navigator.clipboard.readText()).trim().replace(/^(globalboost|bsty):/i, '').split('?')[0]; to.dispatchEvent(new Event('input')); } catch { toast('Nothing to paste'); } });
  $$('[data-fee]').forEach((x) => x.addEventListener('click', () => { sendForm.fee = x.dataset.fee; $$('[data-fee]').forEach((y) => y.setAttribute('aria-pressed', String(y === x))); }));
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
  const ok = await sheet(`<h2>Send ${esc(bsty(p.amount))} BSTY?</h2>
    <dl class="kv"><dt>To</dt><dd class="chunks">${chunks(p.to)}</dd><dt>Amount</dt><dd>${esc(bsty(p.amount))} BSTY</dd><dt>Network fee</dt><dd>${esc(bsty(p.fee))} BSTY</dd>
    <div class="sep"></div><dt>Total</dt><dd class="tot">${esc(bsty(p.amount + p.fee))} BSTY</dd></dl>
    <div class="note warn">Check the address. A payment can\u2019t be reversed.</div>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="c-send">Send</button></div>`,
  (box, close) => { $('[data-x]', box).addEventListener('click', () => close(false)); $('#c-send', box).addEventListener('click', () => close(true)); });
  if (!ok) return;
  showTabs(false); app.innerHTML = working('Signing and sending…');
  try {
    const r = await call('send', sendForm);
    sendForm.to = ''; sendForm.amount = '';
    showTabs(true);
    app.innerHTML = doneScreen({ title: 'Sent', text: `${esc(bsty(r.amount))} BSTY is on its way. It confirms with the next block, usually in about 10 minutes.`,
      rows: `<dt>Network fee</dt><dd>${esc(bsty(r.fee))} BSTY</dd><dt>Transaction</dt><dd class="mono small">${esc(short(r.txid, 10))}</dd>`,
      buttons: `<div class="row"><button class="btn grow" id="d-open">${icon('ext')}Explorer</button><button class="btn primary grow" id="d-home">Done</button></div>` });
    $('#d-open').addEventListener('click', () => openTab(EXPLORER + r.txid));
    $('#d-home').addEventListener('click', enter);
  } catch (e) {
    if (code(e) === 'LOCKED') return unlockScreen();
    go('send'); toast(msg(e));
  }
}

// ------------------------------------------------------------------ settings

async function settings() {
  const st = S.status || await call('status');
  const sites = await call('sites').catch(() => []);
  app.innerHTML = `${top('More')}
    <h3 style="margin-top:6px">Connected sites</h3>
    ${sites.length ? `<div class="list sites">${sites.map((s) => `<div class="item"><span class="lab"><b>${esc(s.origin.replace(/^https:\/\//, ''))}</b><small>Connected ${esc(new Date(s.at).toLocaleDateString())}</small></span><button class="btn small" data-dis="${esc(s.origin)}" style="margin-left:auto">Disconnect</button></div>`).join('')}</div>`
      : '<p class="muted small">No sites yet. When a website asks to connect, you\u2019ll be asked first.</p>'}
    <h3>Security</h3>
    <div class="list">
      <button class="item" id="st-words">${icon('key')}See recovery words</button>
      <button class="item" id="st-lock">${icon('lock')}Lock now</button>
      <div class="item">${icon('timer')}<span class="lab">Lock after</span></div>
    </div>
    <div class="seg thin" role="group" aria-label="Lock after">${[[5, '5 min'], [15, '15 min'], [60, '1 hour'], [0, 'Never']].map(([m, l]) => `<button type="button" data-lockm="${m}" aria-pressed="${st.autoLock === m}">${l}</button>`).join('')}</div>
    <h3>Connection</h3>
    <div class="list"><button class="item" id="st-server">${icon('server')}<span class="lab">Wallet server</span><span class="end">${esc(st.server.replace(/^https?:\/\//, ''))}</span></button>
      <button class="item" id="st-site">${icon('globe')}BSTY Ordinals website</button></div>
    <h3>This browser</h3>
    <div class="list"><button class="item danger" id="st-del">${icon('trash')}Remove wallet from this browser</button></div>
    <p class="foot">GlobalBoost Wallet ${esc(st.version)} for Chrome and Brave. Your keys never leave this browser.</p>`;
  $$('[data-dis]').forEach((b) => b.addEventListener('click', async () => { await call('disconnect', { origin: b.dataset.dis }); toast('Disconnected'); settings(); }));
  $$('[data-lockm]').forEach((b) => b.addEventListener('click', async () => { S.status = await call('settings', { autoLock: Number(b.dataset.lockm) }); settings(); toast('Saved'); }));
  $('#st-lock').addEventListener('click', async () => { await call('lock'); unlockScreen(); });
  $('#st-site').addEventListener('click', () => openTab('https://ordinals.globalboo.st/'));
  $('#st-words').addEventListener('click', async () => {
    const pw = await askPassword('See recovery words', 'Make sure no one can see your screen.');
    if (!pw) return;
    try {
      const words = await call('revealWords', { password: pw });
      sheet(`<h2>Your recovery words</h2><div class="note warn">Anyone with these words can take your BSTY.</div><ol class="words">${words.split(' ').map((w) => `<li>${esc(w)}</li>`).join('')}</ol><div class="actions"><button class="btn primary" data-x>Done</button></div>`,
        (box, close) => $('[data-x]', box).addEventListener('click', () => close()));
    } catch (e) { toast(msg(e)); }
  });
  $('#st-server').addEventListener('click', () => sheet(`<h2>Wallet server</h2><p class="muted">It reads the blockchain for this wallet and passes on the transactions you sign. It never sees your keys.</p>
    <div class="field"><label class="lbl" for="sv-url">Server address</label><input id="sv-url" type="url" class="mono" value="${esc(st.server)}"><div class="err" id="sv-err"></div></div>
    <div class="actions"><button class="btn" id="sv-reset">Use default</button><button class="btn primary" id="sv-ok">Save</button></div>`,
  (box, close) => {
    const save = async (url) => {
      try {
        if (url) { const ok = await chrome.permissions.request({ origins: [url.replace(/\/+$/, '') + '/*'] }); if (!ok) throw new Error('The extension needs permission to reach that server.'); }
        S.status = await call('settings', { server: url }); close(); toast('Saved'); settings(); refresh();
      } catch (e) { $('#sv-err', box).textContent = msg(e); }
    };
    $('#sv-ok', box).addEventListener('click', () => save($('#sv-url', box).value.trim()));
    $('#sv-reset', box).addEventListener('click', () => save(''));
  }));
  $('#st-del').addEventListener('click', async () => {
    const pw = await askPassword('Remove wallet', 'This removes the wallet from this browser. You can restore it any time with your 12 words. Without them, your BSTY is gone for good.');
    if (!pw) return;
    try { await call('remove', { password: pw }); S.data = null; S.status = await call('status'); toast('Wallet removed'); welcome(); }
    catch (e) { toast(msg(e)); }
  });
}

function askPassword(title, text) {
  return sheet(`<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p>
    <div class="field"><label class="lbl" for="ap-pw">Password</label><input id="ap-pw" type="password" autocomplete="current-password"></div>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="ap-ok">Continue</button></div>`,
  (box, close) => {
    const inp = $('#ap-pw', box); setTimeout(() => inp.focus(), 30);
    $('[data-x]', box).addEventListener('click', () => close(null));
    $('#ap-ok', box).addEventListener('click', () => close(inp.value));
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') close(inp.value); });
  });
}

// ------------------------------------------------------------------ website approvals

async function approve(id) {
  showTabs(false);
  const keep = chrome.runtime.connect({ name: 'approval' });
  setInterval(() => keep.postMessage('ping'), 20000);
  let a;
  try { a = await call('approval:get', { id }); }
  catch (e) { app.innerHTML = `${top('GlobalBoost Wallet')}<div class="note err">${esc(msg(e))}</div><button class="btn block" id="a-close">Close</button>`; $('#a-close').addEventListener('click', () => window.close()); return; }
  const host = a.origin.replace(/^https?:\/\//, '');
  const site = `<div class="site"><span class="fav" aria-hidden="true">${esc(host[0].toUpperCase())}</span><span><b>${esc(host)}</b><small>${a.origin.startsWith('https://') ? 'Secure connection' : 'Local test site'}</small></span></div>`;
  const reject = async () => { await call('approval:answer', { id, ok: false }); window.close(); };

  if (a.kind === 'connect') {
    app.innerHTML = `${top('Connect to this site?', { mark: true })}${site}
      <ul class="perm"><li>${icon('check')}<span>See your main BSTY address</span></li><li>${icon('check')}<span>See your balance, when the wallet is unlocked</span></li>
        <li>${icon('check')}<span>Ask you to send BSTY. You approve each payment here</span></li><li class="no">${icon('no')}<span>It can never move BSTY without your approval or see your recovery words</span></li></ul>
      <p class="muted small">Only connect to sites you trust. You can disconnect any time in More.</p>
      <div class="row stick"><button class="btn grow" id="a-no">Cancel</button><button class="btn primary grow" id="a-yes">Connect</button></div>`;
    $('#a-no').addEventListener('click', reject);
    $('#a-yes').addEventListener('click', async () => { await call('approval:answer', { id, ok: true }); window.close(); });
    return;
  }

  const locked = !(await call('status')).unlocked;
  const continueWith = () => (a.kind === 'unlock' ? call('approval:answer', { id, ok: true }).then(() => window.close()) : approveSend(id, a, site, reject));
  if (locked) {
    app.innerHTML = `${top('Unlock to continue', { mark: true })}${site}<p class="muted">${a.kind === 'send' ? 'This site is asking you to send BSTY. Unlock your wallet to review it.' : 'This site wants to read your balance. Unlock your wallet to continue.'}</p>
      ${unlockFields}<button class="btn ghost block" id="a-no" style="margin-top:8px">Cancel</button>`;
    $('#a-no').addEventListener('click', reject);
    unlockForm(continueWith)();
    return;
  }
  continueWith();
}

async function approveSend(id, a, site, reject) {
  const [to, sats, opts] = a.params;
  let fee = opts?.feeRate || 'normal';
  const render = async () => {
    app.innerHTML = `${top('Send BSTY?', { mark: true })}${site}<p class="muted" style="margin-top:-6px">This site is asking you to send:</p>
      <div class="big-amt">${esc(bsty(sats))} <span class="muted" style="font-size:18px">BSTY</span></div>
      <div id="a-body">${working('Checking…')}</div>`;
    try {
      const st = await call('sync');
      const p = await call('approval:preview', { id, fee });
      $('#a-body').innerHTML = `<dl class="kv" style="margin-top:12px"><dt>To</dt><dd class="chunks">${chunks(p.to)}</dd><dt>Network fee</dt><dd>${esc(bsty(p.fee))} BSTY</dd>
        <div class="sep"></div><dt>Total</dt><dd class="tot">${esc(bsty(p.amount + p.fee))} BSTY</dd></dl>
        ${typeof fee === 'number' ? `<p class="hint">Fee rate set by the site: ${fee} sat/vB.</p>` : `<label class="lbl" style="margin-top:14px">Network fee</label>${feeSeg(fee, st.fees)}`}
        <div class="note warn">Only approve if you expected this payment. It can\u2019t be reversed.</div>
        <div class="row stick"><button class="btn grow" id="a-no">Reject</button><button class="btn primary grow" id="a-yes">Send</button></div>`;
      $$('[data-fee]').forEach((x) => x.addEventListener('click', () => { fee = x.dataset.fee; render(); }));
      $('#a-no').addEventListener('click', reject);
      $('#a-yes').addEventListener('click', async () => {
        $('#a-body').innerHTML = working('Signing and sending…');
        try {
          const r = await call('approval:send', { id, fee });
          app.innerHTML = doneScreen({ title: 'Sent', text: `${esc(bsty(r.amount))} BSTY is on its way to the address the site gave. The site has been told the transaction ID.`,
            rows: `<dt>Network fee</dt><dd>${esc(bsty(r.fee))} BSTY</dd><dt>Transaction</dt><dd class="mono small">${esc(short(r.txid, 10))}</dd>`,
            buttons: `<button class="btn primary block" id="a-done">Close</button>` });
          $('#a-done').addEventListener('click', () => window.close());
        } catch (e) { $('#a-body').innerHTML = `<div class="note err">${esc(msg(e))}</div><button class="btn block" id="a-no2">Close</button>`; $('#a-no2').addEventListener('click', reject); }
      });
    } catch (e) {
      $('#a-body').innerHTML = `<div class="note err">${esc(msg(e))}</div><button class="btn block" id="a-no2">Reject</button>`;
      $('#a-no2').addEventListener('click', reject);
    }
  };
  render();
}

boot().catch((e) => { app.innerHTML = `<div class="note err">${esc(msg(e))}</div>`; });
