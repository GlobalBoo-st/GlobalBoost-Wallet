// Markets: live BSTY price from FreiExchange and Biconomy, the 24 h
// volume-weighted average and volume, per-market detail, and what the
// wallet balance is worth. Price samples are kept in memory for a sparkline.
import { $, esc, int, ago, bsty, prefs, openLink, tip } from '../util.js';
import { usd, usdShort, quote, pct, dir, shortNum, headlineChange, history } from '../chrome.js';

const COLORS = ['#38BDF8', '#A855F7', '#22C55E', '#F59E0B', '#F472B6'];

export default {
  mount(root, { store, invoke, saveSettings, ticker }) {
    root.innerHTML = `
      <div class="page-head"><div><h1>Markets</h1><div class="sub">BSTY on FreiExchange and Biconomy · updates every minute</div></div><div class="grow"></div>
        <button class="btn ghost" id="mk-refresh">↻ Refresh</button></div>
      <div class="banner" id="mk-banner"><div class="msg" id="mk-msg"></div></div>
      <div class="card art-hero mk-head" id="mk-head"></div>
      <div class="grid" style="grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:12px;margin:12px 0">
        <div class="card pad"><div class="section-label">Price this session${tip('Collected while the app is open, one point per update. Exchanges do not provide history through their public tickers.')}<span class="grow"></span><span class="hint" id="mk-span"></span></div><canvas class="price-chart" id="mk-chart"></canvas></div>
        <div class="card pad"><div class="section-label">Where BSTY traded today${tip('Share of the 24-hour BSTY volume by market.')}</div><div class="share-bar" id="mk-share"></div><div class="legend" id="mk-legend"></div>
          <hr class="divider"><div class="section-label" style="margin-top:6px">Your balance${tip('Total wallet balance × the current volume-weighted price. Thin markets: you may not be able to sell this much at this price.')}</div>
          <div class="mono" style="font-size:22px;font-weight:600" id="mk-worth">—</div><div class="muted mono" style="font-size:12px" id="mk-worth-f"></div></div>
      </div>
      <div class="mk-grid" id="mk-cards"></div>
      <p class="muted" style="font-size:12.5px;margin-top:14px">Prices come straight from the exchanges' public tickers. BTC and LTC markets are converted to USD with Biconomy's BTC/USDT and LTC/USDT prices. “24h avg” is the volume-weighted average price actually paid (quote volume ÷ BSTY volume). This is information, not financial advice; small markets can move a lot on little volume.</p>
      <label class="check" style="margin-top:4px"><input type="checkbox" id="mk-show"> Show the price ticker in the title bar (contacts FreiExchange and Biconomy once a minute)</label>`;
    const el = (id) => $('#' + id, root);
    let alive = true, balance = null;

    const drawChart = () => {
      const c = el('mk-chart'); if (!c) return;
      const r = c.getBoundingClientRect(); const z = parseFloat(document.documentElement.style.zoom) || 1; const dpr = (window.devicePixelRatio || 1) * z;
      c.width = r.width * dpr; c.height = r.height * dpr;
      const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const W = r.width, H = r.height;
      g.clearRect(0, 0, W, H);
      const pts = history.slice(-240);
      if (pts.length < 2) { g.fillStyle = '#5b6779'; g.font = '13px Inter, sans-serif'; g.fillText('The chart fills in as prices update (one point a minute).', 4, H / 2); el('mk-span').textContent = ''; return; }
      const ys = pts.map((p) => p[1]); let lo = Math.min(...ys), hi = Math.max(...ys);
      if (hi - lo < hi * 0.002) { lo *= 0.999; hi *= 1.001; }
      const X = (i) => 6 + (i / (pts.length - 1)) * (W - 70), Y = (v) => 8 + (1 - (v - lo) / (hi - lo)) * (H - 24);
      const up = ys[ys.length - 1] >= ys[0];
      const col = up ? '34,197,94' : '239,68,68';
      const grad = g.createLinearGradient(0, 0, 0, H); grad.addColorStop(0, `rgba(${col},.28)`); grad.addColorStop(1, `rgba(${col},0)`);
      g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(i), Y(p[1])) : g.moveTo(X(i), Y(p[1]))));
      g.lineTo(X(pts.length - 1), H); g.lineTo(X(0), H); g.closePath(); g.fillStyle = grad; g.fill();
      g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(i), Y(p[1])) : g.moveTo(X(i), Y(p[1]))));
      g.strokeStyle = `rgb(${col})`; g.lineWidth = 2; g.stroke();
      const lx = X(pts.length - 1), ly = Y(ys[ys.length - 1]);
      g.beginPath(); g.arc(lx, ly, 4, 0, 7); g.fillStyle = `rgb(${col})`; g.fill();
      g.fillStyle = '#94a3b8'; g.font = '11px "JetBrains Mono", Consolas, monospace';
      g.fillText(usd(hi), W - 60, 14); g.fillText(usd(lo), W - 60, H - 6);
      el('mk-span').textContent = `${pts.length} points · since ${new Date(pts[0][0] * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    };

    const render = (s) => {
      el('mk-show').checked = s.settings?.display?.showTicker !== false;
      const t = s.price;
      if (s.settings?.display?.showTicker === false) {
        el('mk-msg').textContent = 'The price ticker is turned off. Tick the box at the bottom to turn it on.';
        el('mk-banner').dataset.kind = 'info'; el('mk-banner').classList.add('show');
      } else if (s.priceError) {
        // Keep showing the last good prices, but say that they are not current.
        el('mk-msg').textContent = t ? `The last price update failed (${s.priceError}). Showing prices from ${ago(t.updated)}.` : `Couldn't load prices: ${s.priceError}`;
        el('mk-banner').dataset.kind = 'warning'; el('mk-banner').classList.add('show');
      } else el('mk-banner').classList.remove('show');
      if (!t) { el('mk-head').innerHTML = '<div class="muted">Waiting for the first price update…</div>'; el('mk-cards').innerHTML = ''; return; }
      const chg = headlineChange(t);
      el('mk-head').innerHTML = `
        <div><div class="stat" style="color:var(--brand)">BSTY / USD</div><div style="margin-top:8px"><span class="big" id="mk-price">${usd(t.lastUsd)}</span><span class="chg ${dir(chg)}" style="color:var(--${chg > 0 ? 'positive' : chg < 0 ? 'danger' : 'muted'})">${pct(chg)}</span></div>
          <div class="muted mono" style="font-size:12px;margin-top:6px">volume-weighted last price · updated ${ago(t.updated)}</div></div>
        <div class="stat">24h average${tip('Volume-weighted average price paid across all markets in the last 24 hours.')}<b id="mk-avg">${usd(t.avgUsd)}</b></div>
        <div class="stat">24h volume<b id="mk-vol">${int(t.volumeBsty)} BSTY</b></div>
        <div class="stat">24h value<b>${t.lastUsd ? usdShort(t.volumeUsd) : '—'}</b></div>
        <div class="stat">BTC · LTC<b style="font-size:15px">${usd(t.btcUsd, 0)} · ${usd(t.ltcUsd, 2)}</b></div>`;
      const total = t.volumeBsty || 1;
      el('mk-share').innerHTML = t.markets.map((m, i) => `<div style="width:${(100 * m.volumeBsty / total).toFixed(2)}%;background:${COLORS[i % COLORS.length]}" title="${esc(m.exchange)} ${esc(m.pair)}"></div>`).join('');
      el('mk-legend').innerHTML = t.markets.map((m, i) => `<span><i style="background:${COLORS[i % COLORS.length]}"></i>${esc(m.exchange)} ${esc(m.pair)} · ${(100 * m.volumeBsty / total).toFixed(0)}%</span>`).join('');
      el('mk-cards').innerHTML = t.markets.map((m, i) => {
        const pos = m.high != null && m.low != null && m.high > m.low ? Math.min(100, Math.max(0, (100 * (m.last - m.low)) / (m.high - m.low))) : 50;
        const spread = m.bid && m.ask ? `${((100 * (m.ask - m.bid)) / m.ask).toFixed(1)}%` : '—';
        return `<div class="card mk-card" style="border-top:3px solid ${COLORS[i % COLORS.length]}">
          <div class="top"><div><div class="ex">${esc(m.exchange)}</div><div class="pair">${esc(m.pair)}</div></div><span class="grow" style="flex:1"></span>
            <span class="badge-soft ${m.changePct > 0 ? 'ok' : m.changePct < 0 ? 'err' : ''}">${pct(m.changePct) || '—'}</span></div>
          <div><span class="last">${esc(quote(m))}</span> <span class="usd">≈ ${usd(m.lastUsd)}</span></div>
          <div><div class="range"><i style="left:calc(${pos.toFixed(1)}% - 1px)"></i></div><div class="range-lab"><span>24h low ${m.low != null ? esc(quote({ ...m, last: m.low })) : '—'}</span><span>high ${m.high != null ? esc(quote({ ...m, last: m.high })) : '—'}</span></div></div>
          <div class="mk-kv"><span>Bid <b>${m.bid ? esc(quote({ ...m, last: m.bid })) : '—'}</b></span><span>Ask <b>${m.ask ? esc(quote({ ...m, last: m.ask })) : '—'}</b></span>
            <span>Spread <b>${spread}</b></span><span>24h avg <b>${usd(m.avgUsd)}</b></span>
            <span>Volume <b>${shortNum(m.volumeBsty)} BSTY</b></span><span>Value <b>${usdShort(m.volumeUsd)}</b></span></div>
          <button class="btn ghost small" data-url="${esc(m.url)}">Open ${esc(m.exchange)} ↗</button></div>`;
      }).join('');
      root.querySelectorAll('#mk-cards [data-url]').forEach((b) => b.addEventListener('click', () => openLink(b.dataset.url)));
      if (!t.lastUsd) { el('mk-worth').textContent = '—'; el('mk-worth-f').textContent = 'No USD price right now.'; }
      else if (balance != null) {
        el('mk-worth').innerHTML = prefs.hide ? '<span class="masked">$0000.00</span>' : esc(usd(balance * t.lastUsd, 2));
        el('mk-worth-f').textContent = `${bsty(balance)} × ${usd(t.lastUsd)}`;
      } else if (!store.get().node?.online) { el('mk-worth').textContent = '—'; el('mk-worth-f').textContent = 'Shown when the node is online.'; }
      drawChart();
    };
    const loadBalance = async () => {
      if (!store.get().node?.online) return;
      try { const b = (await invoke('rpc', { method: 'getbalances' })).mine; balance = b.trusted + b.untrusted_pending + b.immature; if (alive) maybeRender(store.get()); } catch { /* no wallet */ }
    };
    el('mk-refresh').addEventListener('click', () => ticker?.refresh());
    el('mk-show').addEventListener('change', async (e) => {
      const d = store.get().settings.display;
      await saveSettings({ display: { ...d, showTicker: e.target.checked } });
    });
    // Re-render only when prices, display options, the balance or the node's
    // online state change, not on every miner tick (keeps focus on buttons).
    let renderKey = null;
    const maybeRender = (s, force = false) => {
      const k = JSON.stringify([s.price?.updated, s.price?.lastUsd, s.priceError, s.settings?.display, !!s.node?.online, balance]);
      if (!force && k === renderKey) return;
      renderKey = k; render(s);
    };
    this.refreshAmounts = () => maybeRender(store.get(), true);
    let wasOnline = !!store.get().node?.online;
    const unsub = store.sub((s) => {
      if (!alive) return;
      const on = !!s.node?.online;
      if (on && !wasOnline) loadBalance(); // node came online after the page opened
      wasOnline = on;
      maybeRender(s);
    });
    const balTimer = setInterval(() => alive && loadBalance(), 60000);
    const ro = new ResizeObserver(() => drawChart()); ro.observe(el('mk-chart'));
    maybeRender(store.get(), true);
    loadBalance();
    this._cleanup = () => { alive = false; unsub(); ro.disconnect(); clearInterval(balTimer); this.refreshAmounts = null; };
  },
  unmount() { this._cleanup?.(); },
};
