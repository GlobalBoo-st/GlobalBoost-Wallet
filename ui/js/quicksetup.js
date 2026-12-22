// Quick setup: two questions on first run ("Mine BSTY automatically?" and "How
// many CPU threads?"), then the app downloads the miner, creates a receiving
// address in this wallet and starts mining on its own. With "mine automatically"
// on, later launches start the miner the same way (unless a schedule is in charge).
import { $, esc, toast, modal } from './util.js';
import { rpc } from './backend.js';
import { unlockDialog, needsUnlock, refreshLock } from './unlock.js';
import { waitArt, startWait, setWaitLabel } from './gwait.js';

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

// ── existing wallets ───────────────────────────────────────
const fmtBal = (b) => (b == null ? '' : `${Number(b).toLocaleString(undefined, { maximumFractionDigits: 8 })} BSTY`);
const fmtDay = (t) => (t ? new Date(t * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '');
const wName = (n) => (n ? n : 'default wallet (wallet.dat)');

/** A wallet name not taken yet: BSTY_Wallet, BSTY_Wallet_2, … */
const freeName = (base, taken) => { let n = base, i = 2; while (taken.some((t) => t.toLowerCase() === n.toLowerCase())) n = `${base}_${i++}`; return n; };

/**
 * "We found these wallets: which one should get the mining rewards?"
 * Resolves { kind: 'use', name } | { kind: 'orphan' } | { kind: 'new' } | null (closed).
 */
function askWallet(scan, error = '') {
  const usable = scan.wallets.filter((w) => w.privateKeys !== false);
  const pick = (usable.find((w) => w.active && w.open) || usable.find((w) => w.open) || usable.slice().sort((a, b) => (b.modified || 0) - (a.modified || 0))[0])?.name;
  const opt = (value, checked, title, lines, disabled = false) => `<label class="qs-w${disabled ? ' off' : ''}"><input type="radio" name="qs-w" value="${esc(value)}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}><span><b>${title}</b>${lines.filter(Boolean).map((l) => `<small>${l}</small>`).join('')}</span></label>`;
  const rows = scan.wallets.map((w) => {
    const lock = w.encrypted == null ? (w.open ? '' : 'not open yet: the app opens it for you') : w.encrypted ? (w.locked ? '🔒 encrypted, locked: you may be asked for its passphrase' : '🔓 encrypted, unlocked') : 'not encrypted';
    const facts = [w.balance != null ? fmtBal(w.balance) : '', w.txcount != null ? `${w.txcount} transactions` : '', w.modified ? `last used ${fmtDay(w.modified)}` : ''].filter(Boolean).join(' · ');
    return opt(`w:${w.name}`, w.name === pick, esc(wName(w.name)), [facts, lock, w.privateKeys === false ? 'watch-only: it can\u2019t make addresses' : ''], w.privateKeys === false);
  });
  if (scan.orphan) rows.push(opt('orphan', pick == null, 'Older wallet from GlobalBoost-Qt', [`<span class="mono">${esc(scan.orphan.path)}</span>`, scan.orphan.modified ? `last changed ${fmtDay(scan.orphan.modified)}` : '', 'A copy is opened as a named wallet; the original file stays where it is.']));
  rows.push(opt('new', pick == null && !scan.orphan, 'Create a new wallet for mining', ['A fresh wallet just for mining rewards. You can encrypt it later on the Wallets page.']));
  return modal(`<div class="qs-step">Your wallet</div>
    <h2>${scan.wallets.length + (scan.orphan ? 1 : 0) > 1 ? 'We found existing wallets' : 'We found an existing wallet'}</h2>
    <p>Which wallet should receive your mining rewards? The app creates a receiving address in it.</p>
    <div class="qs-wallets" role="radiogroup" aria-label="Wallet for mining rewards">${rows.join('')}</div>
    <div class="err" id="qs-werr" role="alert">${esc(error)}</div>
    <div class="actions"><button class="btn" data-x="0">Cancel</button><button class="btn primary" data-x="1" autofocus>Use this wallet</button></div>`,
  { onMount: (box, close) => box.addEventListener('click', (e) => {
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (x === '0') close(null);
    if (x !== '1') return;
    const v = box.querySelector('input[name="qs-w"]:checked')?.value;
    if (!v) { $('#qs-werr', box).textContent = 'Pick a wallet.'; return; }
    close(v === 'new' ? { kind: 'new' } : v === 'orphan' ? { kind: 'orphan' } : { kind: 'use', name: v.slice(2) });
  }) });
}

/** A new receiving address; asks for the passphrase when the wallet needs unlocking. */
async function newAddress(ctx, wallet, ui) {
  const get = () => rpc('getnewaddress', [REWARD_LABEL, 'legacy'], wallet).catch((e) => { if (needsUnlock(e)) throw e; return rpc('getnewaddress', [REWARD_LABEL], wallet); });
  try { return await get(); } catch (e) {
    if (!needsUnlock(e)) throw e;
    if (!ui) throw new Error('The wallet is locked. Unlock it (click the lock in the status bar) and start mining from the Mining page.');
  }
  // Locked, and it needs the passphrase to make a new address: unlock just for this.
  let existing = [];
  try { existing = (await rpc('listreceivedbyaddress', [0, true], wallet)).map((r) => ({ address: r.address, label: r.label || '' })); } catch { /* fine */ }
  // pools take legacy addresses everywhere; offer those when the wallet has any
  const legacy = existing.filter((a) => !/^[a-z]{1,8}1[02-9ac-hj-np-z]{8,}$/.test(a.address));
  if (legacy.length) existing = legacy;
  const once = (pp) => ctx.invoke('wallet_with_unlock', { method: 'getnewaddress', params: [REWARD_LABEL, 'legacy'], passphrase: pp })
    .catch((e) => (/legacy|address type/i.test(String(e)) ? ctx.invoke('wallet_with_unlock', { method: 'getnewaddress', params: [REWARD_LABEL], passphrase: pp }) : Promise.reject(e)));
  const r = await unlockDialog(ctx, {
    wallet,
    title: `Unlock “${wName(wallet)}”`,
    why: `<b>${esc(wName(wallet))}</b> is encrypted, so the app needs its passphrase to create a receiving address for your mining rewards.`,
    once,
    extra: existing.length ? `<details class="qs-exist"><summary>Or use an address this wallet already has (no passphrase needed)</summary>
      <select id="qs-exist-sel" aria-label="Existing address">${existing.slice(0, 200).map((a) => `<option value="${esc(a.address)}">${esc(a.address)}${a.label ? ` · ${esc(a.label)}` : ''}</option>`).join('')}</select>
      <button class="btn small" type="button" id="qs-exist-go">Use this address</button></details>` : '',
    onMount: (box, close) => $('#qs-exist-go', box)?.addEventListener('click', () => close($('#qs-exist-sel', box).value)),
  });
  await refreshLock(ctx);
  if (!r) throw new Error('The wallet stayed locked, so no address was made. Unlock it from the status bar and start mining from the Mining page.');
  return r;
}

// ── the automatic part ─────────────────────────────────────
const STEPS = [
  ['miner', 'Download the miner'],
  ['wallet', 'Choose your wallet'],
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
  const set = (k, s, note = '') => {
    state[k] = { s, note }; draw();
    const w = box && $('#qs-wait', box);
    if (w) {
      const busy = STEPS.find(([x]) => state[x].s === 'busy');
      w.hidden = !busy;
      if (busy) setWaitLabel(w, `${busy[1]}… please wait`);
    }
  };
  if (ui) {
    modal(`<div class="qs-step">Setting up mining</div>
      <h2>Getting everything ready…</h2>
      <ol class="qs-steps" id="qs-steps" aria-live="polite"></ol>
      <div id="qs-wait">${waitArt('Please wait…', { small: true })}</div>
      <p class="muted" id="qs-foot">You can close this window; setup carries on in the background.</p>
      <div class="actions"><button class="btn" data-x="1" id="qs-close">Close</button></div>`,
    { onMount: (b, close) => { box = b; closeFn = close; draw(); startWait(b); b.addEventListener('click', (e) => { if (e.target.closest('[data-x]')) close(); }); } })
      .then(() => { box = null; });
  }
  const finish = (ok, msg, link) => {
    if (box) {
      $('#qs-wait', box).hidden = true;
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

    // 2. wallet: wait for the node, then offer the wallets that are already there
    set('wallet', 'busy', 'Waiting for the node to start…');
    const t0 = Date.now();
    for (;;) {
      const n = store.get().node;
      const opening = /^(Loading|Creating) wallet/.test(n?.walletNote || '');
      if (n?.online && !opening) break;
      if (Date.now() - t0 > 30 * 60 * 1000) { set('wallet', 'fail', 'The node didn\u2019t start.'); return finish(false, 'Start the node on the Node page, then open Mining.', true); }
      set('wallet', 'busy', !n?.online ? 'Waiting for the node to start…' : esc(n.walletNote));
      await sleep(1500);
    }
    let walletName = null, chosen = false;
    if (ui) {
      let scan = null, err = '';
      for (let tries = 0; ; tries++) {
        try { scan = await invoke('wallet_scan'); } catch (e) { scan = null; err = String(e); }
        const created = store.get().node?.walletCreated;
        const others = (scan?.wallets || []).filter((w) => w.name !== created);
        // Nothing to choose between: a brand-new install, or only the wallet made just now.
        if (scan && !others.length && !scan.orphan) {
          if (scan.wallets.length) { walletName = scan.wallets[0].name; break; }
          if (tries < 40) { set('wallet', 'busy', 'Creating your wallet…'); await sleep(1500); continue; }
        }
        if (!scan) { if (tries < 20) { await sleep(1500); continue; } set('wallet', 'fail', esc(err)); return finish(false, 'The wallets couldn\u2019t be listed. Open the Wallets page.', true); }
        set('wallet', 'busy', 'Waiting for your choice…');
        const c = await askWallet(scan, err);
        if (!c) { set('wallet', 'fail', 'Setup cancelled.'); return finish(false, 'No wallet chosen. Pick one on the Wallets page, then start mining from the Mining page.', true); }
        const taken = scan.wallets.map((w) => w.name);
        try {
          if (c.kind === 'use') {
            const w = scan.wallets.find((x) => x.name === c.name);
            if (!w.open) { set('wallet', 'busy', `Opening ${esc(wName(c.name))}… (an older wallet can take a few minutes)`); await rpc('loadwallet', [c.name, true]).catch((e) => { if (!/already loaded/i.test(String(e))) throw e; }); }
            walletName = c.name;
          } else if (c.kind === 'orphan') {
            set('wallet', 'busy', 'Copying the older wallet and opening it…');
            walletName = await invoke('wallet_import_orphan', { name: freeName('BSTY_Wallet_Qt', taken) });
          } else {
            set('wallet', 'busy', 'Creating a new wallet…');
            walletName = freeName(store.get().settings.walletOpts?.defaultName || 'BSTY_Wallet', taken);
            await rpc('createwallet', [walletName, false, false, '', false, true, true]);
          }
          await saveSettings({ wallet: walletName });
          chosen = true;
          break;
        } catch (e) {
          // e.g. GlobalBoost-Qt still has the wallet open: say so and ask again
          err = /in use|lock|another/i.test(String(e)) ? `${e} Close GlobalBoost-Qt (or any other program using this wallet) and try again.` : String(e);
        }
      }
    } else {
      // later launches: no questions, use the wallet that is open
      for (;;) {
        const n = store.get().node;
        if (n?.online && (n.loadedWallets || []).length) break;
        if (Date.now() - t0 > 30 * 60 * 1000) { set('wallet', 'fail', 'No wallet opened.'); return finish(false, 'Open a wallet on the Wallets page.', true); }
        await sleep(1500);
      }
      walletName = store.get().node.wallet ?? store.get().node.loadedWallets[0];
    }
    await refreshLock(ctx);
    set('wallet', 'done', esc(wName(walletName)));

    // 3. receiving address: the one from an earlier setup (if it belongs to this wallet),
    //    one already labelled "Mining rewards", or a new one
    set('address', 'busy');
    let s = store.get().settings;
    let address = (s.miner?.payoutAddress || '').trim();
    if (address) {
      try {
        const v = await rpc('validateaddress', [address]);
        if (!v?.isvalid) address = '';
        else if (chosen) { const i = await rpc('getaddressinfo', [address], walletName).catch(() => null); if (!i?.ismine) address = ''; }
      } catch { /* keep it */ }
    }
    if (!address) {
      try {
        const byLabel = await rpc('getaddressesbylabel', [REWARD_LABEL], walletName);
        address = Object.keys(byLabel || {}).find((a) => byLabel[a]?.purpose !== 'send') || '';
      } catch { /* no such label yet */ }
    }
    if (!address) {
      set('address', 'busy', 'Creating a new address…');
      address = await newAddress(ctx, walletName, ui);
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
    // Rewards will land in this wallet: if it isn't encrypted, offer to protect it now.
    let protect = '';
    if (ui) {
      try {
        const wi = await invoke('rpc', { method: 'getwalletinfo' });
        if (wi.unlocked_until === undefined) protect = ' <div class="qs-protect"><b>Protect your coins.</b> This wallet isn\u2019t encrypted yet: anyone using this computer could spend from it. <button class="btn small primary" type="button" id="qs-enc">Set a passphrase</button> <button class="btn small" type="button" id="qs-bak">Save a backup</button></div>';
      } catch { /* skip */ }
    }
    const ok = finish(true, 'Your miner is working. Watch it live on the Mining page; rewards from the pool arrive at your new address.' + protect, true);
    if (protect && box) {
      $('#qs-enc', box)?.addEventListener('click', () => { sessionStorage.setItem('gb-encrypt', '1'); closeFn?.(); location.hash = 'wallets'; });
      $('#qs-bak', box)?.addEventListener('click', async () => { try { const f = await invoke('wallet_backup'); if (f) toast(`Backup saved: ${f}`, 'ok'); } catch (e) { toast(String(e), 'error'); } });
    }
    return ok;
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
