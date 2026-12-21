// Node status screen: shown over the page area whenever the node isn't ready,
// so the app never looks broken. It says exactly what is happening (in the
// node's own words when it has them), how long it has taken, what comes next
// as a checklist, the sync progress, and what the user can do.
import { $, esc, human } from './util.js';
import { waitArt, startWait } from './gwait.js';
import { syncInfo, nodePhase, fmtPct, fmtBlocks, fmtTip, fmtSpeed, fmtEta } from './syncstate.js';

const R = 74, C = 2 * Math.PI * R;

export function startSyncScreen({ store, toast, invoke }) {
  const box = $('#sync-screen');
  box.innerHTML = `
    <div class="sync-card"><div class="sr-only" id="sy-live" role="status" aria-live="polite"></div>
      <div class="sync-ring">
        <svg viewBox="0 0 180 180" aria-hidden="true">
          <circle class="trk" cx="90" cy="90" r="${R}"/>
          <circle class="bar" id="sy-bar" cx="90" cy="90" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="${C}"/>
          <circle class="orbit" cx="90" cy="90" r="${R + 10}"/>
        </svg>
        <div class="sync-pct"><b id="sy-pct">—</b><span id="sy-pct-l">synced</span></div>
      </div>
      <div class="sync-info">
        <div class="sync-kicker" id="sy-kicker">GlobalBoost node</div>
        <h2 id="sy-title">Looking for your GlobalBoost node</h2>
        <p id="sy-stage" class="muted"></p>
        <div id="sy-wait" hidden>${waitArt('Please wait…', { small: true })}</div>
        <ol class="sync-steps" id="sy-steps"></ol>
        <dl class="sync-kv" id="sy-kv">
          <dt>Blocks</dt><dd id="sy-blocks">—</dd>
          <dt>Latest block</dt><dd id="sy-date">—</dd>
          <dt>Speed</dt><dd id="sy-speed">—</dd>
          <dt>Time left</dt><dd id="sy-eta">—</dd>
          <dt>Peers</dt><dd id="sy-peers">—</dd>
        </dl>
        <p class="sync-note" id="sy-note"></p>
        <div class="row" style="gap:8px;margin-top:4px;flex-wrap:wrap">
          <button class="btn primary" id="sy-start" hidden>Start node</button>
          <a class="btn warn" href="#node" id="sy-fix" hidden>Fix on the Node page</a>
          <button class="btn" id="sy-hide">Continue in background</button>
          <a class="btn ghost" href="#node" id="sy-node">Node details</a>
        </div>
      </div>
    </div>`;
  const el = (id) => $('#' + id, box);
  let dismissed = false, wasBusy = false, suppressed = false, lastPhase = null;

  el('sy-hide').addEventListener('click', () => { dismissed = true; render(store.get()); });
  el('sy-node').addEventListener('click', () => { dismissed = true; render(store.get()); });
  el('sy-fix').addEventListener('click', () => { dismissed = true; render(store.get()); });
  el('sy-start').addEventListener('click', async () => {
    el('sy-start').disabled = true;
    try { toast(await invoke('node_start'), 'ok'); } catch (e) { toast(String(e), 'error'); }
    el('sy-start').disabled = false;
  });

  function steps(n, ph, si) {
    const peers = n?.network?.connections;
    const walletOpen = (n?.loadedWallets || []).length > 0;
    const found = !!(n && (n.process || n.portOpen || n.online));
    const dbLoaded = !!(n?.online || n?.log?.loaded) && ph.phase !== 'starting';
    const S = (state, text, sub = '') => `<li class="${state}"><i></i><span>${text}${sub ? ` <em>${sub}</em>` : ''}</span></li>`;
    const st = (done, active) => (done ? 'done' : active ? 'now' : 'todo');
    return [
      ...(ph.phase === 'bootstrap' ? [S(st(ph.phase !== 'bootstrap', ph.phase === 'bootstrap'), 'Unpack the bundled blockchain snapshot', ph.phase === 'bootstrap' && si?.pct != null ? fmtPct(si.pct) : '')] : []),
      S(st(found, ph.phase === 'checking' || ph.phase === 'launching'), 'Find or start globalboostd', found ? (n.managed ? 'started by this app' : 'already running') : ''),
      S(st(dbLoaded, ph.phase === 'starting'), 'Load the blockchain database', ph.phase === 'starting' ? esc(ph.detail) : ''),
      S(st(peers > 0 || ph.phase === 'ready', ph.phase === 'syncing' && !(peers > 0)), 'Connect to the GlobalBoost network', peers > 0 ? `${peers} peers` : si?.source === 'log' ? 'not visible without RPC access' : ''),
      S(st(ph.phase === 'ready', ph.phase === 'syncing'), 'Download and verify new blocks', si?.pct != null && !['ready', 'bootstrap'].includes(ph.phase) ? fmtPct(si.pct) : ''),
      S(st(walletOpen, ph.phase === 'ready' && !walletOpen), 'Open your wallet', walletOpen ? esc(n.wallet || 'default') : n?.walletNote ? esc(n.walletNote) : ''),
    ].join('');
  }

  function render(s) {
    const n = s.node;
    const ph = nodePhase(n);
    const si = syncInfo(n);
    const busy = ['checking', 'launching', 'starting', 'syncing', 'stopping'].includes(ph.phase);
    if (wasBusy && ph.phase === 'ready') { toast('The node is ready and the blockchain is in sync.', 'ok'); dismissed = false; wasBusy = false; }
    if (busy) wasBusy = true;
    // A new problem shows the screen again, but not a stop the user just asked for.
    const userStopped = Date.now() - +(sessionStorage.getItem('gb-user-stopped') || 0) < 120000;
    if (ph.phase === 'stopping' && userStopped) dismissed = true;
    if (lastPhase && lastPhase !== ph.phase && ['stopped', 'no_access', 'missing'].includes(ph.phase) && !(ph.phase === 'stopped' && userStopped)) dismissed = false;
    if (['launching', 'starting', 'ready'].includes(ph.phase)) sessionStorage.removeItem('gb-user-stopped');
    // Screen readers hear phase changes only, not every 3-second number update.
    if (lastPhase !== ph.phase) { const live = el('sy-live'); if (live) live.textContent = `${ph.title}.`; }
    lastPhase = ph.phase;
    const show = !dismissed && !suppressed && ph.phase !== 'ready';
    box.hidden = !show;
    document.body.classList.toggle('syncing', show);
    if (!show) return;

    box.dataset.tone = ph.tone;
    el('sy-kicker').textContent = `GlobalBoost node · ${ph.label}${ph.since}`;
    el('sy-title').textContent = ph.phase === 'syncing' && si?.pct > 99.9 ? 'Almost there' : ph.title;
    el('sy-stage').textContent = (ph.phase === 'syncing' || ph.phase === 'bootstrap') && si ? si.stage : ph.detail;
    el('sy-steps').innerHTML = steps(n, ph, si);
    // the rolling coin while there's nothing to count yet (or the snapshot unpacks)
    const waiting = ['checking', 'launching', 'starting', 'stopping', 'bootstrap'].includes(ph.phase);
    el('sy-wait').hidden = !waiting;
    if (waiting) startWait(el('sy-wait'));

    const pctKnown = si?.pct != null && ph.phase !== 'checking';
    el('sy-pct').textContent = pctKnown ? fmtPct(si.pct) : ph.tone === 'busy' ? '…' : '!';
    el('sy-pct-l').textContent = ph.phase === 'bootstrap' ? 'unpacked' : pctKnown ? (ph.phase === 'syncing' ? 'synced' : 'last synced') : ph.label.toLowerCase();
    el('sy-bar').style.strokeDashoffset = String(C * (1 - (pctKnown ? si.pct : 6) / 100));
    box.classList.toggle('spin', !pctKnown && ph.tone === 'busy');

    const haveBlocks = si?.blocks != null;
    el('sy-kv').hidden = !haveBlocks;
    if (haveBlocks) {
      el('sy-blocks').textContent = fmtBlocks(si);
      el('sy-date').textContent = fmtTip(si);
      el('sy-speed').textContent = ph.phase === 'syncing' ? fmtSpeed(si) : '—';
      el('sy-eta').textContent = ph.phase === 'syncing' ? fmtEta(si) : '—';
      el('sy-peers').innerHTML = si.peers == null ? '<span class="muted">shown once the app can talk to the node</span>'
        : si.peers ? esc(String(si.peers)) : '<span style="color:var(--warning)">0 · check your internet connection</span>';
    }

    const slow = ph.phase === 'starting' && ph.secs > 120;
    el('sy-note').innerHTML = {
      checking: 'This takes a second.',
      bootstrap: 'This installer came with a copy of the blockchain, so there is no need to download it all. It is checked against its fingerprint, unpacked once, and then the node only syncs the blocks made since the snapshot. This takes a few minutes.',
      stopping: 'The node is finishing its work and saving the blockchain database so it starts quickly next time. Please wait for it to finish.',
      launching: 'The node runs in the background (you\'ll see globalboostd in Task Manager). It usually answers within a minute.',
      starting: `globalboostd is running and getting ready. ${slow ? `It has been ${human(ph.secs)}: after an update or an unclean shutdown, verifying the database can take several minutes. Leave it running.` : 'This normally takes from a few seconds to a few minutes.'} The app connects automatically as soon as it answers.`,
      syncing: 'Your wallet checks every block itself, so balances and sending are only accurate once it\'s in sync. You can look around meanwhile; pool mining works now.',
      no_access: 'The node keeps running and syncing; the app just can\'t read it yet. On the Node page, <b>Restart node</b> asks it to stop and starts a fresh one the app can talk to.',
      stopped: 'Start the node to see balances, send and receive. It runs in the background and stops when you quit the app (you can change that in Settings).',
      missing: 'Point the app at globalboostd.exe in Settings → Main, or reinstall GlobalBoost Desktop.',
    }[ph.phase] || '';
    el('sy-start').hidden = ph.phase !== 'stopped';
    el('sy-fix').hidden = !['no_access', 'missing'].includes(ph.phase);
    el('sy-fix').setAttribute('href', ph.phase === 'missing' ? '#settings' : '#node');
    el('sy-hide').textContent = busy ? 'Continue in background' : 'Close';
  }
  store.sub(render);
  render(store.get());
  return {
    show() { dismissed = false; render(store.get()); },
    /** UI tests only (browser simulator): keep the screen out of the way. */
    suppress(on) { suppressed = !!on; render(store.get()); },
  };
}
