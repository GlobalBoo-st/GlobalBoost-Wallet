// Smoke test: the vendored QR module loads as an ES module (strict mode) and encodes a BIP21-style URI.
import qrcode from '../ui/js/vendor/qrcode.js';

const q = qrcode(0, 'M');
q.addData('globalboost:YQm4Hk7xF8b2nZr9uVtWc3sLpDeJa1KgEo?amount=1.5&label=Test');
q.make();
const n = q.getModuleCount();
const svg = q.createSvgTag({ cellSize: 2, margin: 2 });
if (!(n >= 25) || !svg.startsWith('<svg')) {
  console.error('QR smoke test failed', n);
  process.exit(1);
}
console.log(`QR ok: ${n} modules`);
