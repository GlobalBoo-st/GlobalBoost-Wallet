// Send (Qt Send dialog parity): several recipients with labels and per-recipient
// "subtract fee", address book picker, paste globalboost: URIs, fee target or
// custom fee rate, Replace-By-Fee, coin control (inputs + custom change address),
// "Create Unsigned" PSBT, review step and one-shot unlock.
import { $, $$, esc, bsty, plain, modal, ask, copy, debounce, tip, AMOUNT_RE, ADDR_RE, parseUri, txUrls, openLink, short, int } from '../util.js';
import { unlockDialog, isWrongPass } from '../unlock.js';

const TARGETS = [[2, '~20 min (fast)'], [6, '~1 hour (normal)'], [12, '~2 hours'], [24, '~4 hours'], [144, '~1 day (cheap)'], [1008, '~1 week (cheapest)']];

export default {
  mount(root, { store, invoke, toast }) {
    const rpc = (method, params = []) => invoke('rpc', { method, params });
    const s = store.get().settings;
    const wo = s.walletOpts || {};
    let recipients = [{ address: '', amount: '', label: '', subtractFee: false }];
    let selected = new Map(); // coin control: "txid:vout" -> utxo
    let available = null;
    let alive = true;
    this._cleanup = () => { alive = false; };
    // Amounts on this page are typed in BSTY, so show balances in BSTY too.
    const B = (n, o = {}) => bsty(n, { ...o, as: 'BSTY' });
    const showAvail = () => { if (alive && el('sd-avail')) el('sd-avail').textContent = available == null ? 'balance unavailable' : `Available ${B(available)}`; };
    // Spendable now: coins the wallet would actually use (locked and protected coins don't count).
    const loadAvail = () => rpc('listunspent', [0]).then((list) => { available = Math.round((list || []).filter((u) => u.safe !== false).reduce((a, u) => a + u.amount * 1e8, 0)) / 1e8; showAvail(); })
      .catch(() => rpc('getbalances').then((b) => { available = b.mine.trusted; showAvail(); }).catch(() => showAvail()));
    let allowUnchecked = false; // set once the person agrees to send though coins couldn't be checked
    const uncheckedOk = async (err) => {
      if (!/^UNCHECKED:/.test(String(err).replace(/^Error:\s*/, ''))) return false;
      const r = await ask({ title: 'Send without checking for inscriptions?', body: `<p>${esc(String(err).replace(/^(Error:\s*)?UNCHECKED:\s*/, ''))}</p><p>If none of your coins hold inscriptions or runes, it\u2019s safe to go ahead. Otherwise wait, or choose the coins yourself.</p>`, ok: 'Send anyway', danger: true });
      if (r) allowUnchecked = true;
      return !!r;
    };
    const ccSum = () => { const sum = [...selected.values()].reduce((a, u) => a + u.amount, 0); if (alive && el('sd-cc-sum')) el('sd-cc-sum').textContent = selected.size ? `${selected.size} input(s) selected · ${B(sum)}` : 'Automatically selected'; };
    this.refreshAmounts = () => { showAvail(); ccSum(); };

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
          <label class="check"><input type="checkbox" id="sd-rbf"> Let me speed this up later if it’s slow (Replace-By-Fee)${tip('Lets you raise the fee later from Transactions if it is slow to confirm.')}</label>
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
    const banner = (t, kind, src = '') => { if (!alive) return; el('sd-msg').innerHTML = t; el('sd-banner').dataset.kind = kind; el('sd-banner').dataset.src = src; el('sd-banner').classList.add('show'); };
    el('sd-x').addEventListener('click', () => el('sd-banner').classList.remove('show'));
    el('sd-rbf').checked = s.node?.walletRbf !== false;
    el('sd-target').value = String(TARGETS.find(([b]) => b === wo.confTarget)?.[0] || 6);

    loadAvail();
    rpc('listlabels', ['send']).then(async (labels) => {
      const rows = [];
      for (const l of labels.slice(0, 8)) {
        const m = await rpc('getaddressesbylabel', [l]).catch(() => ({}));
        for (const [a, v] of Object.entries(m)) if (v.purpose === 'send') rows.push([l, a]);
      }
      if (!alive) return;
      el('sd-recent').innerHTML = rows.length ? rows.slice(0, 8).map(([l, a]) => `<div style="display:flex;gap:8px;align-items:center;padding:4px 0"><b style="flex:0 0 auto">${esc(l)}</b><span class="addr muted" style="flex:1">${esc(short(a, 8))}</span><button class="btn ghost small" data-use="${esc(a)}" data-label="${esc(l)}">Use</button></div>`).join('') : 'Labels you give recipients are saved in your address book and listed here.';
    }).catch(() => {});
    el('sd-recent').addEventListener('click', (e) => { const a = e.target.dataset?.use; if (a) { const r = recipients.find((x) => !x.address) || (recipients.push({ address: '', amount: '', label: '', subtractFee: false }), recipients[recipients.length - 1]); r.address = a; r.label = e.target.dataset.label; draw(); } });

    const estimate = debounce(async () => {
      if (!el('sd-feerate')) return; // page left
      if (el('sd-feerate').value.trim()) { el('sd-fee-est').textContent = `Custom: ${el('sd-feerate').value.trim()} sat/vB`; return; }
      try { const f = await rpc('estimatesmartfee', [+el('sd-target').value]); if (!alive || !el('sd-fee-est')) return; el('sd-fee-est').textContent = f.feerate ? `Estimated ${(f.feerate * 1e5).toFixed(1)} sat/vB (${f.feerate} BSTY/kvB)` : 'Not enough data yet; the node will use its fallback fee.'; } catch { if (alive && el('sd-fee-est')) el('sd-fee-est').textContent = ''; }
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
          <div class="row"><label class="check"><input type="checkbox" data-k="subtractFee" ${r.subtractFee ? 'checked' : ''}> Take the fee out of this amount (recipient gets slightly less)</label>${i === 0 ? '<button type="button" class="btn ghost small fixed" data-max="0">Use available</button>' : '<span></span>'}</div>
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
    el('sd-clear').addEventListener('click', () => { recipients = [{ address: '', amount: '', label: '', subtractFee: false }]; selected.clear(); ccSum(); draw(); });
    el('sd-uri').addEventListener('click', async () => {
      let text = '';
      try { text = await navigator.clipboard.readText(); } catch { /* permission */ }
      const u = parseUri(text);
      if (!u || u.error) { toast(u?.error || 'The clipboard has no globalboost: payment link or address.', 'error'); return; }
      recipients = [{ address: u.address, amount: u.amount || '', label: u.label || '', subtractFee: false }]; draw();
      if (u.message) toast(`Message from payee: ${u.message}`);
    });

    const setErr = (f, m) => { const b = root.querySelector(`[data-f="${f}"]`); if (!b) return; b.classList.toggle('invalid', !!m); $('.err', b).textContent = m || ''; };
    let strictAt = 0;
    async function check(strict) {
      if (!alive || !el('sd-form')) return false; // page left
      // Errors from an earlier check clear themselves once the input is fixed.
      // (a background re-check right after Review must not wipe the message Review just showed)
      if (el('sd-banner').dataset.src === 'check' && (strict || Date.now() - strictAt > 1500)) el('sd-banner').classList.remove('show');
      if (strict) strictAt = Date.now();
      let ok = true; let total = 0;
      for (const [i, r] of recipients.entries()) {
        const a = r.address.trim();
        if (a || strict) {
          let valid = ADDR_RE.test(a);
          let info = null;
          try { info = await rpc('validateaddress', [a]); valid = info.isvalid; } catch { /* offline: regex */ }
          if (!alive || !el('sd-form')) return false;
          // bech32 (gb1…) is case-insensitive; Base58 addresses are not.
          const norm = (x) => (/^gb1/i.test(x) ? x.toLowerCase() : x);
          const dup = recipients.findIndex((x) => norm(x.address.trim()) === norm(a)) !== i;
          setErr(`a${i}`, !a ? 'Enter an address.' : !valid ? 'Not a valid GlobalBoost address.' : dup ? 'Duplicate address.' : '');
          ok &&= !!a && valid && !dup;
          // a green confirmation once the address checks out, with its kind
          const box = root.querySelector(`[data-f="a${i}"]`);
          if (box) {
            let note = $('.ok-note', box);
            if (!note) { note = document.createElement('div'); note.className = 'ok-note'; box.appendChild(note); }
            const kind = /^gb1p/i.test(a) ? 'Taproot' : /^gb1/i.test(a) ? 'Native SegWit' : /^[xy]/.test(a) ? 'Script (P2SH)' : 'Legacy';
            note.textContent = a && valid && !dup ? `✓ Valid GlobalBoost address · ${kind}` : '';
          }
        }
        if (r.amount || strict) {
          const bad = !AMOUNT_RE.test(r.amount.trim()) || !(+r.amount > 0);
          setErr(`m${i}`, bad ? 'Enter an amount greater than 0 with at most 8 decimals.' : '');
          ok &&= !bad; total += +r.amount || 0;
        }
      }
      if (strict && available != null && total > available + 1e-9 && !selected.size) { banner(`The total ${esc(B(total))} is more than your available ${esc(B(available))}.`, 'error', 'check'); ok = false; }
      const fr = el('sd-feerate').value.trim();
      if (fr && !(+fr > 0 && +fr <= 10000)) { banner('Custom fee must be between 0 and 10000 sat/vB.', 'error', 'check'); ok = false; }
      return ok;
    }
    const soon = debounce(() => check(false), 300);

    // coin control picker
    el('sd-inputs')?.addEventListener('click', async () => {
      // Inscription-aware: coins holding inscriptions or runes, and coins set aside, are shown but can't be picked.
      let utxos = [], checked = true;
      try {
        const r = await invoke('wallet_coins');
        checked = r.checked;
        utxos = r.coins.map((c) => ({ ...c, amount: c.value / 1e8, why: c.inscriptions.length ? 'Holds an inscription' : c.runes.length ? 'Holds runes' : c.locked ? (r.checked ? 'Set aside' : 'Locked') : '' }));
        // a chosen coin that has since become protected or set aside (or is gone) is dropped
        for (const k of [...selected.keys()]) { const u = utxos.find((x) => `${x.txid}:${x.vout}` === k); if (!u || u.why) selected.delete(k); }
        ccSum();
      } catch {
        try { utxos = await rpc('listunspent', [0]); checked = false; } catch (e) { toast(String(e), 'error'); return; }
      }
      const res = await modal(`<h2>Choose inputs</h2>
        ${checked ? '' : '<div class="banner show" data-kind="warning"><div class="msg">Couldn\u2019t check these coins for inscriptions. Pick only coins you know are plain BSTY.</div></div>'}
        <div class="scroll" style="max-height:420px;overflow:auto"><table class="data utxo-table"><thead><tr><th></th><th>Label / address</th><th class="num">Amount</th><th class="num">Confirmations</th></tr></thead><tbody>
        ${utxos.map((u) => { const k = `${u.txid}:${u.vout}`; return `<tr${u.why ? ' class="dim"' : ''}><td><label class="check"><input type="checkbox" data-k="${esc(k)}" ${selected.has(k) && !u.why ? 'checked' : ''} ${u.why ? 'disabled' : ''}></label></td><td>${esc(u.label || '')}${u.why ? ` <span class="coin-chip${u.locked && !u.inscriptions?.length && !u.runes?.length ? '' : ' ins'}">${esc(u.why)}</span>` : u.checked === false && u.confirmations ? ' <span class="coin-chip warn">Not checked yet</span>' : ''}<div class="addr muted">${esc(short(u.address, 12))}</div></td><td class="num">${esc(B(u.amount))}</td><td class="num">${int(u.confirmations)}</td></tr>`; }).join('') || '<tr><td colspan="4" class="empty">No spendable coins.</td></tr>'}
        </tbody></table></div>
        <p class="muted small" style="margin:8px 0 0">Coins with inscriptions or runes are protected and can\u2019t be spent from here. Manage them on the Coins page.</p>
        <div class="actions"><span class="muted mono" id="cc-total" style="margin-right:auto;align-self:center"></span><button class="btn" data-x="clear">Automatic</button><button class="btn primary" data-x="ok">Use selected</button></div>`,
      { wide: true, onMount: (box, close) => {
        const upd = () => { const sum = $$('input[data-k]:checked', box).reduce((a, c) => a + (utxos.find((u) => `${u.txid}:${u.vout}` === c.dataset.k)?.amount || 0), 0); $('#cc-total', box).textContent = `Selected ${B(sum)}`; };
        box.addEventListener('change', upd); upd();
        box.addEventListener('click', (e) => { const x = e.target.dataset?.x; if (x) close(x === 'ok' ? $$('input[data-k]:checked', box).map((c) => c.dataset.k) : x === 'clear' ? [] : null); });
      } });
      if (!res) return;
      if (!alive) return;
      selected = new Map(res.map((k) => [k, utxos.find((u) => `${u.txid}:${u.vout}` === k)]));
      ccSum();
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
      allowUnchecked,
    });

    el('sd-psbt')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget; if (btn.disabled) return;
      btn.disabled = true;
      try { if (!(await check(true))) return; } finally { btn.disabled = false; }
      try {
        let r;
        try { r = await invoke('wallet_send', { request: request(true) }); } catch (err) { if (await uncheckedOk(err)) r = await invoke('wallet_send', { request: request(true) }); else throw err; }
        banner(`Unsigned transaction (PSBT) created. Sign it on the PSBT page or with your signing device. <button class="btn ghost small" id="sd-cp">Copy PSBT</button> <a href="#psbt" class="btn ghost small" id="sd-open">Open PSBT page</a>`, 'success');
        sessionStorage.setItem('gb-psbt', r.psbt || '');
        $('#sd-cp', root)?.addEventListener('click', () => copy(r.psbt));
      } catch (e) { banner(esc(String(e)), 'error'); }
    });

    let busy = false;
    el('sd-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return; // a second Enter/click while the first is still being checked
      busy = true;
      try { await submit(); } finally { busy = false; if (alive && el('sd-go')) { el('sd-go').disabled = false; el('sd-go').textContent = 'Review payment'; } }
    });
    async function submit() {
      el('sd-banner').classList.remove('show');
      if (!(await check(true))) return;
      const total = recipients.reduce((a, r) => a + +r.amount, 0);
      const fee = el('sd-feerate').value.trim() ? `${el('sd-feerate').value.trim()} sat/vB (custom)` : `target ${el('sd-target').selectedOptions[0].textContent}`;
      // The exact fee: the node funds the payment without sending it (no passphrase needed).
      let q = null;
      el('sd-go').disabled = true; el('sd-go').textContent = 'Working out the fee…';
      try { q = await invoke('wallet_quote', { request: request(false) }); } catch (e) {
        if (/insufficient|not enough/i.test(String(e))) { banner(`Not enough spendable BSTY for this payment and its fee. ${esc(String(e).replace(/^node error -?\d+:\s*/i, ''))}`, 'error', 'check'); return; }
        q = null; // older node or other problem: fall back to the estimate
      } finally { if (alive && el('sd-go')) el('sd-go').textContent = 'Review payment'; }
      if (!alive) return;
      const feeAmt = q && Number.isFinite(+q.fee) ? +q.fee : null;
      const subN = recipients.filter((r) => r.subtractFee).length;
      const charged = feeAmt == null ? null : subN ? total : total + feeAmt;
      const px = store.get().price?.lastUsd;
      const usd = (n) => (!px ? '' : n * px < 0.01 ? ' <span class="muted">(&lt; $0.01)</span>' : ` <span class="muted">(≈ $${(n * px).toLocaleString(undefined, { maximumFractionDigits: n * px < 1 ? 3 : 2 })})</span>`);
      const gets = (r) => (feeAmt != null && r.subtractFee ? +r.amount - feeAmt / subN : +r.amount);
      const go = await modal(`
        <h2>Review payment</h2>
        <table class="data"><thead><tr><th>To</th><th class="num">Amount</th></tr></thead><tbody>
        ${recipients.map((r) => `<tr><td>${r.label ? `<b>${esc(r.label)}</b><br>` : ''}<span class="addr">${esc(r.address.trim())}</span>${r.subtractFee ? `<div class="muted" style="font-size:12px">fee taken out of this amount${feeAmt != null ? `: they get ${esc(B(gets(r), { mask: false }))}` : ''}</div>` : ''}</td><td class="num">${esc(B(+r.amount, { mask: false }))}</td></tr>`).join('')}
        </tbody></table>
        <dl class="kv rv-sum" style="margin-top:12px">${feeAmt != null
          ? `<dt>Network fee</dt><dd><b>${esc(B(feeAmt, { mask: false }))}</b>${usd(feeAmt)}<br><span class="muted small">${esc(fee)}</span></dd><dt>Total charged</dt><dd><b>${esc(B(charged, { mask: false }))}</b>${usd(charged)}</dd>`
          : `<dt>Total</dt><dd>${esc(B(total, { mask: false }))} + fee</dd><dt>Fee</dt><dd>${esc(fee)} <span class="muted">(exact fee unavailable)</span></dd>`}<dt>Fee bump</dt><dd>${el('sd-rbf').checked ? 'allowed (RBF)' : 'off'}</dd>${selected.size ? `<dt>Inputs</dt><dd>${selected.size} chosen</dd>` : ''}</dl>
        <div class="actions"><button class="btn" data-x="0" autofocus>Cancel</button><button class="btn primary" data-x="1" disabled>Send ${esc(B(total, { mask: false }))}</button></div>`,
      { wide: recipients.length > 1, onMount: (box, close) => {
        // Cancel has focus and Send unlocks after a moment, so a double Enter can't pay.
        setTimeout(() => { const b = $('[data-x="1"]', box); if (b) b.disabled = false; }, 1200);
        box.addEventListener('click', (ev) => { const x = ev.target.closest('[data-x]')?.dataset.x; if (x) close(x === '1'); });
      } });
      if (!go || !alive) return;
      // A locked wallet: one passphrase box that sends, and stays open on a wrong passphrase.
      let info = null;
      try { info = await rpc('getwalletinfo'); } catch { /* unknown: try without */ }
      const locked = info && info.unlocked_until !== undefined && info.unlocked_until <= Date.now() / 1000;
      el('sd-go').disabled = true; el('sd-go').textContent = 'Sending…';
      const attempt = () => (locked
        ? unlockDialog({ store, invoke }, { title: 'Unlock to send', why: `Enter your wallet passphrase to send <b>${esc(B(total, { mask: false }))}</b>. The wallet locks again right after.`, once: (pp) => invoke('wallet_send', { request: request(false, pp) }) })
        : invoke('wallet_send', { request: request(false, undefined) }));
      try {
        let r;
        try { r = await attempt(); } catch (err) { if (await uncheckedOk(err)) r = await attempt(); else throw err; }
        if (!r) return; // cancelled at the passphrase
        if (!alive) { toast('Payment sent', 'ok'); return; }
        const links = txUrls(r.txid).map((u, i) => `<button class="btn ghost small" data-open="${esc(u)}">Explorer ${i + 1} ↗</button>`).join('');
        banner(`Sent. Transaction <span class="addr">${esc(r.txid)}</span> <button class="btn ghost small" id="sd-copy">Copy txid</button> ${links}`, 'success');
        $('#sd-copy', root)?.addEventListener('click', () => copy(r.txid));
        $$('[data-open]', root).forEach((b) => b.addEventListener('click', () => openLink(b.dataset.open)));
        toast('Payment sent', 'ok');
        recipients = [{ address: '', amount: '', label: '', subtractFee: false }]; selected.clear(); draw();
        loadAvail();
      } catch (err) { banner(esc(isWrongPass(err) ? 'That passphrase isn\u2019t right. Check Caps Lock and try again.' : String(err)), 'error'); }
    }

    // Prefill from a payment link opened elsewhere (Receive page "Pay this", Address book "Send")
    const pre = sessionStorage.getItem('gb-send-prefill');
    if (pre) { sessionStorage.removeItem('gb-send-prefill'); const u = parseUri(pre); if (u && !u.error) { recipients = [{ address: u.address, amount: u.amount || '', label: u.label || '', subtractFee: false }]; draw(); } }
    void plain;
  },
  unmount() { this._cleanup?.(); this.refreshAmounts = null; },
};
