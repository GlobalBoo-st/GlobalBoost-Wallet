// Blockchain sync screen: shown over the page area while the node starts or
// catches up, instead of leaving the user with a spinning cursor. Shows the
// stage, a progress ring, blocks, how far behind the chain is, speed, ETA and
// peers. "Continue in background" hides it; the status bar keeps the progress.
import { $, esc } from './util.js';
import { syncInfo, fmtPct, fmtBlocks, fmtTip, fmtSpeed, fmtEta } from './syncstate.js';

const R = 74, C = 2 * Math.PI * R;

export function startSyncScreen({ store, toast }) {
  const box = $('#sync-screen');
  box.innerHTML = `
    <div class="sync-card" role="status" aria-live="polite">
      <div class="sync-ring">
        <svg viewBox="0 0 180 180" aria-hidden="true">
          <circle class="trk" cx="90" cy="90" r="${R}"/>
          <circle class="bar" id="sy-bar" cx="90" cy="90" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="${C}"/>
          <circle class="orbit" cx="90" cy="90" r="${R + 10}"/>
        </svg>
        <div class="sync-pct"><b id="sy-pct">—</b><span id="sy-pct-l">synced</span></div>
      </div>
      <div class="sync-info">
        <div class="sync-kicker">GlobalBoost node</div>
        <h2 id="sy-title">Getting the blockchain ready</h2>
        <p id="sy-stage" class="muted"></p>
        <dl class="sync-kv">
          <dt>Blocks</dt><dd id="sy-blocks">—</dd>
          <dt>Latest block</dt><dd id="sy-date">—</dd>
          <dt>Speed</dt><dd id="sy-speed">—</dd>
          <dt>Time left</dt><dd id="sy-eta">—</dd>
          <dt>Peers</dt><dd id="sy-peers">—</dd>
        </dl>
        <p class="sync-note" id="sy-src" hidden>The app can't sign in to this node, so this progress is read from its log file (debug.log). <a href="#node" style="color:var(--brand)">Fix access on the Node page →</a></p>
        <p class="sync-note">Your wallet checks every block itself, so balances and sending are only accurate once it's in sync. You can look around meanwhile; pool mining works now.</p>
        <div class="row" style="gap:8px;margin-top:4px"><button class="btn" id="sy-hide">Continue in background</button><a class="btn ghost" href="#node" id="sy-node">Node details</a></div>
      </div>
    </div>`;
  const el = (id) => $('#' + id, box);
  let dismissed = false, wasShown = false, suppressed = false;

  el('sy-hide').addEventListener('click', () => { dismissed = true; render(store.get()); });
  el('sy-node').addEventListener('click', () => { dismissed = true; render(store.get()); });

  function render(s) {
    const n = s.node;
    const i = syncInfo(n);
    const active = !!i?.active;
    const show = !dismissed && !suppressed && active;
    box.hidden = !show;
    document.body.classList.toggle('syncing', show);
    if (wasShown && !active && n?.online) { toast('Blockchain synced. Everything is ready.', 'ok'); wasShown = false; dismissed = false; }
    if (active) wasShown = true;
    if (!show) return;
    el('sy-title').textContent = i.starting ? 'Starting the node' : i.pct > 99.9 ? 'Almost there' : 'Syncing the blockchain';
    el('sy-stage').textContent = i.stage + (i.source === 'log' && !i.starting ? '' : '');
    el('sy-pct').textContent = i.pct == null ? '…' : fmtPct(i.pct);
    el('sy-pct-l').textContent = i.starting && i.pct == null ? 'starting' : 'synced';
    el('sy-bar').style.strokeDashoffset = String(C * (1 - (i.pct ?? 8) / 100));
    el('sy-blocks').textContent = fmtBlocks(i);
    el('sy-date').textContent = fmtTip(i);
    el('sy-speed').textContent = i.blocks == null ? '—' : fmtSpeed(i);
    el('sy-eta').textContent = i.blocks == null ? '—' : fmtEta(i);
    el('sy-peers').innerHTML = i.peers == null ? (i.source === 'log' ? '<span class="muted">not available (no RPC access)</span>' : '—')
      : i.peers ? esc(String(i.peers)) : '<span style="color:var(--warning)">0 · check your internet connection</span>';
    el('sy-src').hidden = i.source !== 'log';
  }
  store.sub(render);
  render(store.get());
  return {
    show() { dismissed = false; render(store.get()); },
    /** UI tests only (browser simulator): keep the screen out of the way. */
    suppress(on) { suppressed = !!on; render(store.get()); },
  };
}
