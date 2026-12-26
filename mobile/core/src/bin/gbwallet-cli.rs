//! Test driver for the wallet core (used by CI against a regtest node).
//!
//!   GBW_WORDS="…12 words…" gbwallet-cli <server> <main|regtest> address [receive|change] [index]
//!   … sync
//!   … send <address> <amount BSTY|max> <sat/vB>
//!   … send-inscription <inscription id> <address> <sat/vB>
//!   … inscribe <file> <content type> <sat/vB> <reveal index>
//!   … address vault                     (the inscription vault address)
//!   … move-to-vault <sat/vB>            (inscriptions in the payment wallet → vault)
//!   … vault-sweep <sat/vB>              (plain BSTY in the vault → payment wallet)
//!   … send-inscriptions <address> <sat/vB> <id> [id …]
//!   gbwallet-cli new-words

use bitcoin::Network;
use gbwallet::{parse_bsty, Api, Chain, Wallet};
use serde_json::json;

fn main() {
    if let Err(e) = run() {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("new-words") {
        println!("{}", gbwallet::new_mnemonic()?);
        return Ok(());
    }
    let [server, net, cmd, rest @ ..] = args.as_slice() else {
        return Err("usage: gbwallet-cli <server> <main|regtest> <address|sync|send|send-inscription> …".into());
    };
    let network = match net.as_str() {
        "main" => Network::Bitcoin,
        "regtest" => Network::Regtest,
        _ => return Err("network must be main or regtest".into()),
    };
    let words = std::env::var("GBW_WORDS").map_err(|_| "set GBW_WORDS")?;
    let wallet = Wallet::from_mnemonic(&words, network)?;
    let api = Api::new(server);
    match cmd.as_str() {
        "address" => {
            let chain = match rest.first().map(String::as_str) {
                Some("change") => Chain::Change,
                Some("vault") => Chain::Vault,
                _ => Chain::Receive,
            };
            let index = rest.get(1).map(|s| s.parse()).transpose()?.unwrap_or(0);
            println!("{}", wallet.address(chain, index)?);
        }
        "sync" => {
            let st = wallet.sync(&api)?;
            println!(
                "{}",
                json!({
                    "spendable": st.balance.spendable, "pending": st.balance.pending, "inAssets": st.balance.in_assets,
                    "inVault": st.balance.in_vault, "strayAssets": st.balance.stray_assets,
                    "utxos": st.utxos.len(), "history": st.history.len(),
                    "usedReceive": st.used_receive, "usedChange": st.used_change, "usedVault": st.used_vault,
                    "inscriptions": st.utxos.iter().filter_map(|u| u.inscriptions.clone()).flatten().collect::<Vec<_>>(),
                    "vaultInscriptions": st.utxos.iter().filter(|u| u.vault).filter_map(|u| u.inscriptions.clone()).flatten().collect::<Vec<_>>(),
                })
            );
        }
        "send" => {
            let [to, amount, fee] = rest else { return Err("send <address> <amount|max> <sat/vB>".into()) };
            let st = wallet.sync(&api)?;
            let amount = if amount == "max" { None } else { Some(parse_bsty(amount)?) };
            let plan = wallet.plan_send(&st, to, amount, fee.parse()?)?;
            let (txid, hex) = wallet.sign(&st, &plan)?;
            let sent = api.broadcast(&hex)?;
            assert_eq!(sent, txid, "server txid differs");
            println!("{}", json!({ "txid": txid, "amount": plan.amount, "fee": plan.fee, "change": plan.change, "inputs": plan.inputs.len() }));
        }
        "send-inscription" => {
            let [id, to, fee] = rest else { return Err("send-inscription <inscription id> <address> <sat/vB>".into()) };
            let st = wallet.sync(&api)?;
            let utxo = st
                .utxos
                .iter()
                .find(|u| u.inscriptions.as_ref().map_or(false, |v| v.contains(id)))
                .ok_or("that inscription isn't in this wallet")?
                .clone();
            let (inputs, outputs, fee) = wallet.plan_send_inscription(&st, &utxo.outpoint(), to, fee.parse()?)?;
            let (txid, hex) = wallet.sign_inputs(&st, &inputs, outputs)?;
            api.broadcast(&hex)?;
            println!("{}", json!({ "txid": txid, "fee": fee }));
        }
        "move-to-vault" | "vault-sweep" => {
            let [fee] = rest else { return Err(format!("{cmd} <sat/vB>").into()) };
            let st = wallet.sync(&api)?;
            let (inputs, outputs, fee) = if cmd == "move-to-vault" {
                wallet.plan_move_to_vault(&st, fee.parse()?)?
            } else {
                wallet.plan_vault_sweep(&st, fee.parse()?)?
            };
            let n = inputs.len();
            let (txid, hex) = wallet.sign_inputs(&st, &inputs, outputs)?;
            api.broadcast(&hex)?;
            println!("{}", json!({ "txid": txid, "fee": fee, "inputs": n }));
        }
        "send-inscriptions" => {
            let [to, fee, ids @ ..] = rest else { return Err("send-inscriptions <address> <sat/vB> <id> [id …]".into()) };
            let st = wallet.sync(&api)?;
            let mut ops = Vec::new();
            for id in ids {
                let u = st
                    .utxos
                    .iter()
                    .find(|u| u.inscriptions.as_ref().map_or(false, |v| v.contains(id)))
                    .ok_or_else(|| format!("{id} isn't in this wallet"))?;
                ops.push(u.outpoint());
            }
            let (inputs, outputs, fee) = wallet.plan_send_inscriptions(&st, &ops, to, fee.parse()?)?;
            let (txid, hex) = wallet.sign_inputs(&st, &inputs, outputs)?;
            api.broadcast(&hex)?;
            println!("{}", json!({ "txid": txid, "fee": fee }));
        }
        "inscribe" => {
            let [file, ctype, fee, index] = rest else { return Err("inscribe <file> <content type> <sat/vB> <reveal index>".into()) };
            let body = std::fs::read(file)?;
            let st = wallet.sync(&api)?;
            let plan = wallet.plan_inscription(&st, ctype, &body, fee.parse()?, index.parse()?)?;
            let signed = wallet.sign_inscription(&st, &plan, &body)?;
            let c = api.broadcast(&signed.commit_hex)?;
            assert_eq!(c, signed.commit_txid);
            let r = api.broadcast(&signed.reveal_hex)?;
            assert_eq!(r, signed.reveal_txid);
            println!("{}", json!({ "id": signed.inscription_id, "commit": c, "reveal": r, "total": plan.total, "destination": plan.destination }));
        }
        _ => return Err(format!("unknown command {cmd}").into()),
    }
    Ok(())
}
