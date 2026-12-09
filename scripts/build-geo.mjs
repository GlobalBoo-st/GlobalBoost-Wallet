// Builds the offline geolocation data for the peers map (ui/assets/geo/):
//
//   ipv4.bin       IPv4 range → country (binary search in the app; nothing is looked up online)
//   ipv6.bin       IPv6 range (by /64 prefix) → country
//   countries.json { "US": ["United States", lat, lng], … }
//   land.json      world land outline as an SVG path in a 360 × 180 equirectangular box
//
// Sources (fetched at build time, in CI):
//   • ip-location-db "geo-whois-asn-country" (CC0 1.0), github.com/sapics/ip-location-db
//   • world-countries (mledoze/countries, ODbL 1.0): names and representative lat/lng
//   • world-atlas land-110m (Natural Earth, public domain)
//
//   node scripts/build-geo.mjs           real data (needs network + `npm i --no-save world-atlas@2 world-countries@5`)
//   node scripts/build-geo.mjs --stub    tiny sample data for offline UI tests
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, '..', 'ui', 'assets', 'geo');
mkdirSync(OUT, { recursive: true });
const RAW = 'https://raw.githubusercontent.com/sapics/ip-location-db/main/geo-whois-asn-country';

// ── binary formats (little-endian) ──
// GEO4 | n:u32 | codes:u16 count + 2-byte codes | starts:u32[n] | ends:u32[n] | idx:u16[n]
// GEO6 | n:u32 | codes … | starts:u64[n] | ends:u64[n] | idx:u16[n]   (upper 64 bits of the address)
function header(magic, n, codes) {
  const h = Buffer.alloc(4 + 4 + 2 + codes.length * 2);
  h.write(magic, 0, 'ascii'); h.writeUInt32LE(n, 4); h.writeUInt16LE(codes.length, 8);
  codes.forEach((c, i) => h.write(c.padEnd(2, ' ').slice(0, 2), 10 + i * 2, 'ascii'));
  return h;
}
function ip4(s) {
  const p = s.split('.');
  if (p.length !== 4) throw new Error(`bad IPv4 ${s}`);
  return p.reduce((a, x) => { const v = Number(x); if (!(v >= 0 && v <= 255) || !/^\d+$/.test(x)) throw new Error(`bad IPv4 ${s}`); return a * 256 + v; }, 0);
}
function ip6hi(s) {
  // expand :: and return the first 64 bits as BigInt
  if (!/^[0-9a-fA-F:.]+$/.test(s)) throw new Error(`bad IPv6 ${s}`);
  let [a, b] = s.split('::');
  const A = a ? a.split(':') : [], B = b !== undefined ? (b ? b.split(':') : []) : null;
  const parts = B ? [...A, ...Array(8 - A.length - B.length).fill('0'), ...B] : A;
  if (parts.length !== 8) throw new Error(`bad IPv6 ${s}`);
  return parts.slice(0, 4).reduce((acc, h) => (acc << 16n) | BigInt(parseInt(h || '0', 16)), 0n);
}
function pack(rows, magic, wide) {
  // rows: [start, end, cc] sorted; merge touching ranges with the same country
  const merged = [];
  for (const r of rows) {
    const last = merged[merged.length - 1];
    if (last && last[2] === r[2] && (wide ? r[0] <= last[1] + 1n : r[0] <= last[1] + 1)) { if (r[1] > last[1]) last[1] = r[1]; } else merged.push([...r]);
  }
  const codes = [...new Set(merged.map((r) => r[2]))].sort();
  const ix = new Map(codes.map((c, i) => [c, i]));
  const n = merged.length, w = wide ? 8 : 4;
  const body = Buffer.alloc(n * (w * 2 + 2));
  merged.forEach((r, i) => {
    if (wide) { body.writeBigUInt64LE(r[0], i * 8); body.writeBigUInt64LE(r[1], n * 8 + i * 8); }
    else { body.writeUInt32LE(r[0], i * 4); body.writeUInt32LE(r[1], n * 4 + i * 4); }
    body.writeUInt16LE(ix.get(r[2]), n * w * 2 + i * 2);
  });
  return Buffer.concat([header(magic, n, codes), body]);
}
function parseCsv(text, v6) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const [s, e, cc] = line.trim().split(',');
    if (!/^[A-Z]{2}$/.test(cc || '')) continue;
    rows.push(v6 ? [ip6hi(s), ip6hi(e), cc] : [ip4(s), ip4(e), cc]);
  }
  rows.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  return rows;
}

