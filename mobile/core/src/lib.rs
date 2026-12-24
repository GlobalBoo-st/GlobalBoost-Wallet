//! GlobalBoost (BSTY) light wallet core.
//!
//! * Keys: a 12-word BIP39 phrase, BIP86 Taproot accounts (`m/86'/0'/0'`, coin type 1
//!   off mainnet), the same layout bsty-ord uses, so the words work in either.
//! * Sync: through the BSTY Ordinals light-wallet API (`/api/wallet/*`), with a
//!   gap-limit scan of the receive and change chains.
//! * Sending: coin selection never touches an output that holds an inscription or
//!   runes, or an unconfirmed output someone else sent (its contents aren't known yet).
//!   Everything is signed here; the server only relays the finished transaction.

pub mod api;
pub mod content;
pub mod inscribe;

use bitcoin::bip32::{ChildNumber, DerivationPath, Xpriv};
use bitcoin::hashes::Hash;
use bitcoin::key::{Keypair, Secp256k1, TapTweak, UntweakedPublicKey};
use bitcoin::secp256k1::{All, Message};
use bitcoin::sighash::{Prevouts, SighashCache, TapSighashType};
use bitcoin::{
    absolute, transaction, Address, Amount, KnownHrp, Network, OutPoint, ScriptBuf, Sequence, Transaction,
    TxIn, TxOut, Txid, Witness,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::str::FromStr;

pub use api::{Api, ApiTx, ApiUtxo, Info};

/// Addresses scanned past the last used one, on each chain.
pub const GAP: u32 = 20;
/// Smallest output worth creating (P2TR dust limit).
pub const DUST: u64 = 330;
pub const SAT: u64 = 100_000_000;

#[derive(Debug)]
pub enum Error {
    Words(String),
    Address(String),
    Funds { needed: u64, available: u64 },
    Amount(String),
    Api(String),
    Internal(String),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Words(m) => write!(f, "WORDS: {m}"),
            Error::Address(m) => write!(f, "ADDRESS: {m}"),
            Error::Funds { needed, available } => write!(
                f,
                "FUNDS: Not enough spendable BSTY: this needs {} and {} is available.",
                fmt_bsty(*needed),
                fmt_bsty(*available)
            ),
            Error::Amount(m) => write!(f, "AMOUNT: {m}"),
            Error::Api(m) => write!(f, "SERVER: {m}"),
            Error::Internal(m) => write!(f, "{m}"),
        }
    }
}

impl std::error::Error for Error {}

pub type Result<T> = std::result::Result<T, Error>;

pub fn fmt_bsty(sats: u64) -> String {
    format!("{}.{:08} BSTY", sats / SAT, sats % SAT)
}

/// Parse "1.5" BSTY into sats (up to 8 decimals).
pub fn parse_bsty(s: &str) -> Result<u64> {
    let s = s.trim();
    let bad = || Error::Amount("Enter an amount like 1.5".into());
    let (whole, frac) = s.split_once('.').unwrap_or((s, ""));
    if whole.is_empty() && frac.is_empty() || frac.len() > 8 || !whole.chars().chain(frac.chars()).all(|c| c.is_ascii_digit()) {
        return Err(bad());
    }
    let w: u64 = if whole.is_empty() { 0 } else { whole.parse().map_err(|_| bad())? };
    let f: u64 = format!("{frac:0<8}").parse().map_err(|_| bad())?;
    w.checked_mul(SAT).and_then(|x| x.checked_add(f)).ok_or_else(bad)
}

/// A new 12-word recovery phrase from the OS random generator.
pub fn new_mnemonic() -> Result<String> {
    let mut entropy = [0u8; 16];
    getrandom::getrandom(&mut entropy).map_err(|e| Error::Internal(format!("no randomness: {e}")))?;
    let m = bip39::Mnemonic::from_entropy(&entropy).map_err(|e| Error::Internal(e.to_string()))?;
    entropy.fill(0);
    Ok(m.to_string())
}

