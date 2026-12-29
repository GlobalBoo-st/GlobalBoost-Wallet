// Receive (Qt Receive tab parity): request payment with label/amount/message,
// address type, QR code, payment URI, requested-payments history (per wallet),
// plus the wallet's receiving addresses with copy / QR / explorer.
import { $, esc, bsty, copy, tip, ask, AMOUNT_RE, buildUri, when, addressUrls, openLink } from '../util.js';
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
      <div class="page-head"><div><h1>Receive</h1><div class="sub">share your address to get paid</div></div></div>
      <div class="grid" style="grid-template-columns:minmax(0,1fr) 300px;align-items:start;margin-bottom:14px">
        <div class="card pad config">
          <div class="section-label">Ask for a specific amount (optional)${tip('Creates a fresh address and a payment link with the details below. Share the link or QR code with the payer. For a plain payment, just share the address on the right.')}</div>
          <div class="row">
            <div class="field"><label for="rc-label">Label</label><input id="rc-label" type="text" maxlength="80" placeholder="Who is paying? e.g. Alice"></div>
            <div class="field" data-f="amt" style="flex:0 0 200px"><label for="rc-amt">Amount (optional)</label><input id="rc-amt" class="mono" type="text" inputmode="decimal" placeholder="0.00000000"><div class="err"></div></div>
          </div>
          <div class="field"><label for="rc-msg">Message (optional)</label><input id="rc-msg" type="text" maxlength="200" placeholder="e.g. Invoice #12"></div>
          <div class="row" style="align-items:flex-end">
            <div class="field" style="flex:1 1 200px;min-width:0;max-width:280px"><label for="rc-type">Address type${tip('Native SegWit (gb1q…) has low fees and works almost everywhere. Taproot (gb1p…) is the newest type, used by inscription and web3 wallets. Use Legacy (Y…) only for pools or services that don\u2019t accept gb1 addresses.')}</label>
              <select id="rc-type"><option value="bech32">Native SegWit (gb1q…)</option><option value="bech32m">Taproot (gb1p…)</option><option value="legacy">Legacy (Y…)</option></select></div>
            <span></span><button class="btn ghost fixed" id="rc-clear">Clear</button><button class="btn primary fixed" id="rc-new">Create request</button>
          </div>
        </div>
        <div class="card pad" id="rc-out" style="display:flex;flex-direction:column;align-items:center;gap:10px">
          <div class="rc-cap" id="rc-cap">Your address · share it to get paid</div>
          <div class="qr empty" id="rc-qr"><span>Loading your address…</span></div>
          <div class="addr" id="rc-addr" style="text-align:center"></div>
          <div class="uri" id="rc-uri" style="text-align:center"></div>
          <div class="muted small" id="rc-note" style="text-align:center" hidden>Taproot address. If inscriptions or runes arrive here, the wallet locks those coins so they\u2019re never spent by accident (see Coins). Your inscriptions wallet is still their best home.</div>
          <button class="btn primary" id="rc-copy-a" style="width:100%" disabled>Copy address</button>
          <div class="row" style="width:100%"><button class="btn small" id="rc-copy-u" disabled>Copy link</button><button class="btn small ghost" id="rc-fresh" title="Make a new receiving address">New address</button></div>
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
      el('rc-qr').innerHTML = qrSvg(uri); el('rc-qr').classList.remove('empty');
      el('rc-addr').textContent = r.address;
      el('rc-uri').textContent = uri;
      el('rc-copy-a').disabled = false; el('rc-copy-u').disabled = false;
    };
    el('rc-copy-a').addEventListener('click', () => last && copy(last.address));
    el('rc-copy-u').addEventListener('click', () => last && copy(buildUri(last)));
    // Address type of an address: legacy (Base58), segwit (gb1q…) or taproot (gb1p…).
    // Bech32 addresses are lowercase hrp + "1" + data from the bech32 alphabet; Base58 (Legacy) ones never fit that.
    const typeOf = (a) => { const m = /^[a-z]{1,8}1([qp])[02-9ac-hj-np-z]{38,}$/.exec(a || ''); return !m ? 'legacy' : m[1] === 'p' ? 'bech32m' : 'bech32'; };
    // The note and the type menu follow whichever address is shown.
    const noteFor = (a) => { el('rc-note').hidden = typeOf(a) !== 'bech32m'; if (a) el('rc-type').value = typeOf(a); };
    // Taproot needs a descriptor wallet with Taproot keys and a node that knows Taproot.
    async function taprootHelp(err) {
      let st = null;
      try { st = await invoke('wallet_taproot_status'); } catch { /* fall through */ }
      if (st?.state === 'legacy') {
        await ask({ title: 'This wallet can\u2019t hold Taproot addresses', body: '<p>It\u2019s an older kind of wallet file. To use Taproot, create a new wallet on the <b>Wallets</b> page and back it up, then send your coins to it.</p><p>Native SegWit addresses work as before.</p>', ok: 'OK' });
        el('rc-type').value = 'bech32'; return null;
      }
      if (st?.state === 'missing') {
        const r = await ask({
          title: 'Add Taproot addresses to this wallet?',
          body: '<p>This wallet was made before it had Taproot keys. The app can add them, made from <b>this wallet\u2019s own master key</b>. Nothing is sent and no coins move.</p><p>Afterwards, <b>make a new backup</b> (Settings, Backup wallet): older backups don\u2019t include the Taproot addresses.</p>' + (st.encrypted ? '<p>Enter your wallet passphrase to add them.</p>' : ''),
          ok: 'Add Taproot addresses',
          input: st.encrypted ? { type: 'password', label: 'Wallet passphrase' } : null,
        });
        if (!r) { el('rc-type').value = 'bech32'; return null; }
        try { const a = await invoke('wallet_add_taproot', { passphrase: r.value || null }); toast('Taproot addresses added. Make a new backup so it includes them.', 'ok'); return a; }
        catch (e) {
          if (/^(Error:\s*)?PASSWORD:/.test(String(e))) { toast('That passphrase isn\u2019t right. Try again.', 'error'); return taprootHelp(err); }
          toast(String(e).replace(/^(Error:\s*)?[A-Z]+:\s*/, ''), 'error'); el('rc-type').value = 'bech32'; return null;
        }
      }
      toast(/unknown address type|bech32m/i.test(String(err)) ? 'Your GlobalBoost node doesn\u2019t support Taproot yet. Update the node on the Node page.' : String(err), 'error');
      el('rc-type').value = 'bech32';
      return null;
    }
    async function newAddress(label) {
      const type = el('rc-type').value;
      try { return await rpc('getnewaddress', [label, type]); }
      catch (e) {
        if (type === 'bech32m' && !/keypool|walletpassphrase|-1[23]\b/i.test(String(e))) {
          const a = await taprootHelp(e);
          // keys added: make the address again so it carries the label
          if (a && label) { try { return await rpc('getnewaddress', [label, 'bech32m']); } catch { return a; } }
          return a;
        }
        throw e;
      }
    }
    // Show an address straight away: an unused one the wallet already has, or a new one.
    const fresh = async () => {
      try { const address = await newAddress(''); if (!address) return; show({ address, amount: '', label: '', message: '' }); noteFor(address); el('rc-cap').textContent = 'New address · share it to get paid'; drawTab(); }
      catch (e) { toast(/keypool|walletpassphrase|-1[23]\b/i.test(String(e)) ? 'Unlock the wallet (click 🔒 in the status bar) to make a new address.' : String(e), 'error'); }
    };
    // Changing the type shows an unused address of that type, or makes one.
    el('rc-type').addEventListener('change', async () => {
      try {
        const list = await rpc('listreceivedbyaddress', [0, true]);
        const pick = (list || []).find((r) => !(r.amount > 0) && !/mining/i.test(r.label || '') && typeOf(r.address) === el('rc-type').value);
        if (pick) { show({ address: pick.address, amount: '', label: pick.label || '', message: '' }); noteFor(pick.address); }
        else await fresh();
      } catch { await fresh(); }
    });
    el('rc-fresh').addEventListener('click', fresh);
    (async () => {
      try {
        const list = await rpc('listreceivedbyaddress', [0, true]);
        const unused = (list || []).filter((r) => !(r.amount > 0) && !/mining/i.test(r.label || ''));
        const pick = unused.find((r) => typeOf(r.address) === el('rc-type').value) || unused.find((r) => typeOf(r.address) !== 'legacy') || unused[0];
        if (!alive || last) return;
        if (pick) { show({ address: pick.address, amount: '', label: pick.label || '', message: '' }); noteFor(pick.address); }
        else await fresh();
      } catch { if (alive && !last) { el('rc-qr').innerHTML = '<span>Open a wallet to see your address</span>'; } }
    })();
    el('rc-clear').addEventListener('click', () => { ['rc-label', 'rc-amt', 'rc-msg'].forEach((i) => { el(i).value = ''; }); });

    el('rc-new').addEventListener('click', async () => {
      const amt = el('rc-amt').value.trim();
      const bad = amt && (!AMOUNT_RE.test(amt) || !(+amt > 0));
      const f = root.querySelector('[data-f="amt"]'); f.classList.toggle('invalid', !!bad); $('.err', f).textContent = bad ? 'Up to 8 decimals, greater than 0.' : '';
      if (bad) return;
      try {
        const address = await newAddress(el('rc-label').value.trim());
        if (!address) return;
        noteFor(address);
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
            if (d.qr) { show({ address: d.qr, label: d.label }); noteFor(d.qr); }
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
