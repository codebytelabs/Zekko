// SPDX-License-Identifier: MIT OR Apache-2.0
//! Rate-limited testnet faucet dispenser backed by an [`AuditedSigner`].
//!
//! Enforces a per-address cooldown (`600` seconds by default, overridable via
//! `ZEKKO_FAUCET_COOLDOWN_SECS`) plus a per-IP hourly sliding-window quota (`20`
//! claims/hour by default, overridable via `ZEKKO_FAUCET_IP_MAX_PER_HOUR`).
//! Dispenses `1,000,000 ZKO` + `5,000 USDC` from the Genesis Faucet Treasury via real
//! post-quantum [`HybridEd25519MlDsa65`](CryptoScheme::HybridEd25519MlDsa65)
//! attestations.
//!
//! **Operational note (RC6):** The node's in-memory faucet attestation signer
//! keypair is regenerated on every process boot, so the signer public key inside
//! faucet `HybridEnvelope` attestations changes across restarts. The on-chain
//! `from` address remains the deterministic [`faucet_treasury_address`](crate::faucet_treasury_address).

use crate::state::{now_unix, NodeError, NodeState};
use crate::tx::{AssetId, USDC_UNITS_PER_TOKEN};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{HashMap, VecDeque};
use std::fmt;
use std::sync::Arc;
use std::time::{Duration, Instant};
use thiserror::Error;
use zekko_crypto::signer::{AuditedSigner, HybridSigner, InMemoryHybridSigner};
use zekko_types::{Address, CryptoScheme, ZEK_PER_ZKO};

/// Environment variable overriding the faucet per-address cooldown in seconds.
pub const ENV_FAUCET_COOLDOWN_SECS: &str = "ZEKKO_FAUCET_COOLDOWN_SECS";

/// Default faucet cooldown between claims for the same `zk1...` address (`10` minutes).
pub const DEFAULT_FAUCET_COOLDOWN_SECS: u64 = 600;

/// Environment variable overriding the faucet per-IP hourly sliding-window claim quota.
///
/// Setting `0` disables the per-IP quota (matching `ZEKKO_FAUCET_COOLDOWN_SECS=0`).
pub const ENV_FAUCET_IP_MAX_PER_HOUR: &str = "ZEKKO_FAUCET_IP_MAX_PER_HOUR";

/// Default maximum faucet claims per client IP per rolling hour.
pub const DEFAULT_FAUCET_IP_MAX_PER_HOUR: usize = 20;

/// Sliding-window duration for the per-IP faucet quota (`1` hour).
pub const FAUCET_IP_WINDOW_SECS: u64 = 3600;

/// Native testnet amount dispensed per faucet drip (`1,000,000 ZKO` in `zek`).
pub const FAUCET_DRIP_ZKO: u128 = 1_000_000 * ZEK_PER_ZKO;

/// Stablecoin testnet amount dispensed per faucet drip (`5,000 USDC` in base units).
pub const FAUCET_DRIP_USDC: u128 = 5_000 * USDC_UNITS_PER_TOKEN;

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
    /// Dispensed `ZKO` amount in `zek` (`10^-18 ZKO`).
    #[serde(rename = "ZKO", alias = "tZKO")]
    pub zko: String,
    /// Dispensed `USDC` amount in base units (`10^-6 USDC`).
    #[serde(rename = "USDC", alias = "tUSDC")]
    pub usdc: String,
}

/// Response returned on an accepted faucet disbursement.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FaucetDripResponse {
    /// Deterministic 64-char hex transaction identifier.
    pub tx_id: String,
    /// Hint for the upcoming block height expected to include this drip.
    pub height_hint: u64,
    /// Base-unit amounts dispensed (`1,000,000 ZKO` and `5,000 USDC`).
    pub amounts: FaucetAmounts,
    /// UNIX timestamp (seconds) when the next claim becomes eligible.
    pub next_allowed_unix: u64,
}

/// Which faucet rate limit triggered a `429` rejection.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RateLimitScope {
    /// Per-address cooldown window (`ZEKKO_FAUCET_COOLDOWN_SECS`).
    Address,
    /// Per-IP hourly sliding-window quota (`ZEKKO_FAUCET_IP_MAX_PER_HOUR`).
    Ip,
}

