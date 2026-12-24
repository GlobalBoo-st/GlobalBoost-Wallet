// Inscriptions: a thumbnail gallery of everything the inscriptions wallet holds,
// a detail view, wallet-to-wallet transfers, and a Receive panel so another
// wallet can send inscriptions here.
import { $, $$, esc, bsty, copy, short, modal, openLink } from '../util.js';
import { waitArt, startWait } from '../gwait.js';
import { transferDialog, thumbHtml, pixelate } from '../inscription-transfer.js';
import qrcode from '../vendor/qrcode.js';

const SITE = 'https://ordinals.globalboo.st';
const SAT = 1e8;
const code = (e) => (String(e).match(/^([A-Z]+):\s*/) || [])[1] || '';
const msg = (e) => String(e).replace(/^[A-Z]+:\s*/, '');
const kindOf = (t) => { t = String(t || ''); return t.startsWith('image/') ? 'image' : (t.startsWith('text/') || /json|yaml|javascript/.test(t)) ? 'text' : 'other'; };
const kb = (n) => (n == null ? '—' : n < 1000 ? `${n} bytes` : `${(n / 1000).toFixed(n < 10000 ? 1 : 0)} KB`);
const num = (n) => (n == null ? '' : `#${Number(n).toLocaleString()}`);

// Transfers in flight survive leaving and returning to the page.
const sending = new Map(); // id -> txid

function qrSvg(text) { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); }

