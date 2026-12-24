// Transfer one inscription to another wallet (wallet to wallet).
// Used by the Inscriptions page and the Inscribe page.
//   transferDialog(ctx, { id, number, thumb, ownAddress }) → Promise<{ txid } | null>
import { $, esc, short, modal, txUrls, openLink, copy } from './util.js';

const TAPROOT = /^gb(rt)?1p[02-9ac-hj-np-z]{58}$/;

async function feeRates(rpc) {
  const one = async (target, fallback) => {
    try { const r = await rpc('estimatesmartfee', [target]); return r?.feerate ? Math.max(1, Math.ceil(r.feerate * 1e5)) : fallback; } catch { return fallback; }
  };
  const [economy, normal, fast] = await Promise.all([one(24, 1), one(6, 2), one(2, 3)]);
  return { economy, normal: Math.max(normal, economy), fast: Math.max(fast, normal, economy) };
}

/** Small images (pixel art) scale up crisply; photos stay smooth. */
export function pixelate(root) {
  root.querySelectorAll('img:not([data-px])').forEach((img) => {
    img.dataset.px = '1';
    const set = () => { if (img.naturalWidth && img.naturalWidth <= 128) img.classList.add('pix'); };
    if (img.complete) set(); else img.addEventListener('load', set, { once: true });
  });
}

export function thumbHtml(t, alt) {
  if (!t) return '<div class="ins-ph" aria-hidden="true"></div>';
  if (t.kind === 'image') return `<img src="${esc(t.src)}" alt="${esc(alt)}" loading="lazy" decoding="async">`;
  if (t.kind === 'text') return `<pre class="ins-text">${esc(t.text)}</pre>`;
  if (t.kind === 'hidden') return '<div class="ins-type">Hidden</div>';
  if (t.kind === 'error') return '<div class="ins-type">No preview</div>';
  const sub = String(t.type || '').split(';')[0].split('/').pop() || 'file';
  return `<div class="ins-type">${esc(sub.toUpperCase().slice(0, 10))}</div>`;
}

