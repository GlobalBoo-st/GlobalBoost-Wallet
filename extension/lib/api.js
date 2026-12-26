// The BSTY Ordinals light-wallet API (the same one the Android wallet uses).
export const DEFAULT_SERVER = 'https://ordinals.globalboo.st';

export class Api {
  constructor(base = DEFAULT_SERVER) {
    this.base = String(base).replace(/\/+$/, '');
  }

  async call(path, body) {
    let r;
    try {
      r = await fetch(`${this.base}/api/wallet/${path}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch {
      throw new Error('SERVER: Can\u2019t reach the wallet server. Check your connection.');
    }
    let j = null;
    try { j = await r.json(); } catch { /* not JSON */ }
    if (!r.ok) {
      if (r.status === 404 && path === 'info') throw new Error('SERVER: This server doesn\u2019t have the wallet service yet. It needs BSTY Ordinals 0.4.0 or newer.');
      if (r.status === 429) throw new Error('SERVER: The wallet server is busy. Try again in a minute.');
      throw new Error('SERVER: ' + (j?.error || `The wallet server answered HTTP ${r.status}.`));
    }
    if (!j) throw new Error('SERVER: Unexpected answer from the wallet server.');
    return j;
  }

  info() { return this.call('info'); }
  async utxos(addresses) { return (await this.call('utxos', { addresses })).utxos; }
  history(addresses, limit = 500) { return this.call('history', { addresses, limit }); }
  async broadcast(hex) {
    const j = await this.call('broadcast', { hex });
    if (!j.txid) throw new Error('SERVER: No transaction ID in the answer.');
    return j.txid;
  }
}
