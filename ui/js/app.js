// App shell: global store, backend events, node polling, router, status bar.
import { invoke, listen, isMock, mock } from './backend.js';
import { $, $$, createStore, toast, int } from './util.js';
import overview from './views/overview.js';
import send from './views/send.js';
import receive from './views/receive.js';
import transactions from './views/transactions.js';
import mining from './views/mining.js';
import nodeView from './views/node.js';

const VIEWS = { overview, send, receive, transactions, mining, node: nodeView };

export const store = createStore({
  info: null, settings: null, node: null,
  miner: { state: 'idle', running: false, hashrate: 0, accepted: 0 },
  log: [],
});

const ctx = { store, invoke, toast };
let current = null;

function route() {
  const name = (location.hash.slice(1) || 'overview').split('?')[0];
  const view = VIEWS[name] ? name : 'overview';
  $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
  current?.unmount?.();
  const main = $('#main');
  main.innerHTML = '';
  main.scrollTop = 0;
  current = VIEWS[view];
  current.mount(main, ctx);
  document.title = `GlobalBoost · ${view[0].toUpperCase()}${view.slice(1)}`;
}

function renderChrome(s) {
  const n = s.node;
  const online = !!n?.online;
  const bc = n?.blockchain || {};
  const syncing = online && bc.initialblockdownload;
  $('#node-dot').className = `dot ${online ? (syncing ? 'warn' : 'on') : n ? 'err' : ''}`;
  $('#node-label').textContent = online ? (syncing ? 'Syncing' : 'Node online') : 'Node offline';
  $('#node-height').textContent = `height ${online ? int(bc.blocks) : '—'}`;
  $('#node-peers').textContent = `peers ${online ? n.network?.connections ?? '—' : '—'}`;
  const pct = online && bc.verificationprogress != null ? Math.min(100, bc.verificationprogress * 100) : null;
  $('#sb-sync').innerHTML = online
    ? (syncing ? `<span class="warn">Syncing ${(Math.floor(pct * 100) / 100).toFixed(2)}% · ${int(bc.blocks)}/${int(bc.headers)}</span>` : `<span class="ok">● Synced</span> · block ${int(bc.blocks)}`)
    : `<span class="err">● Node offline</span>`;
  $('#sb-chain').textContent = (s.settings?.chain || 'main').toUpperCase();
  $('#sb-wallet').textContent = s.settings?.wallet ? `wallet: ${s.settings.wallet}` : '';

  const m = s.miner;
  const badge = $('#nav-mining-badge');
  const show = ['mining', 'accepted', 'paused', 'error', 'starting', 'dispatch'].includes(m.state);
  badge.hidden = !show;
  badge.className = `badge ${m.state}`;
  badge.textContent = { mining: 'LIVE', accepted: 'SHARE', paused: 'PAUSED', error: 'ERR', starting: '…', dispatch: '…' }[m.state] || '';
  const sb = $('#sb-miner');
  const rate = m.hashrate > 0 ? (m.hashrate >= 1e3 ? `${(m.hashrate / 1e3).toFixed(2)} kH/s` : `${m.hashrate.toFixed(0)} H/s`) : '';
  sb.className = { mining: 'ok', accepted: 'accent', paused: 'warn', error: 'err' }[m.state] || '';
  sb.textContent = m.running || m.state === 'paused' || m.state === 'error' ? `⛏ ${m.state.toUpperCase()}${rate && m.running ? ' ' + rate : ''}` : '';
}

async function pollNode() {
  try { store.set({ node: await invoke('node_status') }); } catch (e) { store.set({ node: { online: false, error: String(e) } }); }
}

async function init() {
  const [info, settings, snap] = await Promise.all([invoke('app_info'), invoke('settings_get'), invoke('miner_snapshot')]);
  store.set({ info, settings, miner: snap.stats, log: snap.log });

  listen('miner:stats', (st) => store.set({ miner: st }));
  listen('miner:state', ({ state }) => store.set({ miner: { ...store.get().miner, state } }));
  listen('miner:log', (lines) => {
    const log = store.get().log.concat(lines);
    store.set({ log: log.length > 2000 ? log.slice(-2000) : log });
  });
  listen('miner:message', ({ text, error }) => { if (!error) toast(text, 'share'); });

  store.sub(renderChrome);
  renderChrome(store.get());
  window.addEventListener('hashchange', route);
  $$('#nav a').forEach((a) => a.addEventListener('click', () => { location.hash = a.dataset.view; }));
  route();

  await pollNode();
  setInterval(() => { if (document.visibilityState === 'visible') pollNode(); }, 3000);

  if (isMock) {
    window.__gb = { store, mock, invoke };
    // In the browser simulator, bring the node up like the app's auto-start would.
    if (settings.autoStartNode) invoke('node_start').then(pollNode);
  }
}

init().catch((e) => {
  $('#main').innerHTML = `<div class="banner show" data-kind="error"><div class="msg">Failed to start: ${String(e)}</div></div>`;
});
