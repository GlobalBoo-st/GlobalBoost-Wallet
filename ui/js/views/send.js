// Send (Qt Send dialog parity): several recipients with labels and per-recipient
// "subtract fee", address book picker, paste globalboost: URIs, fee target or
// custom fee rate, Replace-By-Fee, coin control (inputs + custom change address),
// "Create Unsigned" PSBT, review step and one-shot unlock.
import { $, $$, esc, bsty, plain, modal, copy, debounce, tip, AMOUNT_RE, ADDR_RE, parseUri, passphraseIfNeeded, txUrls, openLink, short, int } from '../util.js';

const TARGETS = [[2, '~20 min (fast)'], [6, '~1 hour (normal)'], [12, '~2 hours'], [24, '~4 hours'], [144, '~1 day (cheap)'], [1008, '~1 week (cheapest)']];

export default {
  mount(root, { store, invoke, toast }) {
    const rpc = (method, params = []) => invoke('rpc', { method, params });
    const s = store.get().settings;
    const wo = s.walletOpts || {};
    let recipients = [{ address: '', amount: '', label: '', subtractFee: false }];
    let selected = new Map(); // coin control: "txid:vout" -> utxo
    let available = null;

    root.innerHTML = `
      <div class="page-head"><div><h1>Send</h1><div class="sub">BSTY · from wallet ${esc(s.wallet || 'default')}</div></div><div class="grow"></div>
        <button class="btn ghost" id="sd-uri" title="Paste a globalboost: payment link">Paste payment link</button></div>
      <div class="banner" id="sd-banner"><div class="msg" id="sd-msg"></div><button class="btn ghost small" id="sd-x" aria-label="Dismiss">✕</button></div>
      <div class="grid" style="grid-template-columns:minmax(0,640px) minmax(0,1fr);align-items:start">
        <form class="card pad config" id="sd-form" novalidate autocomplete="off">
          <div class="section-label">Pay to<span class="grow"></span><span class="hint mono" id="sd-avail"></span></div>
          <div id="sd-recipients" class="grid" style="gap:10px"></div>
          <div class="row"><button type="button" class="btn ghost fixed" id="sd-add">+ Add recipient</button><span></span><button type="button" class="btn ghost fixed" id="sd-clear">Clear all</button></div>
          <hr class="divider">
          <div class="section-label" style="margin:4px 0 0">Transaction fee${tip('Miners prioritise transactions that pay more per byte. Pick how fast you need it confirmed. The node estimates the fee.')}</div>
          <div class="row" style="align-items:flex-end">
            <div class="field"><label for="sd-target">Confirmation target</label>
              <select id="sd-target">${TARGETS.map(([b, l]) => `<option value="${b}">${l} · ${b} blocks</option>`).join('')}</select></div>
            <div class="field" style="flex:0 0 180px"><label for="sd-feerate">or custom fee (sat/vB)</label><input id="sd-feerate" class="mono" type="text" inputmode="decimal" placeholder="auto"></div>
          </div>
          <div class="hint" id="sd-fee-est"></div>
          <label class="check"><input type="checkbox" id="sd-rbf"> Allow fee bump (Replace-By-Fee)${tip('Lets you raise the fee later from Transactions if it is slow to confirm.')}</label>
          <div id="sd-cc" ${wo.coinControl ? '' : 'hidden'}>
            <hr class="divider">
            <div class="section-label" style="margin:8px 0">Coin control${tip('Choose exactly which coins (inputs) to spend and where change goes. Turn this off in Settings → Wallet.')}<span class="grow"></span><button type="button" class="btn small" id="sd-inputs">Choose inputs…</button></div>
            <div class="hint" id="sd-cc-sum">Automatically selected</div>
            <div class="field" style="margin-top:8px"><label for="sd-change">Custom change address (optional)</label><input id="sd-change" class="mono" type="text" placeholder="leave empty for a new change address"></div>
          </div>
          <div class="row" style="margin-top:6px">
            <span></span>
            ${wo.psbtControls ? '<button type="button" class="btn fixed" id="sd-psbt">Create unsigned (PSBT)</button>' : ''}
            <button type="submit" class="btn primary fixed" id="sd-go">Review payment</button>
          </div>
        </form>
        <div class="grid" style="gap:12px">
          <div class="card pad">
            <div class="section-label">Before you send</div>
            <ul class="muted" style="margin:0;padding-left:18px;line-height:1.7;font-size:14px">
              <li>Check the address character by character. Payments can't be reversed.</li>
              <li><b>Subtract fee</b> takes the fee out of that recipient's amount, so they receive slightly less.</li>
              <li>If your wallet is encrypted, you'll enter the passphrase in the review step. It unlocks the wallet for this payment only.</li>
              <li>Paste a <span class="mono">globalboost:</span> payment link to fill everything in at once.</li>
            </ul>
          </div>
          <div class="card pad"><div class="section-label">Recent recipients</div><div id="sd-recent" class="muted">—</div></div>
        </div>
      </div>`;
    const el = (id) => $('#' + id, root);
    const banner = (t, kind) => { el('sd-msg').innerHTML = t; el('sd-banner').dataset.kind = kind; el('sd-banner').classList.add('show'); };
    el('sd-x').addEventListener('click', () => el('sd-banner').classList.remove('show'));
    el('sd-rbf').checked = s.node?.walletRbf !== false;
    el('sd-target').value = String(TARGETS.find(([b]) => b === wo.confTarget)?.[0] || 6);

    rpc('getbalances').then((b) => { available = b.mine.trusted; el('sd-avail').textContent = `Available ${bsty(available)}`; }).catch(() => { el('sd-avail').textContent = 'balance unavailable'; });
    rpc('listlabels', ['send']).then(async (labels) => {
      const rows = [];
      for (const l of labels.slice(0, 8)) {
        const m = await rpc('getaddressesbylabel', [l]).catch(() => ({}));
        for (const [a, v] of Object.entries(m)) if (v.purpose === 'send') rows.push([l, a]);
      }
      el('sd-recent').innerHTML = rows.length ? rows.slice(0, 8).map(([l, a]) => `<div style="display:flex;gap:8px;align-items:center;padding:4px 0"><b style="flex:0 0 auto">${esc(l)}</b><span class="addr muted" style="flex:1">${esc(short(a, 8))}</span><button class="btn ghost small" data-use="${esc(a)}" data-label="${esc(l)}">Use</button></div>`).join('') : 'Labels you give recipients are saved in your address book and listed here.';
    }).catch(() => {});
    el('sd-recent').addEventListener('click', (e) => { const a = e.target.dataset?.use; if (a) { const r = recipients.find((x) => !x.address) || (recipients.push({ address: '', amount: '', label: '', subtractFee: false }), recipients[recipients.length - 1]); r.address = a; r.label = e.target.dataset.label; draw(); } });

    const estimate = debounce(async () => {
      if (!el('sd-feerate')) return; // page left
      if (el('sd-feerate').value.trim()) { el('sd-fee-est').textContent = `Custom: ${el('sd-feerate').value.trim()} sat/vB`; return; }
      try { const f = await rpc('estimatesmartfee', [+el('sd-target').value]); if (!el('sd-fee-est')) return; el('sd-fee-est').textContent = f.feerate ? `Estimated ${(f.feerate * 1e5).toFixed(1)} sat/vB (${f.feerate} BSTY/kvB)` : 'Not enough data yet; the node will use its fallback fee.'; } catch { el('sd-fee-est').textContent = ''; }
    }, 200);
    el('sd-target').addEventListener('change', estimate);
    el('sd-feerate').addEventListener('input', estimate);
    estimate();

    function draw() {
      el('sd-recipients').innerHTML = recipients.map((r, i) => `
        <div class="recipient" data-i="${i}">
          ${recipients.length > 1 ? `<button type="button" class="btn ghost small rm" data-rm="${i}" aria-label="Remove recipient">✕</button>` : ''}
          <div class="field" data-f="a${i}"><label>Address ${recipients.length > 1 ? i + 1 : ''}</label><input class="mono" data-k="address" type="text" placeholder="Y… / X… / gb1… or globalboost: link" spellcheck="false" value="${esc(r.address)}"><div class="err"></div></div>
          <div class="row">
            <div class="field" data-f="m${i}"><label>Amount (BSTY)</label><input class="mono" data-k="amount" type="text" inputmode="decimal" placeholder="0.00000000" value="${esc(r.amount)}"><div class="err"></div></div>
            <div class="field"><label>Label (saved to address book)</label><input data-k="label" type="text" maxlength="80" value="${esc(r.label)}"></div>
          </div>
          <div class="row"><label class="check"><input type="checkbox" data-k="subtractFee" ${r.subtractFee ? 'checked' : ''}> Subtract fee from amount</label>${i === 0 ? '<button type="button" class="btn ghost small fixed" data-max="0">Use available</button>' : '<span></span>'}</div>
        </div>`).join('');
    }
    draw();
    el('sd-recipients').addEventListener('input', (e) => {
      const box = e.target.closest('.recipient'); if (!box) return;
      const r = recipients[+box.dataset.i]; const k = e.target.dataset.k;
      if (k === 'subtractFee') r.subtractFee = e.target.checked;
      else if (k) r[k] = e.target.value;
      if (k === 'address') {
        const u = parseUri(e.target.value);
        if (u && !u.error && e.target.value.includes(':')) { Object.assign(r, { address: u.address, amount: u.amount || r.amount, label: u.label || r.label }); draw(); }
      }
      soon();
    });
    el('sd-recipients').addEventListener('click', (e) => {
      if (e.target.dataset.rm) { recipients.splice(+e.target.dataset.rm, 1); draw(); }
      if (e.target.dataset.max && available != null) { recipients[0].amount = available.toFixed(8); recipients[0].subtractFee = true; draw(); }
    });
    el('sd-add').addEventListener('click', () => { recipients.push({ address: '', amount: '', label: '', subtractFee: false }); draw(); });
    el('sd-clear').addEventListener('click', () => { recipients = [{ address: '', amount: '', label: '', subtractFee: false }]; selected.clear(); el('sd-cc-sum').textContent = 'Automatically selected'; draw(); });
    el('sd-uri').addEventListener('click', async () => {
      let text = '';
      try { text = await navigator.clipboard.readText(); } catch { /* permission */ }
      const u = parseUri(text);
      if (!u || u.error) { toast(u?.error || 'The clipboard has no globalboost: payment link or address.', 'error'); return; }
      recipients = [{ address: u.address, amount: u.amount || '', label: u.label || '', subtractFee: false }]; draw();
      if (u.message) toast(`Message from payee: ${u.message}`);
    });

    const setErr = (f, m) => { const b = root.querySelector(`[data-f="${f}"]`); if (!b) return; b.classList.toggle('invalid', !!m); $('.err', b).textContent = m || ''; };
    async function check(strict) {
      if (!el('sd-form')) return false; // page left
      let ok = true; let total = 0;
      for (const [i, r] of recipients.entries()) {
        const a = r.address.trim();
        if (a || strict) {
          let valid = ADDR_RE.test(a);
          try { valid = (await rpc('validateaddress', [a])).isvalid; } catch { /* offline: regex */ }
          if (!el('sd-form')) return false;
          const dup = recipients.findIndex((x) => x.address.trim() === a) !== i;
          setErr(`a${i}`, !a ? 'Enter an address.' : !valid ? 'Not a valid GlobalBoost address.' : dup ? 'Duplicate address.' : '');
          ok &&= !!a && valid && !dup;
        }
        if (r.amount || strict) {
          const bad = !AMOUNT_RE.test(r.amount.trim()) || !(+r.amount > 0);
          setErr(`m${i}`, bad ? 'Enter an amount greater than 0 with at most 8 decimals.' : '');
          ok &&= !bad; total += +r.amount || 0;
        }
      }
      if (strict && available != null && total > available + 1e-9 && !selected.size) { banner(`The total ${esc(bsty(total))} is more than your available ${esc(bsty(available))}.`, 'error'); ok = false; }
      const fr = el('sd-feerate').value.trim();
      if (fr && !(+fr > 0 && +fr <= 10000)) { banner('Custom fee must be between 0 and 10000 sat/vB.', 'error'); ok = false; }
      return ok;
    }
    const soon = debounce(() => check(false), 300);

    // coin control picker
    el('sd-inputs')?.addEventListener('click', async () => {
      let utxos = [];
      try { utxos = await rpc('listunspent', [0]); } catch (e) { toast(String(e), 'error'); return; }
      const res = await modal(`<h2>Choose inputs</h2>
        <div class="scroll" style="max-height:420px;overflow:auto"><table class="data utxo-table"><thead><tr><th></th><th>Label / address</th><th class="num">Amount</th><th class="num">Confirmations</th></tr></thead><tbody>
        ${utxos.map((u) => { const k = `${u.txid}:${u.vout}`; return `<tr><td><label class="check"><input type="checkbox" data-k="${esc(k)}" ${selected.has(k) ? 'checked' : ''}></label></td><td>${esc(u.label || '')}<div class="addr muted">${esc(short(u.address, 12))}</div></td><td class="num">${esc(bsty(u.amount))}</td><td class="num">${int(u.confirmations)}</td></tr>`; }).join('') || '<tr><td colspan="4" class="empty">No spendable coins.</td></tr>'}
        </tbody></table></div>
        <div class="actions"><span class="muted mono" id="cc-total" style="margin-right:auto;align-self:center"></span><button class="btn" data-x="clear">Automatic</button><button class="btn primary" data-x="ok">Use selected</button></div>`,
      { wide: true, onMount: (box, close) => {
        const upd = () => { const sum = $$('input[data-k]:checked', box).reduce((a, c) => a + (utxos.find((u) => `${u.txid}:${u.vout}` === c.dataset.k)?.amount || 0), 0); $('#cc-total', box).textContent = `Selected ${bsty(sum)}`; };
        box.addEventListener('change', upd); upd();
        box.addEventListener('click', (e) => { const x = e.target.dataset?.x; if (x) close(x === 'ok' ? $$('input[data-k]:checked', box).map((c) => c.dataset.k) : x === 'clear' ? [] : null); });
      } });
      if (!res) return;
      selected = new Map(res.map((k) => [k, utxos.find((u) => `${u.txid}:${u.vout}` === k)]));
      const sum = [...selected.values()].reduce((a, u) => a + u.amount, 0);
      el('sd-cc-sum').textContent = selected.size ? `${selected.size} input(s) selected · ${bsty(sum)}` : 'Automatically selected';
    });

    const request = (psbtOnly, passphrase) => ({
      recipients: recipients.map((r) => ({ address: r.address.trim(), amount: r.amount.trim(), label: r.label.trim(), subtractFee: r.subtractFee })),
      confTarget: +el('sd-target').value,
      feeRate: el('sd-feerate').value.trim() || null,
      replaceable: el('sd-rbf').checked,
      inputs: [...selected.keys()].map((k) => { const [txid, vout] = k.split(':'); return { txid, vout: +vout }; }),
      changeAddress: el('sd-change')?.value.trim() || null,
      psbtOnly,
      passphrase: passphrase || null,
    });

    el('sd-psbt')?.addEventListener('click', async () => {
      if (!(await check(true))) return;
      try {
        const r = await invoke('wallet_send', { request: request(true) });
        banner(`Unsigned transaction (PSBT) created. Sign it on the PSBT page or with your signing device. <button class="btn ghost small" id="sd-cp">Copy PSBT</button> <a href="#psbt" class="btn ghost small" id="sd-open">Open PSBT page</a>`, 'success');
        sessionStorage.setItem('gb-psbt', r.psbt || '');
        $('#sd-cp', root)?.addEventListener('click', () => copy(r.psbt));
      } catch (e) { banner(esc(String(e)), 'error'); }
    });

    el('sd-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      el('sd-banner').classList.remove('show');
      if (!(await check(true))) return;
      const total = recipients.reduce((a, r) => a + +r.amount, 0);
      const fee = el('sd-feerate').value.trim() ? `${el('sd-feerate').value.trim()} sat/vB (custom)` : `target ${el('sd-target').selectedOptions[0].textContent}`;
      const go = await modal(`
        <h2>Review payment</h2>
        <table class="data"><thead><tr><th>To</th><th class="num">Amount</th></tr></thead><tbody>
        ${recipients.map((r) => `<tr><td>${r.label ? `<b>${esc(r.label)}</b><br>` : ''}<span class="addr">${esc(r.address.trim())}</span>${r.subtractFee ? '<div class="muted" style="font-size:12px">fee subtracted from this amount</div>' : ''}</td><td class="num">${esc(bsty(+r.amount, { mask: false }))}</td></tr>`).join('')}
        </tbody></table>
        <dl class="kv" style="margin-top:12px"><dt>Total</dt><dd>${esc(bsty(total, { mask: false }))} + fee</dd><dt>Fee</dt><dd>${esc(fee)}</dd><dt>Fee bump</dt><dd>${el('sd-rbf').checked ? 'allowed (RBF)' : 'off'}</dd>${selected.size ? `<dt>Inputs</dt><dd>${selected.size} chosen</dd>` : ''}</dl>
        <div class="actions"><button class="btn" data-x="0">Cancel</button><button class="btn primary" data-x="1" autofocus>Send ${esc(bsty(total, { mask: false }))}</button></div>`,
      { wide: recipients.length > 1, onMount: (box, close) => box.addEventListener('click', (ev) => { const x = ev.target.dataset?.x; if (x) close(x === '1'); }) });
      if (!go) return;
      const pp = await passphraseIfNeeded((m, p) => rpc(m, p), 'send this payment');
      if (pp === null) return;
      el('sd-go').disabled = true; el('sd-go').textContent = 'Sending…';
      try {
        const r = await invoke('wallet_send', { request: request(false, pp) });
        const links = txUrls(r.txid).map((u, i) => `<button class="btn ghost small" data-open="${esc(u)}">Explorer ${i + 1} ↗</button>`).join('');
        banner(`Sent. Transaction <span class="addr">${esc(r.txid)}</span> <button class="btn ghost small" id="sd-copy">Copy txid</button> ${links}`, 'success');
        $('#sd-copy', root)?.addEventListener('click', () => copy(r.txid));
        $$('[data-open]', root).forEach((b) => b.addEventListener('click', () => openLink(b.dataset.open)));
        toast('Payment sent', 'ok');
        recipients = [{ address: '', amount: '', label: '', subtractFee: false }]; selected.clear(); draw();
        rpc('getbalances').then((b) => { available = b.mine.trusted; el('sd-avail').textContent = `Available ${bsty(available)}`; }).catch(() => {});
      } catch (err) { banner(esc(String(err)), 'error'); }
      el('sd-go').disabled = false; el('sd-go').textContent = 'Review payment';
    });

    // Prefill from a payment link opened elsewhere (Receive page "Pay this", Address book "Send")
    const pre = sessionStorage.getItem('gb-send-prefill');
    if (pre) { sessionStorage.removeItem('gb-send-prefill'); const u = parseUri(pre); if (u && !u.error) { recipients = [{ address: u.address, amount: u.amount || '', label: u.label || '', subtractFee: false }]; draw(); } }
    void plain;
  },
  unmount() {},
};