/// Normalise and check a recovery phrase (word list and checksum).
pub fn check_mnemonic(words: &str) -> Result<String> {
    let clean = words.split_whitespace().map(str::to_lowercase).collect::<Vec<_>>().join(" ");
    let m = bip39::Mnemonic::parse_in_normalized(bip39::Language::English, &clean)
        .map_err(|e| Error::Words(format!("Those recovery words aren't valid ({e}).")))?;
    if m.word_count() != 12 && m.word_count() != 24 {
        return Err(Error::Words("Enter 12 or 24 words.".into()));
    }
    Ok(m.to_string())
}

/// 0 = receive, 1 = change.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Chain {
    Receive = 0,
    Change = 1,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Utxo {
    pub txid: String,
    pub vout: u32,
    pub value: u64,
    pub address: String,
    pub confirmations: u32,
    /// None = unknown (unconfirmed, not yet indexed).
    pub inscriptions: Option<Vec<String>>,
    pub has_runes: Option<bool>,
}

impl Utxo {
    pub fn outpoint(&self) -> String {
        format!("{}:{}", self.txid, self.vout)
    }
    pub fn holds_assets(&self) -> bool {
        self.inscriptions.as_ref().map_or(false, |v| !v.is_empty()) || self.has_runes == Some(true)
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Balance {
    /// Confirmed BSTY that can be spent.
    pub spendable: u64,
    /// Unconfirmed BSTY on its way in (or this wallet's own unconfirmed change).
    pub pending: u64,
    /// BSTY sitting in outputs that hold inscriptions or runes (never spent as fees).
    pub in_assets: u64,
}

/// Everything learned from one sync; the app caches it for offline display.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct State {
    pub utxos: Vec<Utxo>,
    pub history: Vec<ApiTx>,
    pub balance: Balance,
    /// Highest used index on each chain (None = unused chain).
    pub used_receive: Option<u32>,
    pub used_change: Option<u32>,
    pub tip: u64,
    pub history_from: u64,
    pub synced_at: u64,
}

pub struct Wallet {
    secp: Secp256k1<All>,
    network: Network,
    account: Xpriv,
}

impl Wallet {
    pub fn from_mnemonic(words: &str, network: Network) -> Result<Self> {
        let words = check_mnemonic(words)?;
        let m = bip39::Mnemonic::parse_in_normalized(bip39::Language::English, &words)
            .map_err(|e| Error::Words(e.to_string()))?;
        let mut seed = m.to_seed("");
        let secp = Secp256k1::new();
        let master = Xpriv::new_master(network, &seed).map_err(|e| Error::Internal(e.to_string()))?;
        seed.fill(0);
        let coin = if network == Network::Bitcoin { 0 } else { 1 };
        let path = DerivationPath::from_str(&format!("m/86'/{coin}'/0'")).map_err(|e| Error::Internal(e.to_string()))?;
        let account = master.derive_priv(&secp, &path).map_err(|e| Error::Internal(e.to_string()))?;
        Ok(Self { secp, network, account })
    }

    pub fn network(&self) -> Network {
        self.network
    }

    pub(crate) fn secp(&self) -> &Secp256k1<All> {
        &self.secp
    }

    pub(crate) fn account(&self) -> &Xpriv {
        &self.account
    }

    fn keypair(&self, chain: Chain, index: u32) -> Result<Keypair> {
        let path = [
            ChildNumber::from_normal_idx(chain as u32).map_err(|e| Error::Internal(e.to_string()))?,
            ChildNumber::from_normal_idx(index).map_err(|e| Error::Internal(e.to_string()))?,
        ];
        let child = self.account.derive_priv(&self.secp, &path).map_err(|e| Error::Internal(e.to_string()))?;
        Ok(Keypair::from_secret_key(&self.secp, &child.private_key))
    }

    pub fn address(&self, chain: Chain, index: u32) -> Result<Address> {
        let kp = self.keypair(chain, index)?;
        let (xonly, _) = UntweakedPublicKey::from_keypair(&kp);
        Ok(Address::p2tr(&self.secp, xonly, None, KnownHrp::from(self.network)))
    }

