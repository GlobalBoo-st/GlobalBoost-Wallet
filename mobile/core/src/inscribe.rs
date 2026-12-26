//! Inscribing: the ord envelope, and the commit and reveal transactions, built and
//! signed on the device (the same construction as bsty-ord's `wallet inscribe`).
//!
//!   reveal script = <reveal key> OP_CHECKSIG OP_FALSE OP_IF "ord" 1 <content type> 0 <body chunks…> OP_ENDIF
//!   commit        = a normal payment from this wallet to the Taproot address of that script
//!   reveal        = spends the commit through the script, sending the postage to this wallet
//!
//! The reveal key is derived from the wallet (account path /2/<index>), so an
//! unfinished inscription can always be completed or recovered from the 12 words.

use crate::{Error, Result, SendPlan, State, Wallet};
use bitcoin::blockdata::opcodes;
use bitcoin::hashes::Hash;
use bitcoin::key::{Keypair, UntweakedPublicKey};
use bitcoin::script::{self, PushBytes};
use bitcoin::secp256k1::Message;
use bitcoin::sighash::{Prevouts, SighashCache, TapSighashType};
use bitcoin::taproot::{LeafVersion, TapLeafHash, TaprootBuilder};
use bitcoin::{absolute, transaction, Address, Amount, KnownHrp, OutPoint, ScriptBuf, Sequence, Transaction, TxIn, TxOut, Txid, Witness};
use serde::{Deserialize, Serialize};
use std::str::FromStr;

pub const POSTAGE: u64 = 10_000;
pub const MAX_BODY: usize = 389_000;
const MAX_ELEMENT: usize = 520;

/// Everything needed to finish (or recover) an inscription after the commit is sent.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InscriptionPlan {
    pub commit: SendPlan,
    pub commit_address: String,
    pub reveal_index: u32,
    pub reveal_fee: u64,
    pub postage: u64,
    pub destination: String,
    /// Commit fee + reveal fee + postage.
    pub total: u64,
    pub content_type: String,
    pub size: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignedInscription {
    pub commit_txid: String,
    pub commit_hex: String,
    pub reveal_txid: String,
    pub reveal_hex: String,
    pub inscription_id: String,
}

fn push(b: script::Builder, data: &[u8]) -> Result<script::Builder> {
    let p: &PushBytes = data.try_into().map_err(|_| Error::Internal("script element too large".into()))?;
    Ok(b.push_slice(p))
}

/// `<key> OP_CHECKSIG` followed by the ord envelope.
pub fn reveal_script(key: &UntweakedPublicKey, content_type: &str, body: &[u8]) -> Result<ScriptBuf> {
    let mut b = script::Builder::new()
        .push_slice(key.serialize())
        .push_opcode(opcodes::all::OP_CHECKSIG)
        .push_opcode(opcodes::OP_FALSE)
        .push_opcode(opcodes::all::OP_IF);
    b = push(b, b"ord")?;
    b = push(b, &[1])?; // content type tag
    b = push(b, content_type.as_bytes())?;
    b = push(b, &[])?; // body tag
    for chunk in body.chunks(MAX_ELEMENT) {
        b = push(b, chunk)?;
    }
    Ok(b.push_opcode(opcodes::all::OP_ENDIF).into_script())
}

pub fn check_content(content_type: &str, body: &[u8]) -> Result<()> {
    if body.is_empty() {
        return Err(Error::Amount("There's nothing to inscribe.".into()));
    }
    if body.len() > MAX_BODY {
        return Err(Error::Amount(format!("That's {} KB. The most one inscription can hold is 389 KB.", body.len().div_ceil(1000))));
    }
    if content_type.is_empty() || content_type.len() > 100 || !content_type.is_ascii() || !content_type.contains('/') {
        return Err(Error::Amount("Unknown content type.".into()));
    }
    Ok(())
}

impl Wallet {
    fn reveal_keypair(&self, index: u32) -> Result<Keypair> {
        use bitcoin::bip32::ChildNumber;
        let path = [
            ChildNumber::from_normal_idx(2).map_err(|e| Error::Internal(e.to_string()))?,
            ChildNumber::from_normal_idx(index).map_err(|e| Error::Internal(e.to_string()))?,
        ];
        let child = self.account().derive_priv(self.secp(), &path).map_err(|e| Error::Internal(e.to_string()))?;
        Ok(Keypair::from_secret_key(self.secp(), &child.private_key))
    }

