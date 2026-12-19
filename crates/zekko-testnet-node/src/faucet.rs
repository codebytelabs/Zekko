// SPDX-License-Identifier: MIT OR Apache-2.0
//! Rate-limited testnet faucet dispenser backed by an [`AuditedSigner`].
//!
//! Enforces per-IP and per-address cooldowns (`600` seconds by default,
//! overridable via `ZEKKO_FAUCET_COOLDOWN_SECS`) and dispenses `100 tZKO` +
//! `500 tUSDC` from the Genesis Faucet Treasury via real post-quantum
//! [`HybridEd25519MlDsa65`](CryptoScheme::HybridEd25519MlDsa65) attestations.

use crate::state::{now_unix, NodeError, NodeState};
use crate::tx::{AssetId, FAUCET_DOMAIN, TUSDC_UNITS_PER_TOKEN};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::fmt;
use std::time::{Duration, Instant};
use thiserror::Error;
use zekko_crypto::signer::{AuditedSigner, HybridSigner, InMemoryHybridSigner};
use zekko_types::{Address, CryptoScheme, ZEK_PER_ZKO};

/// Environment variable overriding the faucet per-IP and per-address cooldown in seconds.
pub const ENV_FAUCET_COOLDOWN_SECS: &str = "ZEKKO_FAUCET_COOLDOWN_SECS";

/// Default faucet cooldown between claims for the same IP or `zk1...` address (`10` minutes).
pub const DEFAULT_FAUCET_COOLDOWN_SECS: u64 = 600;

/// Native testnet amount dispensed per faucet drip (`100 tZKO` in `zek`).
pub const FAUCET_DRIP_TZKO: u128 = 100 * ZEK_PER_ZKO;

/// Stablecoin testnet amount dispensed per faucet drip (`500 tUSDC` in base units).
pub const FAUCET_DRIP_TUSDC: u128 = 500 * TUSDC_UNITS_PER_TOKEN;

/// Maximum cached rate-limit entries per map before expired records are pruned.
const MAX_RATE_ENTRIES_BEFORE_PRUNE: usize = 4096;

/// Request payload accepted by `POST /v1/faucet` and `zekko_requestFaucet`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FaucetRequest {
    /// Recipient Bech32m address (`zk1...`).
    pub address: String,
}

/// Token amounts dispensed by a single faucet drip, encoded as base-unit decimal strings.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FaucetAmounts {
    /// Dispensed `tZKO` amount in `zek` (`10^-18 tZKO`).
    #[serde(rename = "tZKO")]
    pub tzko: String,
    /// Dispensed `tUSDC` amount in base units (`10^-6 tUSDC`).
    #[serde(rename = "tUSDC")]
    pub tusdc: String,
}

/// Response returned on an accepted faucet disbursement.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FaucetDripResponse {
    /// Deterministic 64-char hex transaction identifier.
    pub tx_id: String,
    /// Hint for the upcoming block height expected to include this drip.
    pub height_hint: u64,
    /// Base-unit amounts dispensed (`100 tZKO` and `500 tUSDC`).
    pub amounts: FaucetAmounts,
    /// UNIX timestamp (seconds) when the next claim becomes eligible.
    pub next_allowed_unix: u64,
}

/// Errors emitted by [`FaucetService`].
#[derive(Debug, Error)]
pub enum FaucetError {
    /// Recipient address failed `zk1...` Bech32m validation.
    #[error("invalid zk1 address `{address}`: {reason}")]
    InvalidAddress {
        /// Submitted address string.
        address: String,
        /// Bech32m parser error detail.
        reason: String,
    },

    /// Client IP or target address is still within its cooldown window.
    #[error("faucet rate limit exceeded; retry in {retry_after_secs}s")]
    RateLimited {
        /// Remaining seconds until the next allowed drip.
        retry_after_secs: u64,
    },

    /// Underlying ledger or mempool admission failed.
    #[error("{0}")]
    Node(#[from] NodeError),

    /// Node faucet attestation signer failed to initialize or sign.
    #[error("faucet signing failed: {0}")]
    Signing(String),
}

struct RateLimiterState {
    last_by_ip: HashMap<String, Instant>,
    last_by_addr: HashMap<String, Instant>,
    seq: u64,
}

/// Abuse-resistant rate-limited faucet dispenser for `zekko-testnet-1`.
pub struct FaucetService {
    cooldown_secs: u64,
    signer: Result<AuditedSigner<InMemoryHybridSigner>, String>,
    rate_state: Mutex<RateLimiterState>,
}

impl fmt::Debug for FaucetService {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("FaucetService")
            .field("cooldown_secs", &self.cooldown_secs)
            .field("signer_ready", &self.signer.is_ok())
            .finish_non_exhaustive()
    }
}

impl FaucetService {
    /// Create a [`FaucetService`] using `ZEKKO_FAUCET_COOLDOWN_SECS` or the default `600s`.
    #[must_use]
    pub fn from_env() -> Self {
        let cooldown_secs = std::env::var(ENV_FAUCET_COOLDOWN_SECS)
            .ok()
            .and_then(|v| v.trim().parse::<u64>().ok())
            .unwrap_or(DEFAULT_FAUCET_COOLDOWN_SECS);
        Self::new(cooldown_secs)
    }

