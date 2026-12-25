//! Client for the BSTY Ordinals light-wallet API (`/api/wallet/*` on ordinals.globalboo.st).

use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

pub const DEFAULT_SERVER: &str = "https://ordinals.globalboo.st";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    pub tip: u64,
    pub history_from: u64,
    pub indexed: u64,
    pub ready: bool,
    pub fees: Fees,
    pub postage: u64,
    pub max_inscription_bytes: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Fees {
    pub economy: f64,
    pub normal: f64,
    pub fast: f64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct ApiUtxo {
    pub txid: String,
    pub vout: u32,
    pub value: u64,
    pub address: String,
    #[serde(default)]
    pub confirmations: u32,
    /// null = unconfirmed, not yet known
    pub inscriptions: Option<Vec<String>>,
    pub runes: Option<Value>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct ApiTx {
    pub txid: String,
    pub height: Option<u64>,
    #[serde(default)]
    pub confirmations: u64,
    /// Net change to the queried addresses, in sats.
    pub delta: i64,
    #[serde(default)]
    pub time: u64,
    #[serde(default)]
    pub addresses: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct History {
    pub txs: Vec<ApiTx>,
    #[serde(default)]
    pub history_from: u64,
}

#[derive(Deserialize)]
struct UtxoList {
    utxos: Vec<ApiUtxo>,
}

pub struct Api {
    base: String,
    agent: ureq::Agent,
}

impl Api {
    pub fn new(base: &str) -> Self {
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout(Duration::from_secs(60))
            .user_agent(concat!("GlobalBoost-Android/", env!("CARGO_PKG_VERSION")))
            .build();
        Self { base: base.trim_end_matches('/').to_string(), agent }
    }

    fn url(&self, path: &str) -> String {
        format!("{}/api/wallet/{path}", self.base)
    }

    fn read<T: serde::de::DeserializeOwned>(r: std::result::Result<ureq::Response, ureq::Error>) -> Result<T> {
        match r {
            Ok(resp) => resp.into_json::<T>().map_err(|e| Error::Api(format!("unexpected answer: {e}"))),
            Err(ureq::Error::Status(code, resp)) => {
                let msg = resp
                    .into_json::<Value>()
                    .ok()
                    .and_then(|v| v.get("error").and_then(Value::as_str).map(str::to_string))
                    .unwrap_or_else(|| format!("HTTP {code}"));
                Err(Error::Api(msg))
            }
            Err(e) => Err(Error::Api(format!("can't reach the wallet server: {e}"))),
        }
    }

    pub fn info(&self) -> Result<Info> {
        match self.agent.get(&self.url("info")).call() {
            // An older BSTY Ordinals server answers 404 for every /api/wallet path.
            Err(ureq::Error::Status(404, _)) => Err(Error::Api(
                "this server doesn't have the wallet service yet. It needs BSTY Ordinals 0.4.0 or newer".into(),
            )),
            r => Self::read(r),
        }
    }

    pub fn utxos(&self, addresses: &[String]) -> Result<Vec<ApiUtxo>> {
        let l: UtxoList = Self::read(self.agent.post(&self.url("utxos")).send_json(json!({ "addresses": addresses })))?;
        Ok(l.utxos)
    }

    pub fn history(&self, addresses: &[String], limit: u32) -> Result<History> {
        Self::read(self.agent.post(&self.url("history")).send_json(json!({ "addresses": addresses, "limit": limit })))
    }

    /// Relay a signed transaction. Returns its txid.
    pub fn broadcast(&self, hex: &str) -> Result<String> {
        let v: Value = Self::read(self.agent.post(&self.url("broadcast")).send_json(json!({ "hex": hex })))?;
        v.get("txid").and_then(Value::as_str).map(str::to_string).ok_or_else(|| Error::Api("no txid in the answer".into()))
    }

    pub fn tx_confirmations(&self, txid: &str) -> Result<u64> {
        let v: Value = Self::read(self.agent.get(&self.url(&format!("tx/{txid}"))).call())?;
        Ok(v.get("confirmations").and_then(Value::as_u64).unwrap_or(0))
    }
}
