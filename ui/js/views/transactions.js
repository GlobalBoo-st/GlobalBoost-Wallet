// Transactions (Qt Transactions tab parity): date range, type, search, minimum
// amount, CSV export, details dialog (with explorer links and raw hex),
// copy address/amount/txid, edit label, bump fee (RBF), abandon.
import { $, esc, bsty, int, when, short, copy, csv, saveText, modal, ask, txUrls, openLink, passphraseIfNeeded, plain } from '../util.js';

const KIND = { receive: ['in', '↓ Received'], send: ['out', '↑ Sent'], generate: ['gen', '⛏ Mined'], immature: ['gen', '⛏ Mined (maturing)'], orphan: ['out', '✕ Orphan'] };
const RANGES = [['all', 'All dates'], ['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['last-month', 'Last month'], ['year', 'This year']];

function inRange(t, r) {
  const d = new Date(t * 1000), now = new Date();
  const start = (y, m, day) => new Date(y, m, day).getTime() / 1000;
  switch (r) {
    case 'today': return t >= start(now.getFullYear(), now.getMonth(), now.getDate());
    case 'week': return t >= Date.now() / 1000 - 7 * 86400;
    case 'month': return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    case 'last-month': { const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1); return d.getFullYear() === lm.getFullYear() && d.getMonth() === lm.getMonth(); }
    case 'year': return d.getFullYear() === now.getFullYear();
    default: return true;
  }
}

export default {
  mount(root, { invoke, toast }) {
    const rpc = (method, params = []) => invoke('rpc', { method, params });
    root.innerHTML = `
      <div class="page-head"><div><h1>Transactions</h1><div class="sub" id="tx-sub">—</div></div><div class="grow"></div>
        <button class="btn" id="tx-export">Export CSV</button></div>
      <div class="row" style="margin-bottom:12px;flex-wrap:wrap">
        <select id="tx-range" style="flex:0 0 160px">${RANGES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
        <select id="tx-kind" style="flex:0 0 160px"><option value="">All types</option><option value="receive">Received</option><option value="send">Sent</option><option value="generate">Mined</option><option value="unconfirmed">Unconfirmed</option></select>
        <input id="tx-q" type="text" placeholder="Search label, address or txid">
        <input id="tx-min" class="mono" type="text" inputmode="decimal" placeholder="Min amount" style="flex:0 0 140px">
      </div>
      <div class="card scroll" style="overflow:auto;max-height:calc(100vh - 210px)">
        <table class="data"><thead><tr><th>Date</th><th>Type</th><th>Label / address</th><th class="num">Confirmations</th><th class="num">Amount</th><th></th></tr></thead>
        <tbody id="tx-body"><tr><td colspan="6" class="empty">Loading…</td></tr></tbody></table>
      </div>`;
    const el = (id) => $('#' + id, root);
    let all = [], rows = [];
    let alive = true, focusTxid = null;
    this._cleanup = () => { alive = false; };
    const cat = (t) => (t.category === 'immature' ? 'generate' : t.category);

    const render = () => {
      if (!alive) return;
      const k = el('tx-kind').value, q = el('tx-q').value.trim().toLowerCase(), r = el('tx-range').value, min = parseFloat(el('tx-min').value) || 0;
      rows = all.filter((t) => (!k || (k === 'unconfirmed' ? t.confirmations < 1 : cat(t) === k)) && inRange(t.time, r) && Math.abs(t.amount) >= min
        && (!q || `${t.label || ''} ${t.address || ''} ${t.txid}`.toLowerCase().includes(q)));
      el('tx-sub').textContent = `${rows.length} of ${all.length} shown`;
      el('tx-body').innerHTML = rows.length ? rows.map((t, i) => {
        const [cls, label] = KIND[t.category] || ['', t.category];
        // plain words: confirmed, pending (n of 6), or for mined coins when they can be spent
        const c = t.confirmations;
        const conf = c < 0 ? '<span style="color:var(--danger)">conflicted</span>'
          : t.category === 'immature' ? `<span style="color:var(--warning)" title="${int(c)} confirmations">spendable in ${int(Math.max(0, 100 - c))} blocks (~${Math.max(1, Math.round(((100 - c) * 10) / 60))} h)</span>`
          : c === 0 ? '<span style="color:var(--warning)">pending</span>'
          : c < 6 ? `<span style="color:var(--warning)" title="${int(c)} confirmations">pending (${int(c)} of 6)</span>`
          : `<span style="color:var(--positive)" title="${int(c)} confirmations">confirmed ✓</span>`;
        return `<tr class="clickable" data-i="${i}" data-txid="${esc(t.txid)}" tabindex="0" title="Click or press Enter for details"><td class="mono">${when(t.time)}</td><td><span class="${cls}">${label}</span></td>
          <td class="lbl">${t.label ? esc(t.label) + '<div class="muted addr" style="font-size:12px">' + esc(short(t.address, 14)) + '</div>' : `<span class="addr">${esc(short(t.address, 14))}</span>`}</td>
          <td class="num">${conf}</td><td class="num"><span class="${t.amount < 0 ? 'out' : 'in'}">${esc(bsty(t.amount, { sign: true }))}</span></td>
          <td><div class="row-actions"><button class="btn ghost small" data-copy="${i}" title="${esc(t.txid)}">Copy txid</button></div></td></tr>`;
      }).join('') : '<tr><td colspan="6"><div class="empty-art"><img src="assets/art/empty-tx.svg" alt=""><b>No matching transactions</b>Try a wider date range or clear the filters.</div></td></tr>';
      if (focusTxid) { const tr = root.querySelector(`tr[data-txid="${CSS.escape(focusTxid)}"]`); focusTxid = null; tr?.focus(); }
    };
    this.refreshAmounts = render;
    // Read the whole history in pages of 1000 (newest first).
    const PAGE = 1000, MAX = 100000;
    const load = async () => {
      try {
        let list = [];
        for (let skip = 0; skip < MAX; skip += PAGE) {
          const part = await rpc('listtransactions', ['*', PAGE, skip, true]);
          if (!alive) return;
          list = part.concat(list); // each page is oldest→newest; older pages go first
          if (part.length < PAGE) break;
        }
        all = list.reverse(); render();
      } catch (e) { if (alive) el('tx-body').innerHTML = `<tr><td colspan="6" class="empty">${esc(String(e))}</td></tr>`; }
    };

    async function details(t) {
      let d = {};
      try { d = await rpc('gettransaction', [t.txid, true]); } catch { /* show list data */ }
      const urls = txUrls(t.txid);
      const canBump = t.category === 'send' && t.confirmations === 0 && (d['bip125-replaceable'] === 'yes');
      const canAbandon = t.category === 'send' && t.confirmations <= 0 && !d.trusted;
      await modal(`<h2>Transaction details</h2>
        <dl class="kv">
          <dt>Status</dt><dd>${t.confirmations > 0 ? `${int(t.confirmations)} confirmations${t.confirmations >= 6 ? ' · confirmed' : ''}` : t.confirmations < 0 ? 'conflicted' : 'pending (not in a block yet)'}${t.category === 'immature' ? ` · mined coins: spendable after 100 confirmations` : ''}</dd>
          <dt>Date</dt><dd>${when(t.time)}</dd>
          <dt>Type</dt><dd>${(KIND[t.category] || ['', t.category])[1]}</dd>
          <dt>Address</dt><dd>${esc(t.address || '—')}</dd>
          ${t.label ? `<dt>Label</dt><dd>${esc(t.label)}</dd>` : ''}
          <dt>Amount</dt><dd>${esc(bsty(t.amount, { sign: true, mask: false }))}</dd>
          ${t.fee != null ? `<dt>Fee</dt><dd>${esc(bsty(t.fee, { mask: false }))}</dd>` : ''}
          <dt>Transaction ID</dt><dd>${esc(t.txid)}</dd>
          ${d.blockhash ? `<dt>Block</dt><dd>${esc(d.blockhash)}</dd>` : ''}
          ${d['bip125-replaceable'] ? `<dt>Replaceable</dt><dd>${esc(d['bip125-replaceable'])}</dd>` : ''}
          ${t.comment ? `<dt>Comment</dt><dd>${esc(t.comment)}</dd>` : ''}
        </dl>
        ${d.hex ? `<details style="margin-top:12px"><summary class="muted" style="cursor:pointer">Raw transaction</summary><div class="uri" style="max-height:140px;overflow:auto;margin-top:6px">${esc(d.hex)}</div></details>` : ''}
        <div class="actions" style="flex-wrap:wrap">
          ${urls.map((u, i) => `<button class="btn ghost small" data-open="${esc(u)}">Explorer ${i + 1} ↗</button>`).join('')}
          <button class="btn small" data-act="copy-txid">Copy txid</button>
          <button class="btn small" data-act="copy-addr">Copy address</button>
          <button class="btn small" data-act="copy-amt">Copy amount</button>
          <button class="btn small" data-act="label">Edit label</button>
          ${canBump ? '<button class="btn small warn" data-act="bump">Increase fee</button>' : ''}
          ${canAbandon ? '<button class="btn small danger" data-act="abandon">Abandon</button>' : ''}
          <button class="btn primary" data-act="close">Close</button>
        </div>`,
      { wide: true, onMount: (box, close) => box.addEventListener('click', async (e) => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.open) { openLink(b.dataset.open); return; }
        const a = b.dataset.act;
        if (a === 'close') close();
        if (a === 'copy-txid') copy(t.txid);
        if (a === 'copy-addr') copy(t.address || '');
        if (a === 'copy-amt') copy(plain(t.amount));
        if (a === 'label') {
          close();
          const r = await ask({ title: 'Edit label', body: `<span class="addr">${esc(t.address)}</span>`, ok: 'Save', input: { label: 'Label', value: t.label || '' } });
          if (r) { try { await rpc('setlabel', [t.address, r.value.trim()]); toast('Label saved', 'ok'); focusTxid = t.txid; load(); } catch (err) { toast(String(err), 'error'); } }
          else setTimeout(() => root.querySelector(`tr[data-txid="${CSS.escape(t.txid)}"]`)?.focus(), 0);
        }
        if (a === 'bump') {
          close();
          const ok = await ask({ title: 'Increase fee?', body: 'This replaces the transaction with one paying a higher fee (Replace-By-Fee) so it confirms sooner. The recipient still gets the same amount.', ok: 'Increase fee' });
          if (!ok) return;
          const pp = await passphraseIfNeeded((m, p) => rpc(m, p), 'increase the fee');
          if (pp === null) return;
          try { const res = await invoke('wallet_with_unlock', { method: 'bumpfee', params: [t.txid], passphrase: pp || null }); toast(`Fee increased. New txid ${short(res.txid, 8)}`, 'ok'); load(); } catch (err) { toast(String(err), 'error'); }
        }
        if (a === 'abandon') {
          close();
          const ok = await ask({ title: 'Abandon transaction?', body: 'Only for transactions that will never confirm (not in any mempool). The coins become spendable again in your wallet.', ok: 'Abandon', danger: true });
          if (!ok) return;
          try { await rpc('abandontransaction', [t.txid]); toast('Transaction abandoned', 'ok'); load(); } catch (err) { toast(String(err), 'error'); }
        }
      }) });
    }

    el('tx-body').addEventListener('click', (e) => {
      const c = e.target.dataset?.copy; if (c != null) { copy(rows[+c].txid); return; }
      const tr = e.target.closest('tr[data-i]'); if (tr) details(rows[+tr.dataset.i]);
    });
    el('tx-body').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const tr = e.target.closest('tr[data-i]'); if (!tr || e.target !== tr) return;
      e.preventDefault(); details(rows[+tr.dataset.i]);
    });
    for (const id of ['tx-kind', 'tx-range']) el(id).addEventListener('change', render);
    for (const id of ['tx-q', 'tx-min']) el(id).addEventListener('input', render);
    el('tx-export').addEventListener('click', () => {
      const data = rows.map((t) => [t.confirmations > 0 ? 'true' : 'false', new Date(t.time * 1000).toISOString(), (KIND[t.category] || ['', t.category])[1].replace(/^\S+\s/, ''), t.label || '', t.address || '', plain(t.amount), t.txid]);
      saveText('globalboost-transactions.csv', csv(data, ['Confirmed', 'Date', 'Type', 'Label', 'Address', 'Amount (BSTY)', 'ID']));
    });
    load();
  },
  unmount() { this._cleanup?.(); this.refreshAmounts = null; },
};
