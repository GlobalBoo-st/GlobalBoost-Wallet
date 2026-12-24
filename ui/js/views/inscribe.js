// Inscribe: a step-by-step wizard that writes a file or text onto the BSTY
// blockchain with the bundled bsty-ord engine.
//   1 Wallet   create (or restore) the separate "inscriptions" wallet and back up its words
//   2 Fund     move BSTY into it from the main wallet, wait for the confirmation
//   3 Choose   pick a file or type text (up to 389 KB)
//   4 Review   pick a fee, see the exact cost, confirm the content is permanent
//   5 Done     inscribed: links to the inscription and both transactions
// Below the wizard: the wallet's balance and its inscriptions, each of which can be sent.
import { $, $$, esc, bsty, copy, tip, short, ask, modal, txUrls, openLink } from '../util.js';
import { unlockDialog, isWrongPass } from '../unlock.js';
import { waitArt, startWait } from '../gwait.js';
import qrcode from '../vendor/qrcode.js';

const SITE = 'https://ordinals.globalboo.st';
const STEPS = ['Wallet', 'Fund', 'Choose', 'Review', 'Done'];
const SAT = 1e8;
const kb = (n) => (n < 1000 ? `${n} bytes` : `${(n / 1000).toFixed(n < 10000 ? 1 : 0)} KB`);
const code = (e) => (String(e).match(/^([A-Z]+):\s*/) || [])[1] || '';
const msg = (e) => String(e).replace(/^[A-Z]+:\s*/, '');

