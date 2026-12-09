// Offline IP → country lookup for the peers map. The tables ship with the app
// (built by scripts/build-geo.mjs); no IP address is ever sent anywhere.
let tables = null;

async function loadBin(url, wide) {
  const buf = await (await fetch(url)).arrayBuffer();
  const dv = new DataView(buf);
  const magic = String.fromCharCode(...new Uint8Array(buf, 0, 4));
  if (magic !== (wide ? 'GEO6' : 'GEO4')) throw new Error(`bad geo table ${url}`);
  const n = dv.getUint32(4, true), nc = dv.getUint16(8, true);
  const codes = [];
  for (let i = 0; i < nc; i++) codes.push(String.fromCharCode(dv.getUint8(10 + i * 2), dv.getUint8(11 + i * 2)));
  const off = 10 + nc * 2, w = wide ? 8 : 4;
  return {
    n, codes,
    start: (i) => (wide ? dv.getBigUint64(off + i * 8, true) : dv.getUint32(off + i * 4, true)),
    end: (i) => (wide ? dv.getBigUint64(off + n * 8 + i * 8, true) : dv.getUint32(off + n * 4 + i * 4, true)),
    cc: (i) => codes[dv.getUint16(off + n * w * 2 + i * 2, true)],
  };
}

export async function loadGeo() {
  if (tables) return tables;
  const [v4, v6, countries, land, source] = await Promise.all([
    loadBin('assets/geo/ipv4.bin', false).catch(() => null),
    loadBin('assets/geo/ipv6.bin', true).catch(() => null),
    fetch('assets/geo/countries.json').then((r) => r.json()).catch(() => ({})),
    fetch('assets/geo/land.json').then((r) => r.json()).catch(() => ({ d: '' })),
    fetch('assets/geo/source.json').then((r) => r.json()).catch(() => ({})),
  ]);
  tables = { v4, v6, countries, land, source };
  return tables;
}

function search(t, key) {
  if (!t) return null;
  let lo = 0, hi = t.n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (t.start(mid) <= key) lo = mid + 1; else hi = mid - 1;
  }
  return hi >= 0 && key <= t.end(hi) ? t.cc(hi) : null;
}

/** Split "1.2.3.4:8226", "[2a01:4f8::1]:8226" or "abc.onion:8226" into host and port. */
export function splitAddr(addr) {
  const m = /^\[([^\]]+)\]:(\d+)$/.exec(addr) || /^([^:]+):(\d+)$/.exec(addr);
  return m ? { host: m[1], port: +m[2] } : { host: addr, port: null };
}

function v4num(h) {
  const p = h.split('.').map(Number);
  return p.length === 4 && p.every((x) => x >= 0 && x <= 255) ? ((p[0] * 256 + p[1]) * 256 + p[2]) * 256 + p[3] : null;
}
function v6hi(h) {
  if (!/^[0-9a-f:]+$/i.test(h)) return null;
  const [a, b] = h.split('::');
  const A = a ? a.split(':') : [], B = b !== undefined ? (b ? b.split(':') : []) : null;
  const parts = B ? [...A, ...Array(Math.max(0, 8 - A.length - B.length)).fill('0'), ...B] : A;
  if (parts.length !== 8) return null;
  return parts.slice(0, 4).reduce((acc, x) => (acc << 16n) | BigInt(parseInt(x || '0', 16)), 0n);
}

function isPrivate4(n) {
  const a = n >>> 24, b = (n >>> 16) & 255;
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b < 128) || a === 0;
}

/**
 * Where a peer is: { kind: 'country'|'tor'|'i2p'|'cjdns'|'local'|'unknown', cc, name, lat, lng }.
 * `network` is getpeerinfo's network field when the node provides it.
 */
export function locate(g, addr, network) {
  const { host } = splitAddr(addr);
  if (network === 'onion' || /\.onion$/i.test(host)) return { kind: 'tor', name: 'Tor network' };
  if (network === 'i2p' || /\.i2p$/i.test(host)) return { kind: 'i2p', name: 'I2P network' };
  if (network === 'cjdns' || /^fc/i.test(host)) return { kind: 'cjdns', name: 'CJDNS network' };
  let cc = null;
  const n4 = v4num(host);
  if (n4 != null) { if (isPrivate4(n4)) return { kind: 'local', name: 'Local network' }; cc = search(g?.v4, n4); }
  else {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(host);
    if (mapped) return locate(g, `${mapped[1]}:0`, 'ipv4');
    if (/^(::1|fe80:|fd)/i.test(host)) return { kind: 'local', name: 'Local network' };
    const hi = v6hi(host);
    if (hi != null) cc = search(g?.v6, hi);
  }
  if (!cc) return { kind: 'unknown', name: 'Unknown location' };
  const c = g.countries?.[cc];
  return { kind: 'country', cc, name: c?.[0] || cc, lat: c?.[1], lng: c?.[2] };
}
