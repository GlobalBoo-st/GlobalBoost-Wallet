// The wallet: the same accounts, scanning, coin selection and fees as the GlobalBoost
// Android wallet (mobile/core/src/lib.rs), so the same 12 words show the same BSTY.
//
// Accounts (BIP86): payments m/86'/c'/0' (0 = receive, 1 = change); the inscription vault
// m/86'/c'/1' (receive branch 0). c = 0 on mainnet, 1 on regtest. Extra accounts made in
// the extension use the next pair: account n pays from m/86'/c'/(2n)' with its vault at
// m/86'/c'/(2n+1)', so account 0 is always the phone wallet. An imported private key is a
// one-address account with no vault.
import { mnemonicToSeed } from './bip39.js';
import { HDKey } from './bip32.js';
import { keyPathKeys, p2trScript, signSchnorr } from './taproot.js';
import { addressOf, scriptFor, taprootAddress } from './address.js';
import { serialize, sigHash, txid as txidOf, vsize, SEQUENCE_RBF } from './tx.js';
import { checkContent, controlBlock, leafHash, POSTAGE, revealScript } from './script.js';
import { signBip322, signEcdsa } from './message.js';
import { IN } from './psbt.js';
import { equal, hex } from './bytes.js';
import { Point } from './secp256k1.js';

export const GAP = 20;
export const DUST = 330;
export const SAT = 100_000_000;
export const CHAIN = { receive: 0, change: 1, vault: 2 };
/** Signature types that commit to the outputs. NONE (2, 0x82) and SINGLE (3) alone are refused. */
export const SAFE_SIGHASH = [0, 1, 0x81, 0x83];

export function fmtBsty(sats) {
  const neg = sats < 0, v = Math.abs(sats);
  return (neg ? '-' : '') + Math.floor(v / SAT) + '.' + String(v % SAT).padStart(8, '0');
}

