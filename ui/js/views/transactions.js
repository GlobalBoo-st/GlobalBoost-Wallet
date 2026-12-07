// Transactions: filterable history.
import { $, esc, bsty, int, when, short, copy } from '../util.js';

const ICON = { receive: ['in', '↓ Received'], send: ['out', '↑ Sent'], generate: ['gen', '⛏ Mined'], immature: ['gen', '⛏ Immature'], orphan: ['out', '✕ Orphan'] };

export default {
  mount(root, { invoke }) {
    root.innerHTML = `
      <div class="page-head"><div><h1>Transactions</h1><div class="sub" id="tx-sub">—</div></div><div class="grow"></div>
        <select id="tx-kind" style="width:150px"><option value="">All</option><option value="receive">Received</option><option value="send">Sent</option><option value="generate">Mined</option></select>
        <input id="tx-q" type="text" placeholder="Search label, address, txid" style="width:260px">
      </div>
      <div class="card scroll" style="overflow:auto;max-height:calc(100vh - 150px)">
        <table class="data"><thead><tr><th>Date</th><th>Type</th><th>Label / address</th><th class="num">Confirmations</th><th class="num">Amount (BSTY)</th><th></th></tr></thead>
        <tbody id="tx-body"><tr><td colspan="6" class="empty">Loading…</td></tr></tbody></table>
      </div>`;
    const el = (id) => $('#' + id, root);
    let all = [];
    const render = () => {
      const k = el('tx-kind').value, q = el('tx-q').value.trim().toLowerCase();
      const rows = all.filter((t) => (!k || t.category === k || (k === 'generate' && t.category === 'immature')) && (!q || `${t.label} ${t.address} ${t.txid}`.toLowerCase().includes(q)));
      el('tx-sub').textContent = `${rows.length} of ${all.length} shown`;
      el('tx-body').innerHTML = rows.length ? rows.map((t) => {
        const [cls, label] = ICON[t.category] || ['', t.category];
        return `<tr><td class="mono">${when(t.time)}</td><td><span class="${cls}">${label}</span></td>
          <td>${t.label ? esc(t.label) + '<div class="muted addr" style="font-size:11px">' + esc(short(t.address, 14)) + '</div>' : `<span class="addr">${esc(short(t.address, 14))}</span>`}</td>
          <td class="num">${t.confirmations > 0 ? int(t.confirmations) : '<span style="color:var(--warning)">unconfirmed</span>'}</td>
          <td class="num"><span class="${t.amount < 0 ? 'out' : 'in'}">${bsty(t.amount, { sign: true })}</span></td>
          <td style="width:80px"><button class="btn ghost small" data-tx="${esc(t.txid)}" title="${esc(t.txid)}">Copy txid</button></td></tr>`;
      }).join('') : '<tr><td colspan="6" class="empty">No matching transactions.</td></tr>';
    };
    el('tx-body').addEventListener('click', (e) => { const id = e.target.dataset?.tx; if (id) copy(id); });
    el('tx-kind').addEventListener('change', render);
    el('tx-q').addEventListener('input', render);
    invoke('rpc', { method: 'listtransactions', params: ['*', 500, 0] })
      .then((list) => { all = list.slice().reverse(); render(); })
      .catch((e) => { el('tx-body').innerHTML = `<tr><td colspan="6" class="empty">${esc(String(e))}</td></tr>`; });
  },
  unmount() {},
};
