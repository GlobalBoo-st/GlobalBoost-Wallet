// Sign / Verify message (Qt: File → Sign message / Verify message).
import { $, esc, copy, tip, passphraseIfNeeded } from '../util.js';

export default {
  mount(root, { invoke }) {
    const rpc = (method, params = []) => invoke('rpc', { method, params });
    root.innerHTML = `
      <div class="page-head"><div><h1>Sign / Verify message</h1><div class="sub">prove you own an address, or check someone else's proof</div></div></div>
      <div class="grid g2" style="align-items:start">
        <div class="card pad config">
          <div class="section-label">Sign a message${tip('Signing proves you control an address without moving coins. Only legacy (Y…/X…) addresses can sign messages. Never sign a message you do not understand.')}</div>
          <div class="field"><label for="sg-addr">Your address (legacy Y…)</label><input id="sg-addr" class="mono" type="text" spellcheck="false"></div>
          <div class="field"><label for="sg-msg">Message</label><textarea id="sg-msg" rows="5"></textarea></div>
          <div class="row"><span></span><button class="btn primary fixed" id="sg-go">Sign message</button></div>
          <div class="field"><label for="sg-out">Signature</label><textarea id="sg-out" class="mono" rows="3" readonly></textarea></div>
          <div class="row"><span class="muted" id="sg-status" style="align-self:center"></span><button class="btn fixed" id="sg-copy">Copy signature</button></div>
        </div>
        <div class="card pad config">
          <div class="section-label">Verify a message${tip('Paste the address, the exact message (every space counts) and the signature you received.')}</div>
          <div class="field"><label for="vf-addr">Address</label><input id="vf-addr" class="mono" type="text" spellcheck="false"></div>
          <div class="field"><label for="vf-msg">Message</label><textarea id="vf-msg" rows="5"></textarea></div>
          <div class="field"><label for="vf-sig">Signature</label><textarea id="vf-sig" class="mono" rows="3"></textarea></div>
          <div class="row"><span id="vf-status" style="align-self:center"></span><button class="btn primary fixed" id="vf-go">Verify message</button></div>
        </div>
      </div>`;
    const el = (id) => $('#' + id, root);
    el('sg-go').addEventListener('click', async () => {
      el('sg-status').textContent = '';
      const pp = await passphraseIfNeeded((m, p) => rpc(m, p), 'sign this message');
      if (pp === null) return;
      try {
        const sig = await invoke('wallet_with_unlock', { method: 'signmessage', params: [el('sg-addr').value.trim(), el('sg-msg').value], passphrase: pp || null });
        el('sg-out').value = sig; el('sg-status').innerHTML = '<span style="color:var(--positive)">✓ Message signed</span>';
      } catch (e) { el('sg-status').innerHTML = `<span style="color:var(--danger)">${esc(String(e))}</span>`; }
    });
    // A result belongs to the inputs it was made from: clear it when they change.
    for (const id of ['sg-addr', 'sg-msg']) el(id).addEventListener('input', () => { el('sg-out').value = ''; el('sg-status').textContent = ''; });
    for (const id of ['vf-addr', 'vf-msg', 'vf-sig']) el(id).addEventListener('input', () => { el('vf-status').textContent = ''; });
    el('sg-copy').addEventListener('click', () => el('sg-out').value && copy(el('sg-out').value));
    el('vf-go').addEventListener('click', async () => {
      try {
        const ok = await rpc('verifymessage', [el('vf-addr').value.trim(), el('vf-sig').value.trim(), el('vf-msg').value]);
        el('vf-status').innerHTML = ok ? '<span style="color:var(--positive);font-weight:600">✓ Valid. The message was signed by this address.</span>' : '<span style="color:var(--danger);font-weight:600">✕ Not valid for this address and message.</span>';
      } catch (e) { el('vf-status').innerHTML = `<span style="color:var(--danger)">${esc(String(e))}</span>`; }
    });
  },
  unmount() {},
};
