// Overview: balances, network telemetry, mining summary, recent activity.
import { $, esc, bsty, int, ago, short, unitLabel, tip, LINKS, openLink } from '../util.js';
import { formatRate } from '../stage.js';

export default {
  mount(root, { store, invoke }) {
    root.innerHTML = `
      <div class="page-head"><div><h1>Overview</h1><div class="sub" id="ov-sub">wallet · node · miner</div></div></div>
      <div class="banner" id="ov-banner"><div class="msg" id="ov-msg"></div></div>
      <div class="card balance-hero" style="margin-bottom:12px">
        <div><div class="section-label" style="margin-bottom:10px">Total balance</div><div class="total" id="ov-total">—</div></div>
        <div class="split">
          <div>Available<b id="ov-avail">—</b></div>
          <div>Pending${tip("Incoming payments waiting for their first confirmation.")}<b id="ov-pend">—</b></div>
          <div>Immature${tip("Mined rewards that need 100 confirmations before they can be spent.")}<b id="ov-imm" style="color:var(--warning)">—</b></div>
        </div>
      </div>
      <div class="grid g4" style="margin-bottom:12px">
        <div class="card tile" data-accent="brand"><div class="cap">Block height</div><div class="val" id="ov-h">—</div><div class="foot" id="ov-h-f">—</div></div>
        <div class="card tile"><div class="cap">Peers</div><div class="val" id="ov-peers">—</div><div class="foot" id="ov-ver">—</div></div>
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
          </div>
          <span class="pill" id="ov-m-pill" data-state="idle">IDLE</span>
        </div>
      </div>
      <div class="grid g4" style="margin-top:12px">
        <a class="card link-card" href="#send"><b>↑ Send</b><span>Pay someone</span></a>
        <a class="card link-card" href="#receive"><b>↓ Receive</b><span>Request a payment</span></a>
        <div class="card link-card" data-url="${LINKS.boostr.url}"><b>boostr.live ↗</b><span>Private video meetings</span></div>
        <div class="card link-card" data-url="${LINKS.explorers[0].url}"><b>Explorer ↗</b><span>Browse the blockchain</span></div>
      </div>`;
    const el = (id) => $('#' + id, root);
    el('ov-mine').addEventListener('click', () => { location.hash = 'mining'; });
    root.querySelectorAll('[data-url]').forEach((c) => c.addEventListener('click', () => openLink(c.dataset.url)));
    el('ov-mine').addEventListener('keydown', (e) => { if (e.key === 'Enter') location.hash = 'mining'; });

    let alive = true;
    const refresh = async () => {
      const n = store.get().node;
      if (!n?.online) {
        el('ov-msg').textContent = n?.managed ? 'The node is starting…' : 'The node is not running. Start it on the Node page to see balances and activity.';
        el('ov-banner').dataset.kind = n?.managed ? 'info' : 'warning'; el('ov-banner').classList.add('show');
        return;
      }
      el('ov-banner').classList.remove('show');
      const [bal, txs, mi] = await Promise.allSettled([
        invoke('rpc', { method: 'getbalances' }),
        invoke('rpc', { method: 'listtransactions', params: ['*', 8, 0] }),
        invoke('rpc', { method: 'getmininginfo' }),
      ]);
      if (!alive) return;
      if (bal.status === 'fulfilled') {
        const b = bal.value.mine;
        el('ov-total').innerHTML = `${esc(bsty(b.trusted + b.untrusted_pending + b.immature, { unit: false }))}<small>${esc(unitLabel())}</small>`;
        el('ov-avail').textContent = bsty(b.trusted); el('ov-pend').textContent = bsty(b.untrusted_pending); el('ov-imm').textContent = bsty(b.immature);
      } else {
        el('ov-msg').textContent = `Wallet: ${bal.reason}. Load or create a wallet on the Node page.`;
        el('ov-banner').dataset.kind = 'warning'; el('ov-banner').classList.add('show');
      }
      if (txs.status === 'fulfilled') {
        const rows = txs.value.slice().reverse();
        el('ov-tx').innerHTML = rows.length ? rows.map((t) => `
          <tr><td style="width:24px"><span class="${t.category === 'send' ? 'out' : t.category === 'receive' ? 'in' : 'gen'}">${t.category === 'send' ? '↑' : t.category === 'receive' ? '↓' : '⛏'}</span></td>
          <td>${esc(t.label || short(t.address, 9) || t.category)}<div class="muted" style="font-size:11px">${ago(t.time)} · ${t.confirmations ? int(t.confirmations) + ' conf' : 'unconfirmed'}</div></td>
          <td class="num"><span class="${t.amount < 0 ? 'out' : 'in'}">${bsty(t.amount, { sign: true })}</span></td></tr>`).join('')
          : '<tr><td class="empty">No transactions yet.</td></tr>';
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
      el('ov-m-f').textContent = m.running || m.state === 'paused' ? `${int(m.accepted)} accepted · ${m.stale}/${m.rejected} stale/rej` : 'Open Mining to start';
    };
    const unsub = store.sub((s) => { render(s); });
    render(store.get());
    refresh();
    const iv = setInterval(() => document.visibilityState === 'visible' && refresh(), 5000);
    let wasOnline = store.get().node?.online;
    const unsub2 = store.sub((s) => { if (s.node?.online && !wasOnline) refresh(); wasOnline = s.node?.online; });
    this._cleanup = () => { alive = false; clearInterval(iv); unsub(); unsub2(); };
  },
  unmount() { this._cleanup?.(); },
};
