// PSBT operations (Qt: File → Load PSBT from file / clipboard, PSBT dialog):
// load, inspect (analyzepsbt), sign with this wallet, finalize & broadcast, copy, save.
import { $, esc, bsty, copy, short, tip, ask, passphraseIfNeeded, txUrls, openLink } from '../util.js';
import { isMock } from '../backend.js';

export default {
  mount(root, { invoke, toast }) {
    const rpc = (method, params = []) => invoke('rpc', { method, params });
    root.innerHTML = `
      <div class="page-head"><div><h1>PSBT</h1><div class="sub">partially signed transactions · offline signing & multisig</div></div></div>
      <div class="card pad config" style="max-width:980px">
        <div class="section-label">Transaction${tip('A PSBT is a transaction that still needs signatures. Create one on Send (enable PSBT controls in Settings → Wallet), sign it here or on another device, then broadcast.')}</div>
        <div class="field"><label for="ps-in">PSBT (base64)</label><textarea id="ps-in" class="mono" rows="5" spellcheck="false" placeholder="cHNidP8B…"></textarea></div>
        <div class="row" style="flex-wrap:wrap">
          <button class="btn fixed" id="ps-paste">Paste</button><button class="btn fixed" id="ps-file">Load file…</button>
          <span></span>
          <button class="btn fixed" id="ps-inspect">Inspect</button><button class="btn fixed" id="ps-sign">Sign with wallet</button><button class="btn primary fixed" id="ps-send">Finalize & broadcast</button>
        </div>
        <div id="ps-info" class="muted" style="font-size:14px"></div>
        <div class="row"><span></span><button class="btn ghost fixed" id="ps-copy">Copy PSBT</button><button class="btn ghost fixed" id="ps-save">Save as .psbt…</button></div>
      </div>`;
    const el = (id) => $('#' + id, root);
    const val = () => el('ps-in').value.trim();
    const from = sessionStorage.getItem('gb-psbt'); if (from) { el('ps-in').value = from; sessionStorage.removeItem('gb-psbt'); }

    async function inspect() {
      if (!val()) { el('ps-info').textContent = 'Paste or load a PSBT first.'; return null; }
      try {
        const a = await rpc('analyzepsbt', [val()]);
        let d = null; try { d = await rpc('decodepsbt', [val()]); } catch { /* optional */ }
        const outs = (d?.tx?.vout || []).map((o) => `<li><span class="addr">${esc(o.scriptPubKey?.address || '—')}</span> · ${esc(bsty(o.value, { mask: false }))}</li>`).join('');
        el('ps-info').innerHTML = `<dl class="kv" style="margin-top:8px"><dt>Next step</dt><dd>${esc(a.next || '—')}</dd><dt>Inputs</dt><dd>${(a.inputs || []).length} (${(a.inputs || []).filter((i) => i.is_final).length} signed)</dd>${a.fee != null ? `<dt>Fee</dt><dd>${esc(bsty(a.fee, { mask: false }))}</dd>` : ''}</dl>${outs ? `<div style="margin-top:8px">Outputs:<ul style="margin:6px 0 0;padding-left:18px">${outs}</ul></div>` : ''}`;
        return a;
      } catch (e) { el('ps-info').innerHTML = `<span style="color:var(--danger)">${esc(String(e))}</span>`; return null; }
    }
    el('ps-inspect').addEventListener('click', inspect);
    el('ps-paste').addEventListener('click', async () => { try { el('ps-in').value = (await navigator.clipboard.readText()).trim(); inspect(); } catch { toast('Clipboard not available', 'error'); } });
    el('ps-file').addEventListener('click', async () => {
      if (isMock) { toast('File picker is available in the app.'); return; }
      try { const b = await invoke('psbt_open_file'); if (b) { el('ps-in').value = b; inspect(); } } catch (e) { toast(String(e), 'error'); }
    });
    el('ps-sign').addEventListener('click', async () => {
      const pp = await passphraseIfNeeded((m, p) => rpc(m, p), 'sign this transaction');
      if (pp === null) return;
      try {
        const r = await invoke('wallet_with_unlock', { method: 'walletprocesspsbt', params: [val(), true], passphrase: pp || null });
        el('ps-in').value = r.psbt; toast(r.complete ? 'Fully signed. Ready to broadcast.' : 'Signed what this wallet can; more signatures needed.', 'ok'); inspect();
      } catch (e) { toast(String(e), 'error'); }
    });
    el('ps-send').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget; if (btn.disabled) return;
      btn.disabled = true;
      try {
        const f = await rpc('finalizepsbt', [val()]);
        if (!f.complete || !f.hex) { toast('Not fully signed yet.', 'error'); return; }
        // Show what is about to be broadcast: this can't be undone.
        let d = null; try { d = await rpc('decoderawtransaction', [f.hex]); } catch { /* optional */ }
        const outs = (d?.vout || []).map((o) => `<li><span class="addr">${esc(o.scriptPubKey?.address || '—')}</span> · ${esc(bsty(o.value, { mask: false, as: 'BSTY' }))}</li>`).join('');
        const ok = await ask({ title: 'Broadcast this transaction?', body: `Once broadcast, the payment can't be reversed.${outs ? `<div style="margin-top:8px">Outputs:<ul style="margin:6px 0 0;padding-left:18px">${outs}</ul></div>` : ''}`, ok: 'Broadcast', danger: true });
        if (!ok) return;
        const txid = await rpc('sendrawtransaction', [f.hex]);
        el('ps-info').innerHTML = `<span style="color:var(--positive)">Broadcast. Transaction ${esc(short(txid, 12))}</span> ${txUrls(txid).map((u, i) => `<button class="btn ghost small" data-open="${esc(u)}">Explorer ${i + 1} ↗</button>`).join('')}`;
        el('ps-info').querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openLink(b.dataset.open)));
      } catch (e) { toast(String(e), 'error'); } finally { btn.disabled = false; }
    });
    el('ps-copy').addEventListener('click', () => val() && copy(val()));
    el('ps-save').addEventListener('click', async () => {
      if (isMock) { toast('Saving files is available in the app.'); return; }
      try { const p = await invoke('psbt_save_file', { psbt: val() }); if (p) toast(`Saved ${p}`, 'ok'); } catch (e) { toast(String(e), 'error'); }
    });
  },
  unmount() {},
};
