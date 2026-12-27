// SPDX-License-Identifier: MIT OR Apache-2.0
//! Client-signed post-quantum hybrid transaction parsing and verification.
//!
//! Every user transaction on `zekko-testnet-2` arrives wrapped in a versioned
//! [`HybridEnvelope`] signed client-side (browser WASM or Chrome extension).
//! Private keys are never transmitted to or stored by the node.

use serde::{Deserialize, Serialize};
use thiserror::Error;
use zekko_crypto::agility::verify_envelope;
use zekko_types::{Address, Hash, HybridEnvelope, ZEK_PER_ZKO};

/// Canonical chain identifier for the Zekko Public PQ Testnet.
pub const CHAIN_ID: &str = "zekko-testnet-2";

/// Human-readable network name.
pub const CHAIN_NAME: &str = "Zekko PQ Public Testnet 2";

/// Domain separation tag required on all user transfer envelopes.
pub const TX_DOMAIN: &str = "zekko-testnet-2:tx:v1";

/// Domain separation tag required on all AMM swap envelopes (used by `amm`).
pub const SWAP_DOMAIN: &str = "zekko-testnet-2:swap:v1";

/// Domain separation tag used on node faucet attestation envelopes (used by `faucet`).
pub const FAUCET_DOMAIN: &str = "zekko-testnet-2:faucet:v1";

/// Domain separation tag used on sealed block signature envelopes.
pub const BLOCK_DOMAIN: &str = "zekko-testnet-2:block:v1";

/// Context string matching `@zekko/pq-sdk` (`zekko-wasm`) and `zekko-crypto`.
const HYBRID_KEY_ID_CONTEXT: &[u8] = b"ZEKKO_HYBRID_ID_v1";

/// Minimum required transaction fee in base units (`0.001 ZKO` = `10^15 zek`).
pub const MIN_TX_FEE_ZEK: u128 = ZEK_PER_ZKO / 1_000;

/// Base units per 1 `USDC` (6 decimals).
pub const USDC_UNITS_PER_TOKEN: u128 = 1_000_000;

/// Base units per 1 `WBTC` (8 decimals).
pub const WBTC_UNITS_PER_TOKEN: u128 = 100_000_000;

/// Supported testnet assets tracked per account.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum AssetId {
    /// Native testnet gas and staking asset (`1 ZKO = 10^18 zek`).
    #[serde(rename = "ZKO", alias = "tZKO")]
    Zko,
    /// Testnet USD Coin (`1 USDC = 10^6` units).
    #[serde(rename = "USDC", alias = "tUSDC")]
    Usdc,
    /// Testnet Wrapped Bitcoin (`1 WBTC = 10^8` units).
    #[serde(rename = "WBTC", alias = "tWBTC")]
    Wbtc,
}

impl AssetId {
    /// Parse an asset symbol (`"ZKO"`, `"USDC"`, `"WBTC"`, case-insensitive).
    /// Also accepts legacy `t`-prefixed aliases (`"tZKO"`, `"tUSDC"`, `"tWBTC"`).
    pub fn parse(raw: &str) -> Result<Self, TxValidationError> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "zko" | "tzko" => Ok(Self::Zko),
            "usdc" | "tusdc" => Ok(Self::Usdc),
            "wbtc" | "twbtc" => Ok(Self::Wbtc),
            other => Err(TxValidationError::UnsupportedAsset(other.to_owned())),
        }
    }

    /// Canonical wire symbol (`"ZKO"`, `"USDC"`, or `"WBTC"`).
    #[must_use]
    pub const fn symbol(self) -> &'static str {
        match self {
            Self::Zko => "ZKO",
            Self::Usdc => "USDC",
            Self::Wbtc => "WBTC",
        }
    }

    /// Decimal precision for display helpers.
    #[must_use]
    pub const fn decimals(self) -> u8 {
        match self {
            Self::Zko => 18,
            Self::Usdc => 6,
            Self::Wbtc => 8,
        }
    }
}

