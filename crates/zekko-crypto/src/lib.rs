//! Cryptographic primitives for Zekko.
//!
//! - **Hashing:** BLAKE3 (content addressing), SHA‑256 / SHA‑3 (interop).
//! - **User signatures:** Ed25519 via `ed25519-dalek`.
//! - **Validator signatures (BLS):** feature‑gated behind `bls` via `blst`.
//! - **Threshold signatures / DKG:** a minimal in‑memory stub is provided so the
//!   rest of the stack can compile and be exercised in tests. A production
//!   implementation will replace [`threshold::InMemoryCommittee`] in a future
//!   sprint (see `SPRINT_PLAN.md`).

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

pub mod dkg;
pub mod dilithium_agg;
pub mod hash;
pub mod pedersen;
pub mod signing;
pub mod slip10;
pub mod threshold;

#[cfg(feature = "bls")]
pub mod bls;

#[cfg(feature = "post-quantum")]
pub mod dilithium;

#[cfg(feature = "post-quantum")]
pub mod hybrid;

use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Errors emitted by the crypto layer.
#[derive(Debug, Error)]
pub enum CryptoError {
    /// Generic signing failure (invalid key length, backend failure, etc.).
    #[error("signing error: {0}")]
    Signing(String),

    /// Signature did not verify against the provided message and key.
    #[error("verification failed")]
    VerifyFailed,

    /// Threshold scheme failed (not enough shares, wrong committee, etc.).
    #[error("threshold error: {0}")]
    Threshold(String),

    /// Key material decode failed.
    #[error("invalid key material: {0}")]
    InvalidKey(String),
}

// ---------------------------------------------------------------------------
// Peer-to-validator identity binding (SignedGossip)
// ---------------------------------------------------------------------------

/// Signed gossip message envelope for validator identity binding.
/// Validators sign their gossip messages to prove identity.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SignedGossip {
    /// The actual gossip payload (e.g., block, vote, transaction)
    pub payload: Vec<u8>,
    /// The validator's Ed25519 public key (32 bytes)
    pub validator_pubkey: Vec<u8>,
    /// Ed25519 signature over the payload (64 bytes)
    pub signature: Vec<u8>,
}

impl SignedGossip {
    /// Create a new signed gossip message by signing the payload.
    pub fn sign(payload: Vec<u8>, keypair: &signing::Keypair) -> Self {
        let validator_pubkey = keypair.verifying().to_bytes().to_vec();
        let signature = keypair.sign(&payload).to_bytes().to_vec();
        Self {
            payload,
            validator_pubkey,
            signature,
        }
    }

    /// Verify the gossip signature using the validator's public key.
    pub fn verify(&self) -> bool {
        verify_gossip_signature(&self.payload, &self.validator_pubkey, &self.signature)
    }
}

/// Verify a gossip signature given the payload, public key, and signature.
/// This is a standalone helper function for use outside the SignedGossip struct.
pub fn verify_gossip_signature(payload: &[u8], pubkey: &[u8], signature: &[u8]) -> bool {
    if pubkey.len() != 32 || signature.len() != 64 {
        return false;
    }
    let pk = match signing::PublicKey::from_bytes(pubkey) {
        Ok(pk) => pk,
        Err(_) => return false,
    };
    let sig = match signing::Signatur::from_bytes(signature) {
        Ok(s) => s,
        Err(_) => return false,
    };
    pk.verify(payload, &sig).is_ok()
}

#[cfg(test)]
mod gossip_tests {
    use super::*;

    #[test]
    fn test_signed_gossip_verification() {
        let keypair = signing::Keypair::from_seed([1u8; 32]);
        let payload = b"test message".to_vec();
        let signed = SignedGossip::sign(payload.clone(), &keypair);
        assert!(signed.verify());
    }

    #[test]
    fn test_signed_gossip_rejects_invalid_signature() {
        let keypair = signing::Keypair::from_seed([1u8; 32]);
        let payload = b"test message".to_vec();
        let mut signed = SignedGossip::sign(payload, &keypair);
        // Tamper with signature
        signed.signature[0] ^= 0xFF;
        assert!(!signed.verify());
    }

    #[test]
    fn test_verify_gossip_signature_helper() {
        let keypair = signing::Keypair::from_seed([1u8; 32]);
        let payload = b"test message".to_vec();
        let signed = SignedGossip::sign(payload.clone(), &keypair);
        assert!(verify_gossip_signature(
            &signed.payload,
            &signed.validator_pubkey,
            &signed.signature,
        ));
    }
}
