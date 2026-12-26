// The wallet: the same accounts, scanning, coin selection and fees as the GlobalBoost
// Android wallet (mobile/core/src/lib.rs), so the same 12 words show the same BSTY.
//
// Accounts (BIP86): payments m/86'/c'/0' (0 = receive, 1 = change); the inscription vault
// m/86'/c'/1' (receive branch 0). c = 0 on mainnet, 1 on regtest.
import { mnemonicToSeed } from './bip39.js';
import { HDKey } from './bip32.js';
import { keyPathKeys, p2trScript, signSchnorr } from './taproot.js';
import { scriptFor, taprootAddress } from './address.js';
import { serialize, sigHash, txid as txidOf, SEQUENCE_RBF } from './tx.js';

export const GAP = 20;
export const DUST = 330;
export const SAT = 100_000_000;
export const CHAIN = { receive: 0, change: 1, vault: 2 };

export function fmtBsty(sats) {
  const neg = sats < 0, v = Math.abs(sats);
  return (neg ? '-' : '') + Math.floor(v / SAT) + '.' + String(v % SAT).padStart(8, '0');
}

/** "1.5" → 150000000. Throws AMOUNT errors like the phone wallet. */
export function parseBsty(s) {
  const t = String(s).trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,8})?$/.test(t)) throw new Error('AMOUNT: Enter an amount like 25 or 0.5 (up to 8 decimals).');
  const [i, f = ''] = t.split('.');
  const v = Number(i) * SAT + Number(f.padEnd(8, '0'));
  if (!Number.isSafeInteger(v)) throw new Error('AMOUNT: That amount is too large.');
  return v;
}

/** Virtual size of a transaction spending `inputs` P2TR key-path inputs to outputs with these script lengths. */
export function vbytes(inputs, scriptLens) {
  const wu = 42 + inputs * 230 + scriptLens.reduce((n, l) => n + (9 + l) * 4, 0);
  return Math.ceil(wu / 4);
}

const holdsAssets = (u) => (u.inscriptions && u.inscriptions.length > 0) || u.hasRunes === true;
const outpoint = (u) => `${u.txid}:${u.vout}`;

export class Wallet {
  constructor(net, accounts) {
    this.net = net;
    this.accounts = accounts; // { pay, vault } HD keys
    this.cache = new Map(); // `${chain}/${index}` -> { address, script, priv }
  }

  static async fromMnemonic(words, net) {
    const root = await HDKey.fromSeed(await mnemonicToSeed(words));
    const pay = await root.derive(`m/86'/${net.coin}'/0'`);
    const vault = await root.derive(`m/86'/${net.coin}'/1'`);
    return new Wallet(net, { pay, vault });
  }

  async key(chain, index) {
    const id = `${chain}/${index}`;
    let k = this.cache.get(id);
    if (!k) {
      const base = chain === CHAIN.vault ? (await this.accounts.vault.child(0)) : (await this.accounts.pay.child(chain));
      const child = await base.child(index);
      const t = await keyPathKeys(child.key);
      k = { chain, index, address: taprootAddress(this.net, t.outputKey), script: p2trScript(t.outputKey), priv: t.tweakedPriv };
      this.cache.set(id, k);
    }
    return k;
  }

  async address(chain, index) {
    return (await this.key(chain, index)).address;
  }

  async addresses(chain, from, count) {
    const out = [];
    for (let i = from; i < from + count; i++) out.push(await this.key(chain, i));
    return out;
  }

  /** Gap-limit scan of all three chains, then one full read of every address up to the gap. */
  async sync(api) {
    const info = await api.info();
    const used = {};
    for (const chain of [CHAIN.receive, CHAIN.change, CHAIN.vault]) {
      let from = 0, last = null;
      for (;;) {
        const batch = await this.addresses(chain, from, GAP);
        const touched = await touchedAddresses(api, batch.map((b) => b.address));
        for (const b of batch) if (touched.has(b.address)) last = last === null ? b.index : Math.max(last, b.index);
        if (last !== null && last + GAP >= from + GAP) from += GAP; else break;
        if (from > 10_000) break;
      }
      used[chain] = last;
    }
    const upto = (c) => (used[c] === null ? 0 : used[c] + 1) + GAP;
    const all = [
      ...(await this.addresses(CHAIN.receive, 0, upto(CHAIN.receive))),
      ...(await this.addresses(CHAIN.change, 0, upto(CHAIN.change))),
      ...(await this.addresses(CHAIN.vault, 0, upto(CHAIN.vault))),
    ];
    const byAddr = new Map(all.map((k) => [k.address, k]));
    const utxos = [], hist = new Map();
    for (let i = 0; i < all.length; i += 200) {
      const chunk = all.slice(i, i + 200).map((k) => k.address);
      for (const u of await api.utxos(chunk)) {
        const k = byAddr.get(u.address);
        if (!k) continue;
        utxos.push({
          txid: u.txid, vout: u.vout, value: u.value, address: u.address, confirmations: u.confirmations || 0,
          inscriptions: u.inscriptions ?? null,
          hasRunes: u.runes == null ? null : typeof u.runes === 'object' && Object.keys(u.runes).length > 0,
          vault: k.chain === CHAIN.vault, change: k.chain === CHAIN.change,
        });
      }
      for (const t of (await api.history(chunk, 500)).txs) {
        const e = hist.get(t.txid);
        if (e) { e.delta += t.delta; e.addresses.push(...(t.addresses || [])); }
        else hist.set(t.txid, { ...t, addresses: [...(t.addresses || [])] });
      }
    }
    const seen = new Set();
    const unique = utxos.sort((a, b) => outpoint(a).localeCompare(outpoint(b))).filter((u) => !seen.has(outpoint(u)) && seen.add(outpoint(u)));
    const history = [...hist.values()].sort((a, b) => (b.height ?? Infinity) - (a.height ?? Infinity) || (b.time || 0) - (a.time || 0));
    const balance = { spendable: 0, pending: 0, inAssets: 0, inVault: 0, strayAssets: 0 };
    for (const u of unique) {
      if (holdsAssets(u)) { balance.inAssets += u.value; if (!u.vault && u.confirmations > 0) balance.strayAssets++; }
      else if (u.vault) { if (u.inscriptions) balance.inVault += u.value; else balance.inAssets += u.value; }
      else if (spendable(u)) balance.spendable += u.value;
      else balance.pending += u.value;
    }
    return {
      utxos: unique, history, balance, tip: info.tip, fees: info.fees, historyFrom: info.historyFrom,
      usedReceive: used[CHAIN.receive], usedChange: used[CHAIN.change], usedVault: used[CHAIN.vault],
    };
  }

