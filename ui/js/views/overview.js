// Overview: balances, network telemetry, mining summary, recent activity.
import { $, esc, bsty, int, ago, short, unitLabel, tip, LINKS, openLink, prefs } from '../util.js';
import { formatRate } from '../stage.js';
import { usd } from '../chrome.js';
import { nodePhase } from '../syncstate.js';

export default {
  mount(root, ctx) {
    const { store, invoke, toast } = ctx;
    root.innerHTML = `
      <div class="page-head"><div><h1>Overview</h1><div class="sub" id="ov-sub">your balance and activity</div></div></div>
      <div class="banner" id="ov-banner"><div class="msg" id="ov-msg"></div></div>
      <div class="card art-hero balance-hero" style="margin-bottom:12px">
        <div class="cap">Total balance</div>
        <div><div class="total" id="ov-total">—</div><div class="fiat" id="ov-fiat" style="margin-top:8px"></div></div>
        <div class="split">
          <div>Available<b id="ov-avail">—</b></div>
          <div>Pending${tip("Incoming payments waiting for their first confirmation.")}<b id="ov-pend">—</b></div>
          <div>Immature${tip("Mined rewards that need 100 confirmations before they can be spent.")}<b id="ov-imm" style="color:var(--warning)">—</b></div>
        </div>
      </div>
      <div class="quick" style="margin-bottom:12px">
        <a class="card" href="#send"><span class="ic c-brand"><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span><div><b>Send</b><span>Pay someone</span></div></a>
        <a class="card" href="#receive"><span class="ic c-pos"><svg viewBox="0 0 24 24"><path d="M19 12H5M11 6l-6 6 6 6"/></svg></span><div><b>Receive</b><span>Show my address</span></div></a>
        <a class="card" href="#mining"><span class="ic c-share"><svg viewBox="0 0 24 24"><path d="M12 2l8.5 5v10L12 22l-8.5-5V7z"/><path d="M12 8l4 2.3v4.4L12 17l-4-2.3v-4.4z"/></svg></span><div><b>Mine BSTY</b><span>Put your CPU to work</span></div></a>
        <a class="card" href="#markets"><span class="ic c-warn"><svg viewBox="0 0 24 24"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-7"/></svg></span><div><b>Markets</b><span id="ov-px">Live BSTY price</span></div></a>
      </div>
      <div class="grid g4" style="margin-bottom:12px">
        <div class="card tile" data-accent="brand"><div class="cap">Block height</div><div class="val" id="ov-h">—</div><div class="foot" id="ov-h-f">—</div></div>
        <div class="card tile clickable-tile" data-peers title="Show peers on a map"><div class="cap">Peers</div><div class="val" id="ov-peers">—</div><div class="foot" id="ov-ver">—</div></div>
        <div class="card tile"><div class="cap">Difficulty</div><div class="val" id="ov-diff">—</div><div class="foot">yescrypt · 10 min target</div></div>
        <div class="card tile"><div class="cap">Network hashrate</div><div class="val" id="ov-nh">—</div><div class="foot">estimated</div></div>
      </div>
      <div class="grid" style="grid-template-columns:minmax(0,1fr) 320px;align-items:start">
        <div class="card" style="overflow:hidden">
          <div class="section-label" style="padding:14px 16px 0">Recent activity<span class="grow"></span><a class="hint" href="#transactions" style="color:var(--brand)">All transactions →</a></div>
          <table class="data"><tbody id="ov-tx"><tr><td class="empty">Loading…</td></tr></tbody></table>
        </div>
        <div class="card mini-stage" id="ov-mine" role="link" tabindex="0">
          <div style="flex:1;min-width:0">
            <div class="section-label" style="margin-bottom:8px">Miner</div>
            <div class="big" id="ov-m-rate">Idle</div>
            <div class="muted mono" style="font-size:11px;margin-top:4px" id="ov-m-f">Open Mining to start</div>
            <div class="ov-mc" id="ov-mc">
              <button class="btn small primary" id="ov-m-go">▶ Start</button>
              <span class="ov-thr" role="group" aria-label="CPU threads"><button class="btn small ghost" id="ov-t-minus" aria-label="One thread less">−</button><b id="ov-t-n">–</b><span class="muted small">threads</span><button class="btn small ghost" id="ov-t-plus" aria-label="One thread more">+</button></span>
            </div>
          </div>
          <span class="pill" id="ov-m-pill" data-state="idle">IDLE</span>
        </div>
      </div>
      <section class="card pad ov-sec" id="ov-sec" aria-labelledby="ov-sec-h" style="margin-top:12px">
        <div class="section-label" id="ov-sec-h" style="margin-bottom:8px">Security checklist</div>
        <ul class="ov-check" id="ov-check"><li class="muted">Checking…</li></ul>
      </section>
      <div class="grid g2" style="margin-top:12px">
        <div class="card link-card" data-url="${LINKS.boostr.url}"><b>boostr.live ↗</b><span>Private video meetings on the GlobalBoost network</span></div>
        <div class="card link-card" data-url="${LINKS.explorers[0].url}"><b>Block explorer ↗</b><span>Browse blocks, transactions and addresses</span></div>
      </div>`;
    const el = (id) => $('#' + id, root);
    el('ov-mine').addEventListener('click', (e) => { if (e.target.closest('.ov-mc')) return; location.hash = 'mining'; });
    // ── quick miner controls: start/stop and threads without leaving Overview ──
    const cores = store.get().info?.cores || 1;
    const curThreads = () => { const m = store.get().miner; return m.running && m.threadsTotal ? m.threadsTotal : (store.get().settings.miner?.threads || Math.max(1, cores - 1)); };
    let thrBusy = false;
    const setThreads = async (d) => {
      if (thrBusy) return;
      const n = Math.min(cores, Math.max(1, curThreads() + d));
      thrBusy = true; el('ov-t-n').textContent = n;
      try {
        await invoke('miner_set_threads', { threads: n });
        const st = store.get().settings; store.set({ settings: { ...st, miner: { ...st.miner, threads: n } } });
      } catch (e) { toast(String(e), 'error'); } finally { thrBusy = false; render(store.get()); }
    };
    el('ov-t-minus').addEventListener('click', () => setThreads(-1));
    el('ov-t-plus').addEventListener('click', () => setThreads(1));
    el('ov-m-go').addEventListener('click', async () => {
      const m = store.get().miner, b = el('ov-m-go');
      b.disabled = true;
      try {
        if (m.running || m.state === 'paused') { await invoke('miner_stop'); toast('Mining stopped', 'ok'); }
        else {
          const f = store.get().settings.miner;
          await invoke('miner_start', { form: { ...f, threads: f.threads || Math.max(1, cores - 1) } });
          toast('Mining started', 'ok');
        }
      } catch (e) { toast(`${String(e).replace(/^Error:\s*/, '')} Open the Mining page to finish setting it up.`, 'error'); }
      finally { b.disabled = false; }
    });

    // ── security checklist: encrypted? backed up? ──
    const DAY_S = 86400;
    const drawSecurity = async () => {
      const box = el('ov-check'); if (!box) return;
      let wi = null;
      try { wi = await invoke('rpc', { method: 'getwalletinfo' }); } catch { /* no wallet */ }
      if (!el('ov-check')) return;
      if (!wi) { box.innerHTML = '<li class="muted">Open a wallet to see its checklist.</li>'; return; }
      const st = store.get().settings, name = st.wallet || '';
      const at = st.walletOpts?.backups?.[name];
      const age = at ? Math.floor(Date.now() / 1000 - at) : null;
      const enc = wi.unlocked_until !== undefined;
      const recent = age != null && age < 30 * DAY_S;
      const item = (ok, title, sub, btn) => `<li class="${ok ? 'ok' : 'todo'}"><span class="ck" aria-hidden="true">${ok ? '✓' : '!'}</span><div><b>${title}</b><span class="muted small">${sub}</span></div>${btn || ''}</li>`;
      box.innerHTML = [
        item(enc, enc ? 'Wallet encrypted' : 'Wallet not encrypted', enc ? 'A passphrase is needed to spend.' : 'Anyone using this computer could spend your coins.', enc ? '' : '<button class="btn small primary" data-sec="encrypt">Set a passphrase</button>'),
        item(recent, at ? `Last backup ${age < DAY_S ? 'today' : `${Math.floor(age / DAY_S)} day${Math.floor(age / DAY_S) === 1 ? '' : 's'} ago`}` : 'No backup made from this app', recent ? 'Keep the file somewhere safe, away from this computer.' : at ? 'Back up again: newer addresses may not be in the old file.' : 'Without a backup, a broken disk means lost coins.', `<button class="btn small${recent ? ' ghost' : ' primary'}" data-sec="backup">${recent ? 'Back up again' : 'Back up now'}</button>`),
      ].join('');
      el('ov-sec').dataset.state = enc && recent ? 'ok' : 'todo';
    };
    el('ov-check').addEventListener('click', async (e) => {
      const a = e.target.closest('[data-sec]')?.dataset.sec;
      if (a === 'encrypt') { sessionStorage.setItem('gb-encrypt', '1'); location.hash = 'wallets'; }
      if (a === 'backup') {
        try { const f = await invoke('wallet_backup'); if (f) { toast(`Backup saved: ${f}`, 'ok'); store.set({ settings: await invoke('settings_get') }); drawSecurity(); } } catch (err) { toast(String(err), 'error'); }
      }
    });
    drawSecurity();
    root.querySelectorAll('[data-url]').forEach((c) => c.addEventListener('click', () => openLink(c.dataset.url)));
    el('ov-mine').addEventListener('keydown', (e) => { if (e.key === 'Enter') location.hash = 'mining'; });

    let alive = true, total = null, seq = 0;
    const activeWallet = () => store.get().settings?.wallet ?? '';
    // Blank the numbers (switching wallets, or no wallet answering) so an old balance never lingers.
    const clearBalances = () => {
      total = null;
      el('ov-total').innerHTML = `—<small>${esc(unitLabel())}</small>`;
      el('ov-avail').textContent = '—'; el('ov-pend').textContent = '—'; el('ov-imm').textContent = '—';
      fiat();
    };
    const fiat = () => {
      const t = store.get().price;
      el('ov-px').textContent = t?.lastUsd ? `BSTY ${usd(t.lastUsd)}` : 'Live BSTY price';
      el('ov-fiat').innerHTML = total != null && t?.lastUsd ? (prefs.hide ? '<span class="masked">≈ $0000.00</span>' : `≈ <b>${esc(usd(total * t.lastUsd, 2))}</b> at ${esc(usd(t.lastUsd))} / BSTY`) : '';
    };
    const refresh = async () => {
      const n = store.get().node;
      if (!n?.online) {
        const ph = nodePhase(n);
        el('ov-msg').innerHTML = `<b>${esc(ph.title)}${esc(ph.since)}.</b> ${esc(/[.…!?]$/.test(ph.detail) ? ph.detail : `${ph.detail}.`)} `
          + (ph.phase === 'stopped' ? '<a href="#node" style="color:var(--brand)">Start it on the Node page →</a>'
            : ph.phase === 'no_access' ? '<a href="#node" style="color:var(--brand)">Fix it on the Node page →</a>'
            : '<a href="#" id="ov-status" style="color:var(--brand)">Show progress →</a>');
        el('ov-banner').dataset.kind = ph.tone === 'busy' ? 'info' : 'warning'; el('ov-banner').classList.add('show');
        $('#ov-status', root)?.addEventListener('click', (e) => { e.preventDefault(); ctx.sync?.show(); });
        return;
      }
      el('ov-banner').classList.remove('show');
      const w = activeWallet(), my = ++seq;
      const wallet = w || undefined; // named wallet: ask it directly; default: the backend finds it
      const [bal, txs, mi] = await Promise.allSettled([
        invoke('rpc', { method: 'getbalances', wallet }),
        invoke('rpc', { method: 'listtransactions', params: ['*', 8, 0], wallet }),
        invoke('rpc', { method: 'getmininginfo' }),
      ]);
      if (!alive || my !== seq) return; // a newer refresh is on its way
      if (activeWallet() !== w) { refresh(); return; } // switched while asking: ask again
      if (bal.status === 'fulfilled') {
        const b = bal.value.mine;
        el('ov-total').innerHTML = `${esc(bsty(b.trusted + b.untrusted_pending + b.immature, { unit: false }))}<small>${esc(unitLabel())}</small>`;
        total = b.trusted + b.untrusted_pending + b.immature; fiat();
        el('ov-avail').textContent = bsty(b.trusted); el('ov-pend').textContent = bsty(b.untrusted_pending); el('ov-imm').textContent = bsty(b.immature);
      } else {
        clearBalances();
        const note = store.get().node?.walletNote;
        const loading = note && note.startsWith('Loading');
        el('ov-msg').innerHTML = loading ? esc(note)
          : `${esc(note || 'No wallet is open.')} <a href="#wallets" style="color:var(--brand)">Create, restore or open a wallet →</a>`;
        if (txs.status !== 'fulfilled') el('ov-tx').innerHTML = '<tr><td><div class="empty-art"><img src="assets/art/empty-coin.svg" alt=""><b>No wallet open</b>Balances and activity appear once a wallet is open.</div></td></tr>';
        el('ov-banner').dataset.kind = loading ? 'info' : 'warning'; el('ov-banner').classList.add('show');
      }
      if (txs.status === 'fulfilled') {
        const rows = txs.value.slice().reverse();
        el('ov-tx').innerHTML = rows.length ? rows.map((t) => `
          <tr><td style="width:24px"><span class="${t.category === 'send' ? 'out' : t.category === 'receive' ? 'in' : 'gen'}">${t.category === 'send' ? '↑' : t.category === 'receive' ? '↓' : '⛏'}</span></td>
          <td>${esc(t.label || short(t.address, 9) || t.category)}<div class="muted" style="font-size:11px">${ago(t.time)} · ${t.confirmations ? int(t.confirmations) + ' conf' : 'unconfirmed'}</div></td>
          <td class="num"><span class="${t.amount < 0 ? 'out' : 'in'}">${bsty(t.amount, { sign: true })}</span></td></tr>`).join('')
          : '<tr><td><div class="empty-art"><img src="assets/art/empty-tx.svg" alt=""><b>No transactions yet</b>Receive some BSTY or start mining to see activity here.</div></td></tr>';
      }
      if (mi.status === 'fulfilled') {
        el('ov-diff').textContent = Number(mi.value.difficulty).toPrecision(5);
        el('ov-nh').textContent = formatRate(mi.value.networkhashps);
      }
    };
    const render = (s) => {
      const n = s.node, bc = n?.blockchain || {};
      el('ov-h').textContent = n?.online ? int(bc.blocks) : '—';
      el('ov-h-f').textContent = n?.online ? (bc.initialblockdownload ? `syncing ${(Math.floor(bc.verificationprogress * 10000) / 100).toFixed(2)}%` : 'synced') : 'node offline';
      el('ov-peers').textContent = n?.online ? n.network?.connections ?? '—' : '—';
      el('ov-ver').textContent = n?.network?.subversion || '—';
      const m = s.miner;
      el('ov-m-pill').dataset.state = m.state; el('ov-m-pill').textContent = m.state.toUpperCase();
      el('ov-m-rate').textContent = m.running ? formatRate(m.hashrate) : m.state === 'paused' ? 'Paused' : 'Idle';
      el('ov-m-f').textContent = m.running || m.state === 'paused' ? `${int(m.accepted)} accepted · ${m.stale}/${m.rejected} stale/rej` : 'Start here, or open Mining for the details';
      const live = m.running || m.state === 'paused';
      const go = el('ov-m-go');
      go.textContent = live ? '■ Stop' : '▶ Start'; go.classList.toggle('primary', !live); go.classList.toggle('danger', live);
      if (!thrBusy) { const t = curThreads(); el('ov-t-n').textContent = t; el('ov-t-minus').disabled = t <= 1; el('ov-t-plus').disabled = t >= cores; }
    };
    let lastWallet = activeWallet();
    const unsub = store.sub((s) => {
      render(s); fiat();
      const w = s.settings?.wallet ?? '';
      if (w !== lastWallet) { lastWallet = w; clearBalances(); el('ov-tx').innerHTML = ''; refresh(); drawSecurity(); }
    });
    render(store.get());
    refresh();
    const iv = setInterval(() => document.visibilityState === 'visible' && refresh(), 5000);
    let wasOnline = store.get().node?.online;
    const unsub2 = store.sub((s) => { if (s.node?.online && !wasOnline) refresh(); wasOnline = s.node?.online; });
    this._cleanup = () => { alive = false; clearInterval(iv); unsub(); unsub2(); };
  },
  unmount() { this._cleanup?.(); },
};