    /// (script, commit address, control block bytes) for one inscription.
    fn reveal_parts(&self, index: u32, content_type: &str, body: &[u8]) -> Result<(ScriptBuf, Address, Vec<u8>, Keypair)> {
        let kp = self.reveal_keypair(index)?;
        let (xonly, _) = UntweakedPublicKey::from_keypair(&kp);
        let script = reveal_script(&xonly, content_type, body)?;
        let info = TaprootBuilder::new()
            .add_leaf(0, script.clone())
            .map_err(|e| Error::Internal(e.to_string()))?
            .finalize(self.secp(), xonly)
            .map_err(|_| Error::Internal("taproot finalize failed".into()))?;
        let control = info
            .control_block(&(script.clone(), LeafVersion::TapScript))
            .ok_or_else(|| Error::Internal("no control block".into()))?;
        let address = Address::p2tr_tweaked(info.output_key(), KnownHrp::from(self.network()));
        Ok((script, address, control.serialize(), kp))
    }

    /// Plan an inscription: the commit payment, the reveal fee, the postage and the total.
    /// `reveal_index` must be one this wallet hasn't used for another inscription.
    pub fn plan_inscription(&self, state: &State, content_type: &str, body: &[u8], fee_rate: f64, reveal_index: u32) -> Result<InscriptionPlan> {
        check_content(content_type, body)?;
        if !(1.0..=1000.0).contains(&fee_rate) {
            return Err(Error::Amount("Choose a fee between 1 and 1000 sat/vB.".into()));
        }
        let (script, commit_address, control, kp) = self.reveal_parts(reveal_index, content_type, body)?;
        // New inscriptions go straight to the vault.
        let destination = self.vault_address()?;
        // size the reveal with a dummy signature of the right length
        let reveal = reveal_tx(Txid::all_zeros(), 0, &destination, POSTAGE, &script, &control, &[0u8; 64]);
        let reveal_fee = (reveal.vsize() as f64 * fee_rate).ceil() as u64;
        let _ = kp;
        let commit = self.plan_send(state, &commit_address.to_string(), Some(POSTAGE + reveal_fee), fee_rate)?;
        Ok(InscriptionPlan {
            total: commit.fee + reveal_fee + POSTAGE,
            commit,
            commit_address: commit_address.to_string(),
            reveal_index,
            reveal_fee,
            postage: POSTAGE,
            destination: destination.to_string(),
            content_type: content_type.to_string(),
            size: body.len(),
        })
    }

    /// Sign the commit and the reveal. Broadcast the commit first, then the reveal.
    pub fn sign_inscription(&self, state: &State, plan: &InscriptionPlan, body: &[u8]) -> Result<SignedInscription> {
        let (script, commit_address, control, kp) = self.reveal_parts(plan.reveal_index, &plan.content_type, body)?;
        if commit_address.to_string() != plan.commit_address || plan.commit.to != plan.commit_address {
            return Err(Error::Internal("the inscription plan doesn't match its content".into()));
        }
        let (commit_txid, commit_hex) = self.sign(state, &plan.commit)?;
        let destination = self.parse_address(&plan.destination)?;
        let commit_value = POSTAGE + plan.reveal_fee;
        let (reveal_txid, reveal_hex) =
            self.sign_reveal(&commit_txid, 0, commit_value, &commit_address, &destination, &script, &control, &kp)?;
        Ok(SignedInscription { inscription_id: format!("{reveal_txid}i0"), commit_txid, commit_hex, reveal_txid, reveal_hex })
    }

    /// Rebuild and sign only the reveal (to finish an inscription whose commit is already sent).
    pub fn resign_reveal(&self, plan: &InscriptionPlan, body: &[u8], commit_txid: &str) -> Result<(String, String)> {
        let (script, commit_address, control, kp) = self.reveal_parts(plan.reveal_index, &plan.content_type, body)?;
        let destination = self.parse_address(&plan.destination)?;
        self.sign_reveal(commit_txid, 0, POSTAGE + plan.reveal_fee, &commit_address, &destination, &script, &control, &kp)
    }

    #[allow(clippy::too_many_arguments)]
    fn sign_reveal(
        &self,
        commit_txid: &str,
        vout: u32,
        commit_value: u64,
        commit_address: &Address,
        destination: &Address,
        script: &ScriptBuf,
        control: &[u8],
        kp: &Keypair,
    ) -> Result<(String, String)> {
        let txid = Txid::from_str(commit_txid).map_err(|e| Error::Internal(e.to_string()))?;
        let mut tx = reveal_tx(txid, vout, destination, POSTAGE, script, control, &[]);
        tx.input[0].witness = Witness::new();
        let prevouts = [TxOut { value: Amount::from_sat(commit_value), script_pubkey: commit_address.script_pubkey() }];
        let sighash = SighashCache::new(&tx)
            .taproot_script_spend_signature_hash(0, &Prevouts::All(&prevouts), TapLeafHash::from_script(script, LeafVersion::TapScript), TapSighashType::Default)
            .map_err(|e| Error::Internal(e.to_string()))?;
        let sig = self.secp().sign_schnorr_no_aux_rand(&Message::from_digest(sighash.to_byte_array()), kp);
        let mut w = Witness::new();
        w.push(bitcoin::taproot::Signature { signature: sig, sighash_type: TapSighashType::Default }.to_vec());
        w.push(script.as_bytes());
        w.push(control);
        tx.input[0].witness = w;
        Ok((tx.compute_txid().to_string(), bitcoin::consensus::encode::serialize_hex(&tx)))
    }
}

