// One view of "how far is the node synced", used by the status bar, the Node
// page and the sync screen. Comes from RPC when the app can talk to the node,
// otherwise from the node's debug.log (a node started by another program, or
// one whose login file is missing, can still be monitored).
import { int, human } from './util.js';

const samples = []; // [unix seconds, blocks, progress]

function track(blocks, progress) {
  const now = Date.now() / 1000;
  if (samples.length && blocks < samples[samples.length - 1][1]) samples.length = 0; // restart / reindex
  const last = samples[samples.length - 1];
  if (!last || last[1] !== blocks) samples.push([now, blocks, progress || 0]);
  while (samples.length > 80 || (samples.length > 2 && now - samples[0][0] > 900)) samples.shift();
  if (samples.length < 2) return {};
  const [t0, b0, p0] = samples[0];
  const dt = now - t0;
  if (dt < 4) return {};
  return { bps: (blocks - b0) / dt, pps: ((progress || 0) - p0) / dt };
}

/**
 * @returns {null | {source:'rpc'|'log', active:boolean, starting:boolean, pct:number|null,
 *   blocks:number|null, headers:number|null, tipTime:number|null, stage:string, peers:number|null,
 *   bps?:number, eta?:number}}
 */
export function syncInfo(n) {
  // Unpacking the bundled snapshot before the node's first start
  const bs = n?.blockchain?.bootstrap;
  if (bs) return { source: 'bootstrap', active: true, starting: true, pct: bs.percent ?? null, blocks: null, headers: null, tipTime: null, peers: null, stage: `${bs.stage === 'verify' ? 'Checking' : 'Unpacking'} the blockchain snapshot (up to block ${Number(bs.height).toLocaleString()}). After this the node only syncs newer blocks.` };
  if (!n) return { source: 'rpc', active: true, starting: true, pct: null, blocks: null, headers: null, tipTime: null, peers: null, stage: 'Looking for your GlobalBoost node…' };
  if (n.online && n.blockchain) {
    const bc = n.blockchain;
    const pct = Math.max(0, Math.min(100, (bc.verificationprogress || 0) * 100));
    const active = !!bc.initialblockdownload || (bc.headers || 0) - (bc.blocks || 0) > 2 || (bc.verificationprogress ?? 1) < 0.9999;
    const peers = n.network?.connections ?? null;
    const r = active ? track(bc.blocks, bc.verificationprogress) : {};
    const noHeaders = !(bc.headers > bc.blocks) && bc.initialblockdownload;
    return {
      source: 'rpc', active, starting: false, pct, blocks: bc.blocks, headers: bc.headers || null, tipTime: bc.time || null, peers,
      stage: !active ? 'Synced' : peers === 0 ? 'Looking for other GlobalBoost nodes to download from…'
        : noHeaders ? 'Downloading block headers from peers…' : pct > 99.9 ? 'Catching up the last few blocks…'
        : 'Downloading and checking blocks. Each one is verified on your computer.',
      ...eta(r, bc.blocks, bc.headers, bc.verificationprogress),
    };
  }
  const lg = n.log;
  const running = !!(n.runningElsewhere || n.managed || n.starting || n.process);
  if (running && lg && !lg.stopped) {
    const pct = lg.progress != null ? Math.max(0, Math.min(100, lg.progress * 100)) : null;
    const behind = lg.headers && lg.height ? lg.headers - lg.height > 2 : false;
    const active = !!n.starting || !lg.loaded || (pct != null && pct < 99.99) || behind;
    const r = lg.height != null ? track(lg.height, lg.progress) : {};
    const msg = n.starting || (!lg.loaded && lg.message) || null;
    return {
      source: 'log', active, starting: !!msg, pct, blocks: lg.height ?? null, headers: lg.headers ?? null, tipTime: lg.tipTime ?? null, peers: null,
      stage: msg ? `${msg.replace(/…$/, '')}…` : active ? 'Downloading and checking blocks (read from the node\'s log).' : 'Synced (read from the node\'s log).',
      ...eta(r, lg.height, lg.headers, lg.progress),
    };
  }
  if (n.starting || (n.managed && !n.runningElsewhere)) {
    return { source: 'rpc', active: true, starting: true, pct: null, blocks: null, headers: null, tipTime: null, peers: null, stage: n.starting || 'Launching globalboostd…' };
  }
  return null;
}