    /// Parse and check an address for this network.
    pub fn parse_address(&self, s: &str) -> Result<Address> {
        Address::from_str(s.trim())
            .map_err(|_| Error::Address("That isn't a GlobalBoost address.".into()))?
            .require_network(self.network)
            .map_err(|_| Error::Address("That address is for a different network.".into()))
    }

    fn addresses(&self, chain: Chain, from: u32, count: u32) -> Result<Vec<(String, Chain, u32)>> {
        (from..from + count).map(|i| Ok((self.address(chain, i)?.to_string(), chain, i))).collect()
    }

    /// Gap-limit scan of both chains, then one full read of every address up to the gap.
    pub fn sync(&self, api: &Api) -> Result<State> {
        let info = api.info()?;
        let mut used = BTreeMap::new();
        for chain in [Chain::Receive, Chain::Change] {
            let mut from = 0u32;
            let mut last: Option<u32> = None;
            loop {
                let batch = self.addresses(chain, from, GAP)?;
                let list: Vec<String> = batch.iter().map(|b| b.0.clone()).collect();
                let touched = touched_addresses(api, &list)?;
                for (a, _, i) in &batch {
                    if touched.contains(a) {
                        last = Some(last.map_or(*i, |l| l.max(*i)));
                    }
                }
                match last {
                    Some(l) if l + GAP >= from + GAP => from += GAP, // something used in this batch: keep going
                    _ => break,
                }
                if from > 10_000 {
                    break;
                }
            }
            used.insert(chain, last);
        }
        let used_receive = used[&Chain::Receive];
        let used_change = used[&Chain::Change];
        let mut all = self.addresses(Chain::Receive, 0, used_receive.map_or(0, |u| u + 1) + GAP)?;
        all.extend(self.addresses(Chain::Change, 0, used_change.map_or(0, |u| u + 1) + GAP)?);
        let change: BTreeSet<String> = all.iter().filter(|a| a.1 == Chain::Change).map(|a| a.0.clone()).collect();
        let list: Vec<String> = all.iter().map(|a| a.0.clone()).collect();

        let mut utxos = Vec::new();
        let mut history: BTreeMap<String, ApiTx> = BTreeMap::new();
        for chunk in list.chunks(200) {
            for u in api.utxos(chunk)? {
                utxos.push(Utxo {
                    txid: u.txid,
                    vout: u.vout,
                    value: u.value,
                    address: u.address,
                    confirmations: u.confirmations,
                    has_runes: u.runes.as_ref().map(|r| r.as_object().map_or(false, |o| !o.is_empty())),
                    inscriptions: u.inscriptions,
                });
            }
            for t in api.history(chunk, 500)?.txs {
                history
                    .entry(t.txid.clone())
                    .and_modify(|e| {
                        e.delta += t.delta;
                        e.addresses.extend(t.addresses.iter().cloned());
                    })
                    .or_insert(t);
            }
        }
        utxos.sort_by(|a, b| a.outpoint().cmp(&b.outpoint()));
        utxos.dedup_by(|a, b| a.outpoint() == b.outpoint());
        let mut history: Vec<ApiTx> = history.into_values().collect();
        history.sort_by(|a, b| {
            let ha = a.height.unwrap_or(u64::MAX);
            let hb = b.height.unwrap_or(u64::MAX);
            hb.cmp(&ha).then(b.time.cmp(&a.time))
        });
        let mut balance = Balance::default();
        for u in &utxos {
            if u.holds_assets() {
                balance.in_assets += u.value;
            } else if spendable(u, &change) {
                balance.spendable += u.value;
            } else {
                balance.pending += u.value;
            }
        }
        Ok(State {
            utxos,
            history,
            balance,
            used_receive,
            used_change,
            tip: info.tip,
            history_from: info.history_from,
            synced_at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0),
        })
    }

    pub fn change_set(&self, state: &State) -> Result<BTreeSet<String>> {
        let n = state.used_change.map_or(0, |u| u + 1) + GAP;
        Ok(self.addresses(Chain::Change, 0, n)?.into_iter().map(|a| a.0).collect())
    }

