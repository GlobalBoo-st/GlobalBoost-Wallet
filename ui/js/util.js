// Shared helpers: escaping, formatting (units + privacy mask), store, toasts,
// modal, links, explorers, CSV, payment URIs.
import { invoke, isMock } from './backend.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const tip = (text, below = false) => `<span class="tip${below ? ' below' : ''}" tabindex="0" role="note" aria-label="${esc(text)}" data-tip="${esc(text)}">?</span>`;

// ── display preferences (set by app.js from settings) ───────
export const prefs = { unit: 'BSTY', hide: false, txUrls: ['https://bstyexplorer.globalboost.info/tx/%s', 'https://xxplorer.globalboo.st/tx/%s'] };
const UNITS = { BSTY: [1, 8], mBSTY: [1e3, 5], uBSTY: [1e6, 2], sat: [1e8, 0] };
export const unitLabel = () => ({ BSTY: 'BSTY', mBSTY: 'mBSTY', uBSTY: 'µBSTY', sat: 'sat' }[prefs.unit] || 'BSTY');

function group(v, dp) {
  const s = Math.abs(v).toFixed(dp);
  const [i, f] = s.split('.');
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? '.' + f : '');
}
/** Amount in BSTY → display string in the chosen unit. `mask` honours privacy mode. */
export function bsty(n, { sign = false, unit = true, mask = true } = {}) {
  if (n == null || Number.isNaN(+n)) return '—';
  const [k, dp] = UNITS[prefs.unit] || UNITS.BSTY;
  const v = +n * k;
  if (mask && prefs.hide) return '••••••' + (unit ? ` ${unitLabel()}` : '');
  const body = group(v, dp);
  return (v < 0 ? '−' : sign && v > 0 ? '+' : '') + body + (unit ? ` ${unitLabel()}` : '');
}
/** Plain BSTY string with 8 decimals (for inputs and RPC). */
export const plain = (n) => (+n).toFixed(8);
export const int = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
export function uptime(s) {
  s = Math.max(0, s | 0);
  const d = s / 86400 | 0, h = (s % 86400) / 3600 | 0, m = (s % 3600) / 60 | 0, x = s % 60;
  const p = (v) => String(v).padStart(2, '0');
  return d ? `${d}d ${h}h ${p(m)}m` : `${p(h)}:${p(m)}:${p(x)}`;
}
export function human(secs) {
  if (!isFinite(secs) || secs <= 0) return '—';
  if (secs < 90) return `${Math.round(secs)} s`;
  if (secs < 5400) return `${Math.round(secs / 60)} min`;
  if (secs < 172800) return `${(secs / 3600).toFixed(1)} h`;
  if (secs < 3.15e7 * 2) return `${(secs / 86400).toFixed(1)} days`;
  return `${(secs / 3.15e7).toFixed(1)} years`;
}
export function when(unix) {
  const d = new Date(unix * 1000);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}
export function ago(unix) {
  const s = Date.now() / 1000 - unix;
  if (s < 90) return 'just now';
  if (s < 3600) return `${s / 60 | 0} min ago`;
  if (s < 86400) return `${s / 3600 | 0} h ago`;
  return `${s / 86400 | 0} d ago`;
}
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const short = (s, n = 10) => (s && s.length > n * 2 + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s || '');
export const AMOUNT_RE = /^(\d+(\.\d{0,8})?|\.\d{1,8})$/;
export const ADDR_RE = /^([XYxy][1-9A-HJ-NP-Za-km-z]{33}|gb1[02-9ac-hj-np-z]{8,87}|GB1[02-9AC-HJ-NP-Z]{8,87})$/;

// ── store ───────────────────────────────────────────────────
export function createStore(initial) {
  let state = initial; const subs = new Set();
  return {
    get: () => state,
    set(patch) { state = { ...state, ...patch }; subs.forEach((f) => f(state)); },
    sub(f) { subs.add(f); return () => subs.delete(f); },
  };
}

// ── toasts ──────────────────────────────────────────────────
export function toast(text, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.textContent = text;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'error' ? 7000 : 3500);
}