    /// Create a [`FaucetService`] with an explicit per-IP and per-address `cooldown_secs`.
    #[must_use]
    pub fn new(cooldown_secs: u64) -> Self {
        let signer = InMemoryHybridSigner::generate(CryptoScheme::HybridEd25519MlDsa65)
            .map(AuditedSigner::new)
            .map_err(|e| e.to_string());

        Self {
            cooldown_secs,
            signer,
            rate_state: Mutex::new(RateLimiterState {
                last_by_ip: HashMap::new(),
                last_by_addr: HashMap::new(),
                seq: 0,
            }),
        }
    }

    /// Configured cooldown window in seconds.
    #[must_use]
    pub const fn cooldown_secs(&self) -> u64 {
        self.cooldown_secs
    }

    /// Validate `raw_address`, enforce per-IP and per-address rate limits, sign an
    /// attestation envelope over [`FAUCET_DOMAIN`], and enqueue the faucet drip.
    pub fn drip(
        &self,
        state: &NodeState,
        raw_address: &str,
        client_ip: &str,
    ) -> Result<FaucetDripResponse, FaucetError> {
        let trimmed = raw_address.trim();
        let addr = Address::parse_bech32m(trimmed).map_err(|e| FaucetError::InvalidAddress {
            address: trimmed.to_owned(),
            reason: e.to_string(),
        })?;
        let canonical_addr = addr.to_bech32m();
        let normalized_ip = normalize_client_ip(client_ip);

        let signer = self
            .signer
            .as_ref()
            .map_err(|e| FaucetError::Signing(e.clone()))?;

        let cooldown = Duration::from_secs(self.cooldown_secs);
        let mut guard = self.rate_state.lock();
        let now_inst = Instant::now();

        if self.cooldown_secs > 0 {
            let ip_retry =
                remaining_cooldown(guard.last_by_ip.get(&normalized_ip), now_inst, cooldown);
            let addr_retry =
                remaining_cooldown(guard.last_by_addr.get(&canonical_addr), now_inst, cooldown);
            let retry_after_secs = ip_retry.max(addr_retry);
            if retry_after_secs > 0 {
                return Err(FaucetError::RateLimited { retry_after_secs });
            }
        }

        guard.seq = guard.seq.saturating_add(1);
        let seq = guard.seq;
        let ts_unix = now_unix();

        let payload = serde_json::to_vec(&json!({
            "chain_id": crate::tx::CHAIN_ID,
            "to": canonical_addr,
            "amounts": {
                AssetId::TZko.symbol(): FAUCET_DRIP_TZKO.to_string(),
                AssetId::TUsdc.symbol(): FAUCET_DRIP_TUSDC.to_string(),
            },
            "seq": seq,
            "timestamp_unix": ts_unix,
        }))
        .map_err(|e| FaucetError::Signing(format!("serialize faucet payload: {e}")))?;

        let envelope = signer
            .sign_envelope(FAUCET_DOMAIN, &payload)
            .map_err(|e| FaucetError::Signing(e.to_string()))?;

        let record =
            state.submit_faucet_drip(addr, FAUCET_DRIP_TZKO, FAUCET_DRIP_TUSDC, envelope)?;

        if self.cooldown_secs > 0 {
            if guard.last_by_ip.len() >= MAX_RATE_ENTRIES_BEFORE_PRUNE {
                guard
                    .last_by_ip
                    .retain(|_, ts| now_inst.saturating_duration_since(*ts) < cooldown);
            }
            if guard.last_by_addr.len() >= MAX_RATE_ENTRIES_BEFORE_PRUNE {
                guard
                    .last_by_addr
                    .retain(|_, ts| now_inst.saturating_duration_since(*ts) < cooldown);
            }
            guard.last_by_ip.insert(normalized_ip, now_inst);
            guard.last_by_addr.insert(canonical_addr, now_inst);
        }

        drop(guard);

        let height_hint = state.height()?.saturating_add(1);
        let next_allowed_unix = ts_unix.saturating_add(self.cooldown_secs);

        Ok(FaucetDripResponse {
            tx_id: record.tx_id,
            height_hint,
            amounts: FaucetAmounts {
                tzko: FAUCET_DRIP_TZKO.to_string(),
                tusdc: FAUCET_DRIP_TUSDC.to_string(),
            },
            next_allowed_unix,
        })
    }
}

fn normalize_client_ip(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        "local".to_owned()
    } else {
        trimmed.to_owned()
    }
}

fn remaining_cooldown(last: Option<&Instant>, now: Instant, cooldown: Duration) -> u64 {
    let Some(prev) = last else {
        return 0;
    };
    let elapsed = now.saturating_duration_since(*prev);
    if elapsed >= cooldown {
        0
    } else {
        let remaining = cooldown.saturating_sub(elapsed);
        let secs = if remaining.subsec_nanos() > 0 {
            remaining.as_secs().saturating_add(1)
        } else {
            remaining.as_secs()
        };
        secs.max(1)
    }
}
