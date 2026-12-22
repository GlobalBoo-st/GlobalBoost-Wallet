// Node: status/telemetry, start/stop. Node options live in Settings.
import { $, int, tip, copy, ask, esc } from '../util.js';
import { syncInfo, nodePhase, fmtPct, fmtBlocks, fmtTip, fmtSpeed, fmtEta } from '../syncstate.js';

export const RUNNING_ELSEWHERE = 'A GlobalBoost node (globalboostd) is already running, but the app can\'t sign in to it. Usually its login file (.cookie) was removed when a second copy tried to start. Press Restart node: the app asks it to stop (or ends it if it won\'t), then starts a fresh node it can talk to.';

export default {
  mount(root, { store, invoke, toast }) {
    root.innerHTML = `
      <div class="page-head"><div><h1>Node</h1><div class="sub" id="nd-sub">globalboostd</div></div><span class="pill" id="nd-pill">OFFLINE</span><div class="ph-actions">
        <a class="btn ghost" href="#settings">Node settings</a><button class="btn danger" id="nd-stop">Stop node</button><button class="btn warn" id="nd-restart" hidden>Restart node</button><button class="btn primary" id="nd-start">Start node</button></div></div>
      <div class="banner" id="nd-banner"><div class="msg" id="nd-msg"></div></div>
      <div class="card pad" style="margin-bottom:12px">
        <div class="section-label">Sync${tip('Your node downloads and checks every block. Balances and history are complete once it reaches 100%.')}<span class="grow"></span><span class="hint mono" id="nd-sync-t">—</span></div>
        <div class="progress"><div id="nd-bar"></div></div>
        <div class="muted" id="nd-stage" style="margin-top:10px;font-size:13.5px"></div>
        <div class="sync-detail">
          <div><span>Blocks</span><b id="nd-s-blocks">—</b></div>
          <div><span>Latest block</span><b id="nd-s-tip">—</b></div>
          <div><span>Speed</span><b id="nd-s-speed">—</b></div>
          <div><span>Time left</span><b id="nd-s-eta">—</b></div>
          <div><span>Source</span><b id="nd-s-src">—</b></div>
        </div>
      </div>
      <div class="grid g4">
        <div class="card tile" data-accent="brand"><div class="cap">Blocks</div><div class="val" id="nd-blocks">—</div><div class="foot" id="nd-headers">—</div></div>
        <div class="card tile clickable-tile" data-peers title="Show peers on a map"><div class="cap">Peers${tip('Other GlobalBoost nodes yours is talking to. 8 or more is healthy.')}</div><div class="val" id="nd-peers">—</div><div class="foot" id="nd-inout">—</div></div>
        <div class="card tile"><div class="cap">Version</div><div class="val" id="nd-ver" style="font-size:17px">—</div><div class="foot" id="nd-chain">—</div></div>
        <div class="card tile"><div class="cap">Disk</div><div class="val" id="nd-disk">—</div><div class="foot" id="nd-prune">—</div></div>
      </div>
      <div class="card pad" style="margin-top:12px;display:flex;align-items:center;gap:12px">
        <div style="flex:1"><b>Something not working?</b><div class="muted" style="font-size:13px">Copies the app version, data folder and the app's recent log (no keys, passphrases or balances) so you can paste it into a support request.</div></div>
        <button class="btn" id="nd-diag">Copy diagnostics</button></div>`;
    const el = (id) => $('#' + id, root);
    el('nd-restart').addEventListener('click', async () => {
      const ok = await ask({ title: 'Restart the running node?', body: 'The app first asks globalboostd to shut down cleanly. If it can\'t be reached, the process is ended, which is like a power cut for the node: it re-checks its latest blocks on the next start. Your wallet files are not touched.', ok: 'Restart node', danger: true });
      if (!ok) return;
      el('nd-restart').disabled = true; toast('Restarting the node… this can take up to a minute.');
      try { toast(await invoke('node_force_restart'), 'ok'); } catch (e) { toast(String(e), 'error'); }
      el('nd-restart').disabled = false;
    });
    el('nd-diag').addEventListener('click', async () => {
      try { await copy(await invoke('diagnostics')); toast('Diagnostics copied. Paste them into your message.', 'ok'); } catch (e) { toast(String(e), 'error'); }
    });
    // A start/stop error stays up until the node's phase changes, not just until the next poll.
    let err = null;
    const banner = (t, k) => { el('nd-msg').textContent = t; el('nd-banner').dataset.kind = k; el('nd-banner').classList.toggle('show', !!t); };
    const render = (s) => {
      const n = s.node; const on = !!n?.online; const bc = n?.blockchain || {}; const net = n?.network || {};
      const ph = nodePhase(n);
      el('nd-pill').textContent = `${ph.label.toUpperCase()}${ph.phase === 'syncing' && syncInfo(n)?.pct != null ? ` ${fmtPct(syncInfo(n).pct)}` : ''}`;
      el('nd-pill').dataset.state = { ok: 'mining', busy: 'dispatch', warn: 'paused', err: 'error' }[ph.tone];
      const ext = !on && !!n?.runningElsewhere;
      el('nd-start').disabled = !['stopped'].includes(nodePhase(n).phase); el('nd-stop').disabled = !on;
      el('nd-start').hidden = el('nd-start').disabled && on; el('nd-stop').hidden = !on;
      el('nd-start').hidden = ext; el('nd-restart').hidden = !ext;

      el('nd-sub').textContent = `${n?.managed ? 'started by this app' : on ? 'external node' : 'globalboostd'} · ${n?.datadir || ''}`;
      const si = syncInfo(n);
      el('nd-bar').style.width = `${si?.pct ?? 0}%`;
      el('nd-sync-t').textContent = si ? `${fmtPct(si.pct)}${si.active ? '' : ' · synced'}` : '—';
      el('nd-stage').textContent = si ? si.stage : n?.runningElsewhere ? 'No sync information: the node log could not be read.' : 'The node is not running.';
      el('nd-s-blocks').textContent = si ? fmtBlocks(si) : '—';
      el('nd-s-tip').textContent = si ? fmtTip(si) : '—';
      el('nd-s-speed').textContent = si?.active && si.blocks != null ? fmtSpeed(si) : '—';
      el('nd-s-eta').textContent = si?.active && si.blocks != null ? fmtEta(si) : si && !si.active ? 'done' : '—';
      el('nd-s-src').innerHTML = !si ? '—' : si.source === 'rpc' ? 'node RPC (live)' : '<span style="color:var(--warning)">node log (debug.log)</span>';
      el('nd-blocks').textContent = on ? int(bc.blocks) : '—'; el('nd-headers').textContent = on ? `headers ${int(bc.headers)}` : '—';
      if (!on && si?.blocks != null) { el('nd-blocks').textContent = int(si.blocks); el('nd-headers').textContent = si.headers ? `headers ${int(si.headers)}` : 'from the node log'; }
      el('nd-peers').textContent = on ? net.connections ?? '—' : '—'; el('nd-inout').textContent = on ? `in ${net.connections_in ?? 0} · out ${net.connections_out ?? 0}` : '—';
      el('nd-ver').textContent = net.subversion || '—'; el('nd-chain').textContent = on ? `chain ${bc.chain}` : '—';
      el('nd-disk').textContent = bc.size_on_disk ? `${(bc.size_on_disk / 1e9).toFixed(2)} GB` : '—';
      el('nd-prune').textContent = bc.pruned ? 'pruned' : 'full blockchain';
      {
        const ph2 = nodePhase(n);
        if (err && err.phase !== ph2.phase) err = null;
        const sentence = (x) => (/[.…!?]$/.test(x) ? x : `${x}.`);
        if (err) banner(err.msg, 'error');
        else if (ext) banner(RUNNING_ELSEWHERE, 'warning');
        else if (ph2.phase === 'ready' && !ph2.offline) banner('', '');
        else if (ph2.phase === 'stopped' && !n?.detail) banner('The node is not running. Press Start node to start it.', 'warning');
        else banner(`${sentence(ph2.title + ph2.since)} ${sentence(ph2.detail)}${ph2.phase === 'stopped' ? ' Press Start node.' : ph2.phase === 'starting' ? ' The app connects automatically when it answers.' : ''}`, { ok: '', busy: 'info', warn: 'warning', err: 'warning' }[ph2.tone]);
      }
    };
    const unsub = store.sub(render); render(store.get());
    const fail = (e) => { err = { msg: String(e), phase: nodePhase(store.get().node).phase }; render(store.get()); };
    el('nd-start').addEventListener('click', async () => { el('nd-start').disabled = true; err = null; try { toast(await invoke('node_start'), 'ok'); } catch (e) { fail(e); } });
    el('nd-stop').addEventListener('click', async () => {
      const m = store.get().miner;
      const solo = m?.running && store.get().settings?.miner?.preset === 'solo';
      const ok = await ask({ title: 'Stop the node?', body: `${solo ? '<p><b>Solo mining uses this node and will stop finding blocks.</b></p>' : ''}<p>The wallet can't send, receive or update until the node runs again.</p>`, ok: 'Stop node', danger: true });
      if (!ok) return;
      el('nd-stop').disabled = true; err = null;
      sessionStorage.setItem('gb-user-stopped', String(Date.now())); // the sync screen doesn't pop up for a stop you asked for
      try { await invoke('node_stop'); toast('Node shutting down', 'ok'); } catch (e) { fail(e); }
    });
    this._cleanup = () => unsub();
  },
  unmount() { this._cleanup?.(); },
};