    /// Plan a payment: which outputs to spend, the fee, and the change.
    pub fn plan_send(&self, state: &State, to: &str, amount: Option<u64>, fee_rate: f64) -> Result<SendPlan> {
        let dest = self.parse_address(to)?;
        if !(1.0..=1000.0).contains(&fee_rate) {
            return Err(Error::Amount("Choose a fee between 1 and 1000 sat/vB.".into()));
        }
        let change = self.change_set(state)?;
        let mut coins: Vec<&Utxo> = state.utxos.iter().filter(|u| !u.holds_assets() && spendable(u, &change)).collect();
        coins.sort_by(|a, b| b.value.cmp(&a.value).then(a.outpoint().cmp(&b.outpoint())));
        let available: u64 = coins.iter().map(|u| u.value).sum();
        let dest_len = dest.script_pubkey().len();
        let fee_for = |inputs: usize, with_change: bool| -> u64 {
            let vb = tx_vbytes(inputs, dest_len, with_change);
            (vb as f64 * fee_rate).ceil() as u64
        };
        let (picked, amount, fee, change_value) = match amount {
            None => {
                // send everything spendable
                let fee = fee_for(coins.len(), false);
                if coins.is_empty() || available <= fee + DUST {
                    return Err(Error::Funds { needed: fee + DUST, available });
                }
                (coins.clone(), available - fee, fee, 0)
            }
            Some(amount) => {
                if amount < DUST {
                    return Err(Error::Amount(format!("The smallest amount you can send is {}.", fmt_bsty(DUST))));
                }
                let mut picked = Vec::new();
                let mut total = 0u64;
                let mut done = None;
                for c in &coins {
                    picked.push(*c);
                    total += c.value;
                    let fee2 = fee_for(picked.len(), true);
                    if total >= amount + fee2 + DUST {
                        done = Some((fee2, total - amount - fee2));
                        break;
                    }
                    let fee1 = fee_for(picked.len(), false);
                    if total >= amount + fee1 {
                        // no room for a change output: the remainder goes to the fee
                        done = Some((total - amount, 0));
                        break;
                    }
                }
                let Some((fee, change_value)) = done else {
                    return Err(Error::Funds { needed: amount + fee_for(coins.len().max(1), true), available });
                };
                (picked, amount, fee, change_value)
            }
        };
        let change_index = state.used_change.map_or(0, |u| u + 1);
        Ok(SendPlan {
            to: dest.to_string(),
            amount,
            fee,
            change: change_value,
            change_address: if change_value > 0 { Some(self.address(Chain::Change, change_index)?.to_string()) } else { None },
            inputs: picked.into_iter().cloned().collect(),
            fee_rate,
        })
    }

    /// Build and sign a planned payment. Returns (txid, raw hex).
    pub fn sign(&self, state: &State, plan: &SendPlan) -> Result<(String, String)> {
        let dest = self.parse_address(&plan.to)?;
        let mut outputs = vec![TxOut { value: Amount::from_sat(plan.amount), script_pubkey: dest.script_pubkey() }];
        if let Some(ch) = &plan.change_address {
            let a = self.parse_address(ch)?;
            outputs.push(TxOut { value: Amount::from_sat(plan.change), script_pubkey: a.script_pubkey() });
        }
        self.sign_inputs(state, &plan.inputs, outputs)
    }

