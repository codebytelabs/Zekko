// SPDX-License-Identifier: MIT OR Apache-2.0
//! Offline transaction construction, post-quantum hybrid signing, and verification.
//!
//! Zero network calls are performed anywhere in this module.

use crate::amounts::{Asset, MIN_TX_FEE_ZEK};
use crate::error::WalletError;
use crate::mnemonic::derive_address;
use serde::{Deserialize, Serialize};
use zekko_crypto::agility::{verify_envelope, AgileKeypair};
use zekko_types::{Address, Hash, HybridEnvelope};

/// Default target chain ID for offline signing (`zekko-testnet-2`).
pub const DEFAULT_CHAIN_ID: &str = "zekko-testnet-2";

/// Default intent expiration window in seconds (`10` minutes).
pub const DEFAULT_TTL_SECS: u64 = 600;

/// Context string matching `zekko-crypto` and `zekko-testnet-node`.
const HYBRID_KEY_ID_CONTEXT: &[u8] = b"ZEKKO_HYBRID_ID_v1";

/// Canonical JSON transfer payload signed inside a [`HybridEnvelope`].
///
/// Field layout matches `zekko_testnet_node::tx::TransferIntent` exactly.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransferIntent {
    /// Target chain identifier (e.g. `"zekko-testnet-2"`).
    pub chain_id: String,
    /// Sender Bech32m `zk1...` address.
    pub from: String,
    /// Recipient Bech32m `zk1...` address.
    pub to: String,
    /// Asset symbol (`"ZKO"`, `"USDC"`, or `"WBTC"`).
    pub asset: String,
    /// Transfer amount in asset base units (decimal string).
    pub amount: String,
    /// Fee in `zek` (`10^-18 ZKO`, decimal string).
    pub fee_zek: String,
    /// Sender monotonic account nonce.
    pub nonce: u64,
    /// UNIX timestamp (seconds) after which this intent expires.
    pub expires_at_unix: u64,
}

/// Self-contained signed transaction JSON file emitted by `sign --offline`.
///
/// Accepted directly by `POST /v1/tx/submit` (which reads `envelope` and ignores extra metadata).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SignedTxFile {
    /// Deterministic 64-char hex transaction ID (matching `zekko-testnet-node`).
    pub tx_id: String,
    /// Target chain ID.
    pub chain_id: String,
    /// Envelope domain separation tag (`"{chain_id}:tx:v1"`).
    pub domain: String,
    /// Sender `zk1...` address.
    pub from: String,
    /// Recipient `zk1...` address.
    pub to: String,
    /// Asset symbol.
    pub asset: String,
    /// Transfer amount in base units (decimal string).
    pub amount: String,
    /// Fee in `zek` (decimal string).
    pub fee_zek: String,
    /// Sender nonce.
    pub nonce: u64,
    /// Expiration UNIX timestamp (seconds).
    pub expires_at_unix: u64,
    /// Canonical lowercase signature scheme name.
    pub scheme: String,
    /// Signed post-quantum [`HybridEnvelope`].
    pub envelope: HybridEnvelope,
}

/// Helper accepting either a [`SignedTxFile`] wrapper or a bare [`HybridEnvelope`].
#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum SignedPayloadInput {
    Wrapped { envelope: HybridEnvelope },
    Direct(HybridEnvelope),
}

/// Derive the canonical `zk1...` Bech32m address from a [`HybridEnvelope`]'s public keys.
#[must_use]
pub fn derive_address_from_envelope(env: &HybridEnvelope) -> Address {
    let mut hasher = blake3::Hasher::new();
    hasher.update(HYBRID_KEY_ID_CONTEXT);
    hasher.update(&[env.scheme.id()]);
    hasher.update(&env.classical_pk);
    hasher.update(&env.pq_pk);
    Address(*hasher.finalize().as_bytes())
}

/// Compute the deterministic 64-char hex transaction ID matching `zekko-testnet-node`.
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

/// Domain separation tag for user transfer envelopes on `chain_id`.
#[must_use]
pub fn tx_domain_for_chain(chain_id: &str) -> String {
    format!("{chain_id}:tx:v1")
}

/// Build and sign a transfer transaction completely offline using `keypair`.
#[allow(clippy::too_many_arguments)]
pub fn sign_transfer_offline(
    keypair: &AgileKeypair,
    to: &str,
    asset: Asset,
    amount: u128,
    fee_zek: u128,
    nonce: u64,
    chain_id: &str,
    expires_at_unix: u64,
) -> Result<SignedTxFile, WalletError> {
    if amount == 0 {
        return Err(WalletError::InvalidAmount {
            value: "0".to_owned(),
            reason: "transfer amount must be greater than zero".to_owned(),
        });
    }
    if fee_zek < MIN_TX_FEE_ZEK {
        return Err(WalletError::FeeTooLow {
            actual: fee_zek,
            min: MIN_TX_FEE_ZEK,
        });
    }
    let to_addr = Address::parse_bech32m(to).map_err(|e| WalletError::InvalidAddress {
        address: to.to_owned(),
        reason: e.to_string(),
    })?;
    let chain_id = chain_id.trim();
    if chain_id.is_empty() {
        return Err(WalletError::MissingInput(
            "chain_id cannot be empty".to_owned(),
        ));
    }

    let from = derive_address(keypair);
    let to_canonical = to_addr.to_bech32m();
    let domain = tx_domain_for_chain(chain_id);

    let intent = TransferIntent {
        chain_id: chain_id.to_owned(),
        from: from.clone(),
        to: to_canonical.clone(),
        asset: asset.symbol().to_owned(),
        amount: amount.to_string(),
        fee_zek: fee_zek.to_string(),
        nonce,
        expires_at_unix,
    };

    let payload = serde_json::to_vec(&intent)?;
    let envelope = keypair.sign_envelope(&domain, &payload)?;
    let tx_id = compute_tx_id(&envelope);

    Ok(SignedTxFile {
        tx_id,
        chain_id: intent.chain_id,
        domain,
        from,
        to: to_canonical,
        asset: intent.asset,
        amount: intent.amount,
        fee_zek: intent.fee_zek,
        nonce,
        expires_at_unix,
        scheme: envelope.scheme.canonical_name().to_owned(),
        envelope,
    })
}