fn reveal_tx(txid: Txid, vout: u32, destination: &Address, postage: u64, script: &ScriptBuf, control: &[u8], sig: &[u8]) -> Transaction {
    let mut w = Witness::new();
    if !sig.is_empty() {
        w.push(sig);
        w.push(script.as_bytes());
        w.push(control);
    }
    Transaction {
        version: transaction::Version::TWO,
        lock_time: absolute::LockTime::ZERO,
        input: vec![TxIn { previous_output: OutPoint { txid, vout }, script_sig: ScriptBuf::new(), sequence: Sequence::ENABLE_RBF_NO_LOCKTIME, witness: w }],
        output: vec![TxOut { value: Amount::from_sat(postage), script_pubkey: destination.script_pubkey() }],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Chain, Utxo, GAP};
    use bitcoin::Network;

    const ABANDON: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

    #[test]
    fn envelope_layout() {
        let w = Wallet::from_mnemonic(ABANDON, Network::Bitcoin).unwrap();
        let kp = w.reveal_keypair(0).unwrap();
        let (x, _) = UntweakedPublicKey::from_keypair(&kp);
        let s = reveal_script(&x, "text/plain;charset=utf-8", b"gm").unwrap();
        let b = s.as_bytes();
        assert_eq!(b[0], 32); // push 32-byte key
        assert_eq!(b[33], 0xac); // OP_CHECKSIG
        assert_eq!(&b[34..36], &[0x00, 0x63]); // OP_FALSE OP_IF
        assert_eq!(&b[36..40], &[3, b'o', b'r', b'd']);
        assert_eq!(*b.last().unwrap(), 0x68); // OP_ENDIF
        // a 1,200-byte body is split into 520-byte pushes
        let big = reveal_script(&x, "image/png", &vec![7u8; 1200]).unwrap();
        let pushes = big.instructions().filter(|i| matches!(i, Ok(bitcoin::script::Instruction::PushBytes(p)) if p.len() == 520)).count();
        assert_eq!(pushes, 2);
    }

    #[test]
    fn plan_and_sign() {
        let w = Wallet::from_mnemonic(ABANDON, Network::Bitcoin).unwrap();
        let st = State {
            utxos: vec![Utxo {
                txid: format!("{:064x}", 1),
                vout: 0,
                value: 100_000_000,
                address: w.address(Chain::Receive, 0).unwrap().to_string(),
                confirmations: 6,
                inscriptions: Some(vec![]),
                has_runes: Some(false),
                vault: false,
            }],
            used_receive: Some(0),
            used_change: None,
            ..Default::default()
        };
        let body = b"hello from the GlobalBoost Android wallet";
        let p = w.plan_inscription(&st, "text/plain;charset=utf-8", body, 2.0, 0).unwrap();
        assert_eq!(p.commit.amount, POSTAGE + p.reveal_fee);
        assert_eq!(p.total, p.commit.fee + p.reveal_fee + POSTAGE);
        assert!(p.commit_address.starts_with("gb1p"));
        assert_eq!(p.destination, w.vault_address().unwrap().to_string());
        let s = w.sign_inscription(&st, &p, body).unwrap();
        assert_eq!(s.inscription_id, format!("{}i0", s.reveal_txid));
        // the reveal spends output 0 of the commit
        let reveal: Transaction = bitcoin::consensus::encode::deserialize_hex(&s.reveal_hex).unwrap();
        assert_eq!(reveal.input[0].previous_output.txid.to_string(), s.commit_txid);
        assert_eq!(reveal.input[0].witness.len(), 3);
        assert_eq!(reveal.output[0].value.to_sat(), POSTAGE);
        // the estimate matched the real size
        assert!(((reveal.vsize() as f64) * 2.0).ceil() as u64 <= p.reveal_fee + 2);
        // a different body can't be signed with this plan
        assert!(w.sign_inscription(&st, &p, b"other").is_err());
        let _ = GAP;
    }

    #[test]
    fn limits() {
        assert!(check_content("text/plain", b"").is_err());
        assert!(check_content("text/plain", &vec![0u8; MAX_BODY + 1]).is_err());
        assert!(check_content("nonsense", b"x").is_err());
        assert!(check_content("image/png", b"x").is_ok());
    }
}
