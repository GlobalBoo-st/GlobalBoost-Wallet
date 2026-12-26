// Relays requests between the page's `window.globalboost` and the extension. The page never
// talks to the extension directly, and the extension sees the page's real origin.
//
// Quick requests are answered at once. Requests that need the user (connect, send, sign) are
// answered later with a `dappResult` message to this tab, so they still get their answer if
// Chrome restarts the extension's background worker while the approval window is open.
const CH = 'globalboost-wallet';
const waiting = new Map(); // approval id -> page request id

const toPage = (reply) => window.postMessage({ channel: CH, dir: 'to-page', ...reply }, window.location.origin);

window.addEventListener('message', (e) => {
  if (e.source !== window || !e.data || e.data.channel !== CH || e.data.dir !== 'to-extension') return;
  const { id, method, params } = e.data;
  try {
    chrome.runtime.sendMessage({ dapp: true, method, params }, (res) => {
      if (chrome.runtime.lastError) return toPage({ id, error: { code: 4900, message: 'GlobalBoost Wallet isn\u2019t available. Reload the page.' } });
      if (!res) return toPage({ id, error: { code: 4900, message: 'No answer from GlobalBoost Wallet.' } });
      if (res.pending) { waiting.set(res.pending, id); return; }
      if (res.error) toPage({ id, error: res.error }); else toPage({ id, result: res.result });
    });
  } catch {
    // the extension was reloaded or updated since this page loaded
    toPage({ id, error: { code: 4900, message: 'GlobalBoost Wallet was updated. Reload the page.' } });
  }
});

chrome.runtime.onMessage.addListener((m) => {
  if (!m) return;
  if (m.dappResult) {
    const id = waiting.get(m.approval);
    if (id === undefined) return;
    waiting.delete(m.approval);
    if (m.error) toPage({ id, error: m.error }); else toPage({ id, result: m.result });
    return;
  }
  if (m.dappEvent && m.origin === window.location.origin) toPage({ event: m.dappEvent, payload: m.payload });
});