/// Extract a [`HybridEnvelope`] from either a [`SignedTxFile`] JSON or a bare [`HybridEnvelope`] JSON.
pub fn parse_signed_tx_envelope(raw_json: &str) -> Result<HybridEnvelope, WalletError> {
    let parsed: SignedPayloadInput = serde_json::from_str(raw_json)?;
    Ok(match parsed {
        SignedPayloadInput::Wrapped { envelope } => envelope,
        SignedPayloadInput::Direct(envelope) => envelope,
    })
}

/// Summary returned by offline envelope verification.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VerifiedTxSummary {
    /// Deterministic transaction ID.
    pub tx_id: String,
    /// Canonical scheme name.
    pub scheme: String,
    /// Domain separation string.
    pub domain: String,
    /// Signer Bech32m `zk1...` address derived from the envelope public keys.
    pub signer: String,
    /// Parsed transfer intent, if payload decodes as [`TransferIntent`].
    pub intent: Option<TransferIntent>,
}

/// Verify a [`HybridEnvelope`] offline, checking post-quantum scheme requirement,
/// full classical + FIPS 204 signature verification, and signer/domain consistency
/// when the payload is a [`TransferIntent`].
pub fn verify_signed_tx_envelope(env: &HybridEnvelope) -> Result<VerifiedTxSummary, WalletError> {
    if !env.scheme.is_post_quantum() {
        return Err(WalletError::VerificationFailed(format!(
            "scheme `{}` is not post-quantum",
            env.scheme.canonical_name()
        )));
    }
    verify_envelope(env).map_err(|_| {
        WalletError::VerificationFailed("classical or ML-DSA signature invalid".to_owned())
    })?;

    let signer = derive_address_from_envelope(env).to_bech32m();
    let intent = serde_json::from_slice::<TransferIntent>(&env.payload).ok();
    if let Some(ref parsed) = intent {
        if parsed.from != signer {
            return Err(WalletError::VerificationFailed(format!(
                "signer mismatch: envelope derives `{signer}`, intent claims `{}`",
                parsed.from
            )));
        }
        let expected_domain = tx_domain_for_chain(&parsed.chain_id);
        if env.domain != expected_domain {
            return Err(WalletError::VerificationFailed(format!(
                "domain mismatch: expected `{expected_domain}`, got `{}`",
                env.domain
            )));
        }
    }

    Ok(VerifiedTxSummary {
        tx_id: compute_tx_id(env),
        scheme: env.scheme.canonical_name().to_owned(),
        domain: env.domain.clone(),
        signer,
        intent,
    })
}

/// Verify a signed transaction JSON document (wrapped [`SignedTxFile`] or bare [`HybridEnvelope`]) offline.
pub fn verify_signed_tx_json(raw_json: &str) -> Result<VerifiedTxSummary, WalletError> {
    let env = parse_signed_tx_envelope(raw_json)?;
    verify_signed_tx_envelope(&env)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use crate::mnemonic::derive_keypair_from_seed;
    use zekko_types::{CryptoScheme, ZEK_PER_ZKO};

    #[test]
    fn offline_sign_and_verify_roundtrip_and_tamper_rejected() {
        let sender =
            derive_keypair_from_seed(CryptoScheme::HybridEd25519MlDsa65, &[0x21u8; 32]).unwrap();
        let recipient =
            derive_keypair_from_seed(CryptoScheme::HybridEd25519MlDsa65, &[0x22u8; 32]).unwrap();
        let to_addr = derive_address(&recipient);

        let signed = sign_transfer_offline(
            &sender,
            &to_addr,
            Asset::Zko,
            5 * ZEK_PER_ZKO,
            MIN_TX_FEE_ZEK,
            0,
            DEFAULT_CHAIN_ID,
            1_800_000_000,
        )
        .unwrap();

        let json = serde_json::to_string_pretty(&signed).unwrap();
        let summary = verify_signed_tx_json(&json).unwrap();
        assert_eq!(summary.tx_id, signed.tx_id);
        assert_eq!(summary.signer, derive_address(&sender));
        assert_eq!(summary.domain, "zekko-testnet-2:tx:v1");
        assert!(summary.intent.is_some());

        // Flip 1 byte in pq_sig -> MUST fail verification.
        let mut bad_pq = signed.clone();
        bad_pq.envelope.pq_sig[0] ^= 0xFF;
        assert!(verify_signed_tx_envelope(&bad_pq.envelope).is_err());

        // Flip 1 byte in classical_sig -> MUST fail verification.
        let mut bad_cl = signed.clone();
        bad_cl.envelope.classical_sig[0] ^= 0xFF;
        assert!(verify_signed_tx_envelope(&bad_cl.envelope).is_err());

        // Tamper payload -> MUST fail verification.
        let mut bad_payload = signed;
        bad_payload.envelope.payload[0] ^= 0x01;
        assert!(verify_signed_tx_envelope(&bad_payload.envelope).is_err());
    }
}
