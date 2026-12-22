// Application chrome: custom title bar (window buttons, sidebar rail toggle),
// the live BSTY price ticker, and the Ctrl+K command palette.
import { $, esc, toast } from './util.js';

// ── window buttons (frameless window) ───────────────────────
export function initWindowControls(isMock) {
  const app = $('#app');
  const root = document.documentElement;
  root.classList.add('framed');
  // Narrow window → icon rail; short window → compact heights. Re-checked on every resize.
  const fit = () => {
    root.classList.toggle('short', innerHeight < 760);
    app.classList.toggle('auto-rail', innerWidth < 1150);
  };
  addEventListener('resize', fit); fit();
  document.addEventListener('fullscreenchange', () => root.classList.toggle('fullscreen', !!document.fullscreenElement));
  if (isMock) { app.classList.add('browser'); root.classList.add('browser'); return; }
  const win = window.__TAURI__?.window?.getCurrentWindow?.();
  if (!win) { app.classList.add('browser'); root.classList.add('browser'); return; }
  const syncMax = async () => { try { root.classList.toggle('maximized', await win.isMaximized()); } catch { /* ignore */ } };
  syncMax();
  win.onResized?.(() => syncMax());
  // Frameless window: drag the edges and corners to resize.
  document.querySelectorAll('.rz [data-rz]').forEach((h) => h.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    win.startResizeDragging(h.dataset.rz).catch(() => {});
  }));

  $('#win-ctl').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-win]'); if (!b) return;
    try {
      if (b.dataset.win === 'min') await win.minimize();
      else if (b.dataset.win === 'max') await win.toggleMaximize();
      else await win.close();
    } catch (err) { toast(String(err), 'error'); }
  });
}

// ── price formatting ─────────────────────────────────────────
export function usd(v, digits) {
  if (v == null || !isFinite(v)) return '—';
  // Very small prices keep 3 significant digits instead of showing $0.000000.
  if (digits == null && v > 0 && v < 0.000001) return `$${v.toPrecision(3)}`;
  const d = digits ?? (v >= 100 ? 2 : v >= 1 ? 3 : v >= 0.01 ? 5 : 6);
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}
export function usdShort(v) {
  if (v == null || !isFinite(v)) return '—';
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}k`;
  return `$${v.toFixed(v >= 100 ? 0 : 2)}`;
}
export function quote(m) {
  if (m.quote === 'BTC') { const sat = m.last * 1e8; return sat > 0 && sat < 1 ? `${sat.toPrecision(2)} sat` : `${Math.round(sat).toLocaleString('en-US')} sat`; }
  if (m.quote === 'LTC') return `${(m.last * 1e3).toFixed(3)} mŁ`;
  if (/USD/.test(m.quote)) return usd(m.last);
  return `${m.last} ${m.quote}`;
}
export const pct = (p) => (p == null || !isFinite(p) ? '' : `${p > 0 ? '▲' : p < 0 ? '▼' : '■'} ${Math.abs(p).toFixed(2)}%`);
export const dir = (p) => (p > 0 ? 'up' : p < 0 ? 'down' : '');
export const shortNum = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${Math.round(n)}`);

/** Day change for the headline price: volume-weighted mix of each market's 24 h change. */
export function headlineChange(t) {
  let w = 0, s = 0;
  for (const m of t.markets || []) { if (m.changePct == null || !(m.volumeBsty > 0)) continue; w += m.volumeBsty; s += m.changePct * m.volumeBsty; }
  return w > 0 ? s / w : null;
}

// ── ticker ───────────────────────────────────────────────────
/** [unixSeconds, lastUsd] samples collected while the app runs (Markets chart). */
export const history = [];
export function startTicker({ store, invoke }) {
  const box = $('#ticker');
  let timer = null, lastPx = null, failures = 0;
  const render = () => {
    const s = store.get();
    const on = s.settings?.display?.showTicker !== false;
    if (!on) { box.innerHTML = ''; return; }
    const t = s.price;
    if (!t) { box.innerHTML = `<span class="off">${s.priceError ? 'Price unavailable' : 'Loading price…'}</span>`; return; }
    const chg = headlineChange(t);
    const stale = Date.now() / 1000 - t.updated > 300;
    const items = [
      `<a href="#markets" id="tk-main" title="BSTY price · volume-weighted across exchanges. Click for markets."><span class="live ${stale ? 'stale' : ''}"></span><span class="sym">BSTY</span><span class="px">${usd(t.lastUsd)}</span><span class="${dir(chg)}">${pct(chg)}</span></a>`,
      `<a href="#markets" title="Volume-weighted average price paid over the last 24 hours"><span class="lab">24h avg</span>${usd(t.avgUsd)}</a>`,
      `<a href="#markets" title="Total BSTY traded in the last 24 hours on these markets"><span class="lab">24h vol</span>${shortNum(t.volumeBsty)} BSTY · ${usdShort(t.volumeUsd)}</a>`,
      '<span class="sep"></span>',
      ...t.markets.map((m) => `<a href="#markets" title="${esc(m.exchange)} ${esc(m.pair)}: last ${esc(quote(m))} (${usd(m.lastUsd)}), 24 h volume ${shortNum(m.volumeBsty)} BSTY"><span class="lab">${esc(m.exchange.replace('Exchange', ''))} ${esc(m.quote)}</span>${esc(quote(m))}<span class="${dir(m.changePct)}">${m.changePct == null ? '' : `${m.changePct > 0 ? '+' : ''}${m.changePct.toFixed(1)}%`}</span></a>`),
    ];
    box.innerHTML = items.join('');
    if (lastPx != null && t.lastUsd != null && t.lastUsd !== lastPx) {
      const a = $('#tk-main'); a?.classList.add(t.lastUsd > lastPx ? 'flash-up' : 'flash-down');
    }
    lastPx = t.lastUsd;
  };
  const load = async (force = false) => {
    if (store.get().settings?.display?.showTicker === false) { render(); return; }
    try {
      const t = await invoke('price_ticker', { force });
      failures = 0;
      if (t.lastUsd != null && (!history.length || history[history.length - 1][0] !== t.updated)) { history.push([t.updated, t.lastUsd]); if (history.length > 1440) history.shift(); }
      store.set({ price: t, priceError: null });
    } catch (e) {
      failures++;
      store.set({ priceError: String(e) });
    }
    render();
  };
  const schedule = () => {
    clearTimeout(timer);
    // 60 s normally; back off to 5 min after repeated failures; slower when hidden.
    const base = failures > 2 ? 300000 : 60000;
    timer = setTimeout(async () => { if (document.visibilityState === 'visible' || failures === 0) await load(); schedule(); }, document.visibilityState === 'visible' ? base : base * 3);
  };
  let wasOn = store.get().settings?.display?.showTicker !== false;
  store.sub((s) => {
    const on = s.settings?.display?.showTicker !== false;
    if (on !== wasOn) { wasOn = on; if (on) load(true); else render(); }
  });
  render();
  load().then(schedule);
  return { refresh: () => load(true) };
}

