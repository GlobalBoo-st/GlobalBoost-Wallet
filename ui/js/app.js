// App shell: global store, backend events, node polling, router, navigation,
// status bar, privacy mode, keyboard shortcuts, reward detection.
import { invoke, listen, isMock, mock } from './backend.js';
import { $, $$, createStore, toast, int, prefs, esc, LINKS, openLink, human, modal, ask, modalOpen } from './util.js';
import { celebrate, tick, ring } from './celebrate.js';
import { initWindowControls, startTicker, initPalette } from './chrome.js';
import { startProgress } from './play.js';
import { unlockDialog, lockNow, unlockedFor } from './unlock.js';
import { startSyncScreen } from './syncscreen.js';
import { openPeers } from './peers.js';
import { quickSetup, resumeAutoMine, autoMine } from './quicksetup.js';
import { syncInfo, fmtPct, fmtEta, nodePhase } from './syncstate.js';
import overview from './views/overview.js';
import send from './views/send.js';
import receive from './views/receive.js';
import transactions from './views/transactions.js';
import addressbook from './views/addressbook.js';
import mining from './views/mining.js';
import schedule from './views/schedule.js';
import signverify from './views/signverify.js';
import psbt from './views/psbt.js';
import debug from './views/debug.js';
import wallets from './views/wallets.js';
import nodeView from './views/node.js';
import settingsView from './views/settings.js';
import links from './views/links.js';
import markets from './views/markets.js';
import inscribe from './views/inscribe.js';
import inscriptions from './views/inscriptions.js';
import coins from './views/coins.js';

const ICON = {
  overview: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  send: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  receive: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  transactions: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  coins: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>',
  addressbook: '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="10" r="2.5"/><path d="M8 17c1-2 2.4-3 4-3s3 1 4 3"/>',
  mining: '<path d="M12 2l8.5 5v10L12 22l-8.5-5V7z"/><path d="M12 8l4 2.3v4.4L12 17l-4-2.3v-4.4z"/>',
  schedule: '<rect x="3" y="4.5" width="18" height="16" rx="2.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/><path d="M12 13v3l2 1.2"/>',
  signverify: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
  psbt: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>',
  debug: '<path d="M4 17l6-6-6-6M12 19h8"/>',
  wallets: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M16 12h2M3 9h18"/>',
  node: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.8 2.8M16.2 16.2L19 19M5 19l2.8-2.8M16.2 7.8L19 5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  inscriptions: '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><path d="M14 17.25h6.5M17.25 14v6.5"/>',
  inscribe: '<path d="M12 3l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L4.8 8.3l5-.7z"/><path d="M5 21h14"/>',
  markets: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-7"/><path d="M16 7h4v4"/>',
  play: '<path d="M6 4l14 8-14 8z"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  rail: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  links: '<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
};
const NAV = [
  ['Wallet', [['overview', 'Overview', 'Alt+1'], ['send', 'Send', 'Alt+2'], ['receive', 'Receive', 'Alt+3'], ['transactions', 'Transactions', 'Alt+4'], ['coins', 'Coins', ''], ['addressbook', 'Address book', ''], ['inscriptions', 'Inscriptions', 'Alt+8'], ['inscribe', 'Inscribe', 'Alt+7'], ['markets', 'Markets', 'Alt+6']]],
  ['Mining', [['mining', 'Mining', 'Alt+5'], ['schedule', 'Schedule', '']]],
  ['Tools', [['signverify', 'Sign / Verify', ''], ['psbt', 'PSBT', ''], ['debug', 'Debug window', '']]],
  ['System', [['wallets', 'Wallets', ''], ['node', 'Node', ''], ['settings', 'Settings', ''], ['links', 'Links', '']]],
];
const VIEWS = { overview, send, receive, transactions, coins, addressbook, inscriptions, inscribe, markets, mining, schedule, signverify, psbt, debug, wallets, node: nodeView, settings: settingsView, links };

export const store = createStore({
  info: null, settings: null, node: null, walletInfo: null,
  miner: { state: 'idle', running: false, hashrate: 0, accepted: 0 },
  log: [], price: null, priceError: null, progress: null,
});
const ctx = { store, invoke, listen, toast, saveSettings, applyPrefs, ticker: null, progress: null };
let current = null;

