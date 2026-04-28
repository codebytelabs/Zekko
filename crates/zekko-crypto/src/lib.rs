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

pub mod hash;
pub mod signing;
pub mod slip10;
pub mod threshold;

#[cfg(feature = "bls")]
pub mod bls;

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
