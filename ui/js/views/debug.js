// Debug window (Qt: Help → Debug window): Information, Console, Network traffic, Peers (+ ban/disconnect).
import { $, esc, int, uptime, ask, tip, when } from '../util.js';

const fmtBytes = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${(b / 1e3).toFixed(1)} kB`);

// Console history and output survive leaving the page (until the app closes).
const CONSOLE = { hist: [], html: null };
const MAX_LINES = 1500, MAX_HIST = 200;

export default {
  mount(root, { store, invoke, toast, saveSettings }) {
    const rpc = (method, params = []) => invoke('rpc', { method, params });
    let tab = 'info', timer = null;
    const hist = CONSOLE.hist; // kept for this app session, across page changes
    root.innerHTML = `
      <div class="page-head"><div><h1>Debug window</h1><div class="sub">node information, console, traffic and peers</div></div></div>
      <div class="tabs" role="tablist">
        <button role="tab" data-tab="info" aria-selected="true">Information</button><button role="tab" data-tab="console" aria-selected="false">Console</button>
        <button role="tab" data-tab="traffic" aria-selected="false">Network traffic</button><button role="tab" data-tab="peers" aria-selected="false">Peers</button>
      </div>
      <div id="dbg"></div>`;
    const box = $('#dbg', root);

    async function info() {
      const s = store.get(); const n = s.node || {};
      let up = null, mp = {}, wi = null;
      try { up = await rpc('uptime'); mp = await rpc('getmempoolinfo'); } catch { /* offline */ }
      try { wi = await rpc('getwalletinfo'); } catch { /* none */ }
      if (tab !== 'info') return; // user switched tabs while loading
      const bc = n.blockchain || {}, net = n.network || {};
      box.innerHTML = `<div class="grid g2" style="align-items:start">
        <div class="card pad"><div class="section-label">General</div><dl class="kv">
          <dt>App version</dt><dd>${esc(s.info.version)}</dd><dt>Node</dt><dd>${esc(net.subversion || '—')}</dd>
          <dt>Data directory</dt><dd>${esc(n.datadir || '—')}</dd><dt>Daemon</dt><dd>${esc(n.daemonPath || '—')}</dd>
          <dt>Settings file</dt><dd>${esc(s.info.settingsPath || '—')}</dd><dt>Node uptime</dt><dd>${up != null ? uptime(up) : '—'}</dd>
          <dt>CPU</dt><dd>${esc(s.info.cpuBrand)} · ${esc(s.info.cpuSummary)}</dd></dl></div>
        <div class="card pad"><div class="section-label">Network & chain</div><dl class="kv">
          <dt>Chain</dt><dd>${esc(bc.chain || '—')}</dd><dt>Blocks</dt><dd>${int(bc.blocks)} / ${int(bc.headers)}</dd>
          <dt>Best block time</dt><dd>${bc.time ? when(bc.time) : '—'}</dd><dt>Connections</dt><dd>${net.connections ?? '—'} (in ${net.connections_in ?? 0} / out ${net.connections_out ?? 0})</dd>
          <dt>Mempool</dt><dd>${mp.size != null ? `${int(mp.size)} tx · ${fmtBytes(mp.usage || 0)}` : '—'}</dd>
          <dt>Wallet</dt><dd>${wi ? `${esc(wi.walletname || 'default')} · ${int(wi.txcount)} tx · ${wi.descriptors ? 'descriptor' : 'legacy'}` : '—'}</dd></dl></div></div>`;
    }

    function consoleTab() {
      const on = store.get().settings.consoleEnabled;
      if (!on) {
        box.innerHTML = `<div class="card pad" style="max-width:760px"><div class="section-label">Console is off</div>
          <p style="font-size:14px;line-height:1.6">The console runs any node command, including ones that reveal private keys or send coins. It's off by default for your safety.
          Scammers often ask people to paste commands here. <b>Never type commands someone else gives you.</b></p>
          <button class="btn warn" id="con-on">Turn on the console</button></div>`;
        $('#con-on', box).addEventListener('click', async () => {
          const ok = await ask({ title: 'Turn on the console?', body: 'Only do this if you know what you are doing. You can turn it off again in Settings → Advanced.', ok: 'Turn on', danger: true });
          if (ok) { await saveSettings({ consoleEnabled: true }); consoleTab(); }
        });
        return;
      }
      box.innerHTML = `<div class="console-out" id="con-out" aria-live="polite"><span class="muted">GlobalBoost RPC console. Type <b>help</b> for commands. Use ↑/↓ for history. Commands that reveal keys, send coins or stop the node ask first.</span>\n</div>
        <div class="row" style="margin-top:8px"><input id="con-in" class="mono" type="text" placeholder="getblockchaininfo" spellcheck="false" autocomplete="off"><button class="btn primary fixed" id="con-run">Run</button><button class="btn ghost fixed" id="con-clear">Clear</button></div>`;
      const out = $('#con-out', box), input = $('#con-in', box);
      if (CONSOLE.html != null) { out.innerHTML = CONSOLE.html; out.scrollTop = out.scrollHeight; }
      let hi = hist.length;
      const print = (html) => {
        const span = document.createElement('div'); span.className = 'con-line'; span.innerHTML = html;
        out.appendChild(span);
        // Keep the output bounded: drop the oldest lines.
        while (out.childElementCount > MAX_LINES) out.firstElementChild.remove();
        CONSOLE.html = out.innerHTML;
        out.scrollTop = out.scrollHeight;
      };
      const run = async (line, confirmed = false) => {
        if (!line.trim()) return;
        if (!confirmed) { if (hist[hist.length - 1] !== line) hist.push(line); if (hist.length > MAX_HIST) hist.shift(); hi = hist.length; print(`<span class="cmd">&gt; ${esc(line)}</span>`); }
        try {
          const r = await invoke('console_exec', { line, confirmed });
          print(esc(typeof r === 'string' ? r : JSON.stringify(r, null, 2)));
        } catch (e) {
          const msg = String(e);
          if (msg.startsWith('CONFIRM:')) {
            const ok = await ask({ title: 'Are you sure?', body: `This command ${esc(msg.slice(8).split(' ').slice(1).join(' '))}. Only continue if you typed it yourself and understand it.`, ok: 'Run it', danger: true });
            if (ok) return run(line, true);
            print('<span class="err">Cancelled.</span>');
          } else print(`<span class="err">${esc(msg)}</span>`);
        }
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { run(input.value); input.value = ''; }
        if (e.key === 'ArrowUp' && hi > 0) { input.value = hist[--hi]; e.preventDefault(); }
        if (e.key === 'ArrowDown') { hi = Math.min(hist.length, hi + 1); input.value = hist[hi] || ''; e.preventDefault(); }
      });
      $('#con-run', box).addEventListener('click', () => { run(input.value); input.value = ''; });
      $('#con-clear', box).addEventListener('click', () => { out.innerHTML = ''; CONSOLE.html = ''; });
      input.focus();
    }

    const traffic = [];
    async function trafficTab(first) {
      if (first) box.innerHTML = `<div class="card pad"><div class="section-label">Network traffic${tip('Bytes per second sent and received by the node, sampled every 2 seconds.')}<span class="grow"></span><span class="hint mono" id="tr-tot"></span></div><canvas class="spark" id="tr-c"></canvas>
        <div class="row" style="margin-top:8px"><span class="mono" style="color:var(--positive)">● received</span><span class="mono" style="color:var(--brand)">● sent</span><span></span>
        <button class="btn warn fixed" id="tr-net">Disable network</button></div></div>`;
      try {
        const t = await rpc('getnettotals');
        if (tab !== 'traffic') return;
        const now = Date.now() / 1000;
        const prev = traffic[traffic.length - 1];
        traffic.push({ t: now, r: t.totalbytesrecv, s: t.totalbytessent });
        if (traffic.length > 120) traffic.shift();
        $('#tr-tot', box).textContent = `total ↓ ${fmtBytes(t.totalbytesrecv)} · ↑ ${fmtBytes(t.totalbytessent)}`;
        void prev;
        drawSpark();
      } catch { /* offline */ }
      const netBtn = $('#tr-net', box);
      if (first && netBtn) {
        const active = store.get().node?.network?.networkactive !== false;
        netBtn.textContent = active ? 'Disable network' : 'Enable network';
        netBtn.onclick = async () => { const on = netBtn.textContent.startsWith('Enable'); try { await rpc('setnetworkactive', [on]); netBtn.textContent = on ? 'Disable network' : 'Enable network'; toast(on ? 'Network enabled' : 'Network disabled', 'ok'); } catch (e) { toast(String(e), 'error'); } };
      }
    }
    function drawSpark() {
      const c = $('#tr-c', box); if (!c) return;
      const dpr = (window.devicePixelRatio || 1) * (parseFloat(getComputedStyle(document.documentElement).zoom) || 1);
      c.width = c.clientWidth * dpr; c.height = c.clientHeight * dpr;
      const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const w = c.clientWidth, h = c.clientHeight;
      const rates = traffic.slice(1).map((p, i) => ({ r: (p.r - traffic[i].r) / (p.t - traffic[i].t), s: (p.s - traffic[i].s) / (p.t - traffic[i].t) }));
      const max = Math.max(1024, ...rates.map((x) => Math.max(x.r, x.s)));
      const css = getComputedStyle(document.documentElement);
      for (const [k, col] of [['r', css.getPropertyValue('--positive')], ['s', css.getPropertyValue('--brand')]]) {
        g.strokeStyle = col.trim(); g.lineWidth = 2; g.beginPath();
        rates.forEach((x, i) => { const px = w - (rates.length - 1 - i) * (w / 119), py = h - 4 - (x[k] / max) * (h - 12); i ? g.lineTo(px, py) : g.moveTo(px, py); });
        g.stroke();
      }
      g.fillStyle = css.getPropertyValue('--muted').trim(); g.font = '11px monospace'; g.fillText(`${fmtBytes(max)}/s`, 4, 12);
    }

    async function peersTab() {
      if (!box.querySelector('table')) box.innerHTML = '<div class="empty">Loading peers…</div>';
      try {
        const [peers, banned] = await Promise.all([rpc('getpeerinfo'), rpc('listbanned').catch(() => [])]);
        if (tab !== 'peers') return;
        box.innerHTML = `<div class="card" style="overflow:auto;max-height:calc(100vh - 360px)"><table class="data"><thead><tr><th>Address</th><th>Type</th><th>Version</th><th class="num">Ping</th><th class="num">Sent / Recv</th><th></th></tr></thead><tbody>
          ${peers.map((p) => `<tr><td class="mono">${esc(p.addr)}</td><td>${p.inbound ? 'inbound' : 'outbound'} · ${esc(p.connection_type || '')}</td><td>${esc(p.subver || '')}</td><td class="num">${p.pingtime != null ? Math.round(p.pingtime * 1000) + ' ms' : '—'}</td><td class="num">${fmtBytes(p.bytessent || 0)} / ${fmtBytes(p.bytesrecv || 0)}</td>
            <td><div class="row-actions"><button class="btn ghost small" data-dc="${p.id}">Disconnect</button><button class="btn ghost small" data-ban="${esc(p.addr)}">Ban 24 h</button></div></td></tr>`).join('') || '<tr><td colspan="6" class="empty">No peers connected.</td></tr>'}
          </tbody></table></div>
          <div class="card pad" style="margin-top:12px"><div class="section-label">Banned peers<span class="grow"></span>${banned.length ? '<button class="btn ghost small" id="unban-all">Unban all</button>' : ''}</div>
          ${banned.length ? banned.map((b) => `<div class="mono" style="padding:3px 0">${esc(b.address)} · until ${when(b.banned_until)}</div>`).join('') : '<div class="muted">None.</div>'}</div>`;
        box.onclick = async (e) => {
          const d = e.target.closest('button')?.dataset || {};
          try {
            if (d.dc && !(await ask({ title: 'Disconnect this peer?', body: 'The node drops the connection. It may connect again later.', ok: 'Disconnect' }))) return;
            if (d.ban && !(await ask({ title: `Ban ${d.ban}?`, body: 'The node refuses connections from this address for 24 hours. Remove bans below at any time.', ok: 'Ban 24 h', danger: true }))) return;
            if (d.dc) { await rpc('disconnectnode', ['', +d.dc]); toast('Peer disconnected', 'ok'); peersTab(); }
            if (d.ban) { const host = d.ban.replace(/:\d+$/, '').replace(/^\[|\]$/g, ''); await rpc('setban', [host, 'add', 86400]); toast('Peer banned for 24 hours', 'ok'); peersTab(); }
            if (e.target.id === 'unban-all') { await rpc('clearbanned'); toast('All bans cleared', 'ok'); peersTab(); }
          } catch (err) { toast(String(err), 'error'); }
        };
      } catch (e) { box.innerHTML = `<div class="empty">${esc(String(e))}</div>`; }
    }

    function show(t) {
      tab = t; clearInterval(timer); box.onclick = null;
      root.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
      if (t === 'info') info();
      if (t === 'console') consoleTab();
      if (t === 'traffic') { trafficTab(true); timer = setInterval(() => trafficTab(false), 2000); }
      if (t === 'peers') { peersTab(); timer = setInterval(() => { if (!$('.modal-back.show') && !box.contains(document.activeElement)) peersTab(); }, 10000); }
    }
    root.querySelector('.tabs').addEventListener('click', (e) => { const t = e.target.dataset?.tab; if (t) show(t); });
    show(location.hash.includes('console') ? 'console' : tab);
    this._cleanup = () => clearInterval(timer);
  },
  unmount() { this._cleanup?.(); },
};