  /** Outputs that may pay: payment BSTY only, never the vault, inscriptions or runes, never unknown unconfirmed outputs. */
  feeCoins(state) {
    return state.utxos.filter((u) => !u.vault && !holdsAssets(u) && spendable(u))
      .sort((a, b) => b.value - a.value || outpoint(a).localeCompare(outpoint(b)));
  }

  /** Plan a payment. amount = sats, or null to send everything spendable. */
  async planSend(state, to, amount, feeRate) {
    const destScript = await scriptFor(this.net, to);
    if (!(feeRate >= 1 && feeRate <= 1000)) throw new Error('AMOUNT: Choose a fee between 1 and 1000 sat/vB.');
    const coins = this.feeCoins(state);
    const available = coins.reduce((n, c) => n + c.value, 0);
    const changeKey = await this.key(CHAIN.change, state.usedChange === null ? 0 : state.usedChange + 1);
    const feeFor = (inputs, withChange) => Math.ceil(vbytes(inputs, withChange ? [destScript.length, changeKey.script.length] : [destScript.length]) * feeRate);
    let picked, fee, change;
    if (amount === null) {
      fee = feeFor(coins.length, false);
      if (!coins.length || available <= fee + DUST) throw fundsError(fee + DUST, available);
      picked = coins; amount = available - fee; change = 0;
    } else {
      if (amount < DUST) throw new Error(`AMOUNT: The smallest amount you can send is ${fmtBsty(DUST)} BSTY.`);
      picked = []; let total = 0, done = null;
      for (const c of coins) {
        picked.push(c); total += c.value;
        const fee2 = feeFor(picked.length, true);
        if (total >= amount + fee2 + DUST) { done = [fee2, total - amount - fee2]; break; }
        if (total >= amount + feeFor(picked.length, false)) { done = [total - amount, 0]; break; }
      }
      if (!done) throw fundsError(amount + feeFor(Math.max(coins.length, 1), true), available);
      [fee, change] = done;
    }
    return { to: String(to).trim(), destScript, amount, fee, change, changeAddress: change ? changeKey.address : null, changeScript: changeKey.script, inputs: picked, feeRate };
  }

  /** Sign a plan from planSend. Returns { txid, hex }. */
  async signPlan(state, plan) {
    const outputs = [{ value: plan.amount, script: plan.destScript }];
    if (plan.change) outputs.push({ value: plan.change, script: plan.changeScript });
    return this.signInputs(state, plan.inputs, outputs);
  }

  async signInputs(state, inputs, outputs) {
    const keys = await this.keyIndex(state);
    const tx = { version: 2, locktime: 0, inputs: inputs.map((u) => ({ txid: u.txid, vout: u.vout, sequence: SEQUENCE_RBF })), outputs };
    const prevouts = [], privs = [];
    for (const u of inputs) {
      const k = keys.get(u.address);
      if (!k) throw new Error(`${u.address} isn\u2019t one of this wallet\u2019s addresses.`);
      prevouts.push({ value: u.value, script: k.script });
      privs.push(k.priv);
    }
    const sigs = [];
    for (let i = 0; i < inputs.length; i++) sigs.push(await signSchnorr(await sigHash(tx, i, prevouts, 0), privs[i]));
    tx.inputs.forEach((inp, i) => { inp.witness = [sigs[i]]; });
    const raw = serialize(tx);
    return { txid: await txidOf(tx), hex: Array.from(raw, (b) => b.toString(16).padStart(2, '0')).join('') };
  }

  async keyIndex(state) {
    const m = new Map();
    for (const [chain, used] of [[CHAIN.receive, state.usedReceive], [CHAIN.change, state.usedChange], [CHAIN.vault, state.usedVault]]) {
      for (const k of await this.addresses(chain, 0, (used === null ? 0 : used + 1) + GAP)) m.set(k.address, k);
    }
    return m;
  }
}

function spendable(u) {
  return u.confirmations > 0 ? u.inscriptions !== null : u.change;
}

function fundsError(needed, available) {
  const e = new Error(`FUNDS: Not enough spendable BSTY: this needs ${fmtBsty(needed)} BSTY and ${fmtBsty(available)} BSTY is available.`);
  e.needed = needed; e.available = available;
  return e;
}

async function touchedAddresses(api, list) {
  const used = new Set();
  for (const u of await api.utxos(list)) used.add(u.address);
  for (const t of (await api.history(list, 500)).txs) for (const a of t.addresses || []) used.add(a);
  return used;
}