impl RateLimitScope {
    /// Canonical wire string representation (`"address"` or `"ip"`).
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Address => "address",
            Self::Ip => "ip",
        }
    }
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

    /// Client IP quota or target address cooldown is active.
    #[error("faucet {scope} rate limit exceeded; retry in {retry_after_secs}s", scope = scope.as_str())]
    RateLimited {
        /// Which limiter rejected the claim (`"address"` or `"ip"`).
        scope: RateLimitScope,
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
    hits_by_ip: HashMap<String, VecDeque<Instant>>,
    last_by_addr: HashMap<String, Instant>,
    seq: u64,
}

/// Abuse-resistant rate-limited faucet dispenser backed by a persistent hybrid signer.
pub struct FaucetService {
    cooldown_secs: u64,
    ip_max_per_hour: usize,
    signer: Result<Arc<AuditedSigner<InMemoryHybridSigner>>, String>,
    rate_state: Mutex<RateLimiterState>,
}

impl fmt::Debug for FaucetService {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("FaucetService")
            .field("cooldown_secs", &self.cooldown_secs)
            .field("ip_max_per_hour", &self.ip_max_per_hour)
            .field("signer_ready", &self.signer.is_ok())
            .finish_non_exhaustive()
    }
}

impl FaucetService {
    /// Create a [`FaucetService`] using `ZEKKO_FAUCET_COOLDOWN_SECS` (default `600s`),
    /// `ZEKKO_FAUCET_IP_MAX_PER_HOUR` (default `20/h`), and a caller-supplied persistent signer.
    #[must_use]
    pub fn from_env_with_signer(signer: Arc<AuditedSigner<InMemoryHybridSigner>>) -> Self {
        let (cooldown_secs, ip_max_per_hour) = limits_from_env();
        Self::with_limits_and_signer(cooldown_secs, ip_max_per_hour, signer)
    }

    /// Create a [`FaucetService`] using `ZEKKO_FAUCET_COOLDOWN_SECS` (default `600s`)
    /// and `ZEKKO_FAUCET_IP_MAX_PER_HOUR` (default `20/h`).
    #[must_use]
    pub fn from_env() -> Self {
        let (cooldown_secs, ip_max_per_hour) = limits_from_env();
        Self::with_limits(cooldown_secs, ip_max_per_hour)
    }

    /// Create a [`FaucetService`] with an explicit per-address `cooldown_secs` and the
    /// default per-IP hourly quota (`20/h`).
    #[must_use]
    pub fn new(cooldown_secs: u64) -> Self {
        Self::with_limits(cooldown_secs, DEFAULT_FAUCET_IP_MAX_PER_HOUR)
    }

    /// Create a [`FaucetService`] with explicit per-address cooldown and per-IP hourly quota.
    ///
    /// Passing `0` for either parameter disables that limit.
    #[must_use]
    pub fn with_limits(cooldown_secs: u64, ip_max_per_hour: usize) -> Self {
        let signer = InMemoryHybridSigner::generate(CryptoScheme::HybridEd25519MlDsa65)
            .map(|s| Arc::new(AuditedSigner::new(s)))
            .map_err(|e| e.to_string());

        Self {
            cooldown_secs,
            ip_max_per_hour,
            signer,
            rate_state: Mutex::new(RateLimiterState {
                hits_by_ip: HashMap::new(),
                last_by_addr: HashMap::new(),
                seq: 0,
            }),
        }
    }

    /// Create a [`FaucetService`] with explicit limits and a shared persistent signer.
    #[must_use]
    pub fn with_limits_and_signer(
        cooldown_secs: u64,
        ip_max_per_hour: usize,
        signer: Arc<AuditedSigner<InMemoryHybridSigner>>,
    ) -> Self {
        Self {
            cooldown_secs,
            ip_max_per_hour,
            signer: Ok(signer),
            rate_state: Mutex::new(RateLimiterState {
                hits_by_ip: HashMap::new(),
                last_by_addr: HashMap::new(),
                seq: 0,
            }),
        }
    }

    /// Configured per-address cooldown window in seconds.
    #[must_use]
    pub const fn cooldown_secs(&self) -> u64 {
        self.cooldown_secs
    }

    /// Configured per-IP hourly sliding-window quota (`0` = disabled).
    #[must_use]
    pub const fn ip_max_per_hour(&self) -> usize {
        self.ip_max_per_hour
    }

    /// Validate `raw_address`, enforce per-address cooldown and per-IP hourly quota,
    /// sign an attestation envelope over `"{chain_id}:faucet:v1"`, and enqueue the faucet drip.
    ///
    /// Address validation executes before touching limiter state, and limiter counters
    /// are recorded only after successful mempool admission.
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
        let ip_window = Duration::from_secs(FAUCET_IP_WINDOW_SECS);
        let mut guard = self.rate_state.lock();
        let now_inst = Instant::now();