export default {
  mount(root, { invoke, toast }) {
    const navigate = (page) => { location.hash = page; };
    let alive = true, observer = null, timer = null;
    this._cleanup = () => { alive = false; observer?.disconnect(); clearTimeout(timer); };

    let status = null, items = null, details = new Map(), thumbs = new Map(), balance = null, address = '';
    let filter = 'all', query = '', pending = false;

    root.innerHTML = `
      <div class="page-head"><div><h1>Inscriptions</h1><div class="sub">everything your inscriptions wallet holds</div></div><span class="grow"></span>
        <button class="btn ghost small" id="ins-refresh" title="Refresh">↻ Refresh</button>
        <button class="btn primary small" id="ins-new">New inscription</button></div>
      <div class="banner" id="ins-banner"><div class="msg"></div></div>
      <div class="ins-top">
        <div class="card pad ins-recv" id="ins-recv"></div>
        <div class="card pad ins-stats" id="ins-stats"></div>
      </div>
      <div class="ins-bar">
        <div class="seg" role="group" aria-label="Show">
          <button type="button" data-f="all" aria-pressed="true">All</button><button type="button" data-f="image" aria-pressed="false">Images</button><button type="button" data-f="text" aria-pressed="false">Text</button><button type="button" data-f="other" aria-pressed="false">Other</button>
        </div>
        <span class="grow"></span>
        <input id="ins-q" type="text" placeholder="Search by number or ID" aria-label="Search inscriptions" style="max-width:260px">
      </div>
      <div id="ins-grid" class="ins-grid" aria-live="polite"></div>`;
    const el = (id) => $('#' + id, root);
    const banner = (html, kind = 'info') => { const b = el('ins-banner'); if (!html) { b.classList.remove('show'); return; } b.dataset.kind = kind; $('.msg', b).innerHTML = html; b.classList.add('show'); };
    el('ins-new').addEventListener('click', () => navigate('inscribe'));
    el('ins-refresh').addEventListener('click', () => load(true));
    $$('[data-f]', root).forEach((b) => b.addEventListener('click', () => { filter = b.dataset.f; $$('[data-f]', root).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); drawGrid(); }));
    el('ins-q').addEventListener('input', (e) => { query = e.target.value.trim().toLowerCase().replace(/^#/, '').replace(/,/g, ''); drawGrid(); });

    // ── panels ──────────────────────────────────────────────────────────────
    function drawRecv() {
      const r = el('ins-recv');
      if (!status?.walletExists) { r.innerHTML = '<div class="section-label">Receive inscriptions</div><p class="muted">Create your inscriptions wallet on the Inscribe page first.</p>'; return; }
      r.innerHTML = `<div class="section-label">Receive inscriptions</div>
        <div class="ins-recv-body">
          <div class="qr ${address ? '' : 'empty'}">${address ? qrSvg(address) : '<span>Loading…</span>'}</div>
          <div class="ins-recv-text">
            <p>To get an inscription from another wallet, give the sender this address. It belongs to your <b>inscriptions wallet</b>, so ordinary payments never spend what arrives.</p>
            <div class="addr mono" id="ins-addr">${esc(address || '…')}</div>
            <div class="row" style="gap:8px;margin-top:8px"><button class="btn small" id="ins-copy" ${address ? '' : 'disabled'}>Copy address</button><button class="btn ghost small" id="ins-newaddr" ${address ? '' : 'disabled'}>New address</button></div>
            <p class="muted small" style="margin-top:8px">Don't give out your everyday receive address for inscriptions.</p>
          </div>
        </div>`;
      $('#ins-copy', r)?.addEventListener('click', () => copy(address));
      $('#ins-newaddr', r)?.addEventListener('click', async () => { address = ''; drawRecv(); await loadAddress(); });
    }

    function drawStats() {
      const s = el('ins-stats');
      const n = items ? items.length : null;
      s.innerHTML = `<div class="section-label">Inscriptions wallet</div>
        <div class="ins-count">${n == null ? (pending ? '…' : '…') : n.toLocaleString()}</div>
        <div class="muted small">${n === 1 ? 'inscription' : 'inscriptions'}</div>
        <div class="ins-bal"><span class="muted small">Spendable for fees</span><b class="mono">${balance ? esc(bsty((balance.cardinal || 0) / SAT)) : pending ? 'confirming…' : '…'}</b></div>
        <button class="btn small" id="ins-fund" style="margin-top:10px;width:100%">Add BSTY</button>`;
      $('#ins-fund', s).addEventListener('click', () => navigate('inscribe'));
    }

    // ── grid ────────────────────────────────────────────────────────────────
    function visible() {
      return (items || []).filter((it) => {
        const d = details.get(it.inscription);
        if (filter !== 'all' && kindOf(d?.contentType) !== filter) return false;
        if (!query) return true;
        return it.inscription.includes(query) || (d?.number != null && String(d.number).includes(query));
      });
    }

    function card(it) {
      const id = it.inscription, d = details.get(id), t = thumbs.get(id), out = sending.has(id);
      return `<div class="ins-card${out ? ' out' : ''}" data-id="${esc(id)}">
        <button type="button" class="ins-thumb" data-open="${esc(id)}" aria-label="Open ${esc(num(d?.number) || short(id, 8))}">${thumbHtml(t, num(d?.number) || 'Inscription')}${out ? '<span class="ins-badge">Sending…</span>' : ''}</button>
        <div class="ins-meta"><b>${esc(num(d?.number) || short(id, 6))}</b><span class="muted small">${esc(String(d?.contentType || '').split(';')[0] || '…')}</span></div>
        <div class="ins-actions"><button class="btn small" data-xfer="${esc(id)}" ${out ? 'disabled' : ''}>Transfer</button><button class="btn ghost small" data-view="${esc(id)}" title="View on BSTY Ordinals">View ↗</button></div>
      </div>`;
    }

    function drawGrid() {
      const g = el('ins-grid');
      observer?.disconnect();
      if (!status?.walletExists) { g.innerHTML = '<div class="empty">No inscriptions wallet yet. <button class="btn small" id="ins-go">Go to Inscribe</button></div>'; $('#ins-go', g)?.addEventListener('click', () => navigate('inscribe')); return; }
      if (items == null) { g.innerHTML = pending ? waitArt('Waiting for a payment to confirm before the list can load…', { small: true }) : waitArt('Loading your inscriptions…', { small: true }); startWait(g); return; }
      if (!items.length) { g.innerHTML = '<div class="empty">No inscriptions yet. Make one on the Inscribe page, or receive one using the address above.</div>'; return; }
      const list = visible();
      if (!list.length) { g.innerHTML = '<div class="empty">Nothing matches.</div>'; return; }
      g.innerHTML = list.map(card).join('');
      pixelate(g);
      observer = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { observer.unobserve(e.target); want(e.target.dataset.id); } }), { rootMargin: '200px' });
      $$('.ins-card', g).forEach((c) => { if (!thumbs.has(c.dataset.id)) observer.observe(c); });
    }

    function redrawCard(id) {
      const c = root.querySelector(`.ins-card[data-id="${CSS.escape(id)}"]`);
      const it = items?.find((x) => x.inscription === id);
      if (c && it) { c.outerHTML = card(it); const n = root.querySelector(`.ins-card[data-id="${CSS.escape(id)}"]`); if (n) pixelate(n); }
    }

    el('ins-grid').addEventListener('click', (e) => {
      const o = e.target.closest('[data-open]'), x = e.target.closest('[data-xfer]'), v = e.target.closest('[data-view]');
      if (o) detail(o.dataset.open);
      else if (x) transfer(x.dataset.xfer);
      else if (v) openLink(`${SITE}/inscription/${encodeURIComponent(v.dataset.view)}`);
    });

    // ── thumbnails, 4 at a time ─────────────────────────────────────────────
    const queue = []; let running = 0;
    function want(id) { if (thumbs.has(id) || queue.includes(id)) return; queue.push(id); pump(); }
    function pump() {
      while (running < 4 && queue.length) {
        const id = queue.shift(); running++;
        invoke('ord_thumb', { id }).then((t) => thumbs.set(id, t)).catch(() => thumbs.set(id, { kind: 'error' }))
          .finally(() => { running--; if (alive) { redrawCard(id); pump(); } });
      }
    }

    // ── detail ──────────────────────────────────────────────────────────────
    function detail(id) {
      const d = details.get(id) || {}, t = thumbs.get(id);
      const when = d.timestamp ? new Date(d.timestamp * 1000).toLocaleString() : '—';
      modal(`<h2>${esc(num(d.number) || 'Inscription')}</h2>
        <div class="ins-detail">
          <div class="ins-big">${thumbHtml(t, num(d.number) || 'Inscription')}</div>
          <dl class="kv">
            <dt>ID</dt><dd class="mono" style="word-break:break-all">${esc(id)} <button class="btn ghost small" data-c="${esc(id)}">Copy</button></dd>
            <dt>Type</dt><dd>${esc(d.contentType || '—')}</dd>
            <dt>Size</dt><dd>${esc(kb(d.contentLength))}</dd>
            <dt>Block</dt><dd>${d.height != null ? esc(Number(d.height).toLocaleString()) : '—'}</dd>
            <dt>Inscribed</dt><dd>${esc(when)}</dd>
            <dt>Postage</dt><dd class="mono">${esc(bsty((d.value ?? 10000) / SAT, { mask: false }))}</dd>
          </dl>
        </div>
        ${sending.has(id) ? '<div class="banner show" data-kind="info"><div class="msg">A transfer of this inscription is waiting for the next block.</div></div>' : ''}
        <div class="actions"><button class="btn" data-x="0">Close</button><button class="btn" id="ind-view">View on BSTY Ordinals ↗</button><button class="btn primary" id="ind-xfer" ${sending.has(id) ? 'disabled' : ''}>Transfer</button></div>`,
      { wide: true, onMount: (box, close) => {
        pixelate(box);
        box.addEventListener('click', (e) => { if (e.target.closest('[data-x]')) close(null); const c = e.target.closest('[data-c]'); if (c) copy(c.dataset.c); });
        $('#ind-view', box).addEventListener('click', () => openLink(`${SITE}/inscription/${encodeURIComponent(id)}`));
        $('#ind-xfer', box).addEventListener('click', () => { close(null); transfer(id); });
      } });
    }

    async function transfer(id) {
      const d = details.get(id);
      const r = await transferDialog({ invoke, toast }, { id, number: d?.number, thumb: thumbs.get(id), ownAddress: address });
      if (r && alive) { sending.set(id, r.txid); redrawCard(id); poll(); }
    }

    // ── data ────────────────────────────────────────────────────────────────
    async function loadAddress() {
      try { const r = await invoke('ord_query', { what: 'receive' }); address = (r?.addresses || [])[0] || ''; }
      catch (e) { if (code(e) !== 'PENDING') banner(esc(msg(e)), ['OFFLINE', 'SERVER'].includes(code(e)) ? 'warning' : 'error'); }
      if (alive) drawRecv();
    }

    async function load(force) {
      if (force) banner('');
      try {
        balance = await invoke('ord_query', { what: 'balance' });
        const list = await invoke('ord_query', { what: 'inscriptions' });
        pending = false;
        // newest first; transfers that have left the wallet stop showing as "sending"
        items = (list || []).slice().reverse();
        for (const id of [...sending.keys()]) if (!items.some((i) => i.inscription === id)) sending.delete(id);
      } catch (e) {
        if (code(e) === 'PENDING') pending = true;
        else if (code(e) === 'NOWALLET') { status.walletExists = false; }
        else banner(esc(msg(e)), ['OFFLINE', 'SERVER'].includes(code(e)) ? 'warning' : 'error');
      }
      if (!alive) return;
      drawStats(); drawGrid();
      const missing = (items || []).map((i) => i.inscription).filter((id) => !details.has(id));
      for (let i = 0; i < missing.length && alive; i += 60) {
        try { (await invoke('ord_details', { ids: missing.slice(i, i + 60) })).forEach((d) => details.set(d.id, d)); } catch { /* shown without details */ }
        if (alive) drawGrid();
      }
      if (pending || sending.size) poll();
    }
    function poll() { clearTimeout(timer); timer = setTimeout(() => { if (alive) load(); }, 30000); }

    (async () => {
      try { status = await invoke('ord_status'); } catch (e) { banner(esc(String(e)), 'error'); return; }
      if (!alive) return;
      if (!status.engine) { banner('The inscriptions engine (bsty-ord) is missing from this install. Reinstall GlobalBoost.', 'error'); }
      drawRecv(); drawStats(); drawGrid();
      if (status.walletExists && status.engine) { loadAddress(); load(); }
    })();
  },
  unmount() { this._cleanup?.(); },
};