function buildNav() {
  $('#nav').innerHTML = NAV.map(([g, items]) => `<div class="group">${g}</div>` + items.map(([id, label, key]) =>
    `<a data-view="${id}" href="#${id}" title="${label}${key ? ` (${key})` : ''}"><svg viewBox="0 0 24 24">${ICON[id]}</svg><span class="lbl">${label}</span>${id === 'mining' ? '<span class="badge" id="nav-mining-badge" hidden></span>' : ''}</a>`).join('')).join('');
  const L = LINKS;
  const items = [[L.boostr.name, L.boostr.url], [L.website.name, L.website.url], ...L.explorers.map((e) => [e.name, e.url])];
  $('#side-links').innerHTML = items.map(([n, u]) => `<a data-url="${esc(u)}" title="${esc(u)}" role="link" tabindex="0">${esc(n)}<span class="ext">↗</span></a>`).join('');
  $('#side-links').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const u = e.target.closest('[data-url]')?.dataset.url; if (u) openLink(u); } });
  // fade the bottom edge of the menu while there's more to scroll to
  const sc = $('#side-scroll');
  const fade = () => sc.classList.toggle('fade-b', sc.scrollTop + sc.clientHeight < sc.scrollHeight - 4);
  sc.addEventListener('scroll', fade, { passive: true }); addEventListener('resize', fade); setTimeout(fade, 0);
  $('#side-links').addEventListener('click', (e) => { const u = e.target.closest('[data-url]')?.dataset.url; if (u) openLink(u); });
}

