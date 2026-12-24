// GlobalBoost Wallet for Android: phone UI.
import qrcode from './vendor/qrcode.js';

const T = window.__TAURI__;
const backend = T?.core?.invoke ? { invoke: T.core.invoke } : await import('./mock.js').then((m) => m.default);
const invoke = (cmd, args) => backend.invoke(cmd, args);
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

const S = { status: null, data: null, ticker: null, fees: null, tab: 'home', syncing: false, syncError: '' };

function showTabs(on) { tabs.hidden = !on; document.body.classList.toggle('no-tabs', !on); }
tabs.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) go(b.dataset.tab); });
function go(tab) {
  S.tab = tab;
  $$('[data-tab]', tabs).forEach((b) => (b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  ({ home, send, receive, inscriptions, markets, settings })[tab]();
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
}

async function refresh() {
  if (S.syncing) return;
  S.syncing = true; S.syncError = '';
  if (S.tab === 'home') home();
  try { S.data = await invoke('sync'); }
  catch (e) { if (code(e) === 'LOCKED') return lockScreen(); S.syncError = msg(e); }
  finally { S.syncing = false; }
  if (S.tab === 'home') home();
  if (S.tab === 'inscriptions') inscriptions();
}

async function loadTicker() {
  try { S.ticker = await invoke('ticker'); if (S.tab === 'home' || S.tab === 'markets') ({ home, markets })[S.tab](); } catch { /* offline */ }
}

// ------------------------------------------------------------------ onboarding

function welcome() {
  showTabs(false);
  app.innerHTML = `<div class="hero"><img src="img/globalboost-g.svg" alt=""><h1>GlobalBoost Wallet</h1>
    <p class="muted">Send and receive BSTY. Your keys stay on this phone.</p></div>
    <div class="stack"><button class="btn primary block" id="w-new">Create a new wallet</button>
    <p class="muted small center">You'll get 12 recovery words. They're the only way to get your BSTY back if you lose this phone.</p></div>`;
  $('#w-new').addEventListener('click', showWords);
}

let newWords = null;
async function showWords() {
  try { newWords = (newWords || (await invoke('new_words'))).split(' '); } catch (e) { toast(msg(e)); return; }
  app.innerHTML = `<h1>Your recovery words</h1>
    <div class="banner warn"><b>Write these 12 words on paper, in order.</b> Anyone with them can take your BSTY. Never type them into a website or send them to anyone. No screenshots.</div>
    <ol class="words">${newWords.map((w) => `<li>${esc(w)}</li>`).join('')}</ol>
    <label class="check"><input type="checkbox" id="w-ok"> I've written down all 12 words, in order</label>
    <button class="btn primary block" id="w-next" disabled>Continue</button>`;
  $('#w-ok').addEventListener('change', (e) => { $('#w-next').disabled = !e.target.checked; });
  $('#w-next').addEventListener('click', verifyWords);
}

function verifyWords() {
  const pos = []; while (pos.length < 3) { const p = Math.floor(Math.random() * 12); if (!pos.includes(p)) pos.push(p); } pos.sort((a, b) => a - b);
  app.innerHTML = `<h1>Check your backup</h1><p class="muted">Type these words from your paper.</p>
    ${pos.map((p) => `<div class="field"><label class="lbl" for="v${p}">Word ${p + 1}</label><input id="v${p}" class="mono" type="text" autocomplete="off" autocapitalize="none" spellcheck="false"><div class="err"></div></div>`).join('')}
    <div class="row"><button class="btn" id="v-back">Show words</button><button class="btn primary grow" id="v-ok">Confirm</button></div>`;
  $(`#v${pos[0]}`).focus();
  $('#v-back').addEventListener('click', showWords);
  $('#v-ok').addEventListener('click', () => {
    let ok = true;
    for (const p of pos) { const f = $(`#v${p}`); const good = f.value.trim().toLowerCase() === newWords[p]; f.closest('.field').classList.toggle('invalid', !good); $('.err', f.closest('.field')).textContent = good ? '' : 'Doesn\u2019t match'; ok = ok && good; }
    if (ok) setPassword();
  });
}

function setPassword() {
  app.innerHTML = `<h1>Set a password</h1><p class="muted">It unlocks the wallet on this phone and protects your recovery words here. If you forget it, restore from your 12 words.</p>
    <div class="field"><label class="lbl" for="p1">Password (at least 8 characters)</label><input id="p1" type="password" autocomplete="new-password"></div>
    <div class="field"><label class="lbl" for="p2">Type it again</label><input id="p2" type="password" autocomplete="new-password"><div class="err" id="p-err"></div></div>
    <button class="btn primary block" id="p-ok">Create wallet</button>`;
  $('#p1').focus();
  $('#p-ok').addEventListener('click', async (ev) => {
    const a = $('#p1').value, b = $('#p2').value, err = $('#p-err');
    if (a.length < 8) { err.textContent = 'Use at least 8 characters.'; return; }
    if (a !== b) { err.textContent = 'The passwords don\u2019t match.'; return; }
    ev.currentTarget.disabled = true; ev.currentTarget.innerHTML = '<span class="spin"></span> Creating…';
    try { await invoke('create_wallet', { password: a }); newWords = null; S.status = await invoke('status'); toast('Wallet created'); enter(); }
    catch (e) { err.textContent = msg(e); ev.currentTarget.disabled = false; ev.currentTarget.textContent = 'Create wallet'; }
  });
}

function lockScreen() {
  showTabs(false);
  app.innerHTML = `<div class="hero"><img src="img/globalboost-g.svg" alt=""><h1>Unlock</h1><p class="muted">Enter your wallet password.</p></div>
    <div class="field"><label class="lbl" for="u-pw">Password</label><input id="u-pw" type="password" autocomplete="current-password"><div class="err" id="u-err"></div></div>
    <button class="btn primary block" id="u-go">Unlock</button>`;
  const go = async () => {
    const b = $('#u-go'); b.disabled = true; b.innerHTML = '<span class="spin"></span> Unlocking…';
    try { await invoke('unlock', { password: $('#u-pw').value }); S.status = await invoke('status'); enter(); }
    catch (e) { $('#u-err').textContent = msg(e); b.disabled = false; b.textContent = 'Unlock'; $('#u-pw').select(); }
  };
  $('#u-go').addEventListener('click', go);
  $('#u-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  $('#u-pw').focus();
}

// ------------------------------------------------------------------ home

function home() {
  const d = S.data, b = d?.balance;
  const px = S.ticker?.lastUsd;
  const hist = d?.history || [];
  app.innerHTML = `
    <div class="row"><h1 class="grow">Wallet</h1><button class="btn small" id="h-ref" aria-label="Refresh">${S.syncing ? '<span class="spin"></span>' : '↻'}</button></div>
    ${S.syncError ? `<div class="banner err">Couldn\u2019t refresh: ${esc(S.syncError)}</div>` : ''}
    <div class="card balance">
      <div class="label">Available</div>
      <div class="amount">${b ? esc(bsty(b.spendable)) : '…'} <small>BSTY</small></div>
      <div class="fiat">${b && px ? `≈ ${usd((b.spendable / SAT) * px)}` : '&nbsp;'}</div>
      <div class="extra">${b?.pending ? `<span class="pill warn">+${esc(bsty(b.pending))} confirming</span>` : ''}${b?.inAssets ? `<span class="pill">${esc(bsty(b.inAssets))} in inscriptions</span>` : ''}${px ? `<span class="pill">1 BSTY = ${usd(px)}</span>` : ''}</div>
      <div class="quick"><button class="btn primary" data-go="send">Send</button><button class="btn" data-go="receive">Receive</button></div>
    </div>
    <div class="section">Activity</div>
    <div class="card" style="padding:4px 14px">${hist.length ? hist.slice(0, 50).map(txRow).join('') : `<div class="empty">${d ? 'No activity yet. Tap Receive to get your address.' : S.syncing ? 'Loading…' : 'Tap ↻ to refresh.'}</div>`}</div>
    ${d?.historyFrom ? `<p class="muted small center" style="margin-top:10px">Activity is shown from block ${Number(d.historyFrom).toLocaleString()}. Your balance always includes everything.</p>` : ''}`;
  $('#h-ref').addEventListener('click', refresh);
  $$('[data-go]').forEach((x) => x.addEventListener('click', () => go(x.dataset.go)));
  $$('[data-tx]').forEach((x) => x.addEventListener('click', () => txSheet(hist.find((t) => t.txid === x.dataset.tx))));
}

function txRow(t) {
  const inn = t.delta >= 0;
  const status = t.confirmations ? (t.confirmations < 3 ? `${t.confirmations} confirmation${t.confirmations > 1 ? 's' : ''}` : ago(t.time)) : 'Confirming…';
  return `<button class="link" data-tx="${esc(t.txid)}"><div class="tx"><div class="ico ${inn ? 'in' : 'out'}">${inn ? '↓' : '↑'}</div>
    <div class="mid"><b>${inn ? 'Received' : 'Sent'}</b><span>${esc(status)}</span></div>
    <div class="amt ${inn ? 'in' : ''}">${esc(bsty(t.delta, { sign: true }))}</div></div></button>`;
}

function txSheet(t) {
  if (!t) return;
  sheet(`<h2>${t.delta >= 0 ? 'Received' : 'Sent'}</h2>
    <dl class="kv"><dt>Amount</dt><dd class="mono">${esc(bsty(t.delta, { sign: true }))} BSTY</dd>
      <dt>Status</dt><dd>${t.confirmations ? `${t.confirmations.toLocaleString()} confirmation${t.confirmations === 1 ? '' : 's'}` : 'Waiting for a block'}</dd>
      ${t.height ? `<dt>Block</dt><dd>${Number(t.height).toLocaleString()}</dd>` : ''}
      <dt>Transaction</dt><dd class="mono small">${esc(short(t.txid, 10))}</dd></dl>
    <div class="actions"><button class="btn" id="t-copy">Copy ID</button><button class="btn primary" id="t-open">Explorer ↗</button></div>`,
  (box, close) => {
    $('#t-copy', box).addEventListener('click', () => copy(t.txid, 'Transaction ID copied'));
    $('#t-open', box).addEventListener('click', () => { openUrl(EXPLORER + t.txid); close(); });
  });
}

// ------------------------------------------------------------------ receive

async function receive(fresh = false) {
  app.innerHTML = `<h1>Receive</h1><div class="card center"><div class="qr" id="r-qr"><span class="spin"></span></div><div class="addr" id="r-addr">…</div>
    <div class="row" style="margin-top:12px"><button class="btn grow" id="r-copy" disabled>Copy</button><button class="btn grow" id="r-share" disabled>Share</button></div>
    <button class="btn ghost block" id="r-new" style="margin-top:6px">Use a new address</button></div>
    <p class="muted small" style="margin-top:12px">Send only BSTY (GlobalBoost) to this address. It can also receive inscriptions: they show up in your wallet and are never spent as fees.</p>`;
  try {
    const a = await invoke('receive_address', { fresh });
    if (S.tab !== 'receive') return;
    $('#r-qr').innerHTML = qrSvg(a); $('#r-addr').textContent = a;
    $('#r-copy').disabled = false; $('#r-share').disabled = !navigator.share;
    $('#r-copy').addEventListener('click', () => copy(a, 'Address copied'));
    $('#r-share').addEventListener('click', () => navigator.share?.({ text: a }).catch(() => {}));
  } catch (e) { if (code(e) === 'LOCKED') return lockScreen(); $('#r-addr').textContent = msg(e); }
  $('#r-new').addEventListener('click', () => receive(true));
}

// ------------------------------------------------------------------ send

const sendForm = { to: '', amount: '', fee: 'normal' };
async function send() {
  const b = S.data?.balance;
  app.innerHTML = `<h1>Send BSTY</h1>
    <div class="field"><label class="lbl" for="s-to">To</label><div class="with-btn"><input id="s-to" class="mono" type="text" placeholder="gb1… or X…/Y…" autocomplete="off" autocapitalize="none" spellcheck="false" value="${esc(sendForm.to)}"><button class="btn small" id="s-paste">Paste</button></div><div class="err" id="s-to-err"></div></div>
    <div class="field"><label class="lbl" for="s-amt">Amount (BSTY)</label><div class="with-btn"><input id="s-amt" class="mono" type="text" inputmode="decimal" placeholder="0.00" value="${esc(sendForm.amount)}"><button class="btn small" id="s-max">Max</button></div>
      <div class="err" id="s-amt-err"></div><div class="muted small" style="margin-top:6px">Available: ${b ? esc(bsty(b.spendable)) : '…'} BSTY</div></div>
    <label class="lbl">Fee</label>
    <div class="seg" id="s-fee" role="group" aria-label="Fee">${['economy', 'normal', 'fast'].map((f) => `<button type="button" data-fee="${f}" aria-pressed="${sendForm.fee === f}">${f[0].toUpperCase() + f.slice(1)}<small>${S.fees ? `${S.fees[f]} sat/vB` : '…'}</small></button>`).join('')}</div>
    <p class="muted small" style="margin:8px 2px 16px">Economy can take hours when blocks are full; Fast aims for the next block or two.</p>
    <button class="btn primary block" id="s-review">Review</button>`;
  const to = $('#s-to'), amt = $('#s-amt');
  to.addEventListener('input', () => { sendForm.to = to.value.trim(); $('#s-to-err').textContent = ''; to.closest('.field').classList.remove('invalid'); });
  amt.addEventListener('input', () => { sendForm.amount = amt.value.trim(); $('#s-amt-err').textContent = ''; });
  $('#s-paste').addEventListener('click', async () => { try { to.value = (await navigator.clipboard.readText()).trim(); to.dispatchEvent(new Event('input')); } catch { toast('Nothing to paste'); } });
  $('#s-max').addEventListener('click', () => { amt.value = 'max'; sendForm.amount = 'max'; });
  $$('[data-fee]').forEach((x) => x.addEventListener('click', () => { sendForm.fee = x.dataset.fee; $$('[data-fee]').forEach((y) => y.setAttribute('aria-pressed', String(y === x))); }));
  $('#s-review').addEventListener('click', review);
  if (!S.fees) { try { S.fees = await invoke('fees'); if (S.tab === 'send') send(); } catch { /* keep defaults */ } }
}

async function review() {
  const btn = $('#s-review');
  if (!sendForm.to) { $('#s-to-err').textContent = 'Enter the address to send to.'; return; }
  try { await invoke('check_address', { address: sendForm.to }); } catch (e) { $('#s-to-err').textContent = msg(e); $('#s-to').closest('.field').classList.add('invalid'); return; }
  if (!sendForm.amount) { $('#s-amt-err').textContent = 'Enter an amount, or tap Max.'; return; }
  const feeRate = S.fees?.[sendForm.fee] || { economy: 1, normal: 2, fast: 3 }[sendForm.fee];
  btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
  let p;
  try { p = await invoke('preview_send', { request: { to: sendForm.to, amount: sendForm.amount, feeRate } }); }
  catch (e) { (code(e) === 'ADDRESS' ? $('#s-to-err') : $('#s-amt-err')).textContent = msg(e); btn.disabled = false; btn.textContent = 'Review'; return; }
  btn.disabled = false; btn.textContent = 'Review';
  const px = S.ticker?.lastUsd;
  const ok = await sheet(`<h2>Confirm payment</h2>
    <dl class="kv"><dt>To</dt><dd class="mono small">${esc(p.to)}</dd>
      <dt>Amount</dt><dd class="mono">${esc(bsty(p.amount))} BSTY</dd>
      <dt>Network fee</dt><dd class="mono">${esc(bsty(p.fee))} BSTY</dd>
      <dt>Total</dt><dd class="mono tot">${esc(bsty(p.total))} BSTY${px ? `<br><span class="muted small">≈ ${usd((p.total / SAT) * px)}</span>` : ''}</dd></dl>
    <div class="banner warn" style="margin-top:14px">Check the address. Payments can\u2019t be reversed.</div>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="c-send">Send</button></div>`,
  (box, close) => { $('[data-x]', box).addEventListener('click', () => close(false)); $('#c-send', box).addEventListener('click', () => close(true)); });
  if (!ok) return;
  app.innerHTML = `<div class="done"><span class="spin" style="width:40px;height:40px"></span><p class="muted" style="margin-top:14px">Signing and sending…</p></div>`;
  try {
    const r = await invoke('send', { request: { to: sendForm.to, amount: sendForm.amount, feeRate } });
    sendForm.to = ''; sendForm.amount = '';
    app.innerHTML = `<div class="done"><div class="tick">✓</div><h1>Sent</h1><p class="muted">${esc(bsty(r.amount))} BSTY is on its way. It confirms in the next block, usually about 10 minutes.</p></div>
      <div class="card"><dl class="kv"><dt>Fee</dt><dd class="mono">${esc(bsty(r.fee))} BSTY</dd><dt>Transaction</dt><dd class="mono small">${esc(short(r.txid, 10))}</dd></dl></div>
      <div class="row" style="margin-top:14px"><button class="btn grow" id="d-open">Explorer ↗</button><button class="btn primary grow" id="d-home">Done</button></div>`;
    $('#d-open').addEventListener('click', () => openUrl(EXPLORER + r.txid));
    $('#d-home').addEventListener('click', () => go('home'));
    refresh();
  } catch (e) {
    if (code(e) === 'LOCKED') return lockScreen();
    send(); setTimeout(() => { const el = $('#s-amt-err'); if (el) el.textContent = msg(e); }, 0);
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

let insObserver = null;
function inscriptions() {
  const list = (S.data?.inscriptions || []).slice().sort((a, b) => (insDetails.get(b.id)?.number ?? 0) - (insDetails.get(a.id)?.number ?? 0));
  for (const id of [...insSending.keys()]) if (!list.some((i) => i.id === id)) insSending.delete(id);
  const pr = S.status?.pendingReveal;
  app.innerHTML = `<div class="row"><h1 class="grow">Inscriptions</h1><button class="btn small" id="i-ref" aria-label="Refresh">${S.syncing ? '<span class="spin"></span>' : '↻'}</button><button class="btn small primary" id="i-new">＋ Inscribe</button></div>
    ${S.syncError ? `<div class="banner err">Couldn\u2019t refresh: ${esc(S.syncError)}</div>` : ''}
    ${pr ? `<div class="banner warn"><b>An inscription isn\u2019t finished.</b> Its first transaction went out but the second didn\u2019t (${esc(pr.error)}). Your BSTY is safe.<br><button class="btn small primary" id="i-finish" style="margin-top:8px">Finish inscribing</button></div>` : ''}
    ${list.length ? `<p class="muted small" style="margin:-4px 2px 12px">${list.length} in this wallet</p><div class="igrid">${list.map(insCard).join('')}</div>`
      : `<div class="card empty">${S.data ? 'No inscriptions yet.<br><br>Inscriptions sent to your <b>Receive</b> address show up here, and they\u2019re never spent as fees.' : '<span class="spin"></span>'}</div>`}`;
  $('#i-ref').addEventListener('click', refresh);
  $('#i-new').addEventListener('click', () => { S.tab = 'inscribe'; inscribeView(); window.scrollTo(0, 0); });
  $('#i-finish')?.addEventListener('click', finishInscription);
  $$('[data-ins]').forEach((c) => c.addEventListener('click', () => insSheet(c.dataset.ins)));
  pixelate(app);
  insObserver?.disconnect();
  insObserver = new IntersectionObserver((es) => es.forEach((en) => { if (en.isIntersecting) { insObserver.unobserve(en.target); wantThumb(en.target.dataset.ins); } }), { rootMargin: '300px' });
  $$('[data-ins]').forEach((c) => { if (!insThumbs.has(c.dataset.ins)) insObserver.observe(c); });
  const missing = list.map((i) => i.id).filter((id) => !insDetails.has(id));
  if (missing.length) loadDetails(missing);
}

function insCard(i) {
  const d = insDetails.get(i.id), out = insSending.has(i.id), pend = !i.confirmations;
  return `<button class="icard${out ? ' out' : ''}" data-ins="${esc(i.id)}" aria-label="${esc(num(d?.number) || 'Inscription')}">
    <div class="ithumb">${thumbHtml(insThumbs.get(i.id), num(d?.number) || 'Inscription')}${out ? '<span class="ibadge">Sending…</span>' : pend ? '<span class="ibadge">Confirming…</span>' : ''}</div>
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
      if (c && S.tab === 'inscriptions') { const i = (S.data?.inscriptions || []).find((x) => x.id === id); if (i) { c.parentElement.outerHTML = insCard(i); const n = app.querySelector(`[data-ins="${CSS.escape(id)}"]`); n?.addEventListener('click', () => insSheet(id)); if (n) pixelate(n); } }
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
      <dt>Postage</dt><dd class="mono">${esc(bsty(i.value))} BSTY</dd>
      <dt>ID</dt><dd class="mono small">${esc(short(id, 10))}</dd></dl>
    ${insSending.has(id) ? '<div class="banner info" style="margin-top:12px">A transfer is waiting for the next block.</div>' : ''}
    ${!i.confirmations ? '<div class="banner info" style="margin-top:12px">This inscription is still confirming. You can transfer it after the next block.</div>' : ''}
    <div class="actions"><button class="btn" id="is-copy">Copy ID</button><button class="btn" id="is-view">View ↗</button></div>
    <button class="btn primary block" id="is-xfer" style="margin-top:10px" ${insSending.has(id) || !i.confirmations ? 'disabled' : ''}>Transfer</button>`,
  (box, close) => {
    pixelate(box);
    $('#is-copy', box).addEventListener('click', () => copy(id, 'Inscription ID copied'));
    $('#is-view', box).addEventListener('click', () => openUrl(`${SITE}/inscription/${id}`));
    $('#is-xfer', box).addEventListener('click', () => { close(); transfer(id); });
  });
}

async function transfer(id) {
  const d = insDetails.get(id) || {};
  if (!S.fees) { try { S.fees = await invoke('fees'); } catch { /* defaults */ } }
  let fee = 'normal';
  const to = await sheet(`<h2>Transfer ${esc(num(d.number) || 'inscription')}</h2>
    <div class="field"><label class="lbl" for="x-to">Send to (a gb1p… address)</label><div class="with-btn"><input id="x-to" class="mono" type="text" placeholder="gb1p…" autocomplete="off" autocapitalize="none" spellcheck="false"><button class="btn small" id="x-paste">Paste</button></div><div class="err" id="x-err"></div>
      <div class="muted small" style="margin-top:6px">Sending to another GlobalBoost wallet? On that phone open <b>Receive</b> and copy its address.</div></div>
    <label class="lbl">Fee</label>
    <div class="seg" role="group" aria-label="Fee">${['economy', 'normal', 'fast'].map((f) => `<button type="button" data-xfee="${f}" aria-pressed="${f === fee}">${f[0].toUpperCase() + f.slice(1)}<small>${S.fees ? `${S.fees[f]} sat/vB` : ''}</small></button>`).join('')}</div>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="x-next">Review</button></div>`,
  (box, close) => {
    const inp = $('#x-to', box), err = $('#x-err', box);
    inp.addEventListener('input', () => { err.textContent = ''; });
    $('#x-paste', box).addEventListener('click', async () => { try { inp.value = (await navigator.clipboard.readText()).trim(); } catch { toast('Nothing to paste'); } });
    $$('[data-xfee]', box).forEach((b) => b.addEventListener('click', () => { fee = b.dataset.xfee; $$('[data-xfee]', box).forEach((y) => y.setAttribute('aria-pressed', String(y === b))); }));
    $('[data-x]', box).addEventListener('click', () => close(null));
    $('#x-next', box).addEventListener('click', async (ev) => {
      const v = inp.value.trim();
      if (!/^gb1p[02-9ac-hj-np-z]{58}$/.test(v)) { err.textContent = 'Enter a Taproot address that starts with gb1p. Only send inscriptions to wallets that support them.'; return; }
      ev.currentTarget.disabled = true;
      try { const p = await invoke('preview_send_inscription', { request: { id, to: v, feeRate: S.fees?.[fee] || { economy: 1, normal: 2, fast: 3 }[fee] } }); close({ to: v, p }); }
      catch (e2) { err.textContent = msg(e2); ev.currentTarget.disabled = false; }
    });
  });
  if (!to) return;
  const feeRate = S.fees?.[fee] || { economy: 1, normal: 2, fast: 3 }[fee];
  const ok = await sheet(`<h2>Confirm transfer</h2>
    <div class="ismall">${thumbHtml(insThumbs.get(id), num(d.number))}</div>
    <dl class="kv"><dt>Inscription</dt><dd>${esc(num(d.number) || short(id, 6))}</dd><dt>To</dt><dd class="mono small">${esc(to.p.to)}</dd>
      <dt>Network fee</dt><dd class="mono">${esc(bsty(to.p.fee))} BSTY</dd></dl>
    <div class="banner warn" style="margin-top:14px"><b>Check the address carefully.</b> A transfer can\u2019t be undone. The inscription and the ${esc(bsty(to.p.postage))} BSTY it carries go to whoever holds that address.</div>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="x-go">Transfer</button></div>`,
  (box, close) => { pixelate(box); $('[data-x]', box).addEventListener('click', () => close(false)); $('#x-go', box).addEventListener('click', () => close(true)); });
  if (!ok) return;
  app.innerHTML = `<div class="done"><span class="spin" style="width:40px;height:40px"></span><p class="muted" style="margin-top:14px">Signing and sending…</p></div>`;
  try {
    const r = await invoke('send_inscription', { request: { id, to: to.to, feeRate } });
    insSending.set(id, r.txid);
    S.tab = 'ins-done'; // keep this screen while the refresh runs
    app.innerHTML = `<div class="done"><div class="tick">✓</div><h1>Sent</h1><p class="muted">The inscription leaves this wallet after the next block, usually about 10 minutes.</p></div>
      <div class="card"><dl class="kv"><dt>Fee</dt><dd class="mono">${esc(bsty(r.fee))} BSTY</dd><dt>Transaction</dt><dd class="mono small">${esc(short(r.txid, 10))}</dd></dl></div>
      <div class="row" style="margin-top:14px"><button class="btn grow" id="d-open">Explorer ↗</button><button class="btn primary grow" id="d-back">Done</button></div>`;
    $('#d-open').addEventListener('click', () => openUrl(EXPLORER + r.txid));
    $('#d-back').addEventListener('click', () => go('inscriptions'));
    refresh();
  } catch (e) {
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
  app.innerHTML = `<div class="row"><button class="btn small" id="n-back" aria-label="Back">‹</button><h1 class="grow">Inscribe</h1></div>
    <p class="muted">Write a file or text onto the BSTY blockchain. It goes to this wallet and shows up in your gallery after the next block.</p>
    <div class="seg" role="group" aria-label="What to inscribe"><button type="button" data-src="file" aria-pressed="${ins.source === 'file'}">A file</button><button type="button" data-src="text" aria-pressed="${ins.source === 'text'}">Text</button></div>
    <div style="margin-top:14px">${ins.source === 'file' ? `
      <input type="file" id="n-file" hidden accept="image/*,text/*,audio/*,video/*,application/json,application/pdf,.glb,.stl,.md">
      ${ins.file ? `<div class="card row" style="gap:14px"><div class="ismall" style="margin:0">${ins.file.preview ? `<img src="${esc(ins.file.preview)}" alt="">` : `<div class="ttype">${esc((ins.file.name.split('.').pop() || '').toUpperCase().slice(0, 5))}</div>`}</div>
        <div style="min-width:0"><b style="word-break:break-all">${esc(ins.file.name)}</b><div class="muted small">${esc(kb(ins.file.size))} · ${esc(ins.file.type)}</div></div></div>` : ''}
      <button class="btn ${ins.file ? '' : 'primary '}block" id="n-pick" style="margin-top:10px">${ins.file ? 'Choose a different file' : 'Choose a file'}</button>
      <p class="muted small" style="margin-top:8px">Images, text, audio, video, 3D models and PDFs, up to 389 KB. Smaller files cost less.</p>` : `
      <div class="field"><label class="lbl" for="n-text">Text</label><textarea id="n-text" rows="6" placeholder="Type or paste text">${esc(ins.text)}</textarea>
        <div class="muted small" style="margin-top:6px"><span id="n-bytes">${kb(tb)}</span> of 389 KB. A BRC-20 mint is text too, e.g. <span class="mono">{"p":"brc-20","op":"mint","tick":"bst","amt":"1000"}</span></div></div>`}
    </div>
    <div class="err" id="n-err" style="color:#fca5a5;min-height:20px;margin:6px 2px"></div>
    <label class="lbl">Fee</label>
    <div class="seg" role="group" aria-label="Fee">${['economy', 'normal', 'fast'].map((f) => `<button type="button" data-nfee="${f}" aria-pressed="${ins.fee === f}">${f[0].toUpperCase() + f.slice(1)}<small>${S.fees ? `${S.fees[f]} sat/vB` : ''}</small></button>`).join('')}</div>
    <button class="btn primary block" id="n-review" style="margin-top:16px">Review cost</button>`;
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
    ({ type: contentType, data } = ins.file); label = `${ins.file.name} · ${kb(ins.file.size)}`;
  } else {
    const bytes = new TextEncoder().encode(ins.text.trimEnd());
    if (!bytes.length) { err.textContent = 'Type the text to inscribe.'; return; }
    if (bytes.length > MAX_INS) { err.textContent = 'That text is longer than 389 KB.'; return; }
    contentType = 'text/plain;charset=utf-8';
    data = b64(bytes); label = `Text · ${kb(bytes.length)}`;
  }
  const feeRate = S.fees?.[ins.fee] || { economy: 1, normal: 2, fast: 3 }[ins.fee];
  const btn = $('#n-review'); btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
  let p;
  try { p = await invoke('inscribe_preview', { request: { contentType, data, feeRate } }); }
  catch (e) { if (code(e) === 'LOCKED') return lockScreen(); err.textContent = msg(e); btn.disabled = false; btn.textContent = 'Review cost'; return; }
  btn.disabled = false; btn.textContent = 'Review cost';
  const ok = await sheet(`<h2>Review inscription</h2>
    <dl class="kv"><dt>Inscribing</dt><dd style="word-break:break-all">${esc(label)}</dd><dt>Type</dt><dd>${esc(p.contentType)}</dd>
      <dt>Network fees</dt><dd class="mono">${esc(bsty(p.commitFee + p.revealFee))} BSTY</dd>
      <dt>Postage</dt><dd class="mono">${esc(bsty(p.postage))} BSTY<br><span class="muted small">stays with the inscription</span></dd>
      <dt>Total</dt><dd class="mono tot">${esc(bsty(p.total))} BSTY</dd></dl>
    <div class="banner warn" style="margin-top:14px"><b>Inscriptions are permanent and public.</b> Anyone can see this content forever, and no one can delete it. Don\u2019t inscribe anything private, illegal, or that you don\u2019t have the rights to.</div>
    <label class="check"><input type="checkbox" id="n-agree"> I understand this is permanent and public</label>
    <div class="actions"><button class="btn" data-x>Cancel</button><button class="btn primary" id="n-go" disabled>Inscribe</button></div>`,
  (box, close) => {
    $('#n-agree', box).addEventListener('change', (ev) => { $('#n-go', box).disabled = !ev.target.checked; });
    $('[data-x]', box).addEventListener('click', () => close(false));
    $('#n-go', box).addEventListener('click', () => close(true));
  });
  if (!ok) return;
  app.innerHTML = `<div class="done"><span class="spin" style="width:40px;height:40px"></span><p class="muted" style="margin-top:14px">Building, signing and sending the two inscription transactions…</p></div>`;
  try {
    const r = await invoke('inscribe', { request: { contentType, data, feeRate } });
    ins.file = null; ins.text = '';
    insDone(r.id, r.total);
  } catch (e) {
    S.status = await invoke('status').catch(() => S.status);
    if (code(e) === 'LOCKED') return lockScreen();
    if (code(e) === 'REVEAL') { go('inscriptions'); return; }
    S.tab = 'inscribe'; inscribeView(); $('#n-err').textContent = msg(e);
  }
}

function insDone(id, total) {
  S.tab = 'ins-done';
  app.innerHTML = `<div class="done"><div class="tick">✓</div><h1>Inscribed!</h1><p class="muted">It appears in your gallery and on BSTY Ordinals after the next block, usually about 10 minutes.</p></div>
    <div class="card"><dl class="kv"><dt>Inscription</dt><dd class="mono small">${esc(short(id, 10))}</dd>${total ? `<dt>Total paid</dt><dd class="mono">${esc(bsty(total))} BSTY</dd>` : ''}</dl></div>
    <div class="row" style="margin-top:14px"><button class="btn grow" id="d-copy">Copy ID</button><button class="btn grow" id="d-view">View ↗</button></div>
    <button class="btn primary block" id="d-done" style="margin-top:10px">Done</button>`;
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
  app.innerHTML = `<div class="row"><button class="btn small" id="m-back" aria-label="Back">‹</button><h1 class="grow">Markets</h1><button class="btn small" id="m-ref">↻</button></div>
    ${t ? `<div class="card balance"><div class="label">BSTY price</div><div class="amount">${usd(t.lastUsd) || '—'}</div>
      <div class="fiat">24 h average ${usd(t.avgUsd) || '—'} · volume ${Math.round(t.volumeBsty).toLocaleString()} BSTY${t.volumeUsd ? ` (${usd(t.volumeUsd)})` : ''}</div></div>
      <div class="section">Exchanges</div>
      <div class="card" style="padding:4px 14px">${(t.markets || []).map((m) => `<button class="link" data-url="${esc(m.url)}"><div class="mkt"><div class="mid"><b>${esc(m.pair)}</b><span>${esc(m.exchange)} · vol ${Math.round(m.volumeBsty).toLocaleString()} BSTY</span></div>
        <div style="text-align:right"><div class="mono">${esc(m.quote === 'USDT' ? usd(m.last) : m.quote === 'BTC' ? `${Math.round(m.last * 1e8).toLocaleString()} sats` : `${m.last.toPrecision(4)} ${m.quote}`)}</div>${m.changePct != null ? `<div class="small ${m.changePct >= 0 ? 'chg-up' : 'chg-down'}">${m.changePct >= 0 ? '+' : ''}${m.changePct.toFixed(2)}%</div>` : ''}</div></div></button>`).join('') || '<div class="empty">No markets right now.</div>'}</div>
      ${t.errors?.length ? `<p class="muted small" style="margin-top:10px">${esc(t.errors.join(' · '))}</p>` : ''}` : '<div class="empty"><span class="spin"></span></div>'}`;
  $('#m-ref').addEventListener('click', () => { S.ticker = null; markets(); loadTicker(); });
  $('#m-back').addEventListener('click', () => go('settings'));
  $$('[data-url]').forEach((x) => x.addEventListener('click', () => openUrl(x.dataset.url)));
}

// ------------------------------------------------------------------ settings

function settings() {
  const t = S.ticker;
  app.innerHTML = `<h1>More</h1>
    <div class="card list" style="padding:0 14px"><button class="item" id="st-mkt">Markets <span class="muted">${t?.lastUsd ? `BSTY ${usd(t.lastUsd)}` : ''}</span></button></div>
    <div class="section">Settings</div>
    <div class="card list" style="padding:0 14px">
      <button class="item" id="st-words">Show recovery words</button>
      <button class="item" id="st-lock">Lock now</button>
      <button class="item" id="st-server">Wallet server <span class="muted">${esc((S.status?.server || '').replace(/^https?:\/\//, ''))}</span></button>
      <button class="item" id="st-site">BSTY Ordinals ↗</button>
    </div>
    <div class="section">Danger zone</div>
    <div class="card list" style="padding:0 14px"><button class="item" id="st-del" style="color:#fca5a5">Remove wallet from this phone</button></div>
    <p class="muted small center" style="margin-top:16px">GlobalBoost Wallet ${esc(S.status?.version || '')} · keys stay on this phone</p>`;
  $('#st-mkt').addEventListener('click', () => { S.tab = 'markets'; markets(); window.scrollTo(0, 0); });
  $('#st-lock').addEventListener('click', async () => { await invoke('lock'); lockScreen(); });
  $('#st-site').addEventListener('click', () => openUrl('https://ordinals.globalboo.st'));
  $('#st-words').addEventListener('click', async () => {
    const pw = await askPassword('Show recovery words', 'Make sure no one can see your screen.');
    if (pw == null) return;
    try {
      const w = (await invoke('reveal_words', { password: pw })).split(' ');
      sheet(`<h2>Recovery words</h2><ol class="words">${w.map((x) => `<li>${esc(x)}</li>`).join('')}</ol><div class="actions"><button class="btn primary" data-x>Done</button></div>`,
        (box, close) => $('[data-x]', box).addEventListener('click', () => close()));
    } catch (e) { toast(msg(e)); }
  });
  $('#st-server').addEventListener('click', () => sheet(`<h2>Wallet server</h2><p class="muted">The server that reads the chain and relays your signed transactions. It never sees your keys.</p>
    <div class="field"><input id="sv" type="url" class="mono" value="${esc(S.status?.server || '')}"><div class="err" id="sv-err"></div></div>
    <div class="actions"><button class="btn" id="sv-reset">Default</button><button class="btn primary" id="sv-ok">Save</button></div>`,
  (box, close) => {
    const save = async (url) => { try { await invoke('set_server', { url }); S.status = await invoke('status'); close(); settings(); refresh(); toast('Saved'); } catch (e) { $('#sv-err', box).textContent = msg(e); } };
    $('#sv-ok', box).addEventListener('click', () => save($('#sv', box).value));
    $('#sv-reset', box).addEventListener('click', () => save(''));
  }));
  $('#st-del').addEventListener('click', async () => {
    const pw = await askPassword('Remove wallet', 'Your BSTY stays on the blockchain. You can only get it back with your 12 recovery words. Enter your password to remove the wallet from this phone.');
    if (pw == null) return;
    try { await invoke('delete_wallet', { password: pw }); S.data = null; toast('Wallet removed'); boot(); } catch (e) { toast(msg(e)); }
  });
}

// ------------------------------------------------------------------ auto-lock

let hiddenAt = 0;
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (hiddenAt && Date.now() - hiddenAt > AUTO_LOCK_MS && S.status?.exists) { await invoke('lock'); lockScreen(); }
  else if (!tabs.hidden) refresh();
});

window.__gbm = { S, invoke };
boot().catch((e) => { app.innerHTML = `<div class="banner err">${esc(msg(e))}</div>`; });
