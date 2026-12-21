// One unlock dialog for the whole app: the status-bar lock, the Wallets page and the
// quick setup. Either unlocks the wallet for a while (walletpassphrase), or, with
// `once`, runs one action with the passphrase and locks again straight away.
import { $, esc, toast, modal } from './util.js';
import { waitArt, startWait } from './gwait.js';

const DURATIONS = [
  [60, '1 minute'],
  [300, '5 minutes'],
  [900, '15 minutes'],
  [3600, '1 hour'],
  [14400, '4 hours'],
];

/** "Wrong passphrase" from the node, in any of its forms. */
export const isWrongPass = (e) => /-14\b|passphrase entered was incorrect|incorrect passphrase/i.test(String(e));
/** The node wants the wallet unlocked first (locked, or its key pool ran out). */
export const needsUnlock = (e) => /-1[23]\b|walletpassphrase first|Keypool ran out|wallet is locked/i.test(String(e));

/** Re-read the active wallet's lock state into the store (status bar, pages). */
export async function refreshLock({ store, invoke }) {
  try { store.set({ walletInfo: await invoke('rpc', { method: 'getwalletinfo' }) }); } catch { /* the next poll will */ }
}

/**
 * Ask for the passphrase.
 * opts: { wallet, title, why, once(passphrase) → result, seconds }
 * Resolves: with `once`, its result; otherwise the unlock time in seconds; null if cancelled.
 */
export function unlockDialog(ctx, opts = {}) {
  const { invoke } = ctx;
  const name = opts.wallet ?? ctx.store.get().settings?.wallet ?? '';
  const label = name ? `“${esc(name)}”` : 'your wallet';
  const defSecs = opts.seconds || 300;
  return modal(`<h2>${esc(opts.title || 'Unlock wallet')}</h2>
    <p>${opts.why || `${label} is encrypted. Enter its passphrase to unlock it.`}</p>
    <div class="field"><label for="ul-pass">Passphrase</label>
      <div class="ul-row"><input type="password" id="ul-pass" autocomplete="current-password" spellcheck="false" autofocus>
      <button class="btn ghost small" type="button" id="ul-show" aria-pressed="false">Show</button></div>
      <div class="err" id="ul-err" role="alert"></div>
      <div class="muted small" id="ul-caps" hidden>Caps Lock is on.</div>
    </div>
    ${opts.once ? '<p class="muted small">The wallet is locked again as soon as this is done. The passphrase is not stored.</p>'
      : `<div class="field"><label for="ul-time">Keep unlocked for</label><select id="ul-time">${DURATIONS.map(([s, t]) => `<option value="${s}"${s === defSecs ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <div class="muted small">It locks itself after that, or when you click the lock in the status bar. The passphrase is not stored.</div></div>`}
    ${opts.extra || ''}
    <div id="ul-wait" hidden>${waitArt(opts.once ? 'Unlocking and creating the address… please wait' : 'Unlocking… an older wallet can take a moment', { small: true })}</div>
    <div class="actions"><button class="btn" data-x="0">Cancel</button><button class="btn primary" data-x="1" id="ul-go">Unlock</button></div>`,
  { onMount: (box, close) => {
    const pass = $('#ul-pass', box), err = $('#ul-err', box), go = $('#ul-go', box);
    opts.onMount?.(box, close);
    $('#ul-show', box).addEventListener('click', (e) => {
      const show = pass.type === 'password';
      pass.type = show ? 'text' : 'password';
      e.target.textContent = show ? 'Hide' : 'Show';
      e.target.setAttribute('aria-pressed', String(show));
      pass.focus();
    });
    const caps = (e) => { $('#ul-caps', box).hidden = !e.getModifierState?.('CapsLock'); };
    pass.addEventListener('keyup', caps); pass.addEventListener('keydown', caps);
    let busy = false;
    const submit = async () => {
      if (busy) return;
      const p = pass.value;
      if (!p) { err.textContent = 'Enter the passphrase.'; pass.focus(); return; }
      busy = true; go.disabled = true; go.textContent = 'Unlocking…'; err.textContent = '';
      $('#ul-wait', box).hidden = false; startWait(box);
      try {
        if (opts.once) {
          close(await opts.once(p));
        } else {
          const secs = +$('#ul-time', box).value;
          await invoke('rpc', { method: 'walletpassphrase', params: [p, secs], wallet: name || undefined });
          await refreshLock(ctx);
          toast(`Wallet unlocked for ${DURATIONS.find(([s]) => s === secs)?.[1] || `${secs} s`}`, 'ok');
          close(secs);
        }
      } catch (e) {
        err.textContent = isWrongPass(e) ? 'That passphrase isn\u2019t right. Check Caps Lock and try again.' : String(e);
        pass.select(); pass.focus();
      } finally { busy = false; go.disabled = false; go.textContent = 'Unlock'; const w = $('#ul-wait', box); if (w) w.hidden = true; }
    };
    box.addEventListener('click', (e) => { const x = e.target.closest('[data-x]')?.dataset.x; if (x === '0') close(null); else if (x === '1') submit(); });
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === pass) { e.preventDefault(); submit(); } });
  } });
}

/** Lock the active wallet now. */
export async function lockNow(ctx) {
  try {
    await ctx.invoke('rpc', { method: 'walletlock' });
    await refreshLock(ctx);
    toast('Wallet locked', 'ok');
    return true;
  } catch (e) { toast(String(e), 'error'); return false; }
}

/** Seconds left on an unlock, or 0. */
export const unlockedFor = (wi) => (wi && wi.unlocked_until > 0 ? Math.max(0, Math.round(wi.unlocked_until - Date.now() / 1000)) : 0);