    /// Spend `inputs` (all from this wallet) into `outputs`, signing every input.
    pub fn sign_inputs(&self, state: &State, inputs: &[Utxo], outputs: Vec<TxOut>) -> Result<(String, String)> {
        let keys = self.key_index(state)?;
        let mut tx = Transaction {
            version: transaction::Version::TWO,
            lock_time: absolute::LockTime::ZERO,
            input: Vec::new(),
            output: outputs,
        };
        let mut prevouts = Vec::new();
        let mut signers = Vec::new();
        for u in inputs {
            let txid = Txid::from_str(&u.txid).map_err(|e| Error::Internal(e.to_string()))?;
            let addr = self.parse_address(&u.address)?;
            let (chain, index) = *keys
                .get(&u.address)
                .ok_or_else(|| Error::Internal(format!("{} isn't one of this wallet's addresses", u.address)))?;
            tx.input.push(TxIn {
                previous_output: OutPoint { txid, vout: u.vout },
                script_sig: ScriptBuf::new(),
                sequence: Sequence::ENABLE_RBF_NO_LOCKTIME,
                witness: Witness::new(),
            });
            prevouts.push(TxOut { value: Amount::from_sat(u.value), script_pubkey: addr.script_pubkey() });
            signers.push(self.keypair(chain, index)?);
        }
        let mut cache = SighashCache::new(&tx);
        let mut witnesses = Vec::new();
        for (i, kp) in signers.iter().enumerate() {
            let sighash = cache
                .taproot_key_spend_signature_hash(i, &Prevouts::All(&prevouts), TapSighashType::Default)
                .map_err(|e| Error::Internal(e.to_string()))?;
            let tweaked = kp.tap_tweak(&self.secp, None).to_keypair();
            let msg = Message::from_digest(sighash.to_byte_array());
            let sig = self.secp.sign_schnorr_no_aux_rand(&msg, &tweaked);
            let tap = bitcoin::taproot::Signature { signature: sig, sighash_type: TapSighashType::Default };
            witnesses.push(Witness::p2tr_key_spend(&tap));
        }
        drop(cache);
        for (input, w) in tx.input.iter_mut().zip(witnesses) {
            input.witness = w;
        }
        Ok((tx.compute_txid().to_string(), bitcoin::consensus::encode::serialize_hex(&tx)))
    }

    /// Send one inscription (the whole output that holds it) to `to`, paying the fee
    /// from other spendable BSTY. The inscription's output goes first, so it lands on
    /// the recipient's first output.
    pub fn plan_send_inscription(&self, state: &State, outpoint: &str, to: &str, fee_rate: f64) -> Result<(Vec<Utxo>, Vec<TxOut>, u64)> {
        let dest = self.parse_address(to)?;
        if !(1.0..=1000.0).contains(&fee_rate) {
            return Err(Error::Amount("Choose a fee between 1 and 1000 sat/vB.".into()));
        }
        let asset = state
            .utxos
            .iter()
            .find(|u| u.outpoint() == outpoint)
            .ok_or_else(|| Error::Internal("That inscription isn't in this wallet any more.".into()))?
            .clone();
        if asset.confirmations == 0 {
            return Err(Error::Amount("Wait for the inscription to confirm before sending it.".into()));
        }
        let change = self.change_set(state)?;
        let mut coins: Vec<&Utxo> = state.utxos.iter().filter(|u| !u.holds_assets() && spendable(u, &change)).collect();
        coins.sort_by(|a, b| b.value.cmp(&a.value));
        let dest_len = dest.script_pubkey().len();
        let vb = |extra_inputs: usize, with_change: bool| tx_vbytes(1 + extra_inputs, dest_len, with_change);
        let mut inputs = vec![asset.clone()];
        let mut total = 0u64;
        let change_index = state.used_change.map_or(0, |u| u + 1);
        let change_addr = self.address(Chain::Change, change_index)?;
        for c in coins.iter() {
            inputs.push((*c).clone());
            total += c.value;
            let fee2 = (vb(inputs.len() - 1, true) as f64 * fee_rate).ceil() as u64;
            let fee1 = (vb(inputs.len() - 1, false) as f64 * fee_rate).ceil() as u64;
            if total >= fee2 + DUST {
                let outputs = vec![
                    TxOut { value: Amount::from_sat(asset.value), script_pubkey: dest.script_pubkey() },
                    TxOut { value: Amount::from_sat(total - fee2), script_pubkey: change_addr.script_pubkey() },
                ];
                return Ok((inputs, outputs, fee2));
            }
            if total >= fee1 {
                let outputs = vec![TxOut { value: Amount::from_sat(asset.value), script_pubkey: dest.script_pubkey() }];
                return Ok((inputs, outputs, total));
            }
        }
        let needed = (vb(1, true) as f64 * fee_rate).ceil() as u64;
        Err(Error::Funds { needed, available: total })
    }

