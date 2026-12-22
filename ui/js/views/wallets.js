// Wallets (Qt: File → Open / Close / Create / Restore / Backup wallet, Settings →
// Encrypt wallet / Change passphrase, plus lock, rescan and keypool refill).
import { $, esc, int, ask, tip, modal, toast as toastFn, validWalletName } from '../util.js';
import { isMock } from '../backend.js';
import { unlockDialog, lockNow, unlockedFor } from '../unlock.js';
import { withWait } from '../gwait.js';

export default {
  mount(root, { store, invoke, toast, saveSettings }) {
    const rpc = (method, params = []) => invoke('rpc', { method, params });
    root.innerHTML = `
      <div class="page-head"><div><h1>Wallets</h1><div class="sub">open, create, back up and protect your wallets</div></div></div>
      <div class="grid g2" style="align-items:start">
        <div class="card pad config">
          <div class="section-label">Your wallets${tip('A node can have several wallets open at once. The active one is used everywhere in this app.')}</div>
          <div id="wl-list" class="muted">Loading…</div>
          <div class="row"><button class="btn fixed" id="wl-create">Create wallet…</button><button class="btn fixed" id="wl-restore">Restore from backup…</button><span></span></div>
        </div>
        <div class="card pad config">
          <div class="section-label">Security for <span id="wl-name" style="margin-left:4px;color:var(--text)"></span></div>
          <div id="wl-sec" class="muted">—</div>
          <div class="row" style="flex-wrap:wrap">
            <button class="btn fixed" id="wl-backup">Backup wallet…</button>
            <button class="btn fixed" id="wl-encrypt">Encrypt wallet…</button>
            <button class="btn fixed" id="wl-pass">Change passphrase…</button>
            <button class="btn fixed primary" id="wl-unlock">Unlock…</button>
            <button class="btn fixed" id="wl-lock">Lock now</button>
          </div>
          <hr class="divider">
          <details class="adv"><summary>Advanced: wallet details and maintenance</summary>
            <div id="wl-adv" class="muted small" style="margin:8px 0"></div>
            <div class="row" style="flex-wrap:wrap"><button class="btn fixed" id="wl-rescan" title="Look through the blockchain again for this wallet's transactions (after importing keys)">Rescan blockchain…</button><button class="btn fixed" id="wl-keypool" title="Pre-generate addresses so new ones work while the wallet is locked">Pre-generate addresses</button><span></span></div>
          </details>
        </div>
      </div>`;
    const el = (id) => $('#' + id, root);
    let info = null;

    let known = [];
    async function load() {
      const active = store.get().settings.wallet || '';
      try {
        const [loaded, dir] = await Promise.all([rpc('listwallets'), rpc('listwalletdir')]);
        if (!el('wl-list')) return; // page left
        const names = [...new Set([...loaded, ...dir.wallets.map((w) => w.name)])];
        known = names;
        el('wl-list').innerHTML = names.length ? `<table class="data"><tbody>${names.map((n) => `<tr><td><b>${esc(n || '(default)')}</b> ${n === active || (!active && loaded[0] === n) ? '<span class="badge-soft ok">active</span>' : ''} ${loaded.includes(n) ? '<span class="badge-soft">open</span>' : '<span class="badge-soft warn">closed</span>'}</td>
          <td><div class="row-actions">${n ? `<button class="btn ghost small" data-rename="${esc(n)}" title="Rename this wallet">Rename</button>` : ''}${loaded.includes(n) ? `<button class="btn ghost small" data-use="${esc(n)}" title="Make this the wallet you use">Switch to</button><button class="btn ghost small" data-close="${esc(n)}">Close</button>` : `<button class="btn ghost small" data-open="${esc(n)}">Open</button>`}${n ? `<button class="btn ghost small danger" data-delete="${esc(n)}" title="Delete this wallet">Delete…</button>` : ''}</div></td></tr>`).join('')}</tbody></table>`
          : 'No wallets yet. Create one to get started.';
      } catch (e) { if (el('wl-list')) el('wl-list').textContent = String(e); }
      try { info = await rpc('getwalletinfo'); } catch { info = null; }
      if (!el('wl-name')) return;
      el('wl-name').textContent = info?.walletname || active || '(default)';
      const enc = info && info.unlocked_until !== undefined;
      const left = unlockedFor(info);
      if (el('wl-adv')) el('wl-adv').innerHTML = info ? `Wallet format: ${info.descriptors ? 'descriptor' : 'legacy'}${info.keypoolsize != null ? ` · ${int(info.keypoolsize)} pre-generated addresses (key pool)` : ''}${info.walletversion ? ` · version ${int(info.walletversion)}` : ''}` : '';
      el('wl-sec').innerHTML = info ? `<dl class="kv"><dt>Encryption</dt><dd>${enc ? (left > 0 ? `🔓 encrypted, unlocked for ${left >= 60 ? `${Math.round(left / 60)} more min` : `${left} more s`}` : '🔒 encrypted, locked') : '<span style="color:var(--warning)">⚠ not encrypted</span>'}</dd>
        ${info.private_keys_enabled === false ? '<dt>Type</dt><dd>watch-only (can\u2019t spend)</dd>' : ''}<dt>Transactions</dt><dd>${int(info.txcount)}</dd>
        ${info.scanning ? `<dt>Scanning</dt><dd>${Math.round((info.scanning.progress || 0) * 100)}%</dd>` : ''}</dl>` : 'No wallet loaded.';
      el('wl-encrypt').hidden = !!enc; el('wl-pass').hidden = !enc;
      el('wl-unlock').hidden = !enc || left > 0; el('wl-lock').hidden = !enc || !(left > 0);
      if (!enc && info && sessionStorage.getItem('gb-encrypt')) { sessionStorage.removeItem('gb-encrypt'); el('wl-encrypt').click(); }
    }

    // Delete: a real "are you sure", with the balance, a backup offer and the name typed out.
    async function deleteWallet(name) {
      const open = (store.get().node?.loadedWallets || []).includes(name);
      let bal = null;
      if (open) { try { const b = (await invoke('rpc', { method: 'getbalances', wallet: name })).mine; bal = b.trusted + b.untrusted_pending + b.immature; } catch { /* unknown */ } }
      const isActive = (store.get().settings.wallet || '') === name;
      const balLine = bal == null ? '<p class="muted">The balance isn\u2019t known because this wallet isn\u2019t open. Open it first to check.</p>'
        : bal > 0 ? `<p class="del-bal">This wallet holds <b>${esc(bal.toLocaleString(undefined, { maximumFractionDigits: 8 }))} BSTY</b>.</p>` : '<p class="muted">This wallet holds no coins.</p>';
      const r = await modal(`<h2>Delete wallet “${esc(name)}”?</h2>
        <div class="del-warn" role="alert"><b>Are you sure?</b> Without a backup, the coins in this wallet are lost for good. Nobody, including GlobalBoost, can get them back.</div>
        ${balLine}
        <p>The wallet is closed and its files are moved to the <span class="mono">deleted_wallets</span> folder in your GlobalBoost data folder. The app and the node stop using it. To remove it completely, delete that folder yourself later.</p>
        ${isActive ? '<p><button class="btn small" type="button" id="del-backup">Back up this wallet first…</button></p>' : '<p class="muted">To back it up first, cancel, click <b>Switch to</b> on this wallet, then <b>Backup wallet…</b></p>'}
        <label class="del-check"><input type="checkbox" id="del-ok"> I have a backup of this wallet, or it holds no coins.</label>
        <div class="field"><label for="del-name">Type <b>${esc(name)}</b> to confirm</label><input id="del-name" autocomplete="off" spellcheck="false"></div>
        <div class="err" id="del-err" role="alert"></div>
        <div class="actions"><button class="btn" data-x="0" autofocus>Cancel</button><button class="btn danger" data-x="1" id="del-go" disabled>Delete wallet</button></div>`,
      { onMount: (box, close) => {
        const ok = $('#del-ok', box), nm = $('#del-name', box), go = $('#del-go', box);
        const check = () => { go.disabled = !(ok.checked && nm.value.trim() === name); };
        ok.addEventListener('change', check); nm.addEventListener('input', check);
        $('#del-backup', box)?.addEventListener('click', async () => {
          try { const f = await invoke('wallet_backup'); if (f) { toast(`Backup saved: ${f}`, 'ok'); ok.checked = true; check(); } } catch (e) { $('#del-err', box).textContent = String(e); }
        });
        box.addEventListener('click', async (e) => {
          const x = e.target.closest('[data-x]')?.dataset.x;
          if (x === '0') close(null);
          if (x !== '1' || go.disabled) return;
          go.disabled = true; go.textContent = 'Deleting…';
          try { close(await invoke('wallet_delete', { name, confirm: nm.value.trim() })); } catch (err) { $('#del-err', box).textContent = String(err); go.textContent = 'Delete wallet'; check(); }
        });
      } });
      if (!r) return;
      store.set({ settings: await invoke('settings_get') });
      toast(`Wallet “${name}” deleted. Its files were moved to ${r.movedTo}`, 'ok');
      load();
    }

    el('wl-list').addEventListener('click', async (e) => {
      const d = e.target.dataset || {};
      try {
        if (d.delete != null) { await deleteWallet(d.delete); return; }
        if (d.rename != null) {
          const r = await ask({ title: `Rename wallet “${d.rename}”`, body: 'The wallet is closed, its folder renamed, and it is opened again under the new name. Your coins and keys are not changed. Make a backup first if you haven\'t.', ok: 'Rename', input: { label: 'New name', value: d.rename } });
          if (!r) return;
          const to = (r.value || '').trim();
          if (!validWalletName(to)) { toast('Use 1–64 letters, digits, spaces, _ - or . for the name.', 'error'); return; }
          if (to === d.rename) return;
          toast(`Renaming “${d.rename}”…`);
          const name = await invoke('wallet_rename', { from: d.rename, to });
          store.set({ settings: await invoke('settings_get') });
          toast(`Renamed to “${name}”`, 'ok');
        }
        if (d.use != null) { await saveSettings({ wallet: d.use }); toast(`Using wallet “${d.use || 'default'}”`, 'ok'); }
        if (d.open != null) { await withWait(`Opening “${d.open || 'default'}”… an older wallet can take a few minutes`, rpc('loadwallet', [d.open])); await saveSettings({ wallet: d.open }); toast(`Opened “${d.open}”`, 'ok'); }
        if (d.close != null) {
          const ok = await ask({ title: `Close wallet “${d.close}”?`, body: 'Closing unloads the wallet from the node. You can open it again any time.', ok: 'Close wallet' });
          if (!ok) return;
          await rpc('unloadwallet', [d.close]);
          // Switch to another open wallet; if none is left, remember this one so it opens next time.
          const left = await rpc('listwallets', []).catch(() => []);
          if (store.get().settings.wallet === d.close && left.length) await saveSettings({ wallet: left[0] });
          toast('Wallet closed', 'ok');
        }
        load();
      } catch (err) { toast(String(err), 'error'); }
    });

    el('wl-create').addEventListener('click', async () => {
      const base = store.get().settings.walletOpts?.defaultName || 'BSTY_Wallet';
      let suggest = base;
      for (let i = 2; known.includes(suggest); i++) suggest = `${base}_${i}`;
      const r = await modal(`<h2>Create wallet</h2>
        <div class="config" style="display:flex;flex-direction:column;gap:12px">
          <div class="field"><label for="cw-name">Wallet name</label><input id="cw-name" type="text" maxlength="64" autofocus value="${esc(suggest)}"></div>
          <label class="check"><input type="checkbox" id="cw-enc" checked> Encrypt wallet</label>
          <div class="field" id="cw-pp"><label for="cw-p1">Passphrase (at least 10 characters; several random words is best)</label><input id="cw-p1" type="password" autocomplete="new-password"><input id="cw-p2" type="password" placeholder="repeat passphrase" style="margin-top:6px" autocomplete="new-password"></div>
          <label class="check"><input type="checkbox" id="cw-nokeys"> Disable private keys (watch-only)</label>
          <label class="check"><input type="checkbox" id="cw-blank"> Make blank wallet (no keys or seed)</label>
          <label class="check"><input type="checkbox" id="cw-signer"> External signer (hardware wallet via HWI)</label>
        </div>
        <div class="actions"><button class="btn" data-x="0">Cancel</button><button class="btn primary" data-x="1">Create</button></div>`,
      { onMount: (box, close) => {
        $('#cw-enc', box).addEventListener('change', (e) => { $('#cw-pp', box).hidden = !e.target.checked; });
        // Enter in a text field means Create.
        box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input[type="text"], input[type="password"]')) { e.preventDefault(); $('[data-x="1"]', box).click(); } });
        box.addEventListener('click', (e) => {
          const x = e.target.dataset?.x; if (!x) return;
          if (x === '0') return close(null);
          const name = $('#cw-name', box).value.trim(), enc = $('#cw-enc', box).checked, p1 = $('#cw-p1', box).value, p2 = $('#cw-p2', box).value;
          if (!validWalletName(name)) return toastFn('Use 1–64 letters, digits, spaces, _ - or . for the name.', 'error');
          if (known.includes(name)) return toastFn(`A wallet called “${name}” already exists.`, 'error');
          if (enc && p1.length < 10) return toastFn('Use a passphrase of at least 10 characters.', 'error');
          if (enc && p1 !== p2) return toastFn('Passphrases do not match.', 'error');
          close({ name, enc, p1, nokeys: $('#cw-nokeys', box).checked, blank: $('#cw-blank', box).checked, signer: $('#cw-signer', box).checked });
        });
      } });
      if (!r) return;
      try {
        // createwallet name disable_private_keys blank passphrase avoid_reuse descriptors load_on_startup external_signer
        await rpc('createwallet', [r.name, r.nokeys || r.signer, r.blank, r.enc ? r.p1 : '', false, true, true, r.signer]);
        await saveSettings({ wallet: r.name });
        toast(`Wallet “${r.name}” created. Back it up now.`, 'ok');
        load();
      } catch (e) { toast(String(e), 'error'); }
    });

    el('wl-restore').addEventListener('click', async () => {
      if (isMock) { toast('Restoring from a file is available in the app.'); return; }
      const r = await ask({ title: 'Restore wallet', body: 'Choose a name for the restored wallet, then pick the backup file.', ok: 'Choose file…', input: { label: 'Wallet name' } });
      if (!r) return;
      try { const res = await invoke('wallet_restore', { name: r.value.trim() }); if (res) { await saveSettings({ wallet: r.value.trim() }); toast('Wallet restored', 'ok'); load(); } } catch (e) { toast(String(e), 'error'); }
    });

    el('wl-backup').addEventListener('click', async () => {
      if (isMock) { toast('Backups are saved through a file dialog in the app.'); return; }
      try { const p = await invoke('wallet_backup'); if (p) toast(`Backup saved to ${p}`, 'ok'); } catch (e) { toast(String(e), 'error'); }
    });

    // One dialog for a new passphrase (and the current one when changing it).
    // Problems are shown inside the dialog straight away, so nothing is lost.
    const MIN_PASS = 10;
    const passDialog = ({ title, intro = '', current = false, ok }) => modal(`<h2>${esc(title)}</h2>${intro}
      <div class="config" style="display:flex;flex-direction:column;gap:10px;margin-top:10px">
        ${current ? '<div class="field"><label for="pp-cur">Current passphrase</label><input id="pp-cur" type="password" autocomplete="current-password" autofocus></div>' : ''}
        <div class="field"><label for="pp-new">New passphrase (at least ${MIN_PASS} characters)</label><input id="pp-new" type="password" autocomplete="new-password" ${current ? '' : 'autofocus'}></div>
        <div class="field"><label for="pp-rep">Repeat new passphrase</label><input id="pp-rep" type="password" autocomplete="new-password"></div>
        <div class="err" id="pp-err" role="alert" style="color:var(--danger);min-height:1.2em"></div>
      </div>
      <div class="actions"><button class="btn" data-x="0">Cancel</button><button class="btn primary" data-x="1">${esc(ok)}</button></div>`,
    { onMount: (box, close) => {
      const v = (id) => $('#' + id, box)?.value ?? '';
      const submit = () => {
        const err = current && !v('pp-cur') ? 'Enter your current passphrase.' : v('pp-new').length < MIN_PASS ? `Use at least ${MIN_PASS} characters.` : v('pp-new') !== v('pp-rep') ? 'The new passphrases do not match.' : '';
        if (err) { $('#pp-err', box).textContent = err; return; }
        close({ cur: v('pp-cur'), pass: v('pp-new') });
      };
      box.addEventListener('click', (e) => { const x = e.target.closest('[data-x]')?.dataset.x; if (x === '0') close(null); else if (x === '1') submit(); });
      box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); submit(); } });
    } });
    el('wl-encrypt').addEventListener('click', async () => {
      const r = await passDialog({ title: 'Encrypt wallet', ok: 'Encrypt wallet', intro: '<p>Encryption protects your coins if someone gets your computer. <b>If you forget the passphrase, you lose access to your coins.</b> Write it down and keep it safe.</p><p class="muted">After encrypting, make a new backup. Older backups stay unencrypted.</p>' });
      if (!r) return;
      try { await rpc('encryptwallet', [r.pass]); toast('Wallet encrypted. Make a new backup now.', 'ok'); load(); } catch (e) { toast(String(e), 'error'); }
    });
    el('wl-pass').addEventListener('click', async () => {
      const r = await passDialog({ title: 'Change passphrase', ok: 'Change passphrase', current: true });
      if (!r) return;
      try { await rpc('walletpassphrasechange', [r.cur, r.pass]); toast('Passphrase changed', 'ok'); } catch (e) { toast(String(e), 'error'); }
    });
    el('wl-lock').addEventListener('click', async () => { if (await lockNow({ store, invoke })) load(); });
    el('wl-unlock').addEventListener('click', async () => { if (await unlockDialog({ store, invoke }, { wallet: store.get().settings.wallet || '' })) load(); });
    el('wl-rescan').addEventListener('click', async () => {
      const r = await ask({ title: 'Rescan blockchain', body: 'Looks through the chain again for transactions that belong to this wallet. Useful after importing keys. This can take a long time.', ok: 'Rescan', input: { label: 'Start height (empty = from the beginning)' } });
      if (!r) return;
      const h = r.value.trim();
      if (h && !/^\d+$/.test(h)) { toast('Start height must be a whole number (or empty).', 'error'); return; }
      try { toast('Rescan started…'); await rpc('rescanblockchain', h ? [+h] : []); toast('Rescan finished', 'ok'); load(); } catch (e) { toast(String(e), 'error'); }
    });
    el('wl-keypool').addEventListener('click', async () => {
      try { await rpc('keypoolrefill'); toast('Addresses pre-generated', 'ok'); load(); } catch (e) { toast(String(e), 'error'); }
    });
    load();
    // Reload when the node opens or closes wallets on its own (auto-load / auto-create).
    let seenKey = JSON.stringify(store.get().node?.loadedWallets || []);
    const unsub = store.sub((st) => { const wi = st.walletInfo, k = JSON.stringify([st.node?.loadedWallets || [], !wi ? '' : wi.unlocked_until === undefined ? 'plain' : unlockedFor(wi) > 0 ? 'open' : 'locked']); if (k !== seenKey) { seenKey = k; load(); } });
    this._cleanup = unsub;
  },
  unmount() { this._cleanup?.(); },
};
