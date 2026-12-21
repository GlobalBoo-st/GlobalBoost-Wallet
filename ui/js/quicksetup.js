// Quick setup: two questions on first run ("Mine BSTY automatically?" and "How
// many CPU threads?"), then the app downloads the miner, creates a receiving
// address in this wallet and starts mining on its own. With "mine automatically"
// on, later launches start the miner the same way (unless a schedule is in charge).
import { $, esc, toast, modal } from './util.js';
import { rpc } from './backend.js';

const REWARD_LABEL = 'Mining rewards';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cpuHint = (t, cores) => {
  const pct = Math.round((t / cores) * 100);
  if (t >= cores) return `Uses every thread (${pct}% CPU). The PC may feel slow and run warm.`;
  return `${t} of ${cores} threads ≈ ${pct}% CPU · leaves ${cores - t} free for everything else.`;
};

/** Question 1. Resolves true (mine), false (not now) or null (closed). */
function askMine() {
  return modal(`<div class="qs-step">Quick setup · 1 of 2</div>
    <h2>Mine BSTY automatically?</h2>
    <p>Your computer can earn GlobalBoost (BSTY) by mining with spare CPU power. If you say yes, the app does the setup for you:</p>
    <ul class="qs-list">
      <li>downloads the official miner (cpuminer-opt),</li>
      <li>creates a receiving address in this wallet for your rewards,</li>
      <li>joins the zpool mining pool and starts mining, now and whenever the app opens.</li>
    </ul>
    <p class="muted">Rewards are paid by the pool to your new address. You can change the pool, pause, schedule or turn mining off at any time on the Mining page.</p>
    <div class="actions"><button class="btn" data-x="0">Not now</button><button class="btn primary" data-x="1" autofocus>Yes, mine BSTY</button></div>`,
  { onMount: (box, close) => box.addEventListener('click', (e) => { const x = e.target.closest('[data-x]')?.dataset.x; if (x) close(x === '1'); }) });
}

/** Question 2. Resolves a thread count, 'back', or null (closed). */
function askThreads(cores, initial) {
  return modal(`<div class="qs-step">Quick setup · 2 of 2</div>
    <h2>How many CPU threads should mining use?</h2>
    <p>More threads mine faster but leave less power for other things. Your computer has <b>${cores}</b> threads.</p>
    <div class="qs-threads">
      <input type="range" id="qs-thr" min="1" max="${cores}" step="1" value="${initial}" aria-label="Mining threads">
      <b class="mono" id="qs-thr-val">${initial} of ${cores}</b>
    </div>
    <div class="qs-presets">
      <button class="btn ghost small" data-t="${Math.max(1, Math.round(cores / 4))}">Light</button>
      <button class="btn ghost small" data-t="${Math.max(1, Math.round(cores / 2))}">Balanced</button>
      <button class="btn ghost small" data-t="${Math.max(1, cores - 1)}">Most (leave 1 free)</button>
    </div>
    <div class="qs-hint" id="qs-hint"></div>
    <div class="actions"><button class="btn" data-x="back">Back</button><button class="btn primary" data-x="go" autofocus>Start mining</button></div>`,
  { onMount: (box, close) => {
    const r = $('#qs-thr', box);
    const draw = () => {
      const t = +r.value;
      $('#qs-thr-val', box).textContent = `${t} of ${cores}`;
      $('#qs-hint', box).textContent = cpuHint(t, cores);
      $('#qs-hint', box).classList.toggle('warn', t >= cores);
      r.setAttribute('aria-valuetext', `${t} threads, about ${Math.round((t / cores) * 100)}% CPU`);
    };
    r.addEventListener('input', draw);
    box.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', () => { r.value = b.dataset.t; draw(); }));
    box.addEventListener('click', (e) => { const x = e.target.closest('[data-x]')?.dataset.x; if (x === 'back') close('back'); else if (x === 'go') close(+r.value); });
    draw();
  } });
}