let curView = null, restoring = false;
const REMOUNT_FOR_PRIVACY = new Set(['overview', 'markets']); // pages with no form input to lose
async function route() {
  const name = (location.hash.slice(1) || 'overview').split('?')[0];
  const view = VIEWS[name] ? name : 'overview';
  if (restoring) { restoring = false; if (view === curView) return; }
  // Don't throw away unsaved edits (Settings) without asking.
  if (curView && view !== curView && current?.isDirty?.()) {
    const ok = await ask({ title: 'Leave without saving?', body: 'You have changes on this page that haven\u2019t been saved.', ok: 'Discard changes', danger: true });
    if (!ok) { restoring = true; location.hash = curView; return; }
  }
  mountView(view);
}
function mountView(view) {
  curView = view;
  $$('#nav a').forEach((a) => { const on = a.dataset.view === view; a.classList.toggle('active', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  $('#nav a.active')?.scrollIntoView({ block: 'nearest' }); // keep the current page visible in a scrolled menu
  current?.unmount?.();
  const main = $('#main');
  main.innerHTML = '';
  main.scrollTop = 0;
  current = VIEWS[view];
  current.mount(main, ctx);
  document.title = `GlobalBoost · ${$(`#nav a[data-view="${view}"]`)?.textContent || view}`;
}
// Closing the window with unsaved settings: let the page warn.
addEventListener('beforeunload', (e) => { if (current?.isDirty?.()) { e.preventDefault(); e.returnValue = ''; } });

/** Apply display settings: text size, unit, privacy, explorer URLs. */
export function applyPrefs(s) {
  const d = s.display || {};
  document.documentElement.style.zoom = String(d.textScale || 1.12);
  document.documentElement.style.setProperty('--zoom', String(d.textScale || 1.12));
  prefs.unit = d.unit || 'BSTY';
  prefs.hide = !!d.hideBalances;
  prefs.txUrls = (d.txUrls || '').split(/\r?\n/).map((x) => x.trim()).filter((x) => x.startsWith('https://'));
  $('#privacy').setAttribute('aria-pressed', String(prefs.hide));
  $('#app').classList.toggle('rail', !!d.sidebarCollapsed);
  document.documentElement.classList.toggle('spark', d.borderSpark !== false);
  document.documentElement.classList.toggle('no-anim', d.animations === false);
  try { localStorage.setItem('gb-intro', d.intro === false || d.animations === false ? 'off' : 'on'); } catch { /* storage unavailable */ }
  $('#rail-toggle').setAttribute('aria-pressed', String(!!d.sidebarCollapsed));
  $('#rail-toggle').title = d.sidebarCollapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)';
}
async function toggleRail() {
  const s = store.get().settings;
  await saveSettings({ display: { ...s.display, sidebarCollapsed: !s.display.sidebarCollapsed } });
}
export async function saveSettings(patch) {
  const next = { ...store.get().settings, ...patch };
  await invoke('settings_set', { settings: next });
  const fresh = await invoke('settings_get');
  applyPrefs(fresh);
  store.set({ settings: fresh });
  return fresh;
}

/** Network indicator: green = connected (with peer count), amber = trying, red = off. */
function renderNet(n, ph) {
  const net = n?.network || {};
  const peers = net.connections ?? null;
  let state, text, tipText;
  if (n?.online) {
    if (net.networkactive === false) { state = 'off'; text = 'network off'; tipText = 'Networking is turned off on the node (Debug window → Network traffic to turn it back on).'; }
    else if (!peers) { state = 'try'; text = 'connecting'; tipText = 'The node is online and looking for other GlobalBoost nodes to connect to…'; }
    else { state = 'on'; text = `${peers} peer${peers === 1 ? '' : 's'}`; tipText = `Connected to ${peers} GlobalBoost nodes (${net.connections_out ?? '?'} outgoing, ${net.connections_in ?? '?'} incoming).`; }
  } else if (['checking', 'launching', 'starting', 'stopping'].includes(ph.phase)) { state = 'try'; text = ph.phase === 'stopping' ? 'stopping' : 'starting'; tipText = `${ph.title}. ${ph.detail}`; }
  else if (ph.phase === 'no_access') { state = 'try'; text = 'no access'; tipText = "The node is running, but the app can't read its connections."; }
  else { state = 'off'; text = 'offline'; tipText = 'The node is not running, so the wallet is not connected to the GlobalBoost network.'; }
  const lit = state === 'on' ? (peers >= 8 ? 4 : peers >= 5 ? 3 : peers >= 3 ? 2 : 1) : 0;
  const a = $('#tb-net');
  a.dataset.state = state; a.title = tipText; a.setAttribute('aria-label', `Network: ${text}`);
  $('#tb-net-t').textContent = text;
  a.querySelectorAll('rect').forEach((r, i) => r.classList.toggle('lit', i < lit));
  const sb = $('#sb-net');
  sb.dataset.state = state; sb.title = tipText;
  sb.querySelector('span').textContent = state === 'on' ? `${peers} peers` : text;
}

function renderChrome(s) {
  const n = s.node;
  const online = !!n?.online;
  const bc = n?.blockchain || {};
  const ph = nodePhase(n);
  const si = syncInfo(n);
  const dotCls = { ok: 'on', busy: 'warn', warn: 'warn', err: 'err' }[ph.tone];
  $('#node-dot').className = `dot ${dotCls}${ph.tone === 'busy' ? ' pulse' : ''}`;
  $('#node-label').textContent = ph.phase === 'syncing' && si?.pct != null ? `Syncing ${fmtPct(si.pct)}` : ph.label;
  $('#side-foot').title = `${ph.title}. ${ph.detail}`;
  $('#node-height').textContent = `height ${online ? int(bc.blocks) : si?.blocks != null ? int(si.blocks) : '—'}`;
  $('#node-peers').textContent = `peers ${online ? n.network?.connections ?? '—' : '—'}`;
  renderNet(n, ph);
  const bar = $('#sb-progress');
  const showBar = !!si?.active || ph.tone === 'busy';
  bar.hidden = !showBar;
  if (showBar) {
    bar.classList.toggle('indeterminate', si?.pct == null || ['starting', 'launching', 'checking', 'stopping'].includes(ph.phase));
    $('#sb-progress-bar').style.width = `${si?.pct ?? 0}%`;
  }
  const blocksTxt = si?.blocks != null ? ` · ${int(si.blocks)}${si.headers > si.blocks ? `/${int(si.headers)}` : ''}` : '';
  const fromLog = si?.source === 'log' ? ' <span class="muted">(read from node log)</span>' : '';
  const html = {
    checking: `<span class="warn">● ${esc(ph.detail)}</span>`,
    bootstrap: `<span class="warn">● ${esc(ph.detail)}</span>`,
    launching: `<span class="warn">● Starting the node: ${esc(ph.detail)}${ph.since}</span>`,
    starting: `<span class="warn">● Node starting: ${esc(ph.detail)}${ph.since}</span>${si?.pct != null ? ` · last synced ${fmtPct(si.pct)}${blocksTxt}` : ''}`,
    syncing: `<span class="warn">Syncing ${fmtPct(si?.pct)}${blocksTxt}${si?.eta > 0 ? ` · ${esc(fmtEta(si))} left` : ''}</span>${fromLog}`,
    ready: ph.offline ? `<span class="warn">● Synced · ${ph.label === 'Network off' ? 'network off' : 'not connected'}</span> · block ${int(bc.blocks)}` : `<span class="ok">● Synced</span> · block ${int(bc.blocks)}`,
    no_access: `<span class="warn">● Node running, but the app can't sign in: open the Node page to fix</span>${si?.pct != null ? ` · ${fmtPct(si.pct)} synced${fromLog}` : ''}`,
    stopping: `<span class="warn">● ${esc(ph.detail)}${ph.since}</span>`,
    stopped: '<span class="err">● Node stopped</span> · <a href="#node" style="color:var(--brand)">Start it on the Node page</a>',
    missing: `<span class="err">● ${esc(ph.detail)}</span>`,
  }[ph.phase];
  $('#sb-sync').innerHTML = html;
  $('#sb-chain').textContent = (s.settings?.chain || 'main').toUpperCase();
  const loaded = n?.loadedWallets;
  $('#sb-wallet').innerHTML = online && n.walletNote ? `<span class="warn">${n.walletNote.startsWith('Loading') ? esc(n.walletNote) : '⚠ no wallet open'}</span>`
    : online && loaded && !loaded.length ? '<span class="warn">no wallet open</span>'
    : esc(s.settings?.wallet ? `wallet: ${s.settings.wallet}` : 'wallet: default');
  const wi = s.walletInfo;
  const lock = $('#sb-lock');
  const left = unlockedFor(wi);
  lock.dataset.state = !wi ? '' : wi.unlocked_until === undefined ? 'plain' : left > 0 ? 'unlocked' : 'locked';
  if (!wi) { lock.textContent = ''; lock.removeAttribute('aria-label'); }
  else if (wi.unlocked_until === undefined) { lock.innerHTML = '<span class="warn">⚠ not encrypted</span>'; lock.title = 'This wallet is not encrypted. Click to encrypt it.'; }
  else if (left > 0) { lock.innerHTML = `<span class="ok">🔓 unlocked · ${left >= 3600 ? `${Math.floor(left / 3600)}h ${Math.round((left % 3600) / 60)}m` : left >= 60 ? `${Math.round(left / 60)}m` : `${left}s`}</span>`; lock.title = 'Wallet unlocked. Click to lock it now.'; }
  else { lock.innerHTML = '<span>🔒 locked</span>'; lock.title = 'Wallet encrypted and locked. Click to unlock it.'; }
  if (wi) lock.setAttribute('aria-label', lock.title);

  const m = s.miner;
  const badge = $('#nav-mining-badge');
  const show = ['mining', 'accepted', 'paused', 'error', 'starting', 'dispatch'].includes(m.state);
  badge.hidden = !show;
  badge.className = `badge ${m.state}`;
  badge.textContent = { mining: 'LIVE', accepted: 'SHARE', paused: 'PAUSED', error: 'ERR', starting: '…', dispatch: '…' }[m.state] || '';
  const sb = $('#sb-miner');
  const rate = m.hashrate > 0 ? (m.hashrate >= 1e3 ? `${(m.hashrate / 1e3).toFixed(2)} kH/s` : `${m.hashrate.toFixed(0)} H/s`) : '';
  sb.className = `clickable ${{ mining: 'ok', accepted: 'accent', paused: 'warn', error: 'err' }[m.state] || ''}`;
  sb.textContent = m.running || m.state === 'paused' || m.state === 'error' ? `⛏ ${m.state.toUpperCase()}${rate && m.running ? ' ' + rate : ''}` : '';
}

const n0 = () => store.get().node;
/** After the app created a wallet by itself: explain it and offer encryption and a backup. */
async function protectNewWallet(name) {
  sessionStorage.setItem(`gb-created-${name}`, '1');
  const go = await modal(`<h2>Your wallet “${esc(name)}” is ready</h2>
    <div style="font-size:14.5px;line-height:1.6">
      <img src="assets/art/empty-coin.svg" alt="" style="width:120px;float:right;margin:0 0 6px 12px">
      <p>No wallet was found, so GlobalBoost created one for you and opened it. You can receive and mine BSTY right away.</p>
      <p><b>Protect it now:</b> set a passphrase (encryption) and save a backup file somewhere safe. Without a backup, a broken disk means lost coins.</p>
      <p class="muted" style="font-size:13px">You can rename it on the Wallets page, or change the name used for new wallets in Settings → Wallet.</p>
    </div>
    <div class="actions"><button class="btn" data-x="later">Later</button><button class="btn primary" data-x="protect" autofocus>Encrypt &amp; back up</button></div>`,
  { onMount: (box, close) => box.addEventListener('click', (e) => { const x = e.target.dataset?.x; if (x) close(x); }) });
  if (go === 'protect') { if (location.hash === '#wallets') route(); else location.hash = 'wallets'; }
}

let polling = false;
async function pollNode() {
  if (polling) return; // never stack calls while a slow node is answering
  polling = true;
  try { await pollNodeOnce(); } finally { polling = false; }
}
async function pollNodeOnce() {
  try { store.set({ node: await invoke('node_status') }); } catch (e) { store.set({ node: { online: false, error: String(e) } }); }
  if (n0()?.walletCreated && !sessionStorage.getItem(`gb-created-${n0().walletCreated}`)) protectNewWallet(n0().walletCreated);
  // The backend may have auto-loaded a wallet and switched to it: pick that up.
  const n = store.get().node, cur = store.get().settings;
  if (n?.online && n.wallet != null && cur && n.wallet !== cur.wallet) {
    const fresh = await invoke('settings_get');
    store.set({ settings: fresh });
    if (cur.wallet !== '' || n.wallet !== '') toast(`Wallet “${n.wallet || 'default'}” opened`, 'ok');
  }
  if (store.get().node?.online) {
    try { store.set({ walletInfo: await invoke('rpc', { method: 'getwalletinfo' }) }); } catch { store.set({ walletInfo: null }); }
  }
}

// ── reward detection: block solved event, new mined tx, pool payout ──
const seen = new Set();
let primed = false, watching = false;
let lastBlockCelebration = 0;
async function watchRewards() {
  if (!store.get().node?.online || watching) return;
  watching = true;
  try { await watchRewardsOnce(); } finally { watching = false; }
}
async function watchRewardsOnce() {
  let list;
  try { list = await invoke('rpc', { method: 'listtransactions', params: ['*', 30, 0] }); } catch { return; }
  const payout = store.get().settings?.miner?.payoutAddress;
  for (const t of list) {
    // One coin, one celebration: the key leaves out the category, which changes
    // from "immature" to "generate" when the reward matures.
    const key = `${t.txid}:${t.vout ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!primed) continue; // first pass only learns history
    const d = store.get().settings?.display || {};
    if (t.category === 'immature') {
      if (Date.now() - lastBlockCelebration < 10 * 60 * 1000) continue; // already celebrated as "Block found!"
      celebrate({ kind: 'mined', amount: t.amount, sound: d.soundOnReward !== false, volume: d.volume ?? 0.7 });
    } else if (t.category === 'receive' && payout && t.address === payout) {
      celebrate({ kind: 'payout', amount: t.amount, sound: d.soundOnReward !== false, volume: d.volume ?? 0.7 });
    }
  }
  primed = true;
}

function shortcuts(e) {
  // Not while typing (Alt+digit can be part of text entry) or while a dialog is open.
  const t = e.target;
  const typing = t instanceof Element && (t.matches('textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button]):not([type=submit])') || t.isContentEditable);
  if (modalOpen() || $('#palette.show, .palette.show')) return;
  if (typing && !(e.ctrlKey && ['b', 'h'].includes(e.key.toLowerCase()))) return;
  if (e.altKey && !e.ctrlKey && /^[1-8]$/.test(e.key)) {
    location.hash = ['overview', 'send', 'receive', 'transactions', 'mining', 'markets', 'inscribe', 'inscriptions'][+e.key - 1];
    e.preventDefault();
  } else if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'b') {
    toggleRail(); e.preventDefault();
  } else if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'h') {
    togglePrivacy(); e.preventDefault();
  }
}
async function togglePrivacy() {
  const s = store.get().settings;
  await saveSettings({ display: { ...s.display, hideBalances: !s.display.hideBalances } });
  toast(prefs.hide ? 'Balances hidden' : 'Balances shown');
  // Re-draw amounts only; never re-mount a page that may hold typed input.
  if (current?.refreshAmounts) current.refreshAmounts();
  else if (REMOUNT_FOR_PRIVACY.has(curView)) mountView(curView);
}

function paletteItems() {
  const go = (v) => () => { location.hash = v; };
  // each item has a group (the palette shows them as sections); `hint` is only a key shortcut
  const pages = NAV.flatMap(([g, items]) => items.map(([id, label, key]) => ({ label, hint: key || '', group: `Go to · ${g}`, icon: id, keywords: g, run: go(id) })));
  const m = store.get().miner;
  const acts = [
    m.running ? { label: 'Stop mining', icon: 'mining', group: 'Actions', keywords: 'miner', run: () => invoke('miner_stop') } : { label: 'Start mining…', icon: 'mining', group: 'Actions', keywords: 'miner', run: go('mining') },
    { label: prefs.hide ? 'Show balances' : 'Hide balances', hint: 'Ctrl+H', group: 'Actions', icon: 'eye', keywords: 'privacy mask', run: togglePrivacy },
    { label: 'Toggle sidebar', hint: 'Ctrl+B', group: 'Actions', icon: 'rail', keywords: 'collapse expand menu', run: toggleRail },
    { label: 'Refresh price', group: 'Actions', icon: 'markets', keywords: 'ticker freiexchange biconomy', run: () => ctx.ticker?.refresh() },
    { label: 'Test reward chime', group: 'Actions', icon: 'play', keywords: 'sound bell', run: () => ring({ volume: store.get().settings.display?.volume ?? 0.7 }) },
    { label: 'Back up wallet…', group: 'Actions', icon: 'wallets', keywords: 'backup save', run: go('wallets') },
    { label: 'Open boostr.live', hint: '↗', group: 'Websites', icon: 'links', keywords: 'video', run: () => openLink(LINKS.boostr.url) },
    { label: 'Open globalboo.st', hint: '↗', group: 'Websites', icon: 'links', keywords: 'website home', run: () => openLink(LINKS.website.url) },
    ...LINKS.explorers.map((e) => ({ label: `Open ${e.name}`, hint: '↗', group: 'Websites', icon: 'links', keywords: 'explorer block', run: () => openLink(e.url) })),
  ];
  return [...pages, ...acts];
}

async function onboarding() {
  if (!store.get().settings.firstRunDone) await welcome();
  // the two mining questions (once; later launches keep mining if chosen)
  if (!store.get().settings.quickSetupDone) await quickSetup(ctx);
  else resumeAutoMine(ctx);
}

async function welcome() {
  await modal(`<div class="brand-band"><img src="assets/brand/globalboost-horizontal.svg" alt="GlobalBoost"></div>
    <h2>Welcome to GlobalBoost</h2>
    <div style="font-size:14.5px;line-height:1.6">
      <p>This app is a full GlobalBoost (BSTY) wallet, with an optional CPU miner you can add from the Mining page. Three things to know:</p>
      <ol style="padding-left:20px">
        <li><b>The node syncs first.</b> The bottom bar shows progress. Balances appear when it's done.</li>
        <li><b>Back up your wallet.</b> Use <i>Wallets → Backup wallet</i> and keep the file somewhere safe. Encrypt it with a passphrase too.</li>
        <li><b>Mining is optional.</b> Next, two quick questions set it up for you, or skip them and use <i>Mining</i> later. <i>Schedule</i> can run it at set times. You'll hear a chime and see a celebration when a reward arrives.</li>
      </ol>
      <p class="muted">Shortcuts: <span class="kbd">Ctrl</span>+<span class="kbd">K</span> search, <span class="kbd">Alt</span>+<span class="kbd">1</span>…<span class="kbd">6</span> switch pages, <span class="kbd">Ctrl</span>+<span class="kbd">H</span> hides balances, <span class="kbd">Ctrl</span>+<span class="kbd">B</span> collapses the menu.</p>
    </div>
    <div class="actions"><button class="btn primary" data-x="1" autofocus>Get started</button></div>`,
  { onMount: (box, close) => box.addEventListener('click', (e) => { if (e.target.dataset?.x) close(true); }) });
  await saveSettings({ firstRunDone: true });
}

async function init() {
  const [info, settings, snap] = await Promise.all([invoke('app_info'), invoke('settings_get'), invoke('miner_snapshot')]);
  applyPrefs(settings);
  store.set({ info, settings, miner: snap.stats, log: snap.log, progress: settings.progress || null });
  buildNav();
  $('#tb-ver').textContent = `v${info.version}`;
  initWindowControls(isMock);
  $('#rail-toggle').addEventListener('click', toggleRail);
  ctx.ticker = startTicker({ store, invoke });
  ctx.progress = startProgress({ store, saveSettings, listen });
  initPalette({ icons: ICON, items: paletteItems });
  const sync = startSyncScreen({ store, toast, invoke });
  ctx.sync = sync;
  $('#sb-sync').addEventListener('click', () => sync.show());
  // Peers window: title-bar network pill, status-bar dot, and any [data-peers] element
  ctx.openPeers = () => openPeers({ invoke, store });
  document.addEventListener('click', (e) => {
    const t = e.target.closest('#tb-net, #sb-net, [data-peers]');
    if (!t) return;
    e.preventDefault();
    ctx.openPeers();
  });

  listen('miner:stats', (st) => store.set({ miner: st }));
  listen('miner:state', ({ state }) => store.set({ miner: { ...store.get().miner, state } }));
  listen('miner:log', (lines) => {
    const log = store.get().log.concat(lines);
    store.set({ log: log.length > 2000 ? log.slice(-2000) : log });
  });
  listen('miner:message', ({ text, error }) => { if (!error && !/Block solved/.test(text)) toast(text, 'share'); });
  listen('miner:share', ({ blockSolved }) => {
    const d = store.get().settings?.display || {};
    if (blockSolved) {
      const pool = store.get().settings?.miner?.preset !== 'solo';
      if (!pool) lastBlockCelebration = Date.now();
      celebrate({ kind: 'block', pool, sound: d.soundOnReward !== false, volume: d.volume ?? 0.7 });
    }
    else if (d.soundOnShare) tick({ volume: d.volume ?? 0.7 });
  });

  store.sub(renderChrome);
  renderChrome(store.get());
  window.addEventListener('hashchange', route);
  document.addEventListener('keydown', shortcuts);
  $('#privacy').addEventListener('click', togglePrivacy);
  $('#sb-miner').addEventListener('click', () => { location.hash = 'mining'; });
  $('#sb-lock').addEventListener('click', () => {
    const st = $('#sb-lock').dataset.state;
    if (st === 'locked') unlockDialog(ctx);
    else if (st === 'unlocked') lockNow(ctx);
    else if (st === 'plain') { sessionStorage.setItem('gb-encrypt', '1'); location.hash = 'wallets'; }
    else location.hash = 'wallets';
  });
  $('#sb-wallet').addEventListener('click', () => { location.hash = 'wallets'; });
  // Clickable status-bar items work from the keyboard too.
  for (const id of ['sb-sync', 'sb-wallet', 'sb-lock', 'sb-miner']) {
    const x = $('#' + id); if (!x) continue;
    x.setAttribute('role', 'button'); x.tabIndex = 0;
    x.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); x.click(); } });
  }
  route();

  if (isMock) {
    window.__gb = { store, mock, invoke, celebrate, sync: ctx.sync, quickSetup: () => quickSetup(ctx), autoMine: (o) => autoMine(ctx, o) };
    if (settings.autoStartNode) await invoke('node_start');
  }
  await pollNode();
  setInterval(() => { if (document.visibilityState === 'visible') pollNode(); }, 3000);
  watchRewards();
  setInterval(watchRewards, isMock ? 2000 : 10000);
  onboarding();
}

// UI errors go to the app log (Node → Copy diagnostics).
const report = (m) => { invoke('app_log', { msg: String(m).slice(0, 500) }).catch(() => {}); };
window.addEventListener('error', (e) => report(`${e.message} @ ${e.filename?.split('/').pop()}:${e.lineno}`));
window.addEventListener('unhandledrejection', (e) => report(`unhandled: ${e.reason?.message || e.reason}`));

init().catch((e) => {
  report(`init failed: ${e}`);
  $('#main').innerHTML = `<div class="banner show" data-kind="error"><div class="msg">Failed to start: ${esc(String(e))}</div></div>`;
});
