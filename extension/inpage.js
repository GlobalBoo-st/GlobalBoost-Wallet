// Runs in the web page. Gives websites `window.globalboost`, a small provider in the style of
// browser wallets like MetaMask and UniSat. Every request goes to the extension, which asks
// the user before connecting a site or sending BSTY.
(() => {
  if (window.globalboost) return;
  const CH = 'globalboost-wallet';
  let seq = 0;
  const waiting = new Map();
  const listeners = new Map();

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.channel !== CH || e.data.dir !== 'to-page') return;
    const d = e.data;
    if (d.event) {
      for (const fn of listeners.get(d.event) || []) { try { fn(d.payload); } catch (err) { console.error(err); } }
      return;
    }
    const w = waiting.get(d.id);
    if (!w) return;
    waiting.delete(d.id);
    if (d.error) {
      const err = new Error(d.error.message);
      err.code = d.error.code;
      w.reject(err);
    } else w.resolve(d.result);
  });

  const request = (method, params = []) => new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    window.postMessage({ channel: CH, dir: 'to-extension', id, method, params }, window.location.origin);
  });

  const provider = Object.freeze({
    isGlobalBoost: true,
    /** Ask to connect. Resolves to [address]. */
    requestAccounts: () => request('requestAccounts'),
    /** Connected addresses, without asking ([] if not connected). */
    getAccounts: () => request('getAccounts'),
    /** "mainnet" */
    getNetwork: () => request('getNetwork'),
    /** { confirmed, unconfirmed, total } in sats (1 BSTY = 100,000,000 sats). */
    getBalance: () => request('getBalance'),
    /** Ask the user to send `sats` to `to`. options.feeRate in sat/vB (optional). Resolves to the txid. */
    sendBSTY: (to, sats, options = {}) => request('sendBSTY', [to, sats, options]),
    /** The same request in the generic style: { method, params }. */
    request: ({ method, params } = {}) => request(method, Array.isArray(params) ? params : params === undefined ? [] : [params]),
    on(event, fn) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(fn); return provider; },
    removeListener(event, fn) { listeners.get(event)?.delete(fn); return provider; },
  });

  Object.defineProperty(window, 'globalboost', { value: provider, writable: false, configurable: false });
  window.dispatchEvent(new Event('globalboost#initialized'));
})();