/// Normalize legacy `t`-prefixed asset symbols to canonical symbols (`"ZKO"`, `"USDC"`, `"WBTC"`).
#[must_use]
pub fn normalize_asset_symbol(raw: &str) -> &str {
    match raw.trim() {
        "tZKO" => "ZKO",
        "tUSDC" => "USDC",
        "tWBTC" => "WBTC",
        other => other,
    }
}

/// Normalize legacy `t`-prefixed pool IDs to canonical IDs (`"ZKO-USDC"`, `"ZKO-WBTC"`).
#[must_use]
pub fn normalize_pool_id(raw: &str) -> &str {
    match raw.trim() {
        "tZKO-tUSDC" => "ZKO-USDC",
        "tZKO-tWBTC" => "ZKO-WBTC",
        other => other,
    }
}

/// Normalize legacy `t`-prefixed display symbols on a [`TxRecord`] read from storage
/// without modifying the signed [`HybridEnvelope`].
#[must_use]
pub fn normalize_tx_record(mut rec: TxRecord) -> TxRecord {
    rec.asset = normalize_asset_symbol(&rec.asset).to_owned();
    if rec.tx_type == "swap" {
        rec.to = normalize_pool_id(&rec.to).to_owned();
    }
    if let Some(ref mut swap) = rec.swap_details {
        swap.pool_id = normalize_pool_id(&swap.pool_id).to_owned();
        swap.token_in = normalize_asset_symbol(&swap.token_in).to_owned();
        swap.token_out = normalize_asset_symbol(&swap.token_out).to_owned();
    }
    rec
}

fn default_asset_symbol() -> String {
    "ZKO".to_owned()
}

/// Canonical JSON transfer payload signed inside a client [`HybridEnvelope`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransferIntent {
    /// Target chain ID (must equal [`CHAIN_ID`]).
    pub chain_id: String,
    /// Sender Bech32m address (`zk1...`, must match envelope public key derivation).
    pub from: String,
    /// Recipient Bech32m address (`zk1...`).
    pub to: String,
    /// Asset symbol (`"ZKO"`, `"USDC"`, or `"WBTC"`). Defaults to `"ZKO"` if omitted.
    #[serde(default = "default_asset_symbol")]
    pub asset: String,
    /// Integer transfer amount in base units encoded as a decimal string.
    #[serde(alias = "amount_zek")]
    pub amount: String,
    /// Integer fee in `zek` (`10^-18 ZKO`) encoded as a decimal string.
    pub fee_zek: String,
    /// Sender monotonic account nonce (replay protection).
    pub nonce: u64,
    /// UNIX timestamp (seconds) after which this intent is expired.
    pub expires_at_unix: u64,
}

/// Optional swap execution metadata attached to AMM swap transactions.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SwapSummary {
    /// AMM pool identifier (e.g. `"ZKO-USDC"`).
    pub pool_id: String,
    /// Input asset symbol.
    pub token_in: String,
    /// Input amount in base units (decimal string).
    pub amount_in: String,
    /// Output asset symbol.
    pub token_out: String,
    /// Output amount in base units (decimal string).
    pub amount_out: String,
    /// Pool fee paid in input asset base units (decimal string).
    pub fee_amount: String,
}