    /// address -> (chain, index) for every address up to the gap on both chains.
    fn key_index(&self, state: &State) -> Result<BTreeMap<String, (Chain, u32)>> {
        let mut m = BTreeMap::new();
        for (chain, used) in [(Chain::Receive, state.used_receive), (Chain::Change, state.used_change)] {
            let n = used.map_or(0, |u| u + 1) + GAP;
            for (a, c, i) in self.addresses(chain, 0, n)? {
                m.insert(a, (c, i));
            }
        }
        Ok(m)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SendPlan {
    pub to: String,
    pub amount: u64,
    pub fee: u64,
    pub change: u64,
    pub change_address: Option<String>,
    pub inputs: Vec<Utxo>,
    pub fee_rate: f64,
}

/// Confirmed outputs without assets, or this wallet's own unconfirmed change.
fn spendable(u: &Utxo, change: &BTreeSet<String>) -> bool {
    if u.confirmations > 0 {
        u.inscriptions.is_some()
    } else {
        change.contains(&u.address)
    }
}

/// Virtual size of a transaction spending `inputs` P2TR key-path inputs to one
/// destination (script of `dest_len` bytes), plus an optional P2TR change output.
pub fn tx_vbytes(inputs: usize, dest_len: usize, with_change: bool) -> u64 {
    // overhead 10.5 vB (version, counts, locktime, segwit marker), input 57.5 vB,
    // output 8 + 1 + script bytes; rounded up
    let mut wu = 42 + inputs as u64 * 230 + (9 + dest_len as u64) * 4;
    if with_change {
        wu += 43 * 4;
    }
    wu.div_ceil(4)
}

fn touched_addresses(api: &Api, list: &[String]) -> Result<BTreeSet<String>> {
    let mut used = BTreeSet::new();
    for u in api.utxos(list)? {
        used.insert(u.address);
    }
    for t in api.history(list, 500)?.txs {
        used.extend(t.addresses);
    }
    Ok(used)
}

#[cfg(test)]
mod tests {
    use super::*;

    // BIP86 test vector: "abandon abandon … about", m/86'/0'/0'/0/0 and /1/0.
    const ABANDON: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

    fn program(a: &Address) -> String {
        let spk = a.script_pubkey();
        spk.as_bytes()[2..].iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn bip86_vectors_with_bsty_prefix() {
        let w = Wallet::from_mnemonic(ABANDON, Network::Bitcoin).unwrap();
        let a = w.address(Chain::Receive, 0).unwrap();
        assert!(a.to_string().starts_with("gb1p"), "{a}");
        // bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr
        assert_eq!(program(&a), "a60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c");
        let b = w.address(Chain::Receive, 1).unwrap();
        // bc1p4qhjn9zdvkux4e44uhx8tc55attvtyu358kutcqkudyccelu0was9fqzwh
        assert_eq!(program(&b), "a82f29944d65b86ae6b5e5cc75e294ead6c59391a1edc5e016e3498c67fc7bbb");
        let c = w.address(Chain::Change, 0).unwrap();
        // bc1p3qkhfews2uk44qtvauqyr2ttdsw7svhkl9nkm9s9c3x4ax5h60wqwruhk7
        assert_eq!(program(&c), "882d74e5d0572d5a816cef0041a96b6c1de832f6f9676d9605c44d5e9a97d3dc");
        let r = Wallet::from_mnemonic(ABANDON, Network::Regtest).unwrap();
        assert!(r.address(Chain::Receive, 0).unwrap().to_string().starts_with("gbrt1p"));
    }

    #[test]
    fn mnemonics() {
        let m = new_mnemonic().unwrap();
        assert_eq!(m.split(' ').count(), 12);
        assert_eq!(check_mnemonic(&m.to_uppercase()).unwrap(), m);
        assert!(check_mnemonic("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon").is_err());
        assert!(check_mnemonic("hello world").is_err());
    }

    #[test]
    fn amounts() {
        assert_eq!(parse_bsty("1.5").unwrap(), 150_000_000);
        assert_eq!(parse_bsty("0.00000001").unwrap(), 1);
        assert_eq!(parse_bsty(".25").unwrap(), 25_000_000);
        assert!(parse_bsty("1.123456789").is_err());
        assert!(parse_bsty("abc").is_err());
        assert!(parse_bsty("").is_err());
        assert_eq!(fmt_bsty(150_000_001), "1.50000001 BSTY");
    }

    fn state_with(w: &Wallet, utxos: Vec<(u64, u32, Option<Vec<String>>, Chain)>) -> State {
        let utxos = utxos
            .into_iter()
            .enumerate()
            .map(|(i, (value, confirmations, inscriptions, chain))| Utxo {
                txid: format!("{:064x}", i + 1),
                vout: 0,
                value,
                address: w.address(chain, 0).unwrap().to_string(),
                confirmations,
                inscriptions,
                has_runes: Some(false),
            })
            .collect();
        State { utxos, used_receive: Some(0), used_change: Some(0), ..Default::default() }
    }

    #[test]
    fn coin_selection_skips_inscriptions_and_unknown_outputs() {
        let w = Wallet::from_mnemonic(ABANDON, Network::Bitcoin).unwrap();
        let to = w.address(Chain::Receive, 5).unwrap().to_string();
        let st = state_with(
            &w,
            vec![
                (10_000, 3, Some(vec!["x".repeat(64) + "i0"]), Chain::Receive), // inscription: never spent
                (500_000_000, 0, None, Chain::Receive),                          // someone's unconfirmed payment
                (100_000_000, 5, Some(vec![]), Chain::Receive),
                (20_000_000, 0, None, Chain::Change), // own unconfirmed change: fine
            ],
        );
        let plan = w.plan_send(&st, &to, Some(110_000_000), 2.0).unwrap();
        let ins: Vec<u64> = plan.inputs.iter().map(|u| u.value).collect();
        assert_eq!(ins, vec![100_000_000, 20_000_000]);
        assert!(plan.change > 0 && plan.fee > 0);
        assert_eq!(plan.amount + plan.fee + plan.change, 120_000_000);
        // too much: the inscription and the unconfirmed payment don't count
        match w.plan_send(&st, &to, Some(130_000_000), 2.0) {
            Err(Error::Funds { available, .. }) => assert_eq!(available, 120_000_000),
            other => panic!("{other:?}"),
        }
        // send max
        let max = w.plan_send(&st, &to, None, 2.0).unwrap();
        assert_eq!(max.amount + max.fee, 120_000_000);
        assert_eq!(max.change, 0);
        // signs and serialises
        let (txid, hex) = w.sign(&st, &plan).unwrap();
        assert_eq!(txid.len(), 64);
        assert!(hex.starts_with("02000000"));
    }

    #[test]
    fn inscription_send_puts_the_inscription_first() {
        let w = Wallet::from_mnemonic(ABANDON, Network::Bitcoin).unwrap();
        let st = state_with(&w, vec![(10_000, 3, Some(vec!["a".repeat(64) + "i0"]), Chain::Receive), (5_000_000, 2, Some(vec![]), Chain::Receive)]);
        let dest = w.address(Chain::Receive, 9).unwrap().to_string();
        let op = st.utxos[0].outpoint();
        let (inputs, outputs, fee) = w.plan_send_inscription(&st, &op, &dest, 3.0).unwrap();
        assert_eq!(inputs[0].outpoint(), op);
        assert_eq!(outputs[0].value.to_sat(), 10_000);
        assert!(fee > 0 && outputs.len() == 2);
        assert_eq!(inputs.iter().map(|u| u.value).sum::<u64>(), outputs.iter().map(|o| o.value.to_sat()).sum::<u64>() + fee);
    }

    #[test]
    fn vbytes() {
        // 1 input, 1 P2TR output (34-byte script), no change: 10.5 + 57.5 + 43 = 111
        assert_eq!(tx_vbytes(1, 34, false), 111);
        assert_eq!(tx_vbytes(2, 34, true), 212);
    }

    #[test]
    fn rejects_foreign_addresses() {
        let w = Wallet::from_mnemonic(ABANDON, Network::Bitcoin).unwrap();
        assert!(w.parse_address("bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr").is_err());
        assert!(w.parse_address("hello").is_err());
    }
}
