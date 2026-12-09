// "Network" window: who your node is connected to, and roughly where in the
// world they are (country level, from the built-in table: no lookups online).
import { $, esc, ago, modal, copy, toast } from './util.js';
import { loadGeo, locate, splitAddr } from './geo.js';

const KIND_BADGE = { tor: 'TOR', i2p: 'I2P', cjdns: 'CJD', local: 'LAN', unknown: '??' };
const bytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${(n / 1e3).toFixed(0)} kB` : `${n | 0} B`);
const X = (lng) => lng + 180, Y = (lat) => 90 - lat;

export async function openPeers({ invoke, store }) {
  const geo = await loadGeo();
  let timer = null;
  const html = `
    <div class="peers-head"><h2 style="margin:0">Network</h2><span class="pill" id="pw-pill">—</span><span class="grow" style="flex:1"></span>
      <button class="btn ghost small" data-x="debug" title="Disconnect or ban peers">Manage peers…</button><button class="btn small" data-x="close">Close</button></div>
    <div class="peers-chips" id="pw-chips"></div>
    <div class="peers-map">
      <svg viewBox="0 8 360 146" preserveAspectRatio="xMidYMid meet" id="pw-map" role="img" aria-label="World map of connected peers">
        <defs>
          <radialGradient id="pw-glow"><stop offset="0" stop-color="#38BDF8" stop-opacity=".9"/><stop offset="1" stop-color="#38BDF8" stop-opacity="0"/></radialGradient>
          <pattern id="pw-grid" width="15" height="15" patternUnits="userSpaceOnUse"><path d="M15 0H0V15" fill="none" stroke="#1b2638" stroke-width=".3"/></pattern>
        </defs>
        <rect x="0" y="0" width="360" height="180" fill="url(#pw-grid)"/>
        <path d="${esc(geo.land?.d || '')}" class="land"/>
        <g id="pw-dots"></g>
      </svg>
      <div class="peers-tip" id="pw-tip" hidden></div>
    </div>
    <div style="max-height:300px;overflow:auto;margin-top:10px;border:1px solid var(--border);border-radius:10px">
      <table class="data peers-table"><thead><tr><th>Location</th><th>Address</th><th>Direction</th><th>Client</th><th class="num">Ping</th><th>Connected</th><th class="num">Traffic ↓ / ↑</th></tr></thead>
      <tbody id="pw-rows"><tr><td colspan="7" class="muted">Loading…</td></tr></tbody></table>
    </div>
    <p class="muted" style="font-size:12px;margin:10px 0 0">Locations are approximate (country of the network that owns the address) and come from a table built into the app: no address is sent anywhere. Data: ${esc(geo.source?.ip || 'ip-location-db')}, Natural Earth (public domain), mledoze/countries (ODbL).</p>`;

  const go = modal(html, {
    wide: 'xl',
    onMount: (box, close) => {
      const el = (id) => $('#' + id, box);
      box.addEventListener('click', async (e) => {
        const x = e.target.closest('[data-x]')?.dataset.x;
        if (x === 'close') close(null);
        if (x === 'debug') close('debug');
        const c = e.target.closest('[data-copy]')?.dataset.copy;
        if (c) { await copy(c); toast(`Copied ${c}`, 'ok'); }
      });
      const tip = el('pw-tip');
      el('pw-map').addEventListener('mousemove', (e) => {
        const d = e.target.closest('[data-cc]');
        if (!d) { tip.hidden = true; return; }
        tip.hidden = false;
        tip.innerHTML = d.dataset.tip;
        const r = el('pw-map').getBoundingClientRect(), z = parseFloat(document.documentElement.style.zoom) || 1;
        tip.style.left = `${(e.clientX - r.left) / z + 12}px`; tip.style.top = `${(e.clientY - r.top) / z + 12}px`;
      });
      el('pw-map').addEventListener('mouseleave', () => { tip.hidden = true; });

      const refresh = async () => {
        if (!box.isConnected) { clearInterval(timer); return; }
        let peers;
        try { peers = await invoke('rpc', { method: 'getpeerinfo' }); } catch (e) {
          el('pw-rows').innerHTML = `<tr><td colspan="7" class="muted">${esc(store.get().node?.online ? String(e) : 'The node is not connected yet, so there are no peers to show.')}</td></tr>`;
          el('pw-pill').textContent = 'offline'; el('pw-pill').dataset.state = 'error'; el('pw-dots').innerHTML = ''; el('pw-chips').innerHTML = '';
          return;
        }
        if (!box.isConnected) return;
        const rows = peers.map((p) => ({ p, loc: locate(geo, p.addr, p.network) }));
        rows.sort((a, b) => (a.loc.name || '').localeCompare(b.loc.name || '') || a.p.id - b.p.id);
        const inbound = peers.filter((p) => p.inbound).length;
        el('pw-pill').textContent = `${peers.length} peer${peers.length === 1 ? '' : 's'} connected`;
        el('pw-pill').dataset.state = peers.length ? 'mining' : 'paused';
        // group by country for the map
        const by = new Map();
        for (const r of rows) if (r.loc.kind === 'country' && r.loc.lat != null) {
          const g = by.get(r.loc.cc) || { ...r.loc, peers: [] };
          g.peers.push(r.p); by.set(r.loc.cc, g);
        }
        const special = rows.filter((r) => r.loc.kind !== 'country');
        el('pw-chips').innerHTML = [
          `<span class="chip"><b>${by.size}</b> ${by.size === 1 ? 'country' : 'countries'}</span>`,
          `<span class="chip"><b>${peers.length - inbound}</b> outgoing</span>`,
          `<span class="chip"><b>${inbound}</b> incoming</span>`,
          ...['tor', 'i2p', 'cjdns', 'local', 'unknown'].map((k) => { const n = special.filter((r) => r.loc.kind === k).length; return n ? `<span class="chip">${KIND_BADGE[k]} <b>${n}</b> ${esc(special.find((r) => r.loc.kind === k).loc.name.toLowerCase())}</span>` : ''; }),
        ].join('');
        el('pw-dots').innerHTML = [...by.values()].map((g) => {
          const x = X(g.lng), y = Y(g.lat), r = 2.2 + Math.min(4, Math.sqrt(g.peers.length) * 1.3);
          const list = g.peers.map((p) => esc(splitAddr(p.addr).host)).slice(0, 6).join('<br>') + (g.peers.length > 6 ? `<br>+${g.peers.length - 6} more` : '');
          const t = `<b>${esc(g.name)}</b> · ${g.peers.length} peer${g.peers.length === 1 ? '' : 's'}<br><span class="mono">${list}</span>`;
          return `<g class="dot" data-cc="${esc(g.cc)}" data-tip="${esc(t)}">
            <circle cx="${x}" cy="${y}" r="${r * 3}" fill="url(#pw-glow)" class="halo"/>
            <circle cx="${x}" cy="${y}" r="${r}" class="core"/>
            ${g.peers.length > 1 ? `<text x="${x}" y="${y + 1.3}" class="n">${g.peers.length}</text>` : ''}
          </g>`;
        }).join('');
        el('pw-rows').innerHTML = rows.length ? rows.map(({ p, loc }) => {
          const { host, port } = splitAddr(p.addr);
          const badge = loc.kind === 'country' ? loc.cc : KIND_BADGE[loc.kind];
          return `<tr>
            <td><span class="cc ${loc.kind}">${esc(badge)}</span>${esc(loc.name)}</td>
            <td class="mono"><span class="selectable">${esc(host)}</span>${port ? `<span class="muted">:${port}</span>` : ''} <button class="btn ghost small icon" data-copy="${esc(host)}" title="Copy address">⧉</button></td>
            <td>${p.inbound ? '<span style="color:var(--share)">↓ incoming</span>' : '<span style="color:var(--brand)">↑ outgoing</span>'}</td>
            <td class="mono muted">${esc((p.subver || '').replace(/^\/|\/$/g, '') || '—')}</td>
            <td class="num mono">${p.pingtime != null ? `${Math.round(p.pingtime * 1000)} ms` : '—'}</td>
            <td class="muted">${p.conntime ? esc(ago(p.conntime)) : '—'}</td>
            <td class="num mono muted">${bytes(p.bytesrecv || 0)} / ${bytes(p.bytessent || 0)}</td></tr>`;
        }).join('') : '<tr><td colspan="7" class="muted">No peers yet. The node is looking for other GlobalBoost nodes…</td></tr>';
      };
      refresh();
      timer = setInterval(refresh, 5000);
    },
  });
  const r = await go;
  clearInterval(timer);
  if (r === 'debug') location.hash = 'debug';
}
