// Wallets (Qt: File → Open / Close / Create / Restore / Backup wallet, Settings →
// Encrypt wallet / Change passphrase, plus lock, rescan and keypool refill).
import { $, esc, int, ask, tip, modal, toast as toastFn, validWalletName } from '../util.js';
import { isMock } from '../backend.js';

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
            <button class="btn fixed" id="wl-lock">Lock now</button>
          </div>
          <hr class="divider">
          <div class="section-label" style="margin:6px 0">Maintenance</div>
          <div class="row" style="flex-wrap:wrap"><button class="btn fixed" id="wl-rescan">Rescan blockchain…</button><button class="btn fixed" id="wl-keypool">Refill key pool</button><span></span></div>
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
          <td><div class="row-actions">${n ? `<button class="btn ghost small" data-rename="${esc(n)}" title="Rename this wallet">Rename</button>` : ''}${loaded.includes(n) ? `<button class="btn ghost small" data-use="${esc(n)}">Use</button><button class="btn ghost small" data-close="${esc(n)}">Close</button>` : `<button class="btn ghost small" data-open="${esc(n)}">Open</button>`}</div></td></tr>`).join('')}</tbody></table>`
          : 'No wallets yet. Create one to get started.';
      } catch (e) { if (el('wl-list')) el('wl-list').textContent = String(e); }
      try { info = await rpc('getwalletinfo'); } catch { info = null; }
      if (!el('wl-name')) return;
      el('wl-name').textContent = info?.walletname || active || '(default)';
      const enc = info && info.unlocked_until !== undefined;
      el('wl-sec').innerHTML = info ? `<dl class="kv"><dt>Encryption</dt><dd>${enc ? (info.unlocked_until > Date.now() / 1000 ? '🔓 encrypted, unlocked' : '🔒 encrypted, locked') : '<span style="color:var(--warning)">⚠ not encrypted</span>'}</dd>
        <dt>Type</dt><dd>${info.descriptors ? 'descriptor wallet' : 'legacy wallet'}${info.private_keys_enabled === false ? ' · watch-only' : ''}</dd><dt>Transactions</dt><dd>${int(info.txcount)}</dd>
        ${info.keypoolsize != null ? `<dt>Key pool</dt><dd>${int(info.keypoolsize)}</dd>` : ''}${info.scanning ? `<dt>Scanning</dt><dd>${Math.round((info.scanning.progress || 0) * 100)}%</dd>` : ''}</dl>` : 'No wallet loaded.';
      el('wl-encrypt').hidden = !!enc; el('wl-pass').hidden = !enc; el('wl-lock').hidden = !enc;
    }

    el('wl-list').addEventListener('click', async (e) => {
      const d = e.target.dataset || {};
      try {
        if (d.rename != null) {
          const r = await ask({ title: `Rename wallet “${esc(d.rename)}”`, body: 'The wallet is closed, its folder renamed, and it is opened again under the new name. Your coins and keys are not changed. Make a backup first if you haven\'t.', ok: 'Rename', input: { label: 'New name', value: d.rename } });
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
        if (d.open != null) { await rpc('loadwallet', [d.open]); await saveSettings({ wallet: d.open }); toast(`Opened “${d.open}”`, 'ok'); }
        if (d.close != null) {
          const ok = await ask({ title: `Close wallet “${esc(d.close)}”?`, body: 'Closing unloads the wallet from the node. You can open it again any time.', ok: 'Close wallet' });
          if (!ok) return;
          await rpc('unloadwallet', [d.close]);
          // Switch to another open wallet; if none is left, remember this one so it opens next time.
          const left = await rpc('listwallets', []).catch(() => []);
          if (store.get().settings.wallet === d.close && left.length) await saveSettings({ wallet: left[0] });
          toast('Wallet closed', 'ok');
        }
        load();
    // Reload when the node opens or closes wallets on its own (auto-load / auto-create).
    let seenKey = JSON.stringify(store.get().node?.loadedWallets || []);
    const unsub = store.sub((st) => { const k = JSON.stringify(st.node?.loadedWallets || []); if (k !== seenKey) { seenKey = k; load(); } });
    this._cleanup = unsub;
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
          <div class="field" id="cw-pp"><label for="cw-p1">Passphrase (10+ random characters or 8+ words)</label><input id="cw-p1" type="password" autocomplete="new-password"><input id="cw-p2" type="password" placeholder="repeat passphrase" style="margin-top:6px" autocomplete="new-password"></div>
          <label class="check"><input type="checkbox" id="cw-nokeys"> Disable private keys (watch-only)</label>
          <label class="check"><input type="checkbox" id="cw-blank"> Make blank wallet (no keys or seed)</label>
          <label class="check"><input type="checkbox" id="cw-signer"> External signer (hardware wallet via HWI)</label>
        </div>
        <div class="actions"><button class="btn" data-x="0">Cancel</button><button class="btn primary" data-x="1">Create</button></div>`,
      { onMount: (box, close) => {
        $('#cw-enc', box).addEventListener('change', (e) => { $('#cw-pp', box).hidden = !e.target.checked; });
        box.addEventListener('click', (e) => {
          const x = e.target.dataset?.x; if (!x) return;
          if (x === '0') return close(null);
          const name = $('#cw-name', box).value.trim(), enc = $('#cw-enc', box).checked, p1 = $('#cw-p1', box).value, p2 = $('#cw-p2', box).value;
          if (!validWalletName(name)) return toastFn('Use 1–64 letters, digits, spaces, _ - or . for the name.', 'error');
          if (known.includes(name)) return toastFn(`A wallet called “${name}” already exists.`, 'error');
          if (enc && (p1.length < 8 || p1 !== p2)) return toastFn(p1 !== p2 ? 'Passphrases do not match.' : 'Use a longer passphrase.', 'error');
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
    // Reload when the node opens or closes wallets on its own (auto-load / auto-create).
    let seenKey = JSON.stringify(store.get().node?.loadedWallets || []);
    const unsub = store.sub((st) => { const k = JSON.stringify(st.node?.loadedWallets || []); if (k !== seenKey) { seenKey = k; load(); } });
    this._cleanup = unsub;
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

    el('wl-encrypt').addEventListener('click', async () => {
      const a = await ask({ title: 'Encrypt wallet', body: '<p>Encryption protects your coins if someone gets your computer. <b>If you forget the passphrase, you lose access to your coins.</b> Write it down and keep it safe.</p><p class="muted">After encrypting, make a new backup. Older backups stay unencrypted.</p>', ok: 'Next', input: { label: 'New passphrase', type: 'password' } });
      if (!a || a.value.length < 8) { if (a) toast('Use at least 8 characters.', 'error'); return; }
      const b = await ask({ title: 'Confirm passphrase', ok: 'Encrypt wallet', danger: true, input: { label: 'Repeat passphrase', type: 'password' } });
      if (!b) return;
      if (a.value !== b.value) { toast('Passphrases do not match.', 'error'); return; }
      try { await rpc('encryptwallet', [a.value]); toast('Wallet encrypted. Make a new backup now.', 'ok'); load(); } catch (e) { toast(String(e), 'error'); }
    });
    el('wl-pass').addEventListener('click', async () => {
      const o = await ask({ title: 'Change passphrase', ok: 'Next', input: { label: 'Current passphrase', type: 'password' } }); if (!o) return;
      const n = await ask({ title: 'Change passphrase', ok: 'Next', input: { label: 'New passphrase', type: 'password' } }); if (!n) return;
      const n2 = await ask({ title: 'Change passphrase', ok: 'Change', input: { label: 'Repeat new passphrase', type: 'password' } }); if (!n2) return;
      if (n.value !== n2.value || n.value.length < 8) { toast(n.value !== n2.value ? 'New passphrases do not match.' : 'Use at least 8 characters.', 'error'); return; }
      try { await rpc('walletpassphrasechange', [o.value, n.value]); toast('Passphrase changed', 'ok'); } catch (e) { toast(String(e), 'error'); }
    });
    el('wl-lock').addEventListener('click', async () => { try { await rpc('walletlock'); toast('Wallet locked', 'ok'); load(); } catch (e) { toast(String(e), 'error'); } });
    el('wl-rescan').addEventListener('click', async () => {
      const r = await ask({ title: 'Rescan blockchain', body: 'Looks through the chain again for transactions that belong to this wallet. Useful after importing keys. This can take a long time.', ok: 'Rescan', input: { label: 'Start height (empty = from the beginning)' } });
      if (!r) return;
      try { toast('Rescan started…'); await rpc('rescanblockchain', r.value.trim() ? [+r.value.trim()] : []); toast('Rescan finished', 'ok'); load(); } catch (e) { toast(String(e), 'error'); }
    });
    el('wl-keypool').addEventListener('click', async () => {
      try { await rpc('keypoolrefill'); toast('Key pool refilled', 'ok'); load(); } catch (e) { toast(String(e), 'error'); }
    });
    load();
    // Reload when the node opens or closes wallets on its own (auto-load / auto-create).
    let seenKey = JSON.stringify(store.get().node?.loadedWallets || []);
    const unsub = store.sub((st) => { const k = JSON.stringify(st.node?.loadedWallets || []); if (k !== seenKey) { seenKey = k; load(); } });
    this._cleanup = unsub;
  },
  unmount() { this._cleanup?.(); },
};
