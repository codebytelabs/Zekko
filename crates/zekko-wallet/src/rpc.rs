// SPDX-License-Identifier: MIT OR Apache-2.0
//! Blocking HTTP/HTTPS RPC client for `zekko-testnet-node` REST endpoints.
//!
//! Uses `rustls` with Mozilla WebPKI roots (`rustls-tls-webpki-roots`).

use crate::error::WalletError;
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;
use zekko_types::HybridEnvelope;

/// Default public testnet RPC endpoint.
pub const DEFAULT_RPC_URL: &str = "https://testnet-rpc.zekko.network";

/// Default HTTP request timeout in seconds.
pub const DEFAULT_HTTP_TIMEOUT_SECS: u64 = 30;

/// Per-asset balance strings returned by `GET /v1/address/:addr`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AddressBalances {
    /// `ZKO` balance in `zek` (`10^-18 ZKO`).
    #[serde(rename = "ZKO", alias = "tZKO")]
    pub zko: String,
    /// `USDC` balance in base units (`10^-6 USDC`).
    #[serde(rename = "USDC", alias = "tUSDC")]
    pub usdc: String,
    /// `WBTC` balance in base units (`10^-8 WBTC`).
    #[serde(rename = "WBTC", alias = "tWBTC")]
    pub wbtc: String,
}

/// Response returned by `GET /v1/address/:addr`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AddressBalanceResponse {
    /// Canonical Bech32m `zk1...` address.
    pub address: String,
    /// Current committed account nonce.
    pub nonce: u64,
    /// Asset balances in base units.
    pub balances: AddressBalances,
    /// Total committed transactions.
    #[serde(default)]
    pub tx_count: usize,
    /// Total pending mempool transactions.
    #[serde(default)]
    pub pending_count: usize,
}

/// Subset of `GET /v1/info` used for live `chain_id` discovery.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChainInfoResponse {
    /// Chain identifier reported by the node.
    pub chain_id: String,
    /// Current tip block height.
    pub height: u64,
    /// Current hex state root.
    #[serde(default)]
    pub state_root: String,
}

/// Amounts returned by `POST /v1/faucet`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FaucetAmounts {
    /// Dispensed `ZKO` in `zek`.
    #[serde(rename = "ZKO", alias = "tZKO")]
    pub zko: String,
    /// Dispensed `USDC` in base units.
    #[serde(rename = "USDC", alias = "tUSDC")]
    pub usdc: String,
}

/// Response returned by `POST /v1/faucet`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FaucetResponse {
    /// Transaction identifier.
    pub tx_id: String,
    /// Expected confirmation block height.
    pub height_hint: u64,
    /// Dispensed token amounts.
    pub amounts: FaucetAmounts,
    /// UNIX timestamp when next drip is permitted.
    pub next_allowed_unix: u64,
}

/// Response returned by `POST /v1/tx/submit`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SubmitTxResponse {
    /// Deterministic transaction identifier.
    pub tx_id: String,
    /// Initial admission status (`"pending"`).
    pub status: String,
}

/// Blocking RPC client talking to `zekko-testnet-node`.
#[derive(Clone, Debug)]
pub struct WalletRpcClient {
    base_url: String,
    http: Client,
}

impl WalletRpcClient {
    /// Construct a new RPC client targeting `base_url`.
    pub fn new(base_url: &str) -> Result<Self, WalletError> {
        let trimmed = base_url.trim().trim_end_matches('/');
        if trimmed.is_empty() {
            return Err(WalletError::Rpc("RPC URL cannot be empty".to_owned()));
        }
        let http = Client::builder()
            .timeout(Duration::from_secs(DEFAULT_HTTP_TIMEOUT_SECS))
            .build()
            .map_err(|e| WalletError::Rpc(format!("failed to build HTTP client: {e}")))?;
        Ok(Self {
            base_url: trimmed.to_owned(),
            http,
        })
    }

    /// Return the normalized base URL.
    #[must_use]
    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    /// Query `GET /v1/info`.
    pub fn chain_info(&self) -> Result<ChainInfoResponse, WalletError> {
        let url = format!("{}/v1/info", self.base_url);
        let resp = self
            .http
            .get(&url)
            .send()
            .map_err(|e| WalletError::Rpc(format!("GET {url} failed: {e}")))?;
        decode_response(resp, &url)
    }

    /// Query `GET /v1/address/:addr`.
    pub fn address_balance(&self, address: &str) -> Result<AddressBalanceResponse, WalletError> {
        let url = format!("{}/v1/address/{}", self.base_url, address.trim());
        let resp = self
            .http
            .get(&url)
            .send()
            .map_err(|e| WalletError::Rpc(format!("GET {url} failed: {e}")))?;
        decode_response(resp, &url)
    }

    /// Request a testnet faucet drip via `POST /v1/faucet`.
    pub fn request_faucet(&self, address: &str) -> Result<FaucetResponse, WalletError> {
        let url = format!("{}/v1/faucet", self.base_url);
        let body = serde_json::json!({ "address": address.trim() });
        let resp = self
            .http
            .post(&url)
            .json(&body)
            .send()
            .map_err(|e| WalletError::Rpc(format!("POST {url} failed: {e}")))?;
        decode_response(resp, &url)
    }

    /// Broadcast a signed [`HybridEnvelope`] via `POST /v1/tx/submit`.
    pub fn submit_tx(&self, envelope: &HybridEnvelope) -> Result<SubmitTxResponse, WalletError> {
        let url = format!("{}/v1/tx/submit", self.base_url);
        let body = serde_json::json!({ "envelope": envelope });
        let resp = self
            .http
            .post(&url)
            .json(&body)
            .send()
            .map_err(|e| WalletError::Rpc(format!("POST {url} failed: {e}")))?;
        decode_response(resp, &url)
    }
}

fn decode_response<T: for<'de> Deserialize<'de>>(
    resp: reqwest::blocking::Response,
    url: &str,
) -> Result<T, WalletError> {
    let status = resp.status();
    let body_text = resp
        .text()
        .map_err(|e| WalletError::Rpc(format!("failed reading response from {url}: {e}")))?;
    if !status.is_success() {
        let detail = serde_json::from_str::<Value>(&body_text)
            .ok()
            .and_then(|v| v.get("error").and_then(Value::as_str).map(str::to_owned))
            .unwrap_or(body_text);
        return Err(WalletError::Rpc(format!(
            "HTTP {} from {url}: {detail}",
            status.as_u16()
        )));
    }
    serde_json::from_str::<T>(&body_text)
        .map_err(|e| WalletError::Rpc(format!("invalid JSON from {url}: {e}")))
}

#[cfg(test)]
mod tests {
    use super::DEFAULT_RPC_URL;

    #[test]
    fn default_rpc_url_points_to_public_testnet() {
        assert_eq!(DEFAULT_RPC_URL, "https://testnet-rpc.zekko.network");
    }
}
