// Coins: every coin (output) in the main wallet and what it holds. Coins that carry inscriptions
// or runes are locked automatically, so no payment or fee can spend them. Plain coins can be set
// aside. A protected coin can be moved, whole, to the inscriptions wallet.
import { $, $$, esc, bsty, short, modal, ask, int, tip } from '../util.js';

const SAT = 1e8;
const code = (e) => (String(e).match(/^([A-Z]+):\s*/) || [])[1] || '';
const msg = (e) => String(e).replace(/^[A-Z]+:\s*/, '').replace(/^Error:\s*/, '');
const B = (sats) => bsty(sats / SAT);

export default {
  mount(root, { invoke, toast }) {
    let alive = true, data = null, filter = 'all', numbers = new Map(), busy = false;
    const moving = new Set(); // coins being moved: one move at a time each
    this._cleanup = () => { alive = false; };

    root.innerHTML = `
      <div class="page-head"><div><h1>Coins</h1><div class="sub">every coin in this wallet, and what it holds</div></div><span class="grow"></span>
        <button class="btn ghost small" id="co-refresh" title="Check again">↻ Check again</button></div>
      <div class="banner" id="co-banner" role="status" aria-live="polite"><div class="msg"></div></div>
      <div class="coin-sum" id="co-sum"></div>
      <div class="tabs" role="tablist" id="co-tabs">
        <button role="tab" aria-selected="true" data-f="all">All</button>
        <button role="tab" aria-selected="false" data-f="spend">Spendable</button>
        <button role="tab" aria-selected="false" data-f="assets">Inscriptions and runes</button>
        <button role="tab" aria-selected="false" data-f="aside">Set aside</button>
      </div>
      <div class="card" style="overflow:hidden" id="co-list"><div class="empty">Checking your coins…</div></div>
      <p class="muted small" style="margin-top:10px">Each coin is checked against the inscriptions index at ord-api.globalboo.st. A coin that carries an inscription or runes is locked in your wallet, so payments and fees never use it. Their best home is your inscriptions wallet.</p>`;
    const el = (id) => $('#' + id, root);

    const kind = (c) => (c.inscriptions.length || c.runes.length ? 'assets' : c.locked ? 'aside' : 'spend');
    const banner = (text, k) => { const b = el('co-banner'); b.dataset.kind = k || ''; b.classList.toggle('show', !!text); $('.msg', b).innerHTML = text || ''; };

    function holds(c) {
      const chips = [];
      for (const id of c.inscriptions) chips.push(`<span class="coin-chip ins" title="${esc(id)}">Inscription ${numbers.has(id) ? `#${int(numbers.get(id))}` : esc(short(id, 4))}</span>`);
      for (const r of c.runes) chips.push(`<span class="coin-chip rune">Runes: ${esc(r)}</span>`);
      if (!chips.length) {
        if (!c.checked) chips.push(`<span class="coin-chip warn">Not checked yet${tip(c.confirmations ? 'The inscriptions index hasn\u2019t answered for this coin. Check again before spending it.' : 'Coins are checked once they\u2019re in a block.')}</span>`);
        else chips.push('<span class="muted">Just BSTY</span>');
      }
      if (!c.confirmations) chips.push('<span class="coin-chip">Waiting for a block</span>');
      return chips.join(' ');
    }

    function actions(c) {
      const op = `${c.txid}:${c.vout}`;
      const name = esc(B(c.value));
      if (c.inscriptions.length || c.runes.length) return `<span class="coin-chip ok">Protected</span><button class="btn small" data-move="${esc(op)}" aria-label="Move the ${name} coin to the inscriptions wallet" ${moving.has(op) ? 'disabled' : ''}>${moving.has(op) ? 'Moving…' : 'Move to inscriptions wallet'}</button>`;
      // while coins can't be checked, a locked coin might be a protected one: keep it locked
      if (c.locked && !c.checked) return `<span class="coin-chip">Locked</span>`;
      return c.locked ? `<span class="coin-chip">Set aside</span><button class="btn small" data-unlock="${esc(op)}" aria-label="Allow spending the ${name} coin">Allow spending</button>`
        : `<button class="btn small" data-lock="${esc(op)}" aria-label="Set the ${name} coin aside">Set aside…</button>`;
    }

    function draw() {
      if (!alive || !data) return;
      const coins = data.coins;
      const sum = (f) => coins.filter(f).reduce((a, c) => a + c.value, 0);
      const cnt = (f) => coins.filter(f).length;
      const spend = (c) => kind(c) === 'spend';
      el('co-sum').innerHTML = [
        ['Spendable', sum(spend), `${cnt(spend)} coin${cnt(spend) === 1 ? '' : 's'}`],
        ['Protected', sum((c) => kind(c) === 'assets'), `${cnt((c) => kind(c) === 'assets')} with inscriptions or runes`],
        ['Set aside', sum((c) => kind(c) === 'aside'), 'Won\u2019t be used for payments'],
      ].map(([l, v, n]) => `<div class="card pad"><div class="lbl">${l}</div><div class="val mono">${esc(B(v))}</div><div class="muted small">${esc(n)}</div></div>`).join('');
      const shown = coins.filter((c) => filter === 'all' || kind(c) === filter);
      el('co-list').innerHTML = shown.length ? `<table class="data coin-table" aria-label="Coins"><thead><tr><th class="num">Amount</th><th>What it holds</th><th>Label / address</th><th class="num">Confirmations</th><th>Action</th></tr></thead><tbody>
        ${shown.map((c) => `<tr data-kind="${kind(c)}"><td class="num mono">${esc(B(c.value))}</td><td>${holds(c)}</td>
          <td>${esc(c.label || '')}<div class="addr muted">${esc(short(c.address || '', 12))}</div></td><td class="num">${int(c.confirmations)}</td>
          <td><div class="row-actions">${actions(c)}</div></td></tr>`).join('')}</tbody></table>`
        : `<div class="empty">${coins.length ? 'No coins here.' : 'No coins yet. Receive some BSTY to see them here.'}</div>`;
    }

    async function load(quiet) {
      if (busy) return;
      busy = true;
      if (!quiet) el('co-refresh').disabled = true;
      try {
        data = await invoke('wallet_coins');
        if (!alive) return;
        if (!data.checked) banner(`<b>Couldn\u2019t check your coins for inscriptions.</b> ${esc(msg(data.error || ''))} Until they\u2019re checked, any coin that came from someone else might carry one. Don\u2019t send everything until a check succeeds.`, 'warning');
        else if (data.protectedNow) banner(`<b>${data.protectedNow === 1 ? 'A coin holds' : `${data.protectedNow} coins hold`} inscriptions or runes.</b> ${data.protectedNow === 1 ? 'It\u2019s' : 'They\u2019re'} now locked, so payments and fees can\u2019t spend ${data.protectedNow === 1 ? 'it' : 'them'} by accident.`, 'success');
        else banner('');
        draw();
        const ids = [...new Set(data.coins.flatMap((c) => c.inscriptions))].filter((id) => !numbers.has(id));
        (async () => {
          for (let i = 0; i < ids.length && alive; i += 50) {
            try { const list = await invoke('ord_details', { ids: ids.slice(i, i + 50) }); for (const d of list || []) if (d?.id && d.number != null) numbers.set(d.id, d.number); draw(); } catch { break; }
          }
        })();
      } catch (e) {
        if (alive) { el('co-list').innerHTML = `<div class="empty">${esc(msg(e))}</div>`; el('co-sum').innerHTML = ''; }
      } finally { busy = false; if (alive) el('co-refresh').disabled = false; }
    }

    const find = (op) => data?.coins.find((c) => `${c.txid}:${c.vout}` === op);

    async function move(c, passphrase) {
      const op = `${c.txid}:${c.vout}`;
      if (moving.has(op) && passphrase === undefined) return;
      const label = c.inscriptions.length ? `${c.inscriptions.length === 1 ? 'the inscription' : `${c.inscriptions.length} inscriptions`}${c.runes.length ? ' and runes' : ''}` : 'the runes';
      const ok = passphrase !== undefined || await ask({
        title: 'Move this coin to your inscriptions wallet?',
        body: `The whole coin (${esc(B(c.value))}) goes to your inscriptions wallet with ${label} in it. The network fee comes out of the coin. The app checks first that the fee can\u2019t touch ${label}.`,
        ok: 'Move it',
      });
      if (!ok) return;
      moving.add(op); draw();
      try {
        const r = await invoke('wallet_move_coin', { txid: c.txid, vout: c.vout, passphrase: passphrase || null });
        moving.delete(op);
        toast('Sent to your inscriptions wallet. It shows there after a block.', 'ok');
        if (r?.txid && data) data.coins = data.coins.filter((x) => `${x.txid}:${x.vout}` !== op);
        banner('');
        draw();
      } catch (e) {
        moving.delete(op); draw();
        if (code(e) === 'LOCKED' || code(e) === 'PASSWORD') {
          const p = await ask({ title: code(e) === 'PASSWORD' ? 'That passphrase isn\u2019t right' : 'Unlock to move the coin', body: 'Enter your wallet passphrase. It\u2019s used for this move only.', ok: 'Move it', input: { type: 'password', label: 'Wallet passphrase' } });
          if (p?.value) return move(c, p.value);
          return;
        }
        if (code(e) === 'NOORD') { toast(msg(e), 'error'); return; }
        await modal(`<h2>Couldn\u2019t move this coin</h2><p>${esc(msg(e))}</p><div class="actions"><button class="btn primary" data-x>OK</button></div>`, { onMount: (box, close) => box.addEventListener('click', (ev) => { if (ev.target.dataset.x !== undefined) close(); }) });
      }
    }

    el('co-list').addEventListener('click', async (e) => {
      const t = e.target.closest('button'); if (!t) return;
      const c = find(t.dataset.move || t.dataset.lock || t.dataset.unlock); if (!c) return;
      if (t.dataset.move) return move(c);
      t.disabled = true;
      try {
        await invoke('wallet_lock_coin', { txid: c.txid, vout: c.vout, locked: !!t.dataset.lock });
        const now = find(`${c.txid}:${c.vout}`) || c; // the list may have reloaded meanwhile
        now.locked = !!t.dataset.lock;
        toast(now.locked ? 'Set aside: payments won\u2019t use this coin' : 'This coin can be spent again', 'ok');
        draw();
      } catch (er) { toast(msg(er), 'error'); t.disabled = false; }
    });
    el('co-tabs').addEventListener('click', (e) => {
      const f = e.target.closest('[data-f]')?.dataset.f; if (!f) return;
      filter = f; $$('[data-f]', el('co-tabs')).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.f === f))); draw();
    });
    el('co-refresh').addEventListener('click', () => load());
    this.refreshAmounts = () => draw(); // balances hidden or shown
    load();
  },
  unmount() { this._cleanup?.(); this.refreshAmounts = null; },
};
