// Runs in the web page. Gives websites `window.globalboost`, a small provider in the style of
// browser wallets like MetaMask and UniSat. Every request goes to the extension, which asks
// the user before connecting a site, signing anything or sending BSTY.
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
    // The method names and shapes follow UniSat's window.unisat, so sites built for it need
    // few changes. Amounts are in sats (1 BSTY = 100,000,000 sats).
    /** Ask to connect. Resolves to [address]. */
    requestAccounts: () => request('requestAccounts'),
    /** Connected addresses, without asking ([] if not connected). */
    getAccounts: () => request('getAccounts'),
    /** "livenet" */
    getNetwork: () => request('getNetwork'),
    switchNetwork: (network) => request('switchNetwork', [network]),
    /** { enum: "GLOBALBOOST_MAINNET", name: "GlobalBoost", network: "livenet" } */
    getChain: () => request('getChain'),
    switchChain: (chain) => request('switchChain', [chain]),
    /** The account's public key (33 bytes, hex). */
    getPublicKey: () => request('getPublicKey'),
    /** { confirmed, unconfirmed, total } in sats. */
    getBalance: () => request('getBalance'),
    /** { total, list: [{ inscriptionId, inscriptionNumber, address, outputValue, content, preview, contentType, contentLength, timestamp, location, offset }] } */
    getInscriptions: (cursor = 0, size = 20) => request('getInscriptions', [cursor, size]),
    /** Ask the user to send `sats` to `to`. options.feeRate in sat/vB (optional). Resolves to the txid. */
    sendBSTY: (to, sats, options = {}) => request('sendBSTY', [to, sats, options]),
    sendBitcoin: (to, sats, options = {}) => request('sendBitcoin', [to, sats, options]),
    /** Ask the user to send an inscription. Resolves to { txid }. */
    sendInscription: (to, inscriptionId, options = {}) => request('sendInscription', [to, inscriptionId, options]),
    /** Ask the user to inscribe a BRC-20 transfer. Resolves to { inscriptionId, commitTxid, revealTxid }. */
    inscribeTransfer: (ticker, amount, options = {}) => request('inscribeTransfer', [ticker, amount, options]),
    /** type "ecdsa" (default) or "bip322-simple". Resolves to a base64 signature. */
    signMessage: (message, type = 'ecdsa') => request('signMessage', [message, type]),
    /** options: { autoFinalized = true, toSignInputs: [{ index, sighashTypes, disableTweakSigner }] }. Resolves to PSBT hex. */
    signPsbt: (psbtHex, options = {}) => request('signPsbt', [psbtHex, options]),
    signPsbts: (psbtHexs, options = {}) => request('signPsbts', [psbtHexs, options]),
    /** Broadcast a signed PSBT or raw transaction. Resolves to the txid. */
    pushPsbt: (psbtHex) => request('pushPsbt', [psbtHex]),
    pushTx: (options) => request('pushTx', [options]),
    /** The same request in the generic style: { method, params }. */
    request: ({ method, params } = {}) => request(method, Array.isArray(params) ? params : params === undefined ? [] : [params]),
    on(event, fn) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(fn); return provider; },
    removeListener(event, fn) { listeners.get(event)?.delete(fn); return provider; },
  });

  Object.defineProperty(window, 'globalboost', { value: provider, writable: false, configurable: false });
  window.dispatchEvent(new Event('globalboost#initialized'));
})();