/// Persisted and explorer-visible transaction record.
///
/// Includes the complete raw [`HybridEnvelope`] so browsers can re-verify both
/// classical and NIST FIPS 204 ML-DSA signatures locally in WASM.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TxRecord {
    /// Deterministic 64-char hex BLAKE3 identifier of the signed envelope.
    pub tx_id: String,
    /// Transaction category: `"transfer"`, `"faucet"`, or `"swap"`.
    pub tx_type: String,
    /// Execution status: `"pending"` or `"confirmed"`.
    pub status: String,
    /// Block height once confirmed (`None` while in mempool).
    pub block_height: Option<u64>,
    /// UNIX timestamp (seconds) when admitted or confirmed.
    pub timestamp_unix: u64,
    /// Sender Bech32m address (`zk1...`).
    pub from: String,
    /// Recipient Bech32m address (`zk1...`) or pool identifier for swaps.
    pub to: String,
    /// Primary asset symbol (`"ZKO"`, `"USDC"`, or `"WBTC"`).
    pub asset: String,
    /// Primary amount in base units (decimal string).
    pub amount: String,
    /// Fee paid in `zek` (decimal string).
    pub fee_zek: String,
    /// Sender account nonce.
    pub nonce: u64,
    /// Canonical lowercase scheme name (e.g. `"hybrid-ed25519-mldsa65"`).
    pub scheme: String,
    /// Whether post-quantum verification succeeded.
    pub pq_verified: bool,
    /// Byte length of the classical public key.
    pub classical_pk_bytes: usize,
    /// Byte length of the post-quantum public key.
    pub pq_pk_bytes: usize,
    /// Byte length of the classical signature.
    pub classical_sig_bytes: usize,
    /// Byte length of the post-quantum signature.
    pub pq_sig_bytes: usize,
    /// Full signed [`HybridEnvelope`] for independent client-side re-verification.
    pub envelope: HybridEnvelope,
    /// Optional AMM swap metadata.
    pub swap_details: Option<SwapSummary>,
}

/// Validated transfer details extracted from a verified [`HybridEnvelope`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VerifiedTransfer {
    /// Deterministic transaction identifier (64-char hex).
    pub tx_id: String,
    /// Verified sender address.
    pub from_addr: Address,
    /// Canonical Bech32m sender address string.
    pub from_bech32: String,
    /// Verified recipient address.
    pub to_addr: Address,
    /// Canonical Bech32m recipient address string.
    pub to_bech32: String,
    /// Asset being transferred.
    pub asset: AssetId,
    /// Transfer amount in asset base units.
    pub amount: u128,
    /// Transaction fee in `zek`.
    pub fee_zek: u128,
    /// Sender nonce.
    pub nonce: u64,
}

/// Errors returned when validating a client-signed hybrid transaction.
#[derive(Debug, Error)]
pub enum TxValidationError {
    /// Classical-only schemes are rejected on `zekko-testnet-2`.
    #[error("post-quantum signature required: scheme `{0}` is classical-only")]
    ClassicalDowngradeRejected(String),

    /// Envelope domain separation string did not match the expected domain.
    #[error("invalid envelope domain: expected `{expected}`, got `{actual}`")]
    InvalidDomain {
        /// Expected domain string.
        expected: String,
        /// Actual domain string found on envelope.
        actual: String,
    },

    /// Cryptographic or structural verification of the [`HybridEnvelope`] failed.
    #[error("hybrid signature verification failed")]
    SignatureVerificationFailed,

    /// Envelope payload was not valid UTF-8 JSON for the expected intent type.
    #[error("invalid intent payload JSON: {0}")]
    InvalidPayload(String),

    /// `intent.chain_id` did not match [`CHAIN_ID`].
    #[error("wrong chain_id: expected `{expected}`, got `{actual}`")]
    WrongChainId {
        /// Expected chain ID.
        expected: String,
        /// Actual chain ID.
        actual: String,
    },

    /// Intent expiration timestamp is already in the past.
    #[error("transaction expired at unix {expires_at_unix} (now {now_unix})")]
    Expired {
        /// Intent expiration timestamp.
        expires_at_unix: u64,
        /// Current node timestamp.
        now_unix: u64,
    },

    /// Invalid Bech32m `zk1...` address.
    #[error("invalid zk1 address `{address}`: {reason}")]
    InvalidAddress {
        /// Offending address string.
        address: String,
        /// Parse error message.
        reason: String,
    },

    /// Signer public keys do not derive `intent.from`.
    #[error("signer mismatch: envelope derives `{derived}`, intent specifies `{claimed}`")]
    SignerMismatch {
        /// Address derived from the envelope public keys.
        derived: String,
        /// Address claimed in `intent.from`.
        claimed: String,
    },

