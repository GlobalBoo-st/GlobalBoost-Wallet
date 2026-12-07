// Send: validated address/amount, review modal, optional one-shot unlock.
import { $, esc, bsty, modal, copy, debounce } from '../util.js';

const AMOUNT = /^(\d+(\.\d{0,8})?|\.\d{1,8})$/;

export default {
  mount(root, { store, invoke, toast }) {
    root.innerHTML = `
      <div class="page-head"><div><h1>Send</h1><div class="sub">BSTY · from wallet <span id="sd-wallet"></span></div></div></div>
      <div class="banner" id="sd-banner"><div class="msg" id="sd-msg"></div><button class="btn ghost small" id="sd-x">✕</button></div>
      <div class="grid" style="grid-template-columns:minmax(0,560px) minmax(0,1fr);align-items:start">
        <form class="card pad config" id="sd-form" novalidate autocomplete="off">
          <div class="section-label">Payment</div>
          <div class="field" data-f="address"><label for="sd-addr">Pay to</label><input id="sd-addr" class="mono" type="text" placeholder="Y… / X… / gb1…" spellcheck="false"><div class="err"></div></div>
          <div class="row">
            <div class="field" data-f="amount"><label for="sd-amt">Amount (BSTY)</label><input id="sd-amt" class="mono" type="text" inputmode="decimal" placeholder="0.00000000"><div class="err"></div></div>
            <div class="field fixed" style="justify-content:flex-end"><button type="button" class="btn" id="sd-max">Use available</button></div>
          </div>
          <label class="check"><input type="checkbox" id="sd-sub"> Subtract fee from amount</label>
          <div class="field"><label for="sd-note">Note to self (optional)</label><input id="sd-note" type="text" maxlength="120"></div>
          <div class="row" style="margin-top:4px"><span class="muted mono" id="sd-avail" style="align-self:center;font-size:11.5px"></span><button type="submit" class="btn primary fixed" id="sd-go">Review payment</button></div>
        </form>
        <div class="card pad">
          <div class="section-label">Before you send</div>
          <ul class="muted" style="margin:0;padding-left:18px;line-height:1.7;font-size:12.5px">
            <li>Check the address character by character. Transactions can't be reversed.</li>
            <li>The node estimates the fee. <b>Subtract fee</b> pays the fee out of the amount.</li>
            <li>If the wallet is encrypted, you'll enter the passphrase in the review step. It unlocks the wallet for this one payment only and is never stored.</li>
          </ul>
        </div>
      </div>`;
    const el = (id) => $('#' + id, root);
    el('sd-wallet').textContent = store.get().settings.wallet || 'default';
    const banner = (t, kind) => { el('sd-msg').innerHTML = t; el('sd-banner').dataset.kind = kind; el('sd-banner').classList.add('show'); };
    el('sd-x').addEventListener('click', () => el('sd-banner').classList.remove('show'));

    let available = null;
    invoke('rpc', { method: 'getbalances' }).then((b) => { available = b.mine.trusted; el('sd-avail').textContent = `Available ${bsty(available)} BSTY`; }).catch(() => { el('sd-avail').textContent = 'Balance unavailable (node offline?)'; });
    el('sd-max').addEventListener('click', () => { if (available != null) { el('sd-amt').value = available.toFixed(8); el('sd-sub').checked = true; check(); } });

    const setErr = (f, m) => { const b = root.querySelector(`[data-f="${f}"]`); b.classList.toggle('invalid', !!m); $('.err', b).textContent = m || ''; };
    const check = async (strict) => {
      let ok = true;
      const a = el('sd-addr').value.trim(), amt = el('sd-amt').value.trim();
      if (a || strict) {
        let valid = false;
        try { valid = (await invoke('rpc', { method: 'validateaddress', params: [a] })).isvalid; } catch { valid = /^([XYxy][1-9A-HJ-NP-Za-km-z]{33}|gb1[02-9ac-hj-np-z]{8,87})$/.test(a); }
        setErr('address', valid ? '' : a ? 'Not a valid GlobalBoost address.' : 'Enter an address.'); ok &&= valid;
      }
      if (amt || strict) {
        let m = '';
        if (!AMOUNT.test(amt) || !(+amt > 0)) m = 'Enter an amount greater than 0 with at most 8 decimals.';
        else if (available != null && +amt > available + 1e-9) m = `More than your available ${bsty(available)} BSTY.`;
        setErr('amount', m); ok &&= !m;
      }
      return ok;
    };
    const soon = debounce(() => check(false), 300);
    el('sd-addr').addEventListener('input', soon);
    el('sd-amt').addEventListener('input', soon);

    el('sd-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!(await check(true))) return;
      const address = el('sd-addr').value.trim(), amount = el('sd-amt').value.trim(), sub = el('sd-sub').checked, note = el('sd-note').value.trim();
      let encrypted = false;
      try { encrypted = (await invoke('rpc', { method: 'getwalletinfo' })).unlocked_until !== undefined; } catch { /* assume not */ }
      const go = await modal(`
        <h2>Review payment</h2>
        <dl class="kv"><dt>To</dt><dd>${esc(address)}</dd><dt>Amount</dt><dd>${esc(bsty(+amount))} BSTY</dd><dt>Fee</dt><dd>${sub ? 'subtracted from amount' : 'added on top (node estimate)'}</dd>${note ? `<dt>Note</dt><dd>${esc(note)}</dd>` : ''}</dl>
        ${encrypted ? `<div class="field" style="margin-top:14px"><label for="pp">Wallet passphrase</label><input id="pp" type="password" autofocus autocomplete="off"></div>` : ''}
        <div class="actions"><button class="btn" data-x="0">Cancel</button><button class="btn primary" data-x="1" ${encrypted ? '' : 'autofocus'}>Send ${esc(bsty(+amount))} BSTY</button></div>`,
      { onMount: (box, close) => box.addEventListener('click', (ev) => { const x = ev.target.dataset?.x; if (x) close(x === '1' ? { pp: $('#pp', box)?.value || null } : null); }) });
      if (!go) return;
      el('sd-go').disabled = true; el('sd-go').textContent = 'Sending…';
      try {
        const txid = await invoke('wallet_send', { address, amount, subtractFee: sub, passphrase: go.pp, comment: note || null });
        banner(`Sent. Transaction <span class="addr">${esc(txid)}</span> <button class="btn ghost small" id="sd-copy">Copy txid</button>`, 'success');
        $('#sd-copy', root)?.addEventListener('click', () => copy(txid));
        toast('Payment sent', 'ok');
        el('sd-form').reset();
      } catch (err) { banner(esc(String(err)), 'error'); }
      el('sd-go').disabled = false; el('sd-go').textContent = 'Review payment';
    });
  },
  unmount() {},
};