// ── TopoJSON → SVG path (equirectangular, x = lon + 180, y = 90 − lat) ──
function topoToPath(topo, objectName) {
  const { scale = [1, 1], translate = [0, 0] } = topo.transform || {};
  const arcs = topo.arcs.map((arc) => { let x = 0, y = 0; return arc.map(([dx, dy]) => { x += dx; y += dy; return [x * scale[0] + translate[0], y * scale[1] + translate[1]]; }); });
  const ring = (ids) => {
    const pts = [];
    for (const id of ids) {
      const a = id < 0 ? arcs[~id].slice().reverse() : arcs[id];
      a.forEach((p, k) => { if (k > 0 || pts.length === 0) pts.push(p); });
    }
    return 'M' + pts.map(([lon, lat]) => `${(lon + 180).toFixed(1)},${(90 - lat).toFixed(1)}`).join('L') + 'Z';
  };
  const geom = topo.objects[objectName];
  const geoms = geom.type === 'GeometryCollection' ? geom.geometries : [geom];
  let d = '';
  for (const g of geoms) {
    if (g.type === 'Polygon') d += g.arcs.map(ring).join('');
    else if (g.type === 'MultiPolygon') d += g.arcs.map((poly) => poly.map(ring).join('')).join('');
  }
  return d;
}

async function real() {
  const get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); return r.text(); };
  const [v4, v6] = await Promise.all([get(`${RAW}/geo-whois-asn-country-ipv4.csv`), get(`${RAW}/geo-whois-asn-country-ipv6.csv`)]);
  const r4 = parseCsv(v4, false), r6 = parseCsv(v6, true);
  if (r4.length < 50000 || r6.length < 10000) throw new Error(`suspiciously small tables (${r4.length}, ${r6.length})`);
  writeFileSync(join(OUT, 'ipv4.bin'), pack(r4, 'GEO4', false));
  writeFileSync(join(OUT, 'ipv6.bin'), pack(r6, 'GEO6', true));
  const require = createRequire(import.meta.url);
  const countries = require('world-countries');
  const out = {};
  for (const c of countries) if (c.cca2 && Array.isArray(c.latlng) && c.latlng.length === 2) out[c.cca2] = [c.name.common, +c.latlng[0], +c.latlng[1]];
  writeFileSync(join(OUT, 'countries.json'), JSON.stringify(out));
  const land = JSON.parse(readFileSync(require.resolve('world-atlas/land-110m.json'), 'utf8'));
  writeFileSync(join(OUT, 'land.json'), JSON.stringify({ d: topoToPath(land, 'land') }));
  console.log(`geo: ${r4.length} IPv4 rows, ${r6.length} IPv6 rows, ${Object.keys(out).length} countries`);
}

function stub() {
  // A handful of real-world ranges so the UI can be tested offline.
  const r4 = [[ip4('1.1.1.0'), ip4('1.1.1.255'), 'AU'], [ip4('8.8.8.0'), ip4('8.8.8.255'), 'US'], [ip4('51.15.0.0'), ip4('51.15.255.255'), 'FR'],
    [ip4('81.2.69.0'), ip4('81.2.69.255'), 'GB'], [ip4('95.216.0.0'), ip4('95.217.255.255'), 'FI'], [ip4('139.162.0.0'), ip4('139.162.255.255'), 'JP'],
    [ip4('177.0.0.0'), ip4('177.0.255.255'), 'BR'], [ip4('185.0.0.0'), ip4('185.0.255.255'), 'DE']];
  const r6 = [[ip6hi('2a01:4f8::'), ip6hi('2a01:4f8:ffff:ffff::'), 'DE'], [ip6hi('2001:4860::'), ip6hi('2001:4860:ffff:ffff::'), 'US']];
  r4.sort((a, b) => a[0] - b[0]);
  writeFileSync(join(OUT, 'ipv4.bin'), pack(r4, 'GEO4', false));
  writeFileSync(join(OUT, 'ipv6.bin'), pack(r6, 'GEO6', true));
  writeFileSync(join(OUT, 'countries.json'), JSON.stringify({ AU: ['Australia', -27, 133], US: ['United States', 38, -97], FR: ['France', 46, 2], GB: ['United Kingdom', 54, -2], FI: ['Finland', 64, 26], JP: ['Japan', 36, 138], BR: ['Brazil', -10, -55], DE: ['Germany', 51, 9] }));
  // rough continents, enough to look like a map in tests
  const blobs = [[[-168, 70], [-52, 70], [-80, 25], [-118, 30]], [[-80, 12], [-35, -5], [-70, -55], [-80, -10]], [[-10, 58], [40, 70], [30, 36], [-10, 36]],
    [[-17, 35], [50, 12], [20, -35], [-17, 10]], [[40, 70], [180, 70], [120, 10], [60, 10]], [[113, -12], [153, -12], [150, -38], [115, -34]]];
  const d = blobs.map((b) => 'M' + b.map(([lon, lat]) => `${lon + 180},${90 - lat}`).join('L') + 'Z').join('');
  writeFileSync(join(OUT, 'land.json'), JSON.stringify({ d, stub: true }));
  console.log('geo: stub data written');
}

if (process.argv.includes('--stub')) stub();
else await real();
