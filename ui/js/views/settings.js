// Settings (Qt Options dialog parity: Main, Wallet, Network, Window, Display)
// plus Sound and Advanced. Node options apply when the node next starts.
import { $, esc, tip, ask, validWalletName } from '../util.js';
import { ring } from '../celebrate.js';
import { isMock } from '../backend.js';

const TABS = [['main', 'Main'], ['wallet', 'Wallet'], ['network', 'Network'], ['window', 'Window'], ['display', 'Display & sound'], ['advanced', 'Advanced']];

export default {
  mount(root, { store, invoke, toast, saveSettings, applyPrefs }) {
    let tab = 'main';
    root.innerHTML = `
      <div class="page-head sticky-head"><div><h1>Settings</h1><div class="sub">app, wallet and network preferences</div></div><div class="ph-actions"><span class="dirty-note" id="st-dirty" hidden>Unsaved changes</span>
        <button class="btn ghost" id="st-reset">Reset options</button><button class="btn primary" id="st-save">Save</button></div></div>
      <div class="banner" id="st-banner"><div class="msg" id="st-msg"></div></div>
      <div class="tabs" role="tablist">${TABS.map(([id, l]) => `<button role="tab" data-tab="${id}" aria-selected="${id === tab}">${l}</button>`).join('')}</div>
      <form id="st-form" class="card pad" novalidate></form>`;
    const el = (id) => $('#' + id, root);
    let draft = structuredClone(store.get().settings);
    let base = structuredClone(draft); // what's saved: the draft is compared against this
    // Only the fields edited here are written back, on top of the latest settings, so
    // changes made elsewhere meanwhile (sidebar, wallet switch, requests) survive.
    const changes = () => {
      const out = {};
      for (const k of Object.keys(draft)) {
        const d = draft[k], b = base[k];
        if (d && typeof d === 'object' && !Array.isArray(d)) {
          for (const sk of Object.keys(d)) if (JSON.stringify(d[sk]) !== JSON.stringify(b?.[sk])) (out[k] ||= {})[sk] = d[sk];
        } else if (JSON.stringify(d) !== JSON.stringify(b)) out[k] = d;
      }
      return out;
    };
    const merged = (cur, ch) => { const n = structuredClone(cur); for (const [k, v] of Object.entries(ch)) n[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...n[k], ...v } : v; return n; };
    this.isDirty = () => { if (!el('st-form')) return false; collect(); return Object.keys(changes()).length > 0; };
    const chk = (id, label, on, help = '') => `<label class="check"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}> ${label}${help ? tip(help) : ''}</label>`;
    const fld = (id, label, val, help = '', attrs = '') => `<div class="field"><label for="${id}">${label}${help ? tip(help) : ''}</label><input id="${id}" type="text" value="${esc(val ?? '')}" ${attrs}></div>`;

    function draw() {
      const s = draft, n = s.node, w = s.window, d = s.display, wo = s.walletOpts;
      const f = el('st-form');
      if (tab === 'main') f.innerHTML = `<div class="settings-grid">
        ${chk('o-login', 'Start GlobalBoost on system login', w.startOnLogin, 'Opens the app (minimized to the tray) when you sign in to Windows.')}
        ${chk('o-autonode', 'Start the node when the app opens', s.autoStartNode)}
        ${chk('o-automine', 'Mine BSTY automatically when the app opens', !!s.autoMine)}
        ${chk('o-stopexit', 'Shut down the node when the app quits (if this app started it)', s.stopNodeOnExit)}
        <span></span>
        <div class="field"><label for="o-prune">Prune block storage to (GB, 0 = keep everything)${tip('Saves disk space by deleting old blocks. Minimum 0.55 GB. You cannot rescan or serve old blocks while pruned.')}</label><input id="o-prune" class="mono" type="number" min="0" step="0.5" value="${n.pruneMb ? (n.pruneMb / 1000).toFixed(2) : 0}"></div>
        <div class="field"><label for="o-dbcache">Database cache (MiB)${tip('More cache makes the first sync faster but uses more RAM. Default 450.')}</label><input id="o-dbcache" class="mono" type="number" min="4" max="16384" value="${n.dbcacheMb}"></div>
        <div class="field"><label for="o-par">Script verification threads${tip('0 = automatic. A negative number leaves that many cores free.')}</label><input id="o-par" class="mono" type="number" min="-16" max="16" value="${n.par}"></div>
        </div>`;
      if (tab === 'wallet') f.innerHTML = `<div class="settings-grid">
        ${chk('o-cc', 'Enable coin control features', wo.coinControl, 'Shows input selection and custom change address on the Send page.')}
        ${chk('o-zeroconf', 'Spend unconfirmed change', n.spendZeroConfChange, 'Lets you spend change from your own transactions before it confirms.')}
        ${chk('o-psbt', 'Enable PSBT controls', wo.psbtControls, 'Adds “Create unsigned (PSBT)” to Send, for offline signing and multisig.')}
        ${chk('o-rbf', 'Allow fee bumping by default (Replace-By-Fee)', n.walletRbf)}
        <div class="field"><label for="o-target">Default fee speed (Send)</label><select id="o-target">${[[2, '~20 min (fast)'], [6, '~1 hour (normal)'], [12, '~2 hours'], [24, '~4 hours'], [144, '~1 day (cheap)'], [1008, '~1 week (cheapest)']].map(([b, l]) => `<option value="${b}" ${wo.confTarget === b ? 'selected' : ''}>${l} · ${b} blocks</option>`).join('')}</select></div>
        <div class="field"><label for="o-unlock">Keep the wallet unlocked after a send for (seconds)</label><input id="o-unlock" class="mono" type="number" min="10" max="600" value="${wo.unlockSeconds}"></div>
        ${chk('o-autocreate', 'Create a wallet automatically if none exists', wo.autoCreate !== false, 'When the node starts and there is no wallet at all, one is created and opened for you.')}
        ${fld('o-defname', 'Name for new wallets', wo.defaultName ?? 'BSTY_Wallet', 'Used for the automatic wallet and suggested in Create wallet. Rename existing wallets on the Wallets page.', 'maxlength="64"')}
        ${fld('o-signer', 'External signer script (HWI)', n.signer, 'Full path to hwi.exe to use a hardware wallet. Restart the node after changing.', 'class="mono" placeholder="C:\\\\tools\\\\hwi.exe"')}
        </div>`;
      if (tab === 'network') f.innerHTML = `<div class="settings-grid">
        ${chk('o-upnp', 'Map port using UPnP', n.upnp, 'Asks your router to open the port so other nodes can connect to you.')}
        ${chk('o-natpmp', 'Map port using NAT-PMP', n.natpmp)}
        ${chk('o-listen', 'Allow incoming connections', n.listen)}
        <span></span>
        ${fld('o-proxy', 'Connect through SOCKS5 proxy (host:port)', n.proxy, 'e.g. 127.0.0.1:9050 for Tor.', 'class="mono" placeholder="127.0.0.1:9050"')}
        ${fld('o-onion', 'Separate proxy for Tor onion services', n.onion, '', 'class="mono" placeholder="127.0.0.1:9050"')}
        <div class="field"><label for="o-maxconn">Maximum connections</label><input id="o-maxconn" class="mono" type="number" min="1" max="1000" value="${n.maxConnections}"></div>
        </div>`;
      if (tab === 'window') f.innerHTML = `<div class="settings-grid">
        ${chk('o-tray', 'Show only a tray icon after minimizing the window', w.minimizeToTray)}
        ${chk('o-closemin', 'Minimize instead of exit when the window is closed', w.minimizeOnClose, 'Keeps the miner and node running in the background. Quit from the tray icon.')}
        ${chk('o-startmin', 'Start minimized', w.startMinimized)}
        </div>`;
      if (tab === 'display') f.innerHTML = `<div class="settings-grid">
        <div class="field"><label for="o-scale">Text size</label><select id="o-scale">${[[1, 'Normal (100%)'], [1.12, 'Large (112%)'], [1.25, 'Larger (125%)'], [1.4, 'Largest (140%)']].map(([v, l]) => `<option value="${v}" ${Math.abs(d.textScale - v) < 0.01 ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="field"><label for="o-unit">Unit to show amounts in</label><select id="o-unit">${[['BSTY', 'BSTY'], ['mBSTY', 'mBSTY (1/1,000)'], ['uBSTY', 'µBSTY (1/1,000,000)'], ['sat', 'sat (1/100,000,000)']].map(([v, l]) => `<option value="${v}" ${d.unit === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        ${chk('o-mask', 'Hide balances (Ctrl+H)', d.hideBalances)}
        ${chk('o-anim', 'Animations', d.animations)}
        ${chk('o-ticker', 'Price ticker in the title bar (FreiExchange + Biconomy, once a minute)', d.showTicker !== false)}
        ${chk('o-rail', 'Compact icon-only sidebar (Ctrl+B)', !!d.sidebarCollapsed)}
        ${chk('o-spark', 'Neon spark travelling around the window edge', d.borderSpark !== false)}
        ${chk('o-intro', 'Rocket intro when the app starts', d.intro !== false)}
        <div class="field full"><label for="o-txurls">Third-party transaction URLs (one per line, %s = transaction ID)${tip('Shown as Explorer links in transaction details.')}</label><textarea id="o-txurls" class="mono" rows="4">${esc(d.txUrls)}</textarea></div>
        ${chk('o-snd', 'Ring a chime when a mining reward arrives', d.soundOnReward)}
        ${chk('o-sndshare', 'Soft tick for each accepted share', d.soundOnShare)}
        <div class="field"><label for="o-vol">Volume</label><input id="o-vol" type="range" min="0" max="1" step="0.05" value="${d.volume}"></div>
        <div class="field" style="justify-content:flex-end"><button type="button" class="btn" id="o-test" style="align-self:flex-start">▶ Test chime</button></div>
        </div>`;
      if (tab === 'advanced') f.innerHTML = `<div class="settings-grid">
        <div class="field"><label for="o-chain">Network</label><select id="o-chain">${[['main', 'Mainnet'], ['test', 'Testnet'], ['signet', 'Signet'], ['regtest', 'Regtest']].map(([v, l]) => `<option value="${v}" ${s.chain === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        ${fld('o-datadir', 'Data directory', s.datadir, 'Where blocks and wallets are stored. Empty = %APPDATA%\\\\GlobalBoost.', 'class="mono" placeholder="default"')}
        ${fld('o-daemon', 'globalboostd path', s.daemonPath, 'Empty = the bundled node, then an installed GlobalBoost Core.', 'class="mono" placeholder="default"')}
        <span></span>
        ${chk('o-console', 'Enable the RPC console in the Debug window', s.consoleEnabled, 'The console can run any node command, including revealing private keys. Leave off unless you need it.')}
        <div class="field full"><div class="hint">Settings file: <span class="mono">${esc(store.get().info.settingsPath || '')}</span>. Network, data directory and node options take effect when the node restarts.</div></div>
        </div>`;
      $('#o-test', f)?.addEventListener('click', () => ring({ volume: +$('#o-vol', f).value }));
    }
    function collect() {
      const f = el('st-form'); const v = (id) => $('#' + id, f); const s = draft;
      const has = (id) => !!v(id);
      // Numbers are kept as typed (empty → default) and checked in validate().
      const num = (id, def) => { const t = v(id).value.trim(); return t === '' ? def : Number(t); };
      if (has('o-login')) { s.window.startOnLogin = v('o-login').checked; s.autoStartNode = v('o-autonode').checked; s.autoMine = v('o-automine').checked; s.stopNodeOnExit = v('o-stopexit').checked; s.node.pruneMb = Math.round(num('o-prune', 0) * 1000); s.node.dbcacheMb = num('o-dbcache', NaN); s.node.par = num('o-par', 0); }
      if (has('o-cc')) { s.walletOpts.coinControl = v('o-cc').checked; s.node.spendZeroConfChange = v('o-zeroconf').checked; s.walletOpts.psbtControls = v('o-psbt').checked; s.node.walletRbf = v('o-rbf').checked; s.walletOpts.confTarget = +v('o-target').value; s.walletOpts.unlockSeconds = num('o-unlock', 60); s.walletOpts.autoCreate = v('o-autocreate').checked; s.walletOpts.defaultName = v('o-defname').value.trim(); s.node.signer = v('o-signer').value.trim(); }
      if (has('o-upnp')) { s.node.upnp = v('o-upnp').checked; s.node.natpmp = v('o-natpmp').checked; s.node.listen = v('o-listen').checked; s.node.proxy = v('o-proxy').value.trim(); s.node.onion = v('o-onion').value.trim(); s.node.maxConnections = num('o-maxconn', 125); }
      if (has('o-tray')) { s.window.minimizeToTray = v('o-tray').checked; s.window.minimizeOnClose = v('o-closemin').checked; s.window.startMinimized = v('o-startmin').checked; }
      if (has('o-scale')) { s.display.textScale = +v('o-scale').value; s.display.unit = v('o-unit').value; s.display.hideBalances = v('o-mask').checked; s.display.animations = v('o-anim').checked; s.display.txUrls = v('o-txurls').value; s.display.soundOnReward = v('o-snd').checked; s.display.soundOnShare = v('o-sndshare').checked; s.display.volume = +v('o-vol').value; s.display.showTicker = v('o-ticker').checked; s.display.sidebarCollapsed = v('o-rail').checked; s.display.borderSpark = v('o-spark').checked; s.display.intro = v('o-intro').checked; }
      if (has('o-chain')) { s.chain = v('o-chain').value; s.datadir = v('o-datadir').value.trim(); s.daemonPath = v('o-daemon').value.trim(); s.consoleEnabled = v('o-console').checked; }
    }
    function validate() {
      const n = draft.node; const errs = [];
      const intIn = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
      if (!Number.isFinite(n.pruneMb) || n.pruneMb < 0 || (n.pruneMb && n.pruneMb < 550)) errs.push('Pruning must be 0 or at least 0.55 GB.');
      if (!intIn(n.dbcacheMb, 4, 16384)) errs.push('Database cache must be a whole number from 4 to 16384 MiB.');
      if (!intIn(n.par, -16, 16)) errs.push('Script verification threads must be a whole number from -16 to 16.');
      if (!intIn(draft.walletOpts.unlockSeconds, 10, 600)) errs.push('Unlock duration must be 10–600 seconds.');
      if (!intIn(n.maxConnections, 1, 1000)) errs.push('Maximum connections must be a whole number from 1 to 1000.');
      const hp = /^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]+):(\d{1,5})$/;
      const hpOk = (x) => { const m = x.match(hp); return !!m && +m[2] >= 1 && +m[2] <= 65535; };
      if (n.proxy && !hpOk(n.proxy)) errs.push('Proxy must look like host:port (port 1–65535).');
      if (n.onion && !hpOk(n.onion)) errs.push('Tor proxy must look like host:port (port 1–65535).');
      if (n.signer && !/^([A-Za-z]:\\|\/)/.test(n.signer)) errs.push('External signer must be a full path.');
      if (draft.display.txUrls.split(/\r?\n/).some((u) => u.trim() && (!u.trim().startsWith('https://') || !u.includes('%s')))) errs.push('Each transaction URL must start with https:// and contain %s.');
      if (draft.walletOpts.defaultName != null && !validWalletName(draft.walletOpts.defaultName)) errs.push('Wallet name: use 1–64 letters, digits, spaces, _ - or . (no leading or trailing dot/space).');
      return errs;
    }
    root.querySelector('.tabs').addEventListener('click', (e) => {
      const t = e.target.dataset?.tab; if (!t) return;
      collect(); tab = t; root.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t))); draw();
    });
    // tell people when there's something to save (Save stays in view at the top)
    // root is shared by every page: listen only while Settings is shown
    const markDirty = (e) => { const d = el('st-dirty'); if (!d) { root.removeEventListener('input', markDirty); root.removeEventListener('change', markDirty); return; } if (!e.target.closest('.page-head')) d.hidden = false; };
    root.addEventListener('input', markDirty);
    root.addEventListener('change', markDirty);
    el('st-save').addEventListener('click', async () => {
      collect();
      const errs = validate();
      if (errs.length) { el('st-msg').textContent = errs.join(' '); el('st-banner').dataset.kind = 'error'; el('st-banner').classList.add('show'); return; }
      el('st-banner').classList.remove('show');
      const before = store.get().settings;
      const autostartChanged = before.window.startOnLogin !== draft.window.startOnLogin;
      const nodeChanged = JSON.stringify(before.node) !== JSON.stringify(draft.node) || before.chain !== draft.chain || before.datadir !== draft.datadir;
      try {
        await saveSettings(merged(store.get().settings, changes()));
        if (autostartChanged && !isMock) await invoke('set_autostart', { enable: draft.window.startOnLogin });
        draft = structuredClone(store.get().settings); base = structuredClone(draft);
        el('st-dirty').hidden = true;
        toast(nodeChanged ? 'Saved. Restart the node (Node page) to apply node options.' : 'Settings saved', 'ok');
      } catch (e) { toast(String(e), 'error'); }
    });
    el('st-reset').addEventListener('click', async () => {
      const ok = await ask({ title: 'Reset options?', body: 'All settings go back to their defaults, and saved payment requests are cleared. Your wallets and coins are not touched.', ok: 'Reset', danger: true });
      if (!ok) return;
      try {
        const wasLogin = store.get().settings.window?.startOnLogin;
        const fresh = await invoke('settings_reset');
        applyPrefs(fresh); store.set({ settings: fresh });
        if (!isMock && !!wasLogin !== !!fresh.window?.startOnLogin) await invoke('set_autostart', { enable: !!fresh.window?.startOnLogin }).catch(() => {});
        draft = structuredClone(fresh); base = structuredClone(fresh); draw(); toast('Options reset', 'ok');
      } catch (e) { toast(String(e), 'error'); }
    });
    draw();
  },
  unmount() { this.isDirty = null; },
};
