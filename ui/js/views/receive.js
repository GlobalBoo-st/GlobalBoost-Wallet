// Receive (Qt Receive tab parity): request payment with label/amount/message,
// address type, QR code, payment URI, requested-payments history (per wallet),
// plus the wallet's receiving addresses with copy / QR / explorer.
import { $, esc, bsty, copy, tip, AMOUNT_RE, buildUri, when, addressUrls, openLink } from '../util.js';
import qrcode from '../vendor/qrcode.js';

function qrSvg(text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

export default {
  mount(root, { store, invoke, toast, saveSettings }) {
    const rpc = (method, params = []) => invoke('rpc', { method, params });
    const wallet = store.get().settings.wallet || '';
    root.innerHTML = `
      <div class="page-head"><div><h1>Receive</h1><div class="sub">create an address or payment request</div></div></div>
      <div class="grid" style="grid-template-columns:minmax(0,1fr) 300px;align-items:start;margin-bottom:14px">
        <div class="card pad config">
          <div class="section-label">Request a payment${tip('Creates a fresh address and a payment link with the details below. Share the link or QR code with the payer.')}</div>
          <div class="row">
            <div class="field"><label for="rc-label">Label</label><input id="rc-label" type="text" maxlength="80" placeholder="Who is paying? e.g. Alice"></div>
            <div class="field" data-f="amt" style="flex:0 0 200px"><label for="rc-amt">Amount (optional)</label><input id="rc-amt" class="mono" type="text" inputmode="decimal" placeholder="0.00000000"><div class="err"></div></div>
          </div>
          <div class="field"><label for="rc-msg">Message (optional)</label><input id="rc-msg" type="text" maxlength="200" placeholder="e.g. Invoice #12"></div>
          <div class="row" style="align-items:flex-end">
            <div class="field" style="flex:0 0 280px"><label for="rc-type">Address type${tip('Native SegWit (gb1…) has lower fees. Use Legacy (Y…) for pools or services that do not accept gb1 addresses.')}</label>
              <select id="rc-type"><option value="bech32">Native SegWit (gb1…)</option><option value="legacy">Legacy (Y…)</option></select></div>
            <span></span><button class="btn ghost fixed" id="rc-clear">Clear</button><button class="btn primary fixed" id="rc-new">Create request</button>
          </div>
        </div>
        <div class="card pad" id="rc-out" style="display:flex;flex-direction:column;align-items:center;gap:10px">
          <div class="qr" id="rc-qr"><span class="muted" style="color:#64748b;font-size:13px;text-align:center">QR code appears here</span></div>
          <div class="addr" id="rc-addr" style="text-align:center"></div>
          <div class="uri" id="rc-uri" style="text-align:center"></div>
          <div class="row" style="width:100%"><button class="btn small" id="rc-copy-a" disabled>Copy address</button><button class="btn small" id="rc-copy-u" disabled>Copy link</button></div>
        </div>
      </div>
      <div class="tabs" role="tablist"><button role="tab" aria-selected="true" data-tab="req">Requested payments</button><button role="tab" aria-selected="false" data-tab="addr">Receiving addresses</button></div>
      <div class="card" style="overflow:hidden" id="rc-tab"></div>`;
    const el = (id) => $('#' + id, root);
    let tab = 'req';
    let last = null;
    let gen = 0; // bumps on every redraw so a slow answer for an old tab is dropped
    let alive = true;
    this._cleanup = () => { alive = false; };
    this.refreshAmounts = () => drawTab();

    const show = (r) => {
      last = r;
      const uri = buildUri(r);
      el('rc-qr').innerHTML = qrSvg(uri);
      el('rc-addr').textContent = r.address;
      el('rc-uri').textContent = uri;
      el('rc-copy-a').disabled = false; el('rc-copy-u').disabled = false;
    };
    el('rc-copy-a').addEventListener('click', () => last && copy(last.address));
    el('rc-copy-u').addEventListener('click', () => last && copy(buildUri(last)));
    el('rc-clear').addEventListener('click', () => { ['rc-label', 'rc-amt', 'rc-msg'].forEach((i) => { el(i).value = ''; }); });

    el('rc-new').addEventListener('click', async () => {
      const amt = el('rc-amt').value.trim();
      const bad = amt && (!AMOUNT_RE.test(amt) || !(+amt > 0));
      const f = root.querySelector('[data-f="amt"]'); f.classList.toggle('invalid', !!bad); $('.err', f).textContent = bad ? 'Up to 8 decimals, greater than 0.' : '';
      if (bad) return;
      try {
        const address = await rpc('getnewaddress', [el('rc-label').value.trim(), el('rc-type').value]);
        const req = { wallet, address, amount: amt, label: el('rc-label').value.trim(), message: el('rc-msg').value.trim(), created: Math.floor(Date.now() / 1000) };
        show(req);
        const s = store.get().settings;
        await saveSettings({ requests: [req, ...(s.requests || [])].slice(0, 500) });
        toast('Payment request created', 'ok');
        if (alive && tab === 'req') drawTab();
      } catch (e) { toast(String(e), 'error'); }
    });

    async function drawTab() {
      if (!alive) return;
      const my = ++gen;
      const box = el('rc-tab');
      if (tab === 'req') {
        const reqs = (store.get().settings.requests || []).filter((r) => r.wallet === wallet);
        box.innerHTML = `<table class="data"><thead><tr><th>Date</th><th>Label</th><th>Message</th><th class="num">Amount</th><th></th></tr></thead><tbody>
          ${reqs.map((r, i) => `<tr class="clickable" data-i="${i}"><td class="mono">${when(r.created)}</td><td>${esc(r.label || '—')}</td><td>${esc(r.message || '')}</td><td class="num">${r.amount ? esc(bsty(+r.amount)) : '<span class="muted">any</span>'}</td>
            <td><div class="row-actions"><button class="btn ghost small" data-show="${i}">Show</button><button class="btn ghost small" data-del="${i}" aria-label="Remove request">✕</button></div></td></tr>`).join('') || '<tr><td colspan="5"><div class="empty-art"><img src="assets/art/empty-coin.svg" alt=""><b>No payment requests yet</b>Create one above to get a QR code you can share.</div></td></tr>'}
          </tbody></table>`;
        box.onclick = async (e) => {
          const del = e.target.dataset?.del, sh = e.target.dataset?.show ?? e.target.closest('tr[data-i]')?.dataset.i;
          if (del != null) {
            const all = store.get().settings.requests || [];
            const target = reqs[+del];
            await saveSettings({ requests: all.filter((x) => x !== target && !(x.address === target.address && x.created === target.created)) });
            drawTab(); return;
          }
          if (sh != null) show(reqs[+sh]);
        };
      } else {
        box.innerHTML = '<div class="empty">Loading…</div>';
        try {
          const list = await rpc('listreceivedbyaddress', [0, true]);
          if (!alive || my !== gen || tab !== 'addr') return;
          box.innerHTML = `<table class="data"><thead><tr><th>Label</th><th>Address</th><th class="num">Received</th><th></th></tr></thead><tbody>
            ${list.map((r) => `<tr><td>${esc(r.label || '—')}</td><td class="addr">${esc(r.address)}</td><td class="num">${esc(bsty(r.amount))}</td>
              <td><div class="row-actions"><button class="btn ghost small" data-copy="${esc(r.address)}">Copy</button><button class="btn ghost small" data-qr="${esc(r.address)}" data-label="${esc(r.label || '')}">QR</button><button class="btn ghost small" data-exp="${esc(r.address)}">Explorer ↗</button></div></td></tr>`).join('') || '<tr><td colspan="4" class="empty">No addresses yet.</td></tr>'}
            </tbody></table>`;
          box.onclick = (e) => {
            const d = e.target.dataset || {};
            if (d.copy) copy(d.copy);
            if (d.qr) show({ address: d.qr, label: d.label });
            if (d.exp) openLink(addressUrls(d.exp)[3].url);
          };
        } catch (e) { if (alive && my === gen) box.innerHTML = `<div class="empty">${esc(String(e))}</div>`; }
      }
    }
    root.querySelector('.tabs').addEventListener('click', (e) => {
      const t = e.target.closest('[data-tab]')?.dataset.tab; if (!t || t === tab) return;
      tab = t; root.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t))); drawTab();
    });
    drawTab();
  },
  unmount() { this._cleanup?.(); this.refreshAmounts = null; },
};
