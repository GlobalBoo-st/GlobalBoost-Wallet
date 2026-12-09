// Address book (Qt: Sending addresses / Receiving addresses): list by label and
// purpose, add a contact, edit label, copy, send to, QR via Receive, CSV export.
import { $, esc, copy, csv, saveText, ask, short, tip, ADDR_RE, addressUrls, openLink } from '../util.js';

export default {
  mount(root, { invoke, toast }) {
    const rpc = (method, params = []) => invoke('rpc', { method, params });
    let purpose = 'send';
    let rows = [];
    root.innerHTML = `
      <div class="page-head"><div><h1>Address book</h1><div class="sub">contacts you pay and addresses you receive with</div></div><div class="grow"></div>
        <button class="btn" id="ab-export">Export CSV</button><button class="btn primary" id="ab-new">New contact</button></div>
      <div class="tabs" role="tablist"><button role="tab" aria-selected="true" data-p="send">Sending addresses</button><button role="tab" aria-selected="false" data-p="receive">Receiving addresses</button></div>
      <div class="row" style="margin-bottom:12px"><input id="ab-q" type="text" placeholder="Search label or address"><span class="muted fixed" style="align-self:center;font-size:13px">Labels are stored in your wallet ${tip('Addresses are saved as labelled entries in the wallet file, so they travel with your wallet backup.')}</span></div>
      <div class="card" style="overflow:hidden"><table class="data"><thead><tr><th>Label</th><th>Address</th><th></th></tr></thead><tbody id="ab-body"><tr><td colspan="3" class="empty">Loading…</td></tr></tbody></table></div>`;
    const el = (id) => $('#' + id, root);

    let gen = 0;
    const setTab = (p) => { purpose = p; root.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.p === p))); };
    async function load() {
      const my = ++gen, want = purpose;
      try {
        const labels = await rpc('listlabels', [want]);
        const out = [];
        for (const l of labels) {
          const m = await rpc('getaddressesbylabel', [l]).catch(() => ({}));
          for (const [a, v] of Object.entries(m)) if (v.purpose === want) out.push({ label: l, address: a });
        }
        if (my !== gen || !el('ab-body')) return; // tab changed or page left meanwhile
        rows = out.sort((a, b) => a.label.localeCompare(b.label));
        draw();
      } catch (e) { if (my === gen && el('ab-body')) el('ab-body').innerHTML = `<tr><td colspan="3" class="empty">${esc(String(e))}</td></tr>`; }
    }
    function draw() {
      const q = el('ab-q').value.trim().toLowerCase();
      const list = rows.filter((r) => !q || `${r.label} ${r.address}`.toLowerCase().includes(q));
      el('ab-body').innerHTML = list.length ? list.map((r) => `<tr><td>${esc(r.label || '(no label)')}</td><td class="addr">${esc(r.address)}</td>
        <td><div class="row-actions">${purpose === 'send' ? `<button class="btn ghost small" data-send="${esc(r.address)}" data-label="${esc(r.label)}">Send</button>` : ''}
        <button class="btn ghost small" data-copy="${esc(r.address)}">Copy</button><button class="btn ghost small" data-edit="${esc(r.address)}" data-label="${esc(r.label)}">Edit</button>
        <button class="btn ghost small" data-exp="${esc(r.address)}">Explorer ↗</button></div></td></tr>`).join('')
        : `<tr><td colspan="3"><div class="empty-art"><img src="assets/art/empty-book.svg" alt=""><b>${purpose === 'send' ? 'No contacts yet' : 'No labelled addresses yet'}</b>${purpose === 'send' ? 'Add one, or give a label to a recipient when you send.' : 'Labelled receiving addresses appear here. Create them on the Receive page.'}</div></td></tr>`;
    }
    el('ab-body').addEventListener('click', async (e) => {
      const d = e.target.dataset || {};
      if (d.copy) copy(d.copy);
      if (d.exp) openLink(addressUrls(d.exp)[3].url);
      if (d.send) { sessionStorage.setItem('gb-send-prefill', `globalboost:${d.send}?label=${encodeURIComponent(d.label || '')}`); location.hash = 'send'; }
      if (d.edit) {
        const r = await ask({ title: 'Edit label', body: `<span class="addr">${esc(d.edit)}</span>`, ok: 'Save', input: { label: 'Label', value: d.label } });
        if (r) { try { await rpc('setlabel', [d.edit, r.value.trim()]); toast('Label saved', 'ok'); load(); } catch (err) { toast(String(err), 'error'); } }
      }
    });
    el('ab-new').addEventListener('click', async () => {
      const a = await ask({ title: 'New contact', body: 'Paste the address you want to save.', ok: 'Next', input: { label: 'Address' } });
      if (!a) return;
      const addr = a.value.trim();
      let valid = ADDR_RE.test(addr);
      try { valid = (await rpc('validateaddress', [addr])).isvalid; } catch { /* offline */ }
      if (!valid) { toast('Not a valid GlobalBoost address.', 'error'); return; }
      const l = await ask({ title: 'New contact', body: `<span class="addr">${esc(short(addr, 14))}</span>`, ok: 'Save', input: { label: 'Name / label' } });
      if (!l || !l.value.trim()) return;
      try { await rpc('setlabel', [addr, l.value.trim()]); toast('Contact saved', 'ok'); setTab('send'); load(); } catch (err) { toast(String(err), 'error'); }
    });
    el('ab-export').addEventListener('click', () => saveText(`globalboost-${purpose === 'send' ? 'sending' : 'receiving'}-addresses.csv`, csv(rows.map((r) => [r.label, r.address]), ['Label', 'Address'])));
    el('ab-q').addEventListener('input', draw);
    root.querySelector('.tabs').addEventListener('click', (e) => {
      const p = e.target.closest('[data-p]')?.dataset.p; if (!p) return;
      setTab(p); load();
    });
    load();
  },
  unmount() {},
};
