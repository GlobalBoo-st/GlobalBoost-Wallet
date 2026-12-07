// Node: status/telemetry, start/stop, wallet selection, settings.
import { $, esc, int, uptime } from '../util.js';

export default {
  mount(root, { store, invoke, toast }) {
    const s0 = store.get().settings;
    root.innerHTML = `
      <div class="page-head"><div><h1>Node</h1><div class="sub" id="nd-sub">globalboostd</div></div><span class="pill" id="nd-pill">OFFLINE</span><div class="grow"></div>
        <button class="btn danger" id="nd-stop">Stop node</button><button class="btn primary" id="nd-start">Start node</button></div>
      <div class="banner" id="nd-banner"><div class="msg" id="nd-msg"></div></div>
      <div class="card pad" style="margin-bottom:12px">
        <div class="section-label">Sync<span class="grow"></span><span class="hint mono" id="nd-sync-t">—</span></div>
        <div class="progress"><div id="nd-bar"></div></div>
      </div>
      <div class="grid g4" style="margin-bottom:12px">
        <div class="card tile" data-accent="brand"><div class="cap">Blocks</div><div class="val" id="nd-blocks">—</div><div class="foot" id="nd-headers">—</div></div>
        <div class="card tile"><div class="cap">Peers</div><div class="val" id="nd-peers">—</div><div class="foot" id="nd-inout">—</div></div>
        <div class="card tile"><div class="cap">Version</div><div class="val" id="nd-ver" style="font-size:15px">—</div><div class="foot" id="nd-chain">—</div></div>
        <div class="card tile"><div class="cap">Disk</div><div class="val" id="nd-disk">—</div><div class="foot" id="nd-up">—</div></div>
      </div>
      <div class="grid g2" style="align-items:start">
        <div class="card pad config">
          <div class="section-label">Wallet</div>
          <div class="row"><div class="field"><label for="nd-wallet">Active wallet</label><select id="nd-wallet"><option value="">(node default)</option></select></div>
            <div class="field fixed" style="justify-content:flex-end"><button class="btn" id="nd-load">Load</button></div></div>
          <div class="row"><div class="field"><label for="nd-new">Create wallet</label><input id="nd-new" type="text" placeholder="name" maxlength="64"></div>
            <div class="field fixed" style="justify-content:flex-end"><button class="btn" id="nd-create">Create</button></div></div>
          <div class="hint muted" style="font-size:11px">New wallets use descriptors. Encrypt and back up your wallet in GlobalBoost Core (Settings → Encrypt Wallet, File → Backup Wallet), or with the <span class="mono">encryptwallet</span> and <span class="mono">backupwallet</span> RPC commands.</div>
        </div>
        <form class="card pad config" id="nd-form">
          <div class="section-label">Settings</div>
          <div class="row">
            <div class="field" style="flex:0 0 160px"><label for="nd-net">Network</label><select id="nd-net"><option value="main">Mainnet</option><option value="test">Testnet</option><option value="signet">Signet</option><option value="regtest">Regtest</option></select></div>
            <div class="field"><label for="nd-dir">Data directory</label><input id="nd-dir" class="mono" type="text" placeholder="default: %APPDATA%\\GlobalBoost"></div>
          </div>
          <div class="field"><label for="nd-daemon">globalboostd path</label><input id="nd-daemon" class="mono" type="text" placeholder="default: bundled, then installed GlobalBoost Core"><div class="hint" id="nd-found"></div></div>
          <label class="check"><input type="checkbox" id="nd-auto"> Start the node when the app opens</label>
          <label class="check"><input type="checkbox" id="nd-stopexit"> Shut down a node this app started when it quits</label>
          <div class="row"><span class="hint muted" style="align-self:center">Network and data directory changes apply after the node restarts.</span><button class="btn primary fixed" type="submit">Save</button></div>
        </form>
      </div>`;
    const el = (id) => $('#' + id, root);
    el('nd-net').value = s0.chain; el('nd-dir').value = s0.datadir; el('nd-daemon').value = s0.daemonPath;
    el('nd-auto').checked = s0.autoStartNode; el('nd-stopexit').checked = s0.stopNodeOnExit;
    const banner = (t, k) => { el('nd-msg').textContent = t; el('nd-banner').dataset.kind = k; el('nd-banner').classList.toggle('show', !!t); };

    const render = (s) => {
      const n = s.node; const on = !!n?.online; const bc = n?.blockchain || {}; const net = n?.network || {};
      el('nd-pill').textContent = on ? (bc.initialblockdownload ? 'SYNCING' : 'ONLINE') : n?.managed ? 'STARTING' : 'OFFLINE';
      el('nd-pill').dataset.state = on ? (bc.initialblockdownload ? 'dispatch' : 'mining') : n?.managed ? 'starting' : 'error';
      el('nd-start').disabled = on || !!n?.managed; el('nd-stop').disabled = !on;
      el('nd-sub').textContent = `${n?.managed ? 'started by this app' : on ? 'external node' : 'globalboostd'} · ${n?.datadir || ''}`;
      const pct = on ? Math.min(100, (bc.verificationprogress || 0) * 100) : 0;
      el('nd-bar').style.width = `${pct}%`;
      el('nd-sync-t').textContent = on ? `${(Math.floor(pct * 100) / 100).toFixed(2)}% · ${int(bc.blocks)} / ${int(bc.headers)}` : '—';
      el('nd-blocks').textContent = on ? int(bc.blocks) : '—'; el('nd-headers').textContent = on ? `headers ${int(bc.headers)}` : '—';
      el('nd-peers').textContent = on ? net.connections ?? '—' : '—'; el('nd-inout').textContent = on ? `in ${net.connections_in ?? 0} · out ${net.connections_out ?? 0}` : '—';
      el('nd-ver').textContent = net.subversion || '—'; el('nd-chain').textContent = on ? `chain ${bc.chain}` : '—';
      el('nd-disk').textContent = bc.size_on_disk ? `${(bc.size_on_disk / 1e9).toFixed(2)} GB` : '—';
      el('nd-found').textContent = n?.daemonPath ? `Found: ${n.daemonPath}` : 'globalboostd not found. Install GlobalBoost Core 25.x or set the path.';
      if (!on && n?.error && !n.managed) banner(`Node not reachable (${n.error.replace(/^offline: /, '')}).`, 'warning'); else banner('', '');
    };
    const unsub = store.sub(render); render(store.get());

    let up = null;
    const loadWallets = async () => {
      try {
        const [loaded, dir] = await Promise.all([invoke('rpc', { method: 'listwallets' }), invoke('rpc', { method: 'listwalletdir' })]);
        const names = [...new Set([...loaded, ...dir.wallets.map((w) => w.name)])];
        el('nd-wallet').innerHTML = '<option value="">(node default)</option>' + names.map((n) => `<option value="${esc(n)}">${esc(n)}${loaded.includes(n) ? '' : ' (not loaded)'}</option>`).join('');
        el('nd-wallet').value = store.get().settings.wallet || '';
        up = await invoke('rpc', { method: 'uptime' }).catch(() => null);
        el('nd-up').textContent = up != null ? `node up ${uptime(up)}` : '—';
      } catch { /* offline */ }
    };
    loadWallets();
    const saveSettings = async (patch) => {
      const next = { ...store.get().settings, ...patch };
      await invoke('settings_set', { settings: next });
      store.set({ settings: await invoke('settings_get') });
    };
    el('nd-load').addEventListener('click', async () => {
      const w = el('nd-wallet').value;
      try { if (w) await invoke('rpc', { method: 'loadwallet', params: [w] }).catch((e) => { if (!/already loaded/i.test(String(e))) throw e; }); await saveSettings({ wallet: w }); toast(w ? `Wallet “${w}” active` : 'Using the node default wallet', 'ok'); loadWallets(); }
      catch (e) { toast(String(e), 'error'); }
    });
    el('nd-create').addEventListener('click', async () => {
      const w = el('nd-new').value.trim();
      if (!/^[A-Za-z0-9 _.-]{1,64}$/.test(w)) { toast('Use letters, digits, space, _ . - (max 64).', 'error'); return; }
      try { await invoke('rpc', { method: 'createwallet', params: [w] }); await saveSettings({ wallet: w }); el('nd-new').value = ''; toast(`Wallet “${w}” created`, 'ok'); loadWallets(); }
      catch (e) { toast(String(e), 'error'); }
    });
    el('nd-start').addEventListener('click', async () => { el('nd-start').disabled = true; try { toast(await invoke('node_start'), 'ok'); } catch (e) { banner(String(e), 'error'); } });
    el('nd-stop').addEventListener('click', async () => {
      el('nd-stop').disabled = true;
      try { await invoke('node_stop'); toast('Node shutting down', 'ok'); } catch (e) { banner(String(e), 'error'); }
    });
    el('nd-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await saveSettings({ chain: el('nd-net').value, datadir: el('nd-dir').value.trim(), daemonPath: el('nd-daemon').value.trim(), autoStartNode: el('nd-auto').checked, stopNodeOnExit: el('nd-stopexit').checked });
        toast('Settings saved', 'ok');
      } catch (err) { banner(String(err), 'error'); }
    });
    this._cleanup = () => unsub();
  },
  unmount() { this._cleanup?.(); },
};
