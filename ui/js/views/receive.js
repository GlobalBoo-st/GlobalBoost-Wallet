// Receive: new labelled address, list of receiving addresses with copy.
import { $, esc, bsty, copy } from '../util.js';

export default {
  mount(root, { invoke, toast }) {
    root.innerHTML = `
      <div class="page-head"><div><h1>Receive</h1><div class="sub">addresses in this wallet</div></div></div>
      <div class="card pad config" style="max-width:760px;margin-bottom:12px">
        <div class="section-label">New address</div>
        <div class="row">
          <div class="field"><label for="rc-label">Label</label><input id="rc-label" type="text" maxlength="80" placeholder="e.g. Exchange withdrawals"></div>
          <div class="field" style="flex:0 0 200px"><label for="rc-type">Type</label>
            <select id="rc-type"><option value="bech32">Native SegWit (gb1…)</option><option value="legacy">Legacy (Y…) — pools, older services</option></select></div>
          <div class="field fixed" style="justify-content:flex-end"><button class="btn primary" id="rc-new">Create address</button></div>
        </div>
        <div id="rc-out" hidden style="margin-top:6px;display:flex;align-items:center;gap:10px;padding:12px;border:1px solid var(--brand);background:var(--brand-soft);border-radius:8px">
          <span class="addr" id="rc-addr" style="flex:1;font-size:14px"></span><button class="btn small" id="rc-copy">Copy</button>
        </div>
      </div>
      <div class="card" style="overflow:hidden">
        <table class="data"><thead><tr><th>Label</th><th>Address</th><th class="num">Received</th><th></th></tr></thead><tbody id="rc-list"><tr><td colspan="4" class="empty">Loading…</td></tr></tbody></table>
      </div>`;
    const el = (id) => $('#' + id, root);
    const load = async () => {
      try {
        const list = await invoke('rpc', { method: 'listreceivedbyaddress', params: [0, true] });
        el('rc-list').innerHTML = list.length ? list.map((r) => `
          <tr><td>${esc(r.label || '—')}</td><td class="addr">${esc(r.address)}</td><td class="num">${bsty(r.amount)}</td>
          <td style="width:70px"><button class="btn ghost small" data-copy="${esc(r.address)}">Copy</button></td></tr>`).join('')
          : '<tr><td colspan="4" class="empty">No addresses yet. Create one above.</td></tr>';
      } catch (e) { el('rc-list').innerHTML = `<tr><td colspan="4" class="empty">${esc(String(e))}</td></tr>`; }
    };
    el('rc-list').addEventListener('click', (e) => { const a = e.target.dataset?.copy; if (a) copy(a); });
    el('rc-new').addEventListener('click', async () => {
      try {
        const a = await invoke('rpc', { method: 'getnewaddress', params: [el('rc-label').value.trim(), el('rc-type').value] });
        el('rc-addr').textContent = a; el('rc-out').hidden = false; el('rc-out').style.display = 'flex';
        toast('Address created', 'ok'); load();
      } catch (e) { toast(String(e), 'error'); }
    });
    el('rc-copy').addEventListener('click', () => copy(el('rc-addr').textContent));
    load();
  },
  unmount() {},
};