function eta(r, blocks, headers, progress) {
  const out = {};
  if (r.bps > 0) out.bps = r.bps;
  if (r.pps > 0 && progress != null) out.eta = (1 - progress) / r.pps;
  else if (r.bps > 0 && headers > blocks) out.eta = (headers - blocks) / r.bps;
  return out;
}

export const fmtPct = (p) => (p == null ? '—' : p >= 100 ? '100%' : `${(Math.floor(p * 100) / 100).toFixed(p > 99 ? 2 : 1)}%`);
export const fmtBlocks = (i) => (i.blocks == null ? '—' : i.headers && i.headers > i.blocks ? `${int(i.blocks)} of ${int(i.headers)} · ${int(i.headers - i.blocks)} to go` : int(i.blocks));
export function fmtTip(i) {
  if (!i.tipTime) return '—';
  const ago = Date.now() / 1000 - i.tipTime;
  return `${new Date(i.tipTime * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}${ago > 3600 ? ` · ${human(ago)} behind` : ''}`;
}
export const fmtSpeed = (i) => (i.bps > 0 ? `${i.bps >= 10 ? int(Math.round(i.bps)) : i.bps.toFixed(1)} blocks/s` : 'measuring…');
export const fmtEta = (i) => (i.eta > 0 ? `about ${human(i.eta)}` : 'estimating…');

/**
 * What the node is doing, in words for people. One source for every screen.
 * tone: ok | busy | warn | err
 */
export function nodePhase(n) {
  const secs = n?.phaseSecs ?? 0;
  const p = !n ? 'checking' : n.phase || (n.online ? 'ready' : n.starting ? 'starting' : n.runningElsewhere ? 'no_access' : 'stopped');
  const since = secs >= 20 ? ` · ${human(secs)}` : '';
  const M = {
    bootstrap: { tone: 'busy', label: 'Unpacking', title: 'Preparing the blockchain', detail: n?.detail || 'Unpacking the bundled blockchain snapshot…' },
    checking: { tone: 'busy', label: 'Checking…', title: 'Looking for your GlobalBoost node', detail: 'Checking whether globalboostd is already running…' },
    launching: { tone: 'busy', label: 'Starting', title: 'Starting the GlobalBoost node', detail: n?.detail || 'Launching globalboostd…' },
    starting: { tone: 'busy', label: 'Starting', title: 'The node is starting up', detail: n?.detail || 'Starting up…' },
    syncing: { tone: 'busy', label: 'Syncing', title: 'Syncing the blockchain', detail: n?.detail || 'Downloading and checking blocks' },
    ready: { tone: 'ok', label: 'Ready', title: 'Node ready', detail: n?.detail || 'Synced and connected' },
    stopping: { tone: 'busy', label: 'Stopping', title: 'Stopping the node', detail: n?.detail || 'Shutting down: saving the database…' },
    no_access: { tone: 'warn', label: 'No access', title: "The node is running, but the app can't sign in", detail: 'Its login file (.cookie) is missing or out of date. Restart the node from the Node page to fix it.' },
    stopped: { tone: 'err', label: 'Stopped', title: 'The node is not running', detail: n?.detail || "globalboostd isn't running." },
    missing: { tone: 'err', label: 'Not found', title: "globalboostd wasn't found", detail: n?.detail || 'Set its location in Settings → Main.' },
  };
  // Synced but cut off from the network is not "Ready": say so.
  if (p === 'ready' && n?.network) {
    if (n.network.networkactive === false) return { phase: p, since, secs, offline: true, tone: 'warn', label: 'Network off', title: 'Synced, but networking is off', detail: 'The node is not talking to other nodes, so new blocks and payments won\u2019t arrive. Turn networking back on in Debug window → Peers.' };
    if (n.network.connections === 0) return { phase: p, since, secs, offline: true, tone: 'warn', label: 'No peers', title: 'Synced, but not connected', detail: 'Looking for other GlobalBoost nodes. New blocks and payments arrive once a peer connects.' };
  }
  return { phase: p, since, secs, ...(M[p] || M.stopped) };
}