export function transferDialog({ invoke, toast }, { id, number = null, thumb = null, ownAddress = '' }) {
  const rpc = (method, params = []) => invoke('rpc', { method, params });
  const label = number != null ? `#${Number(number).toLocaleString()}` : short(id, 10);
  return modal(`
    <h2>Transfer inscription</h2>
    <div class="xfer-head"><div class="xfer-thumb">${thumbHtml(thumb, label)}</div>
      <div style="min-width:0"><div class="xfer-num">${esc(label)}</div><div class="mono small muted" style="word-break:break-all">${esc(id)}</div></div></div>
    <div id="xf-step"></div>`,
  { onMount: (box, close) => {
    let fees = null, mode = 'normal', custom = '', dest = '', contacts = [];
    const step = $('#xf-step', box);
    const rate = () => (mode === 'custom' ? +custom : fees?.[mode]) || 0;

    function form(err = '') {
      step.innerHTML = `
        <div class="field"><label for="xf-to">Send to (a gb1p… address)</label>
          <input id="xf-to" class="mono" type="text" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="gb1p…" value="${esc(dest)}">
          <div class="err" id="xf-err" role="alert">${esc(err)}</div>
          <div class="hint">Sending to another GlobalBoost wallet? In that wallet open <b>Inscriptions → Receive</b> and copy its address.</div></div>
        ${contacts.length ? `<div class="field"><label for="xf-book">Or choose from your address book</label><select id="xf-book"><option value="">Choose a contact…</option>${contacts.map((c) => `<option value="${esc(c.address)}">${esc(c.label || 'No label')} · ${esc(short(c.address, 8))}</option>`).join('')}</select></div>` : ''}
        <div class="field"><label for="xf-fee">Fee</label>
          <div class="row" style="gap:8px;align-items:center">
            <select id="xf-fee" style="flex:1">
              <option value="economy" ${mode === 'economy' ? 'selected' : ''}>Economy${fees ? ` · ${fees.economy} sat/vB` : ''}</option>
              <option value="normal" ${mode === 'normal' ? 'selected' : ''}>Normal${fees ? ` · ${fees.normal} sat/vB` : ''}</option>
              <option value="fast" ${mode === 'fast' ? 'selected' : ''}>Fast${fees ? ` · ${fees.fast} sat/vB` : ''}</option>
              <option value="custom" ${mode === 'custom' ? 'selected' : ''}>Custom</option>
            </select>
            <input id="xf-custom" class="mono" type="text" inputmode="decimal" placeholder="sat/vB" style="width:90px" value="${esc(custom)}" ${mode === 'custom' ? '' : 'hidden'}>
          </div>
          <div class="hint">The fee is paid from your inscriptions wallet's BSTY, not from the inscription.</div></div>
        <div class="actions"><button class="btn" data-x="0">Cancel</button><button class="btn primary" id="xf-next">Review</button></div>`;
      const to = $('#xf-to', step);
      to.focus();
      const clearErr = () => { $('#xf-err', step).textContent = ''; to.closest('.field').classList.remove('invalid'); };
      to.addEventListener('input', clearErr);
      $('#xf-book', step)?.addEventListener('change', (e) => { if (e.target.value) { to.value = e.target.value; clearErr(); } });
      $('#xf-fee', step).addEventListener('change', (e) => { mode = e.target.value; $('#xf-custom', step).hidden = mode !== 'custom'; if (mode === 'custom') $('#xf-custom', step).focus(); });
      $('#xf-custom', step).addEventListener('input', (e) => { custom = e.target.value.trim(); });
      $('#xf-next', step).addEventListener('click', check);
      step.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') check(); });
    }

    async function check() {
      dest = $('#xf-to', step).value.trim();
      const bad = (m) => { $('#xf-err', step).textContent = m; $('#xf-to', step).closest('.field').classList.add('invalid'); };
      if (!TAPROOT.test(dest)) return bad('Enter a Taproot address that starts with gb1p. Inscriptions should only go to wallets that support them.');
      const r = rate();
      if (!(r >= 1 && r <= 1000)) { $('#xf-err', step).textContent = 'Choose a fee between 1 and 1000 sat/vB.'; return; }
      const btn = $('#xf-next', step); btn.disabled = true; btn.textContent = 'Checking…';
      try {
        const v = await rpc('validateaddress', [dest]);
        if (!v?.isvalid) { btn.disabled = false; btn.textContent = 'Review'; return bad('That isn\u2019t a valid GlobalBoost address.'); }
        // An address of the everyday wallet would hold the inscription where a normal payment can spend it.
        const info = await rpc('getaddressinfo', [dest]).catch(() => null);
        if (info?.ismine) { btn.disabled = false; btn.textContent = 'Review'; return bad('That address belongs to your everyday wallet, where a normal payment could spend the inscription by accident. Use an inscriptions wallet address instead.'); }
      } catch { /* node busy: bsty-ord validates again */ }
      review(r);
    }

    function review(r) {
      const self = ownAddress && dest === ownAddress;
      step.innerHTML = `
        <dl class="kv xfer-sum"><dt>Inscription</dt><dd>${esc(label)}</dd>
          <dt>To</dt><dd class="mono" style="word-break:break-all">${esc(dest)}</dd>
          <dt>Fee rate</dt><dd>${esc(String(r))} sat/vB</dd></dl>
        ${self ? '<div class="banner show" data-kind="info"><div class="msg">That\u2019s this wallet\u2019s own receive address, so the inscription stays with you.</div></div>' : ''}
        <div class="banner show" data-kind="warning"><div class="msg"><b>Check the address carefully.</b> A transfer can\u2019t be undone. The inscription, and the 0.0001 BSTY that travels with it, go to whoever holds that address.</div></div>
        <div class="actions"><button class="btn" id="xf-back">Back</button><button class="btn primary" id="xf-go">Transfer</button></div>`;
      $('#xf-back', step).addEventListener('click', () => form());
      $('#xf-go', step).addEventListener('click', async (ev) => {
        ev.currentTarget.disabled = true; ev.currentTarget.textContent = 'Sending…';
        try {
          const res = await invoke('ord_send', { destination: dest, inscription: id, feeRate: r });
          toast('Inscription sent', 'ok');
          done(res?.txid || '');
        } catch (e) { form(String(e).replace(/^[A-Z]+:\s*/, '')); }
      });
    }

    function done(txid) {
      step.innerHTML = `
        <div class="xfer-done"><div class="in-tick" aria-hidden="true">✓</div><h3>Sent</h3>
          <p>The inscription leaves this wallet after the next block, usually about 10 minutes. The receiving wallet shows it once that block is in.</p></div>
        ${txid ? `<dl class="kv xfer-sum"><dt>Transaction</dt><dd><span class="mono">${esc(short(txid, 12))}</span> <button class="btn ghost small" id="xf-copy">Copy</button>${txUrls(txid).slice(0, 1).map((u) => ` <button class="btn ghost small" data-open="${esc(u)}">Explorer ↗</button>`).join('')}</dd></dl>` : ''}
        <div class="actions"><button class="btn primary" data-x="1">Done</button></div>`;
      $('#xf-copy', step)?.addEventListener('click', () => copy(txid));
      step.querySelector('[data-open]')?.addEventListener('click', (e) => openLink(e.currentTarget.dataset.open));
      result = { txid };
    }

    let result = null;
    pixelate(box);
    box.addEventListener('click', (e) => { const x = e.target.closest('[data-x]'); if (x) close(x.dataset.x === '1' ? result : null); });
    form();
    feeRates(rpc).then((f) => { fees = f; if (step.querySelector('#xf-fee')) { dest = $('#xf-to', step).value.trim(); form(); } });
    invoke('ord_contacts').then((c) => { contacts = c || []; if (contacts.length && step.querySelector('#xf-to')) { dest = $('#xf-to', step).value.trim(); form(); } }).catch(() => {});
  } });
}
