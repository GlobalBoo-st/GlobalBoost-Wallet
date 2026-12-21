//! GlobalBoost desktop core.
//!
//! Everything here is `std`-only so it builds and tests anywhere, independent
//! of the Tauri shell:
//!
//! * [`log`]   – parser for cpuminer-opt (26.1) console output
//! * [`miner`] – miner state machine, session totals, launch-config validation and argv
//! * [`cpu`]   – CPU feature detection and cpuminer build selection
//! * [`addr`]  – BSTY address checks (Base58Check + bech32, with SHA-256)
//! * [`rpc`]   – node data dir, cookie auth, JSON-RPC request bodies
//! * [`fmt`]   – hashrate / amount / duration formatting
//! * [`price`] – exchange ticker → USD price, 24 h average and volume

pub mod addr;
pub mod cpu;
pub mod debuglog;
pub mod fmt;
pub mod log;
pub mod miner;
pub mod minerpack;
pub mod price;
pub mod rpc;
pub mod schedule;
pub mod bootstrap;
pub mod sha256;