    /// Unsupported asset symbol.
    #[error("unsupported asset `{0}` (expected ZKO, USDC, or WBTC)")]
    UnsupportedAsset(String),

    /// Numeric string failed `u128` parsing or was zero where positive is required.
    #[error("invalid integer amount `{value}` for `{field}`")]
    InvalidAmount {
        /// Field name.
        field: &'static str,
        /// Offending string value.
        value: String,
    },

    /// Fee was below [`MIN_TX_FEE_ZEK`].
    #[error("fee {actual} zek is below minimum {min} zek (0.001 ZKO)")]
    FeeTooLow {
        /// Submitted fee.
        actual: u128,
        /// Minimum required fee.
        min: u128,
    },
}

/// Compute the 32-byte key ID matching `@zekko/pq-sdk` (`zekko-wasm`) and `zekko-crypto`:
/// `BLAKE3("ZEKKO_HYBRID_ID_v1" || [scheme.id()] || classical_pk || pq_pk)`.
#[must_use]
pub fn compute_key_id_from_envelope(env: &HybridEnvelope) -> [u8; 32] {
    let mut hasher = blake3::Hasher::new();
    hasher.update(HYBRID_KEY_ID_CONTEXT);
    hasher.update(&[env.scheme.id()]);
    hasher.update(&env.classical_pk);
    hasher.update(&env.pq_pk);
    *hasher.finalize().as_bytes()
}

/// Derive the canonical `zk1...` Bech32m [`Address`] from a [`HybridEnvelope`]'s public keys.
#[must_use]
pub fn derive_address_from_envelope(env: &HybridEnvelope) -> Address {
    Address(compute_key_id_from_envelope(env))
}

/// Compute the deterministic 64-char hex transaction ID for a [`HybridEnvelope`].
#[must_use]
pub fn compute_tx_id(env: &HybridEnvelope) -> String {
    let mut hasher = blake3::Hasher::new();
    hasher.update(b"ZEKKO_TX_ID_v1");
    hasher.update(&env.signing_preimage());
    hasher.update(&(env.classical_sig.len() as u32).to_le_bytes());
    hasher.update(&env.classical_sig);
    hasher.update(&(env.pq_sig.len() as u32).to_le_bytes());
    hasher.update(&env.pq_sig);
    Hash(*hasher.finalize().as_bytes()).to_hex()
}

/// Verify that `env` uses a post-quantum scheme, matches `expected_domain`, and passes
/// full classical + FIPS 204 verification, returning the derived signer [`Address`].
pub fn verify_post_quantum_envelope(
    env: &HybridEnvelope,
    expected_domain: &str,
) -> Result<Address, TxValidationError> {
    if !env.scheme.is_post_quantum() {
        return Err(TxValidationError::ClassicalDowngradeRejected(
            env.scheme.canonical_name().to_owned(),
        ));
    }
    if env.domain != expected_domain {
        return Err(TxValidationError::InvalidDomain {
            expected: expected_domain.to_owned(),
            actual: env.domain.clone(),
        });
    }
    verify_envelope(env).map_err(|_| TxValidationError::SignatureVerificationFailed)?;
    Ok(derive_address_from_envelope(env))
}

/// Verify a [`HybridEnvelope`] wrapping a [`TransferIntent`] against the default
/// [`CHAIN_ID`] and [`TX_DOMAIN`], extracting validated transfer fields.
pub fn verify_and_parse_transfer_tx(
    env: &HybridEnvelope,
    now_unix: u64,
) -> Result<VerifiedTransfer, TxValidationError> {
    verify_and_parse_transfer_tx_for_chain(env, now_unix, CHAIN_ID, TX_DOMAIN)
}

