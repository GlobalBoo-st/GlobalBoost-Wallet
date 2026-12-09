// Blockchain sync screen: shown over the page area while the node starts or
// catches up, instead of leaving the user with a spinning cursor. Shows the
// stage, a progress ring, blocks, how far behind the chain is, speed, ETA and
// peers. "Continue in background" hides it; the status bar keeps the progress.
import { $, esc, int, human } from './util.js';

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
        <p class="sync-note">Your wallet checks every block itself, so balances and sending are only accurate once it's in sync. You can look around meanwhile; pool mining works now.</p>
        <div class="row" style="gap:8px;margin-top:4px"><button class="btn" id="sy-hide">Continue in background</button><a class="btn ghost" href="#node" id="sy-node">Node details</a></div>
      </div>
    </div>`;
  const el = (id) => $('#' + id, box);
  let dismissed = false, wasShown = false, suppressed = false;
  const samples = []; // [seconds, blocks, progress]

  el('sy-hide').addEventListener('click', () => { dismissed = true; render(store.get()); });
  el('sy-node').addEventListener('click', () => { dismissed = true; render(store.get()); });

  function rate(bc) {
    const now = Date.now() / 1000;
    if (samples.length && bc.blocks < samples[samples.length - 1][1]) samples.length = 0; // node restarted / reindex
    const last = samples[samples.length - 1];
    if (!last || last[1] !== bc.blocks) samples.push([now, bc.blocks, bc.verificationprogress || 0]);
    while (samples.length > 60 || (samples.length > 2 && now - samples[0][0] > 900)) samples.shift();
    if (samples.length < 2) return null;
    const [t0, b0, p0] = samples[0];
    const dt = now - t0;
    if (dt < 5) return null;
    return { bps: (bc.blocks - b0) / dt, pps: ((bc.verificationprogress || 0) - p0) / dt };
  }

  function render(s) {
    const n = s.node;
    const bc = n?.online ? n.blockchain || {} : null;
    const behind = bc && (bc.initialblockdownload || (bc.headers || 0) - (bc.blocks || 0) > 2 || (bc.verificationprogress ?? 1) < 0.9999);
    const starting = !n?.online && (!!n?.starting || (!!n?.managed && !n?.runningElsewhere));
    const show = !dismissed && !suppressed && (starting || !!behind);
    box.hidden = !show;
    document.body.classList.toggle('syncing', show);
    if (wasShown && !behind && !starting && n?.online) { toast('Blockchain synced. Everything is ready.', 'ok'); wasShown = false; dismissed = false; }
    if (behind || starting) wasShown = true;
    if (!show) return;

    if (starting) {
      el('sy-title').textContent = 'Starting the node';
      el('sy-stage').textContent = n.starting ? `${n.starting} This takes a few seconds to a few minutes.` : 'Launching globalboostd…';
      el('sy-pct').textContent = '…'; el('sy-pct-l').textContent = 'starting';
      el('sy-bar').style.strokeDashoffset = String(C * 0.92);
      for (const k of ['sy-blocks', 'sy-date', 'sy-speed', 'sy-eta', 'sy-peers']) el(k).textContent = '—';
      return;
    }
    const pct = Math.max(0, Math.min(100, (bc.verificationprogress || 0) * 100));
    el('sy-pct').textContent = pct >= 99.995 ? '100%' : `${pct.toFixed(pct > 99 ? 2 : 1)}%`;
    el('sy-pct-l').textContent = 'synced';
    el('sy-bar').style.strokeDashoffset = String(C * (1 - pct / 100));
    const peers = n.network?.connections ?? 0;
    const noHeaders = !(bc.headers > bc.blocks) && bc.initialblockdownload;
    el('sy-title').textContent = pct > 99.9 ? 'Almost there' : 'Syncing the blockchain';
    el('sy-stage').textContent = peers === 0 ? 'Looking for other GlobalBoost nodes to download from…'
      : noHeaders ? 'Downloading block headers from peers…'
      : pct > 99.9 ? 'Catching up the last few blocks…'
      : 'Downloading and checking blocks. Each one is verified on your computer.';
    el('sy-blocks').textContent = bc.headers ? `${int(bc.blocks)} of ${int(bc.headers)}${bc.headers > bc.blocks ? ` · ${int(bc.headers - bc.blocks)} to go` : ''}` : int(bc.blocks);
    if (bc.time) {
      const ago = Date.now() / 1000 - bc.time;
      el('sy-date').textContent = `${new Date(bc.time * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}${ago > 3600 ? ` · ${human(ago)} behind` : ''}`;
    } else el('sy-date').textContent = '—';
    const r = rate(bc);
    el('sy-speed').textContent = r && r.bps > 0 ? `${r.bps >= 10 ? int(r.bps) : r.bps.toFixed(1)} blocks/s` : 'measuring…';
    const left = (1 - (bc.verificationprogress || 0));
    el('sy-eta').textContent = r && r.pps > 0 ? `about ${human(left / r.pps)}` : r && r.bps > 0 && bc.headers > bc.blocks ? `about ${human((bc.headers - bc.blocks) / r.bps)}` : 'estimating…';
    el('sy-peers').innerHTML = peers ? esc(String(peers)) : '<span style="color:var(--warning)">0 · check your internet connection</span>';
  }
  store.sub(render);
  render(store.get());
  return {
    show() { dismissed = false; render(store.get()); },
    /** UI tests only (browser simulator): keep the screen out of the way. */
    suppress(on) { suppressed = !!on; render(store.get()); },
  };
}