// ── the automatic part ─────────────────────────────────────
const STEPS = [
  ['miner', 'Download the miner'],
  ['wallet', 'Wait for your wallet'],
  ['address', 'Create a receiving address'],
  ['start', 'Start mining'],
];

let running = null; // one run at a time

/**
 * Download the miner, make sure there's a payout address, start mining.
 * `ui` shows a progress dialog; without it, progress goes to toasts.
 */
export function autoMine(ctx, { ui = true } = {}) {
  if (running) return running;
  running = run(ctx, ui).finally(() => { running = null; });
  return running;
}

async function run(ctx, ui) {
  const { store, invoke, saveSettings } = ctx;
  const state = Object.fromEntries(STEPS.map(([k]) => [k, { s: 'todo', note: '' }]));
  let box = null, closeFn = null;
  const draw = () => {
    if (!box) return;
    $('#qs-steps', box).innerHTML = STEPS.map(([k, label]) => {
      const { s, note } = state[k];
      const icon = { todo: '○', busy: '<span class="qs-spin" aria-hidden="true"></span>', done: '✓', fail: '!' }[s];
      return `<li class="qs-s ${s}"><span class="qs-ico">${icon}</span><span><b>${esc(label)}</b>${note ? `<small>${note}</small>` : ''}</span></li>`;
    }).join('');
  };
  const set = (k, s, note = '') => { state[k] = { s, note }; draw(); };
  if (ui) {
    modal(`<div class="qs-step">Setting up mining</div>
      <h2>Getting everything ready…</h2>
      <ol class="qs-steps" id="qs-steps" aria-live="polite"></ol>
      <p class="muted" id="qs-foot">You can close this window; setup carries on in the background.</p>
      <div class="actions"><button class="btn" data-x="1" id="qs-close">Close</button></div>`,
    { onMount: (b, close) => { box = b; closeFn = close; draw(); b.addEventListener('click', (e) => { if (e.target.closest('[data-x]')) close(); }); } })
      .then(() => { box = null; });
  }
  const finish = (ok, msg, link) => {
    if (box) {
      $('#qs-foot', box).innerHTML = msg + (link ? ` <a href="#mining" id="qs-go">Open Mining</a>` : '');
      $('#qs-go', box)?.addEventListener('click', () => closeFn?.());
      $('h2', box).textContent = ok ? 'You\u2019re mining BSTY' : 'Mining needs your attention';
      $('#qs-close', box).textContent = ok ? 'Done' : 'Close';
    } else toast(ok ? 'Mining started' : msg.replace(/<[^>]+>/g, ''), ok ? 'ok' : 'error');
    return ok;
  };

  try {
    // 1. miner
    set('miner', 'busy');
    let pack = await invoke('minerpack_status');
    const custom = /[\\/]/.test(store.get().settings.miner?.binary || '');
    if (!pack.installed && !custom) {
      if (pack.supported === false) {
        set('miner', 'fail', 'The official miner is a Windows build. Install cpuminer-opt yourself and choose it on the Mining page.');
        return finish(false, 'Install cpuminer-opt, then choose it under <b>Miner build → Browse…</b>.', true);
      }
      let off = null;
      try {
        off = await ctx.listen?.('minerpack:progress', ({ stage, done, total }) => {
          set('miner', 'busy', stage === 'install' ? 'Checking the fingerprint and installing…' : `Downloading ${(done / 1e6).toFixed(1)}${total ? ` of ${(total / 1e6).toFixed(1)}` : ''} MB…`);
        });
        pack = await invoke('minerpack_download');
        store.set({ info: await invoke('app_info') });
      } catch (e) {
        const msg = String(e);
        const av = msg.startsWith('QUARANTINED:');
        set('miner', 'fail', esc(av ? msg.slice(12) : msg));
        return finish(false, av ? 'Your antivirus removed the miner. This is a false positive; the Mining page explains how to allow it.' : 'The miner couldn\u2019t be downloaded. Try again from the Mining page.', true);
      } finally { off?.(); }
    }
    set('miner', 'done', pack.version || (custom ? 'Your own build' : ''));

    // 2. wallet (the node may still be starting; the app opens or creates BSTY_Wallet)
    set('wallet', 'busy', 'Waiting for the node to start…');
    const t0 = Date.now();
    for (;;) {
      const n = store.get().node;
      if (n?.online && (n.loadedWallets || []).length) break;
      if (Date.now() - t0 > 30 * 60 * 1000) { set('wallet', 'fail', 'The node didn\u2019t start.'); return finish(false, 'Start the node on the Node page, then open Mining.', true); }
      set('wallet', 'busy', n?.online ? 'Opening your wallet…' : 'Waiting for the node to start…');
      await sleep(1500);
    }
    const walletName = store.get().node.wallet || store.get().node.loadedWallets[0];
    set('wallet', 'done', esc(walletName || 'default wallet'));

    // 3. receiving address (reuse the one from an earlier setup)
    set('address', 'busy');
    let s = store.get().settings;
    let address = (s.miner?.payoutAddress || '').trim();
    if (address) {
      try { const v = await rpc('validateaddress', [address]); if (!v?.isvalid) address = ''; } catch { /* keep it */ }
    }
    if (!address) {
      // legacy addresses are accepted by every pool
      address = await rpc('getnewaddress', [REWARD_LABEL, 'legacy']).catch(() => rpc('getnewaddress', [REWARD_LABEL]));
    }
    set('address', 'done', `<span class="mono">${esc(address)}</span>`);

    // 4. start
    set('start', 'busy');
    s = store.get().settings;
    const cores = Math.max(1, store.get().info?.cores || 4);
    const form = { ...s.miner, payoutAddress: address, threads: Math.min(cores, Math.max(1, s.miner?.threads || cores - 1)) };
    if (!form.preset || (form.preset === 'solo')) Object.assign(form, { preset: 'zpool' });
    await saveSettings({ miner: form });
    if (store.get().miner?.running) {
      set('start', 'done', 'The miner was already running.');
    } else {
      try { await invoke('miner_start', { form }); } catch (e) { set('start', 'fail', esc(String(e))); return finish(false, 'Mining couldn\u2019t start. Check the Mining page.', true); }
      set('start', 'done', `${form.threads} thread${form.threads === 1 ? '' : 's'} · zpool`);
    }
    return finish(true, 'Your miner is working. Watch it live on the Mining page; rewards from the pool arrive at your new address.', true);
  } catch (e) {
    const k = STEPS.map(([x]) => x).find((x) => state[x].s === 'busy');
    if (k) set(k, 'fail', esc(String(e)));
    return finish(false, 'Something went wrong. You can finish the setup on the Mining page.', true);
  }
}

/** First-run questions; returns once answered (the mining setup continues on its own). */
export async function quickSetup(ctx) {
  const { store, saveSettings } = ctx;
  const cores = Math.max(1, store.get().info?.cores || 4);
  let threads = Math.max(1, store.get().settings.miner?.threads || cores - 1);
  for (;;) {
    const yes = await askMine();
    if (!yes) { await saveSettings({ quickSetupDone: true, autoMine: false }); return; }
    const t = await askThreads(cores, Math.min(cores, threads));
    if (t === 'back') continue;
    if (t == null) return; // closed: ask again next time
    threads = t;
    break;
  }
  const s = store.get().settings;
  await saveSettings({ quickSetupDone: true, autoMine: true, miner: { ...s.miner, threads } });
  autoMine(ctx, { ui: true });
}

/** At launch: keep mining automatically if the user chose it. */
export function resumeAutoMine(ctx) {
  const s = ctx.store.get().settings;
  if (!s.autoMine || !s.quickSetupDone) return;
  if (s.schedule?.enabled) return; // the schedule decides when to mine
  if (ctx.store.get().miner?.running) return;
  autoMine(ctx, { ui: false });
}
