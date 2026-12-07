// Backend bridge: Tauri when running in the app, a simulator in a plain browser
// (for UI development and the automated UI tests).
const T = window.__TAURI__;

export const isMock = !T;
let impl;
if (T) {
  impl = {
    invoke: (cmd, args) => T.core.invoke(cmd, args),
    listen: (evt, fn) => T.event.listen(evt, (e) => fn(e.payload)),
    pickFile: async () => {
      const p = await T.dialog.open({
        multiple: false, directory: false, title: 'Choose a cpuminer build',
        filters: [{ name: 'cpuminer', extensions: navigator.userAgent.includes('Windows') ? ['exe'] : ['*'] }],
      });
      return typeof p === 'string' ? p : null;
    },
  };
} else {
  impl = (await import('./mock.js')).createMock();
}

export const invoke = (cmd, args = {}) => impl.invoke(cmd, args);
export const listen = (evt, fn) => impl.listen(evt, fn);
export const pickFile = () => impl.pickFile();
export const rpc = (method, params = [], wallet) => impl.invoke('rpc', { method, params, wallet });
export const mock = impl; // tests poke the simulator via window.__gb.mock