/// Verify a [`HybridEnvelope`] wrapping a [`TransferIntent`] against an explicit
/// `expected_chain_id` and `expected_tx_domain`, extracting validated transfer fields.
pub fn verify_and_parse_transfer_tx_for_chain(
    env: &HybridEnvelope,
    now_unix: u64,
    expected_chain_id: &str,
    expected_tx_domain: &str,
) -> Result<VerifiedTransfer, TxValidationError> {
    let derived_addr = verify_post_quantum_envelope(env, expected_tx_domain)?;
    let derived_bech32 = derived_addr.to_bech32m();

    let intent: TransferIntent = serde_json::from_slice(&env.payload)
        .map_err(|e| TxValidationError::InvalidPayload(e.to_string()))?;

    if intent.chain_id != expected_chain_id {
        return Err(TxValidationError::WrongChainId {
            expected: expected_chain_id.to_owned(),
            actual: intent.chain_id,
        });
    }

    if intent.expires_at_unix < now_unix {
        return Err(TxValidationError::Expired {
            expires_at_unix: intent.expires_at_unix,
            now_unix,
        });
    }

    let from_addr =
        Address::parse_bech32m(&intent.from).map_err(|e| TxValidationError::InvalidAddress {
            address: intent.from.clone(),
            reason: e.to_string(),
        })?;

    if from_addr != derived_addr {
        return Err(TxValidationError::SignerMismatch {
            derived: derived_bech32,
            claimed: intent.from,
        });
    }

    let to_addr =
        Address::parse_bech32m(&intent.to).map_err(|e| TxValidationError::InvalidAddress {
            address: intent.to.clone(),
            reason: e.to_string(),
        })?;

    let asset = AssetId::parse(&intent.asset)?;

    let amount: u128 =
        intent
            .amount
            .trim()
            .parse()
            .map_err(|_| TxValidationError::InvalidAmount {
                field: "amount",
                value: intent.amount.clone(),
            })?;
    if amount == 0 {
        return Err(TxValidationError::InvalidAmount {
            field: "amount",
            value: intent.amount,
        });
    }

    let fee_zek: u128 =
        intent
            .fee_zek
            .trim()
            .parse()
            .map_err(|_| TxValidationError::InvalidAmount {
                field: "fee_zek",
                value: intent.fee_zek.clone(),
            })?;
    if fee_zek < MIN_TX_FEE_ZEK {
        return Err(TxValidationError::FeeTooLow {
            actual: fee_zek,
            min: MIN_TX_FEE_ZEK,
        });
    }

    Ok(VerifiedTransfer {
        tx_id: compute_tx_id(env),
        from_addr,
        from_bech32: derived_bech32,
        to_addr,
        to_bech32: to_addr.to_bech32m(),
        asset,
        amount,
        fee_zek,
        nonce: intent.nonce,
    })
}

/// Build a canonical [`TxRecord`] from a verified [`HybridEnvelope`] and transaction metadata.
#[allow(clippy::too_many_arguments)]
#[must_use]
pub fn build_tx_record(
    tx_id: String,
    tx_type: &str,
    status: &str,
    block_height: Option<u64>,
    timestamp_unix: u64,
    from: String,
    to: String,
    asset: AssetId,
    amount: u128,
    fee_zek: u128,
    nonce: u64,
    envelope: HybridEnvelope,
    swap_details: Option<SwapSummary>,
) -> TxRecord {
    TxRecord {
        tx_id,
        tx_type: tx_type.to_owned(),
        status: status.to_owned(),
        block_height,
        timestamp_unix,
        from,
        to,
        asset: asset.symbol().to_owned(),
        amount: amount.to_string(),
        fee_zek: fee_zek.to_string(),
        nonce,
        scheme: envelope.scheme.canonical_name().to_owned(),
        pq_verified: envelope.scheme.is_post_quantum(),
        classical_pk_bytes: envelope.classical_pk.len(),
        pq_pk_bytes: envelope.pq_pk.len(),
        classical_sig_bytes: envelope.classical_sig.len(),
        pq_sig_bytes: envelope.pq_sig.len(),
        envelope,
        swap_details,
    }
}