/** "1.5" → 150000000. Throws AMOUNT errors like the phone wallet. */
export function parseBsty(s) {
  const t = String(s).trim().replace(/[\s_]/g, '');
  // No commas: "1,5" means 1.5 in many countries and 15 in others, and guessing wrong sends 10× too much.
  if (t.includes(',')) throw new Error('AMOUNT: Type the amount without commas, with a dot for decimals: for example 1500 or 1.5.');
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

export const holdsAssets = (u) => (u.inscriptions && u.inscriptions.length > 0) || u.hasRunes === true;
export const outpoint = (u) => `${u.txid}:${u.vout}`;

export class Wallet {
  constructor(net, accounts) {
    this.net = net;
    this.accounts = accounts; // { pay, vault } HD keys
    this.cache = new Map(); // `${chain}/${index}` -> { address, script, priv, internal, ipriv }
    this.single = false;
  }

  static async fromMnemonic(words, net, account = 0) {
    const root = await HDKey.fromSeed(await mnemonicToSeed(words));
    const pay = await root.derive(`m/86'/${net.coin}'/${2 * account}'`);
    const vault = await root.derive(`m/86'/${net.coin}'/${2 * account + 1}'`);
    return new Wallet(net, { pay, vault });
  }

  static async fromPrivateKey(priv, net) {
    return new KeyWallet(net, priv);
  }

  async derive(chain, index) {
    const base = chain === CHAIN.vault ? (await this.accounts.vault.child(0)) : (await this.accounts.pay.child(chain));
    return (await base.child(index)).key;
  }

  async key(chain, index) {
    const id = `${chain}/${index}`;
    let k = this.cache.get(id);
    if (!k) {
      const ipriv = await this.derive(chain, index);
      const t = await keyPathKeys(ipriv);
      k = { chain, index, address: taprootAddress(this.net, t.outputKey), script: p2trScript(t.outputKey), priv: t.tweakedPriv, internal: t.internal, ipriv };
      this.cache.set(id, k);
    }
    return k;
  }

  /** The address that receives inscriptions, BRC-20 and runes (the first vault address). */
  async vaultAddress() { return this.address(CHAIN.vault, 0); }

  /** The account's untweaked public key (33 bytes, hex), as UniSat's getPublicKey gives. */
  async publicKey() {
    const k = await this.key(CHAIN.receive, 0);
    return hex(Point.BASE.multiply(bytesToBig(k.ipriv)).toBytes(true));
  }

  /** The account's private key (untweaked, hex) for its main address. */
  async exportKey() { return hex((await this.key(CHAIN.receive, 0)).ipriv); }

  async signMessage(message, type = 'ecdsa') {
    const k = await this.key(CHAIN.receive, 0);
    if (type === 'bip322-simple' || type === 'bip322') return signBip322(message, k.script, k.priv);
    if (type !== 'ecdsa') throw new Error(`Unknown signature type "${type}". Use "ecdsa" or "bip322-simple".`);
    return signEcdsa(message, k.ipriv);
  }

  /** Key used in an inscription's reveal script (account path /2/<index>, as on the phone). */
  async revealKey(index) {
    const child = await (await this.accounts.pay.child(2)).child(index);
    return child.key;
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
          runes: u.runes && typeof u.runes === 'object' ? u.runes : {},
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
    const locked = state.locked || new Set();
    return state.utxos.filter((u) => !u.vault && !holdsAssets(u) && spendable(u) && !locked.has(outpoint(u)))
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

  // ---------------------------------------------------------------- moving inscriptions

  /**
   * Inputs `assets` first, each to its own output at `destScript` with the same value, then
   * payment BSTY for the fee with change back to the payment wallet (as plan_moving in core).
   */
  async planMoving(state, assets, destScript, feeRate) {
    checkFee(feeRate);
    const coins = this.feeCoins(state);
    const changeKey = await this.key(CHAIN.change, state.usedChange === null ? 0 : state.usedChange + 1);
    const lens = (withChange) => [...assets.map(() => destScript.length), ...(withChange ? [changeKey.script.length] : [])];
    const feeAt = (n, withChange) => Math.ceil(vbytes(n, lens(withChange)) * feeRate);
    const assetOutputs = assets.map((a) => ({ value: a.value, script: destScript }));
    const inputs = [...assets];
    let total = 0;
    for (const c of coins) {
      inputs.push(c); total += c.value;
      const fee2 = feeAt(inputs.length, true);
      if (total >= fee2 + DUST) return { inputs, outputs: [...assetOutputs, { value: total - fee2, script: changeKey.script }], fee: fee2 };
      if (total >= feeAt(inputs.length, false)) return { inputs, outputs: assetOutputs, fee: total };
    }
    throw fundsError(feeAt(assets.length + 1, true), total);
  }

  /** Send these inscription outputs (by outpoint) to `to` in one transaction. */
  async planSendInscriptions(state, outpoints, to, feeRate) {
    const dest = await scriptFor(this.net, to);
    if (!outpoints.length) throw new Error('AMOUNT: Choose at least one inscription to send.');
    if (outpoints.length > 100) throw new Error('AMOUNT: Send at most 100 inscriptions at a time.');
    const assets = [];
    for (const op of outpoints) {
      if (assets.some((a) => outpoint(a) === op)) continue;
      const a = state.utxos.find((u) => outpoint(u) === op);
      if (!a) throw new Error('That inscription isn’t in this wallet any more.');
      if (!a.confirmations) throw new Error('AMOUNT: Wait for the inscription to confirm before sending it.');
      assets.push(a);
    }
    return { ...(await this.planMoving(state, assets, dest, feeRate)), to: String(to).trim() };
  }

  /** Move every confirmed inscription or rune output in the payment wallet into the vault. */
  async planMoveToVault(state, feeRate) {
    if (this.single) throw new Error('AMOUNT: An imported key has no vault.');
    const assets = state.utxos.filter((u) => !u.vault && holdsAssets(u) && u.confirmations > 0)
      .sort((a, b) => (a.hasRunes === true ? 0 : 1) - (b.hasRunes === true ? 0 : 1) || outpoint(a).localeCompare(outpoint(b))).slice(0, 100);
    if (!assets.length) throw new Error('AMOUNT: There are no inscriptions to move: they’re all in your vault already.');
    const vault = await this.key(CHAIN.vault, 0);
    return { ...(await this.planMoving(state, assets, vault.script, feeRate)), to: vault.address };
  }

  /** Move plain BSTY that landed in the vault back to the payment wallet. */
  async planVaultSweep(state, feeRate) {
    checkFee(feeRate);
    const coins = state.utxos.filter((u) => u.vault && u.confirmations > 0 && Array.isArray(u.inscriptions) && !u.inscriptions.length && u.hasRunes !== true);
    const total = coins.reduce((n, c) => n + c.value, 0);
    const dest = await this.key(CHAIN.receive, state.usedReceive === null ? 0 : state.usedReceive + 1);
    const fee = Math.ceil(vbytes(Math.max(coins.length, 1), [dest.script.length]) * feeRate);
    if (!coins.length || total < fee + DUST) throw fundsError(fee + DUST, total);
    return { inputs: coins, outputs: [{ value: total - fee, script: dest.script }], fee, to: dest.address };
  }

  // ---------------------------------------------------------------- inscribing

  async revealParts(index, contentType, body) {
    const ipriv = await this.revealKey(index);
    const internal = Point.BASE.multiply(bytesToBig(ipriv)).toBytes(true).slice(1);
    const script = revealScript(internal, contentType, body);
    const lh = await leafHash(script);
    const t = await keyPathKeys(ipriv, lh);
    return { script, lh, ipriv, address: taprootAddress(this.net, t.outputKey), commitScript: p2trScript(t.outputKey), control: controlBlock(internal, t.outputParity) };
  }

  /**
   * Plan an inscription: the commit payment, the reveal fee, postage and total. New
   * inscriptions go to the vault unless `destination` is given (a BRC-20 transfer must be
   * inscribed to the address that holds the balance).
   */
  async planInscription(state, contentType, body, feeRate, revealIndex, destination = null) {
    checkContent(contentType, body);
    checkFee(feeRate);
    const parts = await this.revealParts(revealIndex, contentType, body);
    const dest = destination || (await this.vaultAddress());
    const destScript = await scriptFor(this.net, dest);
    const dummy = revealTx('00'.repeat(32), 0, destScript, [new Uint8Array(64), parts.script, parts.control]);
    const revealFee = Math.ceil(vsize(dummy) * feeRate);
    const commit = await this.planSend(state, parts.address, POSTAGE + revealFee, feeRate);
    return { commit, commitAddress: parts.address, revealIndex, revealFee, postage: POSTAGE, destination: dest, total: commit.fee + revealFee + POSTAGE, contentType, size: body.length };
  }

  /** Sign the commit and the reveal. Broadcast the commit first, then the reveal. */
  async signInscription(state, plan, body) {
    const parts = await this.revealParts(plan.revealIndex, plan.contentType, body);
    if (parts.address !== plan.commitAddress || plan.commit.to !== plan.commitAddress) throw new Error('The inscription plan doesn’t match its content.');
    const commit = await this.signPlan(state, plan.commit);
    const reveal = await this.signReveal(plan, parts, commit.txid);
    return { commitTxid: commit.txid, commitHex: commit.hex, revealTxid: reveal.txid, revealHex: reveal.hex, inscriptionId: `${reveal.txid}i0` };
  }

  /** Sign only the reveal (to finish an inscription whose commit is already out). */
  async resignReveal(plan, body, commitTxid) {
    return this.signReveal(plan, await this.revealParts(plan.revealIndex, plan.contentType, body), commitTxid);
  }

  async signReveal(plan, parts, commitTxid) {
    const destScript = await scriptFor(this.net, plan.destination);
    const tx = revealTx(commitTxid, 0, destScript, null);
    const h = await sigHash(tx, 0, [{ value: POSTAGE + plan.revealFee, script: parts.commitScript }], 0, parts.lh);
    tx.inputs[0].witness = [await signSchnorr(h, parts.ipriv), parts.script, parts.control];
    return { txid: await txidOf(tx), hex: hex(serialize(tx)) };
  }

  // ---------------------------------------------------------------- PSBT

  /**
   * Work out exactly which inputs of a PSBT this account will sign, how, and with which
   * sighash type. The approval screen and the signer both use this, so what the user sees
   * is what gets signed. `toSign` = UniSat's toSignInputs; without it, every input of ours.
   * Only SIGHASH types that commit to the outputs are signed: DEFAULT, ALL, ALL|ANYONECANPAY
   * and SINGLE|ANYONECANPAY (marketplace listings). NONE would let anyone redirect the coin.
   */
  async planPsbt(state, psbt, { toSign = null } = {}) {
    await psbt.verifyUtxos();
    const keys = await this.keyIndex(state);
    const byScript = new Map([...keys.values()].map((k) => [hex(k.script), k]));
    const byInternal = new Map([...keys.values()].map((k) => [hex(k.internal), k]));
    const prevouts = psbt.tx.inputs.map((_, i) => psbt.prevout(i));
    const wanted = toSign ? new Map(toSign.map((t) => [Number(t.index), t])) : null;
    if (wanted) for (const i of wanted.keys()) if (!(i >= 0 && i < psbt.tx.inputs.length)) throw new Error(`PSBT: There\u2019s no input ${i} to sign.`);
    const plan = [];
    for (let i = 0; i < psbt.tx.inputs.length; i++) {
      if (psbt.isFinal(i)) continue;
      const want = wanted ? wanted.get(i) : null;
      if (wanted && !want) continue;
      const po = prevouts[i];
      if (!po) { if (want) throw new Error(`PSBT: Input ${i} doesn\u2019t say what it spends.`); continue; }
      const k = byScript.get(hex(po.script));
      const leaves = [];
      if (!k || want?.disableTweakSigner) {
        for (const leaf of psbt.leafScripts(i)) for (const [xi, kk] of byInternal) if (hex(leaf.script).includes(xi)) leaves.push({ leaf, key: kk });
      }
      if (!(k && !want?.disableTweakSigner) && !leaves.length) {
        if (want) throw new Error(`PSBT: Input ${i} isn\u2019t this wallet\u2019s to sign.`);
        continue;
      }
      const types = Array.isArray(want?.sighashTypes) ? want.sighashTypes.map(Number) : null;
      const field = psbt.sighashType(i);
      const ht = field ?? (types && types.length ? types[0] : 0);
      if (field !== null && types && !types.includes(field)) throw new Error(`PSBT: Input ${i} asks for a signature type the site didn\u2019t allow.`);
      if (!SAFE_SIGHASH.includes(ht)) throw new Error(`PSBT: Input ${i} asks for a signature that would let someone else change where the coins go (type 0x${ht.toString(16)}). GlobalBoost Wallet won\u2019t sign it.`);
      if ((ht & 3) === 3 && !psbt.tx.outputs[i]) throw new Error(`PSBT: Input ${i} uses SINGLE but has no matching output.`);
      if ((ht & 0x80) === 0 && prevouts.some((p) => !p)) throw new Error('PSBT: Some inputs don\u2019t say what they spend, so this can\u2019t be signed safely.');
      plan.push(k && !want?.disableTweakSigner ? { index: i, mode: 'key', key: k, ht } : { index: i, mode: 'script', leaves, ht });
    }
    return { plan, prevouts };
  }

  /** Sign what planPsbt decided. Returns the indexes signed. */
  async signPsbt(state, psbt, { toSign = null, finalize = true } = {}) {
    const { plan, prevouts } = await this.planPsbt(state, psbt, { toSign });
    const allPrev = prevouts.map((p) => p || { value: 0, script: new Uint8Array(0) });
    for (const p of plan) {
      if (p.mode === 'key') {
        const sig = await signSchnorr(await sigHash(psbt.tx, p.index, allPrev, p.ht), p.key.priv);
        psbt.set(p.index, IN.TAP_KEY_SIG, p.ht ? concatBytes(sig, Uint8Array.of(p.ht)) : sig);
      } else {
        for (const { leaf, key } of p.leaves) {
          const lh = await leafHash(leaf.script, leaf.version);
          const sig = await signSchnorr(await sigHash(psbt.tx, p.index, allPrev, p.ht, lh), key.ipriv);
          psbt.set(p.index, IN.TAP_SCRIPT_SIG, p.ht ? concatBytes(sig, Uint8Array.of(p.ht)) : sig, concatBytes(key.internal, lh));
        }
      }
    }
    const signed = plan.map((p) => p.index);
    if (finalize) for (const i of signed) await psbt.finalize(i);
    return signed;
  }

  // ---------------------------------------------------------------- speed up and cancel

  /**
   * Replace a transaction this wallet sent (BIP125) at a higher fee rate. Every output stays
   * as it was except the change, which pays the extra fee; more payment coins are added if
   * the change can't. With `cancel`, all non-asset value goes back to this wallet instead.
   */
  async planReplace(state, record, feeRate, { cancel = false } = {}) {
    checkFee(feeRate);
    if (feeRate <= record.feeRate) throw new Error(`AMOUNT: Choose a fee rate above the current ${record.feeRate} sat/vB.`);
    const keys = await this.keyIndex(state);
    const inputs = record.inputs.map((u) => ({ ...u }));
    const changeKey = await this.key(CHAIN.change, state.usedChange === null ? 0 : state.usedChange + 1);
    const isOurs = (o) => [...keys.values()].some((k) => equal(k.script, o.script));
    let fixed;
    if (cancel) {
      if (inputs.some((u) => holdsAssets(u))) throw new Error('AMOUNT: This transaction moves inscriptions. Speed it up instead of cancelling it.');
      fixed = [];
    } else {
      fixed = record.outputs.filter((o, n) => !(n === record.outputs.length - 1 && record.changeIndex === n));
    }
    const inTotal = () => inputs.reduce((n, u) => n + u.value, 0);
    const fixedTotal = fixed.reduce((n, o) => n + o.value, 0);
    const extra = this.feeCoins(state).filter((c) => c.txid !== record.txid && !inputs.some((u) => outpoint(u) === outpoint(c)));
    const lens = (withChange) => [...fixed.map((o) => o.script.length), ...(withChange ? [changeKey.script.length] : [])];
    const minFee = (n, wc) => Math.max(Math.ceil(vbytes(n, lens(wc)) * feeRate), record.fee + vbytes(n, lens(wc)));
    for (;;) {
      const fee = minFee(inputs.length, true);
      const left = inTotal() - fixedTotal - fee;
      if (left >= DUST) return { inputs, outputs: [...fixed, { value: left, script: changeKey.script }], fee, feeRate, replaces: record.txid };
      if (!cancel && fixed.length && inTotal() - fixedTotal - minFee(inputs.length, false) >= 0) return { inputs, outputs: fixed, fee: inTotal() - fixedTotal, feeRate, replaces: record.txid };
      const c = extra.shift();
      if (!c) throw fundsError(fixedTotal + fee + DUST, inTotal());
      inputs.push(c);
    }
  }

  async keyIndex(state) {
    const m = new Map();
    for (const [chain, used] of [[CHAIN.receive, state.usedReceive], [CHAIN.change, state.usedChange], [CHAIN.vault, state.usedVault]]) {
      for (const k of await this.addresses(chain, 0, (used === null ? 0 : used + 1) + GAP)) m.set(k.address, k);
    }
    return m;
  }
}

function checkFee(rate) {
  if (!(rate >= 1 && rate <= 1000)) throw new Error('AMOUNT: Choose a fee between 1 and 1000 sat/vB.');
}

function concatBytes(a, b) { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; }
function bytesToBig(b) { let n = 0n; for (const x of b) n = (n << 8n) | BigInt(x); return n; }

function revealTx(commitTxid, vout, destScript, witness) {
  return { version: 2, locktime: 0, inputs: [{ txid: commitTxid, vout, sequence: SEQUENCE_RBF, witness: witness || [] }], outputs: [{ value: POSTAGE, script: destScript }] };
}

/** An imported private key: one Taproot address, no vault, change back to the same address. */
export class KeyWallet extends Wallet {
  constructor(net, priv) {
    super(net, null);
    this.priv0 = priv;
    this.single = true;
  }
  async derive() { return this.priv0; }
  async key(chain, index) {
    const k = await super.key(CHAIN.receive, 0);
    return chain === CHAIN.receive && index === 0 ? k : { ...k, chain, index };
  }
  async vaultAddress() { return this.address(CHAIN.receive, 0); }
  async revealKey() { return this.priv0; }
  async sync(api) {
    const info = await api.info();
    const k = await this.key(CHAIN.receive, 0);
    const history = (await api.history([k.address], 500)).txs;
    const sent = new Set(history.filter((t) => t.delta < 0).map((t) => t.txid));
    const utxos = (await api.utxos([k.address])).filter((u) => u.address === k.address).map((u) => ({
      txid: u.txid, vout: u.vout, value: u.value, address: u.address, confirmations: u.confirmations || 0,
      inscriptions: u.inscriptions ?? null, hasRunes: u.runes == null ? null : Object.keys(u.runes).length > 0, runes: u.runes || {},
      vault: false, change: sent.has(u.txid),
    }));
    const balance = { spendable: 0, pending: 0, inAssets: 0, inVault: 0, strayAssets: 0 };
    for (const u of utxos) {
      if (holdsAssets(u)) balance.inAssets += u.value;
      else if (spendable(u)) balance.spendable += u.value;
      else balance.pending += u.value;
    }
    history.sort((a, b) => (b.height ?? Infinity) - (a.height ?? Infinity) || (b.time || 0) - (a.time || 0));
    return { utxos, history, balance, tip: info.tip, fees: info.fees, historyFrom: info.historyFrom, usedReceive: history.length || utxos.length ? 0 : null, usedChange: null, usedVault: null };
  }
  async keyIndex() { const k = await this.key(CHAIN.receive, 0); return new Map([[k.address, k]]); }
  async planVaultSweep() { throw new Error('AMOUNT: An imported key has no vault.'); }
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