// ── modal ───────────────────────────────────────────────────
export function modal(html, { onMount, wide = false } = {}) {
  // Fresh element per dialog so listeners from a previous dialog can't fire.
  const back = $('#modal-back');
  const box = document.createElement('div');
  box.className = 'modal'; box.id = 'modal';
  if (wide === 'xl') { box.style.width = 'min(1080px, calc(100vw / var(--zoom, 1) - 60px))'; box.style.maxWidth = 'none'; box.style.maxHeight = 'calc(100vh / var(--zoom, 1) - 50px)'; box.style.overflow = 'auto'; } else if (wide) box.style.width = '760px';
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
  box.innerHTML = html;
  back.replaceChildren(box);
  back.classList.add('show');
  const prevFocus = document.activeElement;
  let resolve;
  const p = new Promise((r) => { resolve = r; });
  const close = (v) => { back.classList.remove('show'); back.replaceChildren(); document.removeEventListener('keydown', onKey); prevFocus?.focus?.(); resolve(v); };
  const onKey = (e) => { if (e.key === 'Escape') close(null); };
  document.addEventListener('keydown', onKey);
  onMount?.(box, close);
  ($('[autofocus]', box) || $('button', box))?.focus();
  return p;
}
/** Simple confirm / passphrase prompt. Returns {ok, value} or null.
 *  Dangerous prompts focus Cancel, so a stray Enter can never confirm them. */
export function ask({ title, body = '', ok = 'OK', danger = false, input = null }) {
  return modal(`<h2>${esc(title)}</h2><div style="font-size:14px;line-height:1.55">${body}</div>
    ${input ? `<div class="field" style="margin-top:14px"><label for="ask-in">${esc(input.label)}</label><input id="ask-in" type="${input.type || 'text'}" autocomplete="off" autofocus value="${esc(input.value || '')}"></div>` : ''}
    <div class="actions"><button class="btn" data-x="0" ${danger && !input ? 'autofocus' : ''}>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-x="1" ${input || danger ? '' : 'autofocus'}>${esc(ok)}</button></div>`,
  { onMount: (box, close) => {
    const opened = performance.now();
    box.addEventListener('click', (e) => {
      const x = e.target.dataset?.x; if (!x) return;
      // A keyboard "click" (detail 0) right after opening is the key that opened the dialog: ignore it.
      if (e.detail === 0 && performance.now() - opened < 400) return;
      close(x === '1' ? { ok: true, value: $('#ask-in', box)?.value ?? null } : null);
    });
    $('#ask-in', box)?.addEventListener('keydown', (e) => { if (e.key === 'Enter') close({ ok: true, value: e.target.value }); });
  } });
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied to clipboard', 'ok'); } catch { toast('Could not copy', 'error'); }
}

// ── links ───────────────────────────────────────────────────
export const LINKS = {
  website: { name: 'GlobalBoost website', url: 'https://globalboo.st/', desc: 'Project home, news, coinomics and FAQ.' },
  boostr: { name: 'boostr.live', url: 'https://boostr.live/', desc: 'Private video meetings powered by the GlobalBoost network. No account needed.' },
  explorers: [
    { name: 'XXplorer', url: 'https://xxplorer.globalboo.st/', desc: 'Primary block explorer.', primary: true },
    { name: 'GlobalBoost-Y explorer', url: 'https://explorer.globalboo.st/', desc: 'Backup explorer.' },
    { name: 'Xplorer', url: 'https://xplorer.globalboo.st/', desc: 'Alternative explorer.' },
    { name: 'eIquidus explorer', url: 'https://bstyexplorer.globalboost.info/', desc: 'Community eIquidus explorer.' },
  ],
  exchanges: [
    { name: 'FreiExchange', url: 'https://freiexchange.com/market/BSTY/BTC', desc: 'BSTY/BTC and BSTY/LTC markets.' },
    { name: 'Biconomy', url: 'https://www.biconomy.com/exchange/BSTY_USDT', desc: 'BSTY/USDT market.' },
  ],
  guide: { name: 'Mining guide', url: 'https://globalboo.st/how-to-mine-globalboost-bsty/', desc: 'How to mine BSTY.' },
  wallets: { name: 'Wallet downloads', url: 'https://globalboo.st/wallets/', desc: 'Official wallet releases.' },
  faq: { name: 'FAQ', url: 'https://globalboo.st/faq/', desc: 'Frequently asked questions.' },
  github: { name: 'Source code', url: 'https://github.com/GlobalBoost/GlobalBoost-Y', desc: 'GlobalBoost-Y on GitHub.' },
};
export async function openLink(url) {
  if (isMock) { window.__gbOpened = (window.__gbOpened || []).concat(url); toast(`Opening ${url}`, 'ok'); return; }
  try { await invoke('open_link', { url }); } catch (e) { toast(String(e), 'error'); }
}
/** Explorer URL for a txid using the user's "third-party transaction URLs". */
export const txUrls = (txid) => prefs.txUrls.filter((u) => u.includes('%s')).map((u) => u.replace('%s', encodeURIComponent(txid)));
/** Address pages (eIquidus-style /address/<addr>; adjust if an explorer differs). */
export const addressUrls = (a) => LINKS.explorers.map((e) => ({ name: e.name, url: `${e.url}address/${encodeURIComponent(a)}` }));

