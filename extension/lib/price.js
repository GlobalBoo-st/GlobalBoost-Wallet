// The BSTY price in US dollars. First the same live quote globalboo.st shows (CoinPaprika,
// asset bsty-globalboost-y), so the wallet and the website agree. If that can't be reached:
// Biconomy BSTY/USDT, then FreiExchange BSTY/BTC valued at Biconomy's BTC/USDT, as in the
// desktop and Android wallets. No cookies or identifiers are sent.
export const MARKETS = [
  { name: 'Biconomy', pair: 'BSTY/USDT', url: 'https://www.biconomy.com/exchange/BSTY_USDT' },
  { name: 'FreiExchange', pair: 'BSTY/BTC', url: 'https://freiexchange.com/market/BSTY/BTC' },
];
const PAPRIKA = 'https://api.coinpaprika.com/v1/tickers/bsty-globalboost-y';
const BICONOMY = 'https://www.biconomy.com/api/v1/tickers';
const FREI = 'https://api.freiexchange.com/public/ticker/BSTY';

const num = (v) => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) && n > 0 ? n : null; };

async function getJson(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 12000);
  try { const r = await fetch(url, { signal: ctl.signal, credentials: 'omit' }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json(); }
  finally { clearTimeout(t); }
}

export function fromPaprika(j) {
  const q = j?.quotes?.USD;
  return { bstyUsd: num(q?.price), change: q && Number.isFinite(Number(q.percent_change_24h)) ? Number(q.percent_change_24h) : null };
}

export function fromBiconomy(j) {
  const list = Array.isArray(j?.ticker) ? j.ticker : [];
  const find = (sym) => list.find((t) => String(t.symbol || '').toUpperCase() === sym);
  const b = find('BSTY_USDT');
  return { bstyUsd: num(b?.last), change: b ? parseFloat(b.change) : null, btcUsd: num(find('BTC_USDT')?.last) };
}

export function fromFrei(j) {
  const t = Array.isArray(j?.BSTY_BTC) ? j.BSTY_BTC[0] : j?.BSTY_BTC;
  return { bstyBtc: num(t?.last), change: t ? parseFloat(t.percent_change_24h) : null };
}

export async function fetchPrice() {
  const pp = await getJson(PAPRIKA).then(fromPaprika).catch(() => null);
  if (pp?.bstyUsd) return { usd: pp.bstyUsd, change: pp.change, source: 'CoinPaprika, as on globalboo.st', at: Date.now() };
  const [b, f] = await Promise.allSettled([getJson(BICONOMY).then(fromBiconomy), getJson(FREI).then(fromFrei)]);
  const bi = b.status === 'fulfilled' ? b.value : {};
  const fr = f.status === 'fulfilled' ? f.value : {};
  if (bi.bstyUsd) return { usd: bi.bstyUsd, change: Number.isFinite(bi.change) ? bi.change : null, source: 'Biconomy', at: Date.now() };
  if (fr.bstyBtc && bi.btcUsd) return { usd: fr.bstyBtc * bi.btcUsd, change: Number.isFinite(fr.change) ? fr.change : null, source: 'FreiExchange', at: Date.now() };
  return null;
}