function qrSvg(text) {
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

export default {
  mount(root, { store, invoke, toast }) {
    const rpc = (method, params = []) => invoke('rpc', { method, params });
    let alive = true;
    let timer = null;
    this._cleanup = () => { alive = false; clearTimeout(timer); words = null; };

    let status = null;          // ord_status
    let step = 0;               // 0..4
    let words = null;           // recovery phrase, in memory only while it is shown
    let balance = null;         // ord balance JSON (sats)
    let address = '';           // a receive address of the inscriptions wallet
    let source = 'file';        // 'file' | 'text'
    let picked = null;          // { name, size, media, preview }
    let text = '';
    let fees = null;            // { economy, normal, fast } sat/vB
    let feeMode = 'normal', customFee = '';
    let quote = null;           // dry-run result
    let result = null;          // inscribe result

    root.innerHTML = `
      <div class="page-head"><div><h1>Inscribe</h1><div class="sub">write a file or text onto the BSTY blockchain</div></div><span class="grow"></span>
        <button class="btn ghost small" id="in-site" title="${SITE}">BSTY Ordinals ↗</button></div>
      <div class="banner" id="in-banner"><div class="msg"></div></div>
      <ol class="in-steps" id="in-steps" aria-label="Inscription steps"></ol>
      <div class="card pad in-body" id="in-body"></div>
      <div class="grid in-lower" style="grid-template-columns:280px minmax(0,1fr);gap:14px;margin-top:14px;align-items:start">
        <div class="card pad" id="in-wallet"></div>
        <div class="card" id="in-list" style="overflow:hidden"></div>
      </div>`;
    const el = (id) => $('#' + id, root);
    el('in-site').addEventListener('click', () => openLink(SITE));

    const banner = (html, kind = 'info') => {
      const b = el('in-banner');
      if (!html) { b.classList.remove('show'); return; }
      b.dataset.kind = kind; $('.msg', b).innerHTML = html; b.classList.add('show');
    };

    const cardinal = () => (balance ? balance.cardinal || 0 : 0);
    const canGo = (i) => {
      if (!status?.walletExists) return i === 0;
      if (i === 0 || i === 1) return true;
      if (i === 2) return cardinal() > 0;
      if (i === 3) return cardinal() > 0 && (source === 'file' ? !!picked : !!text.trim());
      return i === 4 && !!result;
    };

    function drawSteps() {
      el('in-steps').innerHTML = STEPS.map((s, i) => {
        const state = i < step ? 'done' : i === step ? 'now' : '';
        return `<li data-state="${state}"><button type="button" data-step="${i}" ${canGo(i) && i !== step && !(words && i > 0) ? '' : 'disabled'} ${i === step ? 'aria-current="step"' : ''}><span class="n">${i < step ? '✓' : i + 1}</span>${s}</button></li>`;
      }).join('');
    }
    el('in-steps').addEventListener('click', (e) => { const b = e.target.closest('[data-step]'); if (b && !b.disabled) go(+b.dataset.step); });

    function go(i) { step = i; draw(); el('in-body').scrollIntoView({ block: 'nearest' }); }

    function draw() {
      if (!alive) return;
      drawSteps();
      const body = el('in-body');
      [stepWallet, stepFund, stepChoose, stepReview, stepDone][step](body);
      startWait(body);
    }

    // ── 1 Wallet ────────────────────────────────────────────────────────────
    function stepWallet(body) {
      if (words) return showWords(body);
      if (status.walletExists) {
        body.innerHTML = `<h2>Your inscriptions wallet is ready</h2>
          <p>Inscriptions live in a separate wallet called <b>${esc(status.wallet)}</b> on this computer, so they can't be spent by accident with your everyday BSTY.</p>
          <div class="in-actions"><span class="grow"></span><button class="btn primary" id="in-next">Continue</button></div>`;
        $('#in-next', body).addEventListener('click', () => go(cardinal() > 0 ? 2 : 1));
        return;
      }
      body.innerHTML = `<h2>Step 1 · Create your inscriptions wallet</h2>
        <p>Inscriptions are kept in their own wallet, separate from your everyday BSTY. That way an ordinary payment can never spend one by mistake.</p>
        <ul class="in-list">
          <li>The wallet lives in your node on this computer. Your keys never leave it.</li>
          <li>It gets its own <b>12 recovery words</b>. Write them on paper: they are the only way to get your inscriptions back if this computer is lost.</li>
          <li>Keep only what you need for inscribing in it. Your main wallet stays your savings.</li>
        </ul>
        <div class="in-actions"><button class="btn ghost" id="in-restore">I already have recovery words</button><span class="grow"></span><button class="btn primary" id="in-create">Create inscriptions wallet</button></div>
        <div id="in-wait" hidden>${waitArt('Creating the wallet…', { small: true })}</div>`;
      $('#in-create', body).addEventListener('click', async (ev) => {
        ev.currentTarget.disabled = true; $('#in-wait', body).hidden = false; startWait(body);
        try {
          const r = await invoke('ord_create');
          words = r.mnemonic.split(/\s+/);
          status.walletExists = true;
          draw();
        } catch (e) {
          if (code(e) === 'EXISTS') { status.walletExists = true; draw(); return; }
          banner(esc(msg(e)), 'error'); ev.currentTarget.disabled = false; $('#in-wait', body).hidden = true;
        }
      });
      $('#in-restore', body).addEventListener('click', restoreDialog);
    }

    function showWords(body) {
      body.innerHTML = `<h2>Write down your 12 recovery words</h2>
        <p>Write them on paper, in order, and keep it somewhere safe. <b>Anyone with these words can take your inscriptions.</b> Never type them into a website, chat or email. The app does not store them and won't show them again.</p>
        <ol class="in-words">${words.map((w) => `<li><span class="mono">${esc(w)}</span></li>`).join('')}</ol>
        <label class="check"><input type="checkbox" id="in-wrote"> I've written all 12 words down, in order</label>
        <div class="in-actions"><span class="grow"></span><button class="btn primary" id="in-verify" disabled>Check my backup</button></div>`;
      $('#in-wrote', body).addEventListener('change', (e) => { $('#in-verify', body).disabled = !e.target.checked; });
      $('#in-verify', body).addEventListener('click', () => verifyWords(body));
    }

    function verifyWords(body) {
      const pos = [];
      while (pos.length < 3) { const p = Math.floor(Math.random() * words.length); if (!pos.includes(p)) pos.push(p); }
      pos.sort((a, b) => a - b);
      body.innerHTML = `<h2>Check your backup</h2>
        <p>Type these words from your paper, to make sure the backup is right.</p>
        <div class="row in-verify">${pos.map((p) => `<div class="field"><label for="in-w${p}">Word ${p + 1}</label><input id="in-w${p}" class="mono" type="text" autocomplete="off" spellcheck="false" autocapitalize="off"><div class="err"></div></div>`).join('')}</div>
        <div class="in-actions"><button class="btn ghost" id="in-back">Show the words again</button><span class="grow"></span><button class="btn primary" id="in-ok">Confirm</button></div>`;
      $(`#in-w${pos[0]}`, body).focus();
      $('#in-back', body).addEventListener('click', () => showWords(body));
      const check = () => {
        let ok = true;
        for (const p of pos) {
          const f = $(`#in-w${p}`, body); const good = f.value.trim().toLowerCase() === words[p];
          f.closest('.field').classList.toggle('invalid', !good); $('.err', f.closest('.field')).textContent = good ? '' : 'Doesn\u2019t match';
          ok = ok && good;
        }
        if (!ok) return;
        words = null;
        toast('Backup checked', 'ok');
        refresh().then(() => go(1));
      };
      $('#in-ok', body).addEventListener('click', check);
      body.addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
    }

    function restoreDialog() {
      modal(`<h2>Restore the inscriptions wallet</h2>
        <p>Enter the 12 (or 24) recovery words of an inscriptions wallet, separated by spaces. It is recreated on this computer, and the app finds its inscriptions through ordinals.globalboo.st.</p>
        <div class="field"><label for="in-rw">Recovery words</label><textarea id="in-rw" class="mono" rows="3" spellcheck="false" autocomplete="off" autocapitalize="off"></textarea><div class="err" id="in-rerr" role="alert"></div></div>
        <div id="in-rwait" hidden>${waitArt('Restoring… this can take a few minutes', { small: true })}</div>
        <div class="actions"><button class="btn" data-x="0">Cancel</button><button class="btn primary" id="in-rgo">Restore</button></div>`,
      { onMount: (box, close) => {
        box.addEventListener('click', (e) => { if (e.target.closest('[data-x="0"]')) close(null); });
        $('#in-rgo', box).addEventListener('click', async (ev) => {
          ev.currentTarget.disabled = true; $('#in-rwait', box).hidden = false; startWait(box);
          try {
            await invoke('ord_restore', { mnemonic: $('#in-rw', box).value.trim().toLowerCase() });
            $('#in-rw', box).value = '';
            close(true);
            status.walletExists = true; toast('Inscriptions wallet restored', 'ok');
            await refresh(); go(cardinal() > 0 ? 2 : 1);
          } catch (e) { $('#in-rerr', box).textContent = msg(e); ev.currentTarget.disabled = false; $('#in-rwait', box).hidden = true; }
        });
      } });
    }

    // ── 2 Fund ──────────────────────────────────────────────────────────────
    function stepFund(body) {
      const have = cardinal();
      body.innerHTML = `<h2>Step 2 · Add BSTY to pay for inscriptions</h2>
        <p>Each inscription costs a small network fee plus <b>0.0001 BSTY</b> that travels with it. A few BSTY covers many inscriptions.</p>
        <div class="in-fund">
          <div class="in-move">
            <div class="section-label">From your main wallet${tip('Sends BSTY from the wallet you use every day to the inscriptions wallet on this computer.')}</div>
            <div class="row" style="align-items:flex-end">
              <div class="field" style="flex:0 0 170px"><label for="in-amt">Amount (BSTY)</label><input id="in-amt" class="mono" type="text" inputmode="decimal" value="5"><div class="err"></div></div>
              <button class="btn primary fixed" id="in-move">Move to inscriptions wallet</button>
            </div>
            <p class="muted small">Main wallet available: <b id="in-main">…</b></p>
          </div>
          <div class="in-recv">
            <div class="section-label">Or send from anywhere</div>
            <div class="qr ${address ? '' : 'empty'}" id="in-qr">${address ? qrSvg(address) : '<span>Loading…</span>'}</div>
            <div class="addr" id="in-addr">${esc(address)}</div>
            <button class="btn small" id="in-copy" ${address ? '' : 'disabled'}>Copy address</button>
          </div>
        </div>
        <div class="in-fundstate" id="in-fs"></div>
        <div class="in-actions"><button class="btn ghost" id="in-back">Back</button><span class="grow"></span><button class="btn primary" id="in-next" ${have > 0 ? '' : 'disabled'}>Continue</button></div>`;
      $('#in-back', body).addEventListener('click', () => go(0));
      $('#in-next', body).addEventListener('click', () => go(2));
      $('#in-copy', body).addEventListener('click', () => copy(address));
      fundState();
      rpc('getbalances').then((b) => {
        const t = b?.mine?.trusted; const m = $('#in-main', body); if (!m) return;
        m.textContent = t == null ? '—' : bsty(t, { mask: false });
        if (t === 0) { const mv = $('#in-move', body); if (mv) { mv.disabled = true; mv.title = 'Your main wallet has no spendable BSTY'; } m.insertAdjacentHTML('afterend', ' · <span class="muted">add BSTY to your main wallet, or send to the address on the right from another wallet</span>'); }
      }).catch(() => { const m = $('#in-main', body); if (m) m.textContent = 'open a wallet first'; });
      if (!address) invoke('ord_query', { what: 'receive' }).then((r) => {
        address = (r?.addresses || [])[0] || ''; if (alive && step === 1) draw();
      }).catch((e) => {
        banner(esc(msg(e)), ['OFFLINE', 'SERVER'].includes(code(e)) ? 'warning' : 'error');
        const q = $('#in-qr', root); if (q) q.innerHTML = '<span>Couldn\u2019t load the address. <button class="btn ghost small" id="in-retry">Try again</button></span>';
        $('#in-retry', root)?.addEventListener('click', () => { banner(''); draw(); });
      });
      $('#in-move', body).addEventListener('click', moveFunds);
    }

    function fundState() {
      const fs = $('#in-fs', root); if (!fs) return;
      if (pending) fs.innerHTML = waitArt('Waiting for the payment to confirm… usually about 10 minutes. You can leave this page; it carries on.', { small: true });
      else if (cardinal() > 0) fs.innerHTML = `<div class="banner show" data-kind="success"><div class="msg">Ready: <b>${esc(bsty(cardinal() / SAT, { mask: false }))}</b> in the inscriptions wallet.</div></div>`;
      else fs.innerHTML = '<p class="muted">The inscriptions wallet is empty. Add some BSTY to continue.</p>';
      startWait(fs);
    }

    async function moveFunds(ev) {
      const btn = ev.currentTarget; const f = $('#in-amt', root);
      const amount = f.value.trim();
      if (!/^\d+(\.\d{1,8})?$/.test(amount) || +amount <= 0) { f.closest('.field').classList.add('invalid'); $('.err', f.closest('.field')).textContent = 'Enter an amount, like 5'; return; }
      f.closest('.field').classList.remove('invalid');
      if (!address) { banner('Still loading the inscriptions wallet address. Try again in a moment.', 'warning'); return; }
      const ok = await ask({ title: 'Move BSTY to the inscriptions wallet?', body: `Send <b>${esc(amount)} BSTY</b> from your main wallet to your inscriptions wallet (<span class="mono">${esc(short(address, 10))}</span>). A small network fee is added.`, ok: 'Move BSTY' });
      if (!ok) return;
      const request = (pp) => ({ recipients: [{ address, amount, label: 'Inscriptions wallet', subtractFee: false }], confTarget: 6, replaceable: true, psbtOnly: false, passphrase: pp || null });
      btn.disabled = true; btn.textContent = 'Sending…';
      try {
        const locked = store.get().walletInfo?.unlocked_until === 0;
        const r = locked
          ? await unlockDialog({ store, invoke }, { title: 'Unlock to move BSTY', why: `Enter your main wallet passphrase to send <b>${esc(amount)} BSTY</b> to the inscriptions wallet. It locks again right after.`, once: (pp) => invoke('wallet_send', { request: request(pp) }) })
          : await invoke('wallet_send', { request: request() });
        if (!r) return;
        toast('BSTY sent to the inscriptions wallet', 'ok');
        pending = true; fundState(); poll(15000);
      } catch (e) {
        banner(esc(isWrongPass(e) ? 'That passphrase isn\u2019t right. Try again.' : String(e)), 'error');
      } finally { if (btn.isConnected) { btn.disabled = false; btn.textContent = 'Move to inscriptions wallet'; } }
    }

    // ── 3 Choose ────────────────────────────────────────────────────────────
    function stepChoose(body) {
      const bytes = new TextEncoder().encode(text).length;
      body.innerHTML = `<h2>Step 3 · Choose what to inscribe</h2>
        <div class="seg" role="group" aria-label="What to inscribe"><button type="button" data-src="file" aria-pressed="${source === 'file'}">A file</button><button type="button" data-src="text" aria-pressed="${source === 'text'}">Text</button></div>
        <div class="in-src">${source === 'file' ? `
          <div class="in-file">
            ${picked ? `<div class="in-preview">${picked.preview ? `<img src="${esc(picked.preview)}" alt="Preview of ${esc(picked.name)}">` : `<div class="in-ext">${esc((picked.name.split('.').pop() || '').toUpperCase())}</div>`}</div>
              <dl class="kv"><dt>File</dt><dd>${esc(picked.name)}</dd><dt>Size</dt><dd>${esc(kb(picked.size))}</dd><dt>Type</dt><dd>${esc(picked.media)}</dd></dl>` : '<p class="muted">Images, text, audio, video, 3D models, PDFs and more, up to <b>389 KB</b>. Smaller files cost less.</p>'}
            <div><button class="btn${picked ? '' : ' primary'}" id="in-pick">${picked ? 'Choose a different file' : 'Choose a file…'}</button></div>
          </div>` : `
          <div class="field"><label for="in-text">Text</label><textarea id="in-text" rows="7" maxlength="389000" placeholder="Type or paste the text to inscribe">${esc(text)}</textarea>
            <div class="hint"><span id="in-bytes">${kb(bytes)}</span> of 389 KB. Saved as plain text. A BRC-20 mint is text too, for example <span class="mono">{"p":"brc-20","op":"mint","tick":"bst","amt":"1000"}</span>.</div></div>`}
        </div>
        <div class="in-actions"><button class="btn ghost" id="in-back">Back</button><span class="grow"></span><button class="btn primary" id="in-next">Continue</button></div>`;
      const next = $('#in-next', body);
      const upd = () => { next.disabled = source === 'file' ? !picked : !text.trim() || new TextEncoder().encode(text).length > status.maxBytes; };
      upd();
      $$('[data-src]', body).forEach((b) => b.addEventListener('click', () => { source = b.dataset.src; quote = null; draw(); }));
      $('#in-pick', body)?.addEventListener('click', async () => {
        try { const p = await invoke('ord_pick_file'); if (p) { picked = p; quote = null; banner(''); draw(); } } catch (e) { banner(esc(msg(e)), 'error'); }
      });
      $('#in-text', body)?.addEventListener('input', (e) => {
        text = e.target.value; quote = null;
        const n = new TextEncoder().encode(text).length;
        $('#in-bytes', body).textContent = kb(n); $('#in-bytes', body).classList.toggle('warn', n > status.maxBytes); upd(); drawSteps();
      });
      $('#in-back', body).addEventListener('click', () => go(1));
      next.addEventListener('click', () => go(3));
    }

    // ── 4 Review ────────────────────────────────────────────────────────────
    const feeRate = () => (feeMode === 'custom' ? +customFee : fees?.[feeMode]) || 0;

    function stepReview(body) {
      const what = source === 'file' ? `${esc(picked.name)} · ${esc(kb(picked.size))}` : `Text · ${esc(kb(new TextEncoder().encode(text).length))}`;
      const opt = (id, label, sub) => `<label class="in-fee"><input type="radio" name="in-fee" value="${id}" ${feeMode === id ? 'checked' : ''}><b>${label}</b><span class="muted small">${sub}</span></label>`;
      body.innerHTML = `<h2>Step 4 · Review and inscribe</h2>
        <dl class="kv in-sum"><dt>Inscribing</dt><dd>${what}</dd><dt>Goes to</dt><dd>your inscriptions wallet</dd></dl>
        <div class="section-label" style="margin-top:14px">Fee${tip('A higher fee gets into a block sooner when the network is busy. BSTY blocks come about every 10 minutes.')}</div>
        <div class="in-fees">
          ${opt('economy', 'Economy', fees ? `${fees.economy} sat/vB · within a few hours` : '…')}
          ${opt('normal', 'Normal', fees ? `${fees.normal} sat/vB · within about an hour` : '…')}
          ${opt('fast', 'Fast', fees ? `${fees.fast} sat/vB · next block or two` : '…')}
          <label class="in-fee"><input type="radio" name="in-fee" value="custom" ${feeMode === 'custom' ? 'checked' : ''}><b>Custom</b><span class="row" style="gap:6px;align-items:center"><input id="in-cfee" class="mono" type="text" inputmode="decimal" value="${esc(customFee)}" placeholder="2" style="width:80px"> <span class="muted small">sat/vB</span></span></label>
        </div>
        <div class="in-cost" id="in-cost"></div>
        <div class="banner show" data-kind="warning"><div class="msg"><b>Inscriptions are permanent and public.</b> Once it's in a block, anyone can see this content forever, and no one can delete it. Don't inscribe anything private, illegal, or that you don't have the rights to.</div></div>
        <label class="check"><input type="checkbox" id="in-agree"> I understand this is permanent and public</label>
        <div class="in-actions"><button class="btn ghost" id="in-back">Back</button><span class="grow"></span><button class="btn primary" id="in-go" disabled>Inscribe now</button></div>`;
      const goBtn = $('#in-go', body), agree = $('#in-agree', body);
      const ready = () => { goBtn.disabled = !(agree.checked && quote && !quote.error); };
      $$('input[name="in-fee"]', body).forEach((r) => r.addEventListener('change', () => { feeMode = r.value; price(); }));
      $('#in-cfee', body).addEventListener('input', (e) => { customFee = e.target.value.trim(); feeMode = 'custom'; $('input[value="custom"]', body).checked = true; priceSoon(); });
      agree.addEventListener('change', ready);
      $('#in-back', body).addEventListener('click', () => go(2));
      goBtn.addEventListener('click', inscribe);
      let t = null, seq = 0;
      const priceSoon = () => { clearTimeout(t); t = setTimeout(price, 400); };
      async function price() {
        const cost = $('#in-cost', root); if (!cost) return;
        const rate = feeRate();
        if (!(rate >= 1 && rate <= 1000)) { quote = { error: 'Enter a fee between 1 and 1000 sat/vB.' }; drawCost(); ready(); return; }
        const my = ++seq; quote = null; drawCost(); ready();
        try {
          const r = await invoke('ord_inscribe', { request: { source, text, feeRate: rate, dryRun: true } });
          if (my !== seq || !alive) return;
          quote = { fees: r.total_fees || 0, rate };
        } catch (e) { if (my !== seq) return; quote = { error: msg(e), code: code(e) }; }
        drawCost(); ready();
      }
      function drawCost() {
        const cost = $('#in-cost', root); if (!cost) return;
        if (!quote) { cost.innerHTML = waitArt('Working out the exact cost…', { small: true }); startWait(cost); return; }
        if (quote.error) { cost.innerHTML = `<div class="banner show" data-kind="error"><div class="msg">${esc(quote.error)}${quote.code === 'FUNDS' ? ' <button class="btn ghost small" id="in-tofund">Add BSTY</button>' : ''}</div></div>`; $('#in-tofund', cost)?.addEventListener('click', () => go(1)); return; }
        const post = status.postageSats, total = quote.fees + post, left = cardinal() - total;
        cost.innerHTML = `<table class="in-costs"><tbody>
          <tr><td>Network fees (commit and reveal)</td><td class="mono">${esc(bsty(quote.fees / SAT, { mask: false }))}</td></tr>
          <tr><td>Postage, stays with the inscription${tip('These 10,000 sats sit in the inscription itself. They move with it if you send it on.')}</td><td class="mono">${esc(bsty(post / SAT, { mask: false }))}</td></tr>
          <tr class="tot"><td>Total from the inscriptions wallet</td><td class="mono">${esc(bsty(total / SAT, { mask: false }))}</td></tr>
          <tr><td class="muted">Left afterwards</td><td class="mono muted">${esc(bsty(Math.max(0, left) / SAT, { mask: false }))}</td></tr>
        </tbody></table>`;
      }
      if (!fees) loadFees().then(() => { if (alive && step === 3) { draw(); } });
      else price();
    }

    async function loadFees() {
      const rate = async (target, fallback) => {
        try { const r = await rpc('estimatesmartfee', [target]); return r?.feerate ? Math.max(1, Math.ceil(r.feerate * 1e5)) : fallback; } catch { return fallback; }
      };
      const [economy, normal, fast] = await Promise.all([rate(24, 1), rate(6, 2), rate(2, 3)]);
      fees = { economy, normal: Math.max(normal, economy), fast: Math.max(fast, normal, economy) };
    }

    async function inscribe() {
      const body = el('in-body');
      const rate = quote?.rate || feeRate();
      body.innerHTML = `<h2>Inscribing…</h2>${waitArt('Building, signing and broadcasting the commit and reveal transactions…')}`;
      startWait(body);
      try {
        result = await invoke('ord_inscribe', { request: { source, text, feeRate: rate, dryRun: false } });
        if (!alive) { toast('Inscribed', 'ok'); return; }
        toast('Inscribed', 'ok');
        picked = null; text = ''; quote = null;
        step = 4; draw(); refresh(); poll(30000);
      } catch (e) {
        banner(esc(msg(e)), 'error');
        step = 3; draw();
      }
    }

    // ── 5 Done ──────────────────────────────────────────────────────────────
    function stepDone(body) {
      const id = result?.inscriptions?.[0]?.id || '';
      const tx = (label, txid) => txid ? `<dt>${label}</dt><dd><span class="mono">${esc(short(txid, 12))}</span> <button class="btn ghost small" data-copy="${esc(txid)}">Copy</button>${txUrls(txid).slice(0, 1).map((u) => ` <button class="btn ghost small" data-open="${esc(u)}">Explorer ↗</button>`).join('')}</dd>` : '';
      body.innerHTML = `<div class="in-done"><div class="in-tick" aria-hidden="true">✓</div>
        <h2>Inscribed!</h2>
        <p>Your inscription has been broadcast. It shows up on BSTY Ordinals after the next block, usually within <b>10 minutes</b>.</p></div>
        <dl class="kv in-sum"><dt>Inscription</dt><dd><span class="mono">${esc(id)}</span> <button class="btn ghost small" data-copy="${esc(id)}">Copy</button></dd>
          ${tx('Commit', result?.commit)}${tx('Reveal', result?.reveal)}
          <dt>Fees paid</dt><dd class="mono">${esc(bsty((result?.total_fees || 0) / SAT, { mask: false }))}</dd></dl>
        <div class="in-actions"><button class="btn" id="in-again">Inscribe another</button><span class="grow"></span><button class="btn primary" id="in-view">View on BSTY Ordinals ↗</button></div>`;
      $$('[data-copy]', body).forEach((b) => b.addEventListener('click', () => copy(b.dataset.copy)));
      $$('[data-open]', body).forEach((b) => b.addEventListener('click', () => openLink(b.dataset.open)));
      $('#in-view', body).addEventListener('click', () => openLink(`${SITE}/inscription/${encodeURIComponent(id)}`));
      $('#in-again', body).addEventListener('click', () => { result = null; go(2); });
    }

    // ── wallet panel + inscriptions list ────────────────────────────────────
    let pending = false;
    let items = null;
    function drawWallet() {
      const w = el('in-wallet'); if (!w) return;
      if (!status?.walletExists) { w.innerHTML = '<div class="section-label">Inscriptions wallet</div><p class="muted">Not created yet.</p>'; return; }
      const b = balance;
      w.innerHTML = `<div class="section-label">Inscriptions wallet<span class="grow"></span><button class="btn ghost small" id="in-ref" title="Refresh">↻</button></div>
        <div class="in-bal mono">${b ? esc(bsty(cardinal() / SAT)) : pending ? 'confirming…' : '…'}</div>
        <div class="muted small">${b ? `spendable · ${esc(bsty((b.ordinal || 0) / SAT))} held in inscriptions` : pending ? 'a payment is waiting for its first confirmation' : ''}</div>
        <button class="btn small" id="in-add" style="margin-top:10px;width:100%">Add BSTY</button>`;
      $('#in-ref', w).addEventListener('click', () => refresh());
      $('#in-add', w).addEventListener('click', () => go(1));
    }

    function drawList() {
      const l = el('in-list'); if (!l) return;
      if (!status?.walletExists) { l.innerHTML = '<div class="empty">Your inscriptions will appear here.</div>'; return; }
      if (items == null) { l.innerHTML = `<div class="empty">${pending ? 'Waiting for a confirmation before the list can load…' : 'Loading your inscriptions…'}</div>`; return; }
      if (!items.length) { l.innerHTML = '<div class="empty">No inscriptions yet. Make your first one above.</div>'; return; }
      l.innerHTML = `<table class="data"><thead><tr><th>My inscriptions (${items.length})</th><th style="width:1%"></th></tr></thead><tbody>${items.map((it) => `
        <tr><td><span class="mono" title="${esc(it.inscription)}">${esc(short(it.inscription, 14))}</span></td>
          <td class="row-actions" style="white-space:nowrap"><button class="btn ghost small" data-view="${esc(it.inscription)}">View ↗</button><button class="btn ghost small" data-send="${esc(it.inscription)}">Send</button></td></tr>`).join('')}</tbody></table>`;
      $$('[data-view]', l).forEach((b) => b.addEventListener('click', () => openLink(`${SITE}/inscription/${encodeURIComponent(b.dataset.view)}`)));
      $$('[data-send]', l).forEach((b) => b.addEventListener('click', () => sendDialog(b.dataset.send)));
    }

    function sendDialog(id) {
      modal(`<h2>Send inscription</h2>
        <p class="mono small" style="word-break:break-all">${esc(id)}</p>
        <div class="field"><label for="in-sd">To address (gb1p…)</label><input id="in-sd" class="mono" type="text" spellcheck="false" autocomplete="off" placeholder="gb1p…"><div class="err" id="in-serr" role="alert"></div>
          <div class="hint">Use a Taproot address (starts with gb1p) from a wallet that supports inscriptions.</div></div>
        <div class="field" style="max-width:160px"><label for="in-sf">Fee (sat/vB)</label><input id="in-sf" class="mono" type="text" inputmode="decimal" value="${esc(String(fees?.normal || 2))}"></div>
        <div class="actions"><button class="btn" data-x="0">Cancel</button><button class="btn primary" id="in-sgo">Send</button></div>`,
      { onMount: (box, close) => {
        box.addEventListener('click', (e) => { if (e.target.closest('[data-x="0"]')) close(null); });
        $('#in-sgo', box).addEventListener('click', async (ev) => {
          const dest = $('#in-sd', box).value.trim(), rate = +$('#in-sf', box).value;
          if (!/^gb(rt)?1p/.test(dest)) { $('#in-serr', box).textContent = 'Enter a gb1p… address.'; return; }
          ev.currentTarget.disabled = true; ev.currentTarget.textContent = 'Sending…';
          try {
            const r = await invoke('ord_send', { destination: dest, inscription: id, feeRate: rate });
            close(true); toast('Inscription sent', 'ok');
            banner(`Sent. Transaction <span class="mono">${esc(short(r?.txid || '', 12))}</span>. It leaves your list after the next block.`, 'success');
            refresh();
          } catch (e) { $('#in-serr', box).textContent = msg(e); ev.currentTarget.disabled = false; ev.currentTarget.textContent = 'Send'; }
        });
      } });
    }

    // ── data ────────────────────────────────────────────────────────────────
    async function refresh() {
      if (!status?.walletExists) { drawWallet(); drawList(); return; }
      try {
        balance = await invoke('ord_query', { what: 'balance' });
        pending = false;
        items = await invoke('ord_query', { what: 'inscriptions' });
      } catch (e) {
        if (code(e) === 'PENDING') { pending = true; }
        else if (code(e) === 'NOWALLET') { status.walletExists = false; step = 0; draw(); }
        else banner(esc(msg(e)), ['OFFLINE', 'SERVER'].includes(code(e)) ? 'warning' : 'error');
      }
      if (!alive) return;
      drawWallet(); drawList(); drawSteps();
      if (step === 1) { fundState(); const n = $('#in-next', root); if (n) n.disabled = !(cardinal() > 0); }
    }
    function poll(ms) {
      clearTimeout(timer);
      timer = setTimeout(async () => { if (!alive) return; await refresh(); if (pending || step === 4) poll(ms); }, ms);
    }

    (async () => {
      try { status = await invoke('ord_status'); } catch (e) { banner(esc(String(e)), 'error'); return; }
      if (!alive) return;
      if (!status.engine) { banner('The inscriptions engine (bsty-ord) is missing from this install. Reinstall GlobalBoost to inscribe.', 'error'); el('in-body').innerHTML = '<div class="empty">Inscribing isn\u2019t available in this install.</div>'; return; }
      if (!status.mainnet) { banner('Inscribing works on BSTY mainnet. Switch the network to Main in Settings → Node.', 'warning'); el('in-body').innerHTML = '<div class="empty">Switch to mainnet to inscribe.</div>'; return; }
      if (!status.node) { banner('Start the node first (Node page). The wizard needs it to create and fund the inscriptions wallet.', 'warning'); }
      draw(); drawWallet(); drawList();
      if (status.walletExists) {
        await refresh();
        if (!alive) return;
        step = pending || cardinal() === 0 ? 1 : 2; draw();
        if (pending) poll(15000);
      }
    })();
  },
  unmount() { this._cleanup?.(); },
};