// ── CSV (Qt: File → Export) ─────────────────────────────────
export function csv(rows, header) {
  const cell = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
export async function saveText(fileName, contents) {
  if (isMock) { window.__gbSaved = { fileName, contents }; toast(`Saved ${fileName}`, 'ok'); return fileName; }
  try { const p = await invoke('export_text', { fileName, contents }); if (p) toast(`Saved ${p}`, 'ok'); return p; } catch (e) { toast(String(e), 'error'); return null; }
}

// ── payment URIs: globalboost:<address>?amount=&label=&message= ──
export function buildUri({ address, amount, label, message }) {
  const q = [];
  if (amount && +amount > 0) q.push(`amount=${encodeURIComponent((+amount).toFixed(8).replace(/\.?0+$/, ''))}`);
  if (label) q.push(`label=${encodeURIComponent(label)}`);
  if (message) q.push(`message=${encodeURIComponent(message)}`);
  return `globalboost:${address}${q.length ? '?' + q.join('&') : ''}`;
}
export function parseUri(text) {
  const t = (text || '').trim();
  const m = t.match(/^(?:globalboost|bsty):([^?]+)(?:\?(.*))?$/i);
  if (!m) return ADDR_RE.test(t) ? { address: t } : null;
  const out = { address: decodeURIComponent(m[1]) };
  for (const kv of (m[2] || '').split('&').filter(Boolean)) {
    const [k, v = ''] = kv.split('=');
    const val = decodeURIComponent(v.replace(/\+/g, ' '));
    if (k === 'amount' && AMOUNT_RE.test(val)) out.amount = val;
    else if (k === 'label') out.label = val;
    else if (k === 'message') out.message = val;
    else if (k.startsWith('req-')) return { error: `Unsupported required parameter ${k}.` };
  }
  return out;
}

/** Ask for the wallet passphrase if the wallet is encrypted and locked. Returns undefined (no need), null (cancelled) or the passphrase. */
export async function passphraseIfNeeded(rpc, purpose = 'continue') {
  let info;
  try { info = await rpc('getwalletinfo'); } catch { return undefined; }
  if (info.unlocked_until === undefined || info.unlocked_until > Date.now() / 1000) return undefined;
  const r = await ask({ title: 'Wallet passphrase', body: `Your wallet is encrypted. Enter the passphrase to ${esc(purpose)}. It unlocks the wallet for this action only and is never stored.`, ok: 'Unlock', input: { label: 'Passphrase', type: 'password' } });
  return r ? r.value : null;
}

/** Same rule as gbcore::rpc::valid_wallet_name: safe as a folder name everywhere. */
export function validWalletName(n) {
  return typeof n === 'string' && /^[A-Za-z0-9 _.-]{1,64}$/.test(n) && !/^[. ]|[. ]$|\.\./.test(n) && !/^(con|prn|aux|nul|com1|lpt1)$/i.test(n);
}
