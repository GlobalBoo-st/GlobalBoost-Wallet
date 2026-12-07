// Small shared helpers: escaping, formatting, store, toasts, modal.

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function bsty(n, { sign = false, dp = 8 } = {}) {
  if (n == null || Number.isNaN(+n)) return '—';
  const v = +n;
  const s = Math.abs(v).toFixed(dp);
  const [i, f] = s.split('.');
  const body = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? '.' + f : '');
  return (v < 0 ? '−' : sign && v > 0 ? '+' : '') + body;
}
export const int = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
export function uptime(s) {
  s = Math.max(0, s | 0);
  const d = s / 86400 | 0, h = (s % 86400) / 3600 | 0, m = (s % 3600) / 60 | 0, x = s % 60;
  const p = (v) => String(v).padStart(2, '0');
  return d ? `${d}d ${h}h ${p(m)}m` : `${p(h)}:${p(m)}:${p(x)}`;
}
export function when(unix) {
  const d = new Date(unix * 1000);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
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

// ── store ────────────────────────────────────────────────
export function createStore(initial) {
  let state = initial; const subs = new Set();
  return {
    get: () => state,
    set(patch) { state = { ...state, ...patch }; subs.forEach((f) => f(state)); },
    sub(f) { subs.add(f); return () => subs.delete(f); },
  };
}

// ── toasts ───────────────────────────────────────────────
export function toast(text, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = text;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'error' ? 7000 : 3500);
}

// ── modal ────────────────────────────────────────────────
export function modal(html, { onMount } = {}) {
  // Fresh element per dialog so listeners from a previous dialog can't fire.
  const back = $('#modal-back');
  const box = document.createElement('div');
  box.className = 'modal'; box.id = 'modal';
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
  box.innerHTML = html;
  back.replaceChildren(box);
  back.classList.add('show');
  const prevFocus = document.activeElement;
  const close = (v) => { back.classList.remove('show'); back.replaceChildren(); document.removeEventListener('keydown', onKey); prevFocus?.focus?.(); resolve(v); };
  const onKey = (e) => { if (e.key === 'Escape') close(null); };
  document.addEventListener('keydown', onKey);
  let resolve;
  const p = new Promise((r) => { resolve = r; });
  onMount?.(box, close);
  ($('[autofocus]', box) || $('button', box))?.focus();
  return p;
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied to clipboard', 'ok'); } catch { toast('Could not copy', 'error'); }
}