        if self.cooldown_secs > 0 {
            let addr_retry =
                remaining_cooldown(guard.last_by_addr.get(&canonical_addr), now_inst, cooldown);
            if addr_retry > 0 {
                return Err(FaucetError::RateLimited {
                    scope: RateLimitScope::Address,
                    retry_after_secs: addr_retry,
                });
            }
        }

        if self.ip_max_per_hour > 0 {
            let ip_retry = if let Some(hits) = guard.hits_by_ip.get_mut(&normalized_ip) {
                prune_window(hits, now_inst, ip_window);
                if hits.len() >= self.ip_max_per_hour {
                    remaining_cooldown(hits.front(), now_inst, ip_window).max(1)
                } else {
                    0
                }
            } else {
                0
            };
            if ip_retry > 0 {
                return Err(FaucetError::RateLimited {
                    scope: RateLimitScope::Ip,
                    retry_after_secs: ip_retry,
                });
            }
            if guard
                .hits_by_ip
                .get(&normalized_ip)
                .is_some_and(VecDeque::is_empty)
            {
                guard.hits_by_ip.remove(&normalized_ip);
            }
        }

        guard.seq = guard.seq.saturating_add(1);
        let seq = guard.seq;
        let ts_unix = now_unix();

        let chain_id = state.chain_id();
        let faucet_domain = state.faucet_domain();
        let payload = serde_json::to_vec(&json!({
            "chain_id": chain_id,
            "to": canonical_addr,
            "amounts": {
                AssetId::Zko.symbol(): FAUCET_DRIP_ZKO.to_string(),
                AssetId::Usdc.symbol(): FAUCET_DRIP_USDC.to_string(),
            },
            "seq": seq,
            "timestamp_unix": ts_unix,
        }))
        .map_err(|e| FaucetError::Signing(format!("serialize faucet payload: {e}")))?;

        let envelope = signer
            .sign_envelope(&faucet_domain, &payload)
            .map_err(|e| FaucetError::Signing(e.to_string()))?;

        let record = state.submit_faucet_drip(addr, FAUCET_DRIP_ZKO, FAUCET_DRIP_USDC, envelope)?;

        if self.ip_max_per_hour > 0 {
            if guard.hits_by_ip.len() >= MAX_RATE_ENTRIES_BEFORE_PRUNE {
                guard.hits_by_ip.retain(|_, hits| {
                    prune_window(hits, now_inst, ip_window);
                    !hits.is_empty()
                });
            }
            guard
                .hits_by_ip
                .entry(normalized_ip)
                .or_default()
                .push_back(now_inst);
        }

        if self.cooldown_secs > 0 {
            if guard.last_by_addr.len() >= MAX_RATE_ENTRIES_BEFORE_PRUNE {
                guard
                    .last_by_addr
                    .retain(|_, ts| now_inst.saturating_duration_since(*ts) < cooldown);
            }
            guard.last_by_addr.insert(canonical_addr, now_inst);
        }

        drop(guard);

        let height_hint = state.height()?.saturating_add(1);
        let next_allowed_unix = ts_unix.saturating_add(self.cooldown_secs);

        Ok(FaucetDripResponse {
            tx_id: record.tx_id,
            height_hint,
            amounts: FaucetAmounts {
                zko: FAUCET_DRIP_ZKO.to_string(),
                usdc: FAUCET_DRIP_USDC.to_string(),
            },
            next_allowed_unix,
        })
    }
}

fn limits_from_env() -> (u64, usize) {
    let cooldown_secs = std::env::var(ENV_FAUCET_COOLDOWN_SECS)
        .ok()
        .and_then(|v| v.trim().parse::<u64>().ok())
        .unwrap_or(DEFAULT_FAUCET_COOLDOWN_SECS);
    let ip_max_per_hour = std::env::var(ENV_FAUCET_IP_MAX_PER_HOUR)
        .ok()
        .and_then(|v| v.trim().parse::<usize>().ok())
        .unwrap_or(DEFAULT_FAUCET_IP_MAX_PER_HOUR);
    (cooldown_secs, ip_max_per_hour)
}

fn prune_window(hits: &mut VecDeque<Instant>, now: Instant, window: Duration) {
    while let Some(front) = hits.front() {
        if now.saturating_duration_since(*front) >= window {
            hits.pop_front();
        } else {
            break;
        }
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