// ── command palette (Ctrl+K) ─────────────────────────────────
export function initPalette({ items, icons }) {
  let open = null, prevFocus = null;
  const close = () => {
    if (!open) return;
    open.remove(); open = null;
    setTimeout(() => prevFocus?.focus?.(), 0); // back to where the user was
  };
  const show = () => {
    if (open) return;
    prevFocus = document.activeElement;
    const back = document.createElement('div');
    back.className = 'palette';
    back.innerHTML = '<div class="box" role="dialog" aria-modal="true" aria-label="Command palette"><input type="text" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list" placeholder="Type a page or action…" aria-label="Search pages and actions" spellcheck="false"><ul role="listbox" id="pal-list"></ul></div>';
    document.body.appendChild(back);
    open = back;
    const input = back.querySelector('input'), ul = back.querySelector('ul');
    let sel = 0, list = [];
    // Rank: label starts with the query, then a word in the label starts with it,
    // then the label contains it, then only the keywords match.
    const score = (it, q) => {
      const l = it.label.toLowerCase();
      if (l.startsWith(q)) return 0;
      if (l.split(/[\s/]+/).some((w) => w.startsWith(q))) return 1;
      if (l.includes(q)) return 2;
      return (it.keywords || '').toLowerCase().includes(q) ? 3 : -1;
    };
    const draw = () => {
      const q = input.value.trim().toLowerCase();
      const all = items();
      const ranked = q ? all.map((it, i) => [score(it, q), i, it]).filter(([sc]) => sc >= 0).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map(([, , it]) => it).slice(0, 14) : all;
      // sections: groups in the order their best match appears; items keep their rank inside
      const order = [];
      for (const it of ranked) if (!order.includes(it.group || '')) order.push(it.group || '');
      list = order.flatMap((g) => ranked.filter((it) => (it.group || '') === g));
      sel = Math.min(sel, Math.max(0, list.length - 1));
      let html = '', lastG = null;
      list.forEach((it, i) => {
        const g = it.group || '';
        if (g !== lastG) { if (g) html += `<li class="pal-group" role="presentation" aria-hidden="true">${esc(g)}</li>`; lastG = g; }
        const k = it.hint ? `<span class="k">${it.hint === '↗' ? '↗' : esc(it.hint).split('+').map((x) => `<kbd>${x}</kbd>`).join('')}</span>` : '';
        html += `<li role="option" id="pal-${i}" data-i="${i}" aria-selected="${i === sel}"${g ? ` aria-describedby="pal-g-${order.indexOf(g)}"` : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${icons[it.icon] || icons.links}</svg>${esc(it.label)}${k}</li>`;
      });
      ul.innerHTML = list.length ? html + order.map((g, i) => `<li hidden id="pal-g-${i}">${esc(g)}</li>`).join('') : '<li aria-disabled="true">No matches</li>';
      if (list.length) { input.setAttribute('aria-activedescendant', `pal-${sel}`); ul.querySelector(`#pal-${sel}`)?.scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
    };
    const run = (i) => { const it = list[i]; if (!it) return; close(); it.run(); };
    input.addEventListener('input', () => { sel = 0; draw(); });
    // Keys are handled on the whole palette, so Esc works wherever focus is,
    // and they don't reach dialogs underneath.
    back.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { sel = Math.min(list.length - 1, sel + 1); draw(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
      else if (e.key === 'Enter') { run(sel); e.preventDefault(); }
      else if (e.key === 'Escape') { close(); e.preventDefault(); }
      else if (e.key === 'Tab') { e.preventDefault(); input.focus(); } // focus stays in the palette
      else return;
      e.stopPropagation();
    });
    ul.addEventListener('mousemove', (e) => { const li = e.target.closest('[data-i]'); if (li && +li.dataset.i !== sel) { sel = +li.dataset.i; draw(); } });
    ul.addEventListener('click', (e) => { const li = e.target.closest('[data-i]'); if (li) run(+li.dataset.i); });
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
    draw();
    input.focus();
  };
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); open ? close() : show(); }
  }, true);
  $('#tb-search').addEventListener('click', show);
  return { show, close };
}
