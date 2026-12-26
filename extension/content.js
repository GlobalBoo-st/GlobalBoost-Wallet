// Relays requests between the page's `window.globalboost` and the extension. The page never
// talks to the extension directly, and the extension sees the page's real origin.
const CH = 'globalboost-wallet';

window.addEventListener('message', (e) => {
  if (e.source !== window || !e.data || e.data.channel !== CH || e.data.dir !== 'to-extension') return;
  const { id, method, params } = e.data;
  chrome.runtime.sendMessage({ dapp: true, method, params }, (res) => {
    const reply = { channel: CH, dir: 'to-page', id };
    if (chrome.runtime.lastError) reply.error = { code: 4900, message: 'GlobalBoost Wallet isn\u2019t available. Reload the page.' };
    else if (!res) reply.error = { code: 4900, message: 'No answer from GlobalBoost Wallet.' };
    else if (res.error) reply.error = res.error;
    else reply.result = res.result;
    window.postMessage(reply, window.location.origin);
  });
});

chrome.runtime.onMessage.addListener((m) => {
  if (m && m.dappEvent && m.origin === window.location.origin) window.postMessage({ channel: CH, dir: 'to-page', event: m.dappEvent, payload: m.payload }, window.location.origin);
});
