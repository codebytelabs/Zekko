//! Module M2 — Recursive STARK Proof System.
//!
//! This crate defines the **canonical abstractions** the rest of the stack
//! uses for zero-knowledge proofs: [`Prover`], [`Verifier`], [`Aggregator`],
//! plus wire-format types [`Statement`], [`Witness`], and the re-exported
//! [`zekko_types::Proof`].
//!
//! A deterministic [`MockProver`] is always compiled in. Real back-ends
//! (Winterfell, SP1, RISC Zero, plonky3) are feature-gated so the default
//! workspace build stays fast — see `Cargo.toml`.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

use serde::{Deserialize, Serialize};
use thiserror::Error;
use tracing::trace;
use zekko_types::{Hash, Proof};

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors produced by the proof system.
#[derive(Debug, Error)]
pub enum ProofError {
    /// Prover could not produce a proof (invalid witness, backend failure).
    #[error("prover error: {0}")]
    Prover(String),

    /// Verifier rejected the proof.
    #[error("verification rejected")]
    Rejected,

    /// Proof scheme mismatch between producer and consumer.
    #[error("scheme mismatch: producer='{producer}', consumer='{consumer}'")]
    SchemeMismatch {
        /// Scheme declared by the producing prover.
        producer: String,
        /// Scheme the consumer expected.
        consumer: String,
    },
}

// ---------------------------------------------------------------------------
// Statement / Witness
// ---------------------------------------------------------------------------

/// Public statement being proven. Opaque from the proof-system's point of view;
/// its meaning is determined by the caller (e.g. "block X transitions state R1
/// to R2 correctly").
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize, Default)]
pub struct Statement {
    /// Protocol-level tag (e.g. "block.v1", "zkvm.v1", "agg.v1").
    pub kind: String,
    /// Canonical bytes describing the public inputs.
    pub public_inputs: Vec<u8>,
}

impl Statement {
    /// BLAKE3 digest of the statement — used for verifier-side keying.
    pub fn digest(&self) -> Hash {
        let bytes = bincode::serialize(self).expect("Statement is always serializable");
        Hash::of(&bytes)
    }
}

/// Private witness consumed by the prover. Never seen by verifiers.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize, Default)]
pub struct Witness {
    /// Opaque witness bytes — exact meaning depends on `Statement::kind`.
    pub bytes: Vec<u8>,
}

// ---------------------------------------------------------------------------
// Traits
// ---------------------------------------------------------------------------

/// Something that can produce STARK proofs.
pub trait Prover: Send + Sync {
    /// Scheme identifier this prover produces.
    fn scheme(&self) -> &'static str;

    /// Generate a proof for a `Statement` using the private `Witness`.
    fn prove(&self, stmt: &Statement, witness: &Witness) -> Result<Proof, ProofError>;
}

/// Something that can verify STARK proofs.
pub trait Verifier: Send + Sync {
    /// Scheme identifier this verifier understands.
    fn scheme(&self) -> &'static str;

    /// Verify a proof against a public statement.
    fn verify(&self, stmt: &Statement, proof: &Proof) -> Result<(), ProofError>;
}

/// Something that can aggregate many proofs into one.
pub trait Aggregator: Send + Sync {
    /// Scheme identifier.
    fn scheme(&self) -> &'static str;

    /// Aggregate `proofs` into one. The aggregate is verifiable under the
    /// same verifier against the aggregated statement (`agg_statement`).
    fn aggregate(&self, agg_statement: &Statement, proofs: &[Proof]) -> Result<Proof, ProofError>;
}

// ---------------------------------------------------------------------------
// Mock implementation
// ---------------------------------------------------------------------------

/// Deterministic, non-cryptographic prover useful for tests, devnet, and the
/// default workspace build. The "proof" is simply a BLAKE3 digest of the
/// statement (not zero-knowledge, not sound, but always verifies).
#[derive(Debug, Default, Clone, Copy)]
pub struct MockProver;

/// Scheme tag used by the mock back-end.
pub const MOCK_SCHEME: &str = "mock-blake3";

impl Prover for MockProver {
    fn scheme(&self) -> &'static str {
        MOCK_SCHEME
    }

    fn prove(&self, stmt: &Statement, _witness: &Witness) -> Result<Proof, ProofError> {
        let digest = stmt.digest();
        trace!(target = "zekko-stark", kind = %stmt.kind, "mock prove");
        Ok(Proof {
            scheme: MOCK_SCHEME.into(),
            bytes: digest.0.to_vec(),
        })
    }
}

impl Verifier for MockProver {
    fn scheme(&self) -> &'static str {
        MOCK_SCHEME
    }

    fn verify(&self, stmt: &Statement, proof: &Proof) -> Result<(), ProofError> {
        if proof.scheme != MOCK_SCHEME {
            return Err(ProofError::SchemeMismatch {
                producer: proof.scheme.clone(),
                consumer: MOCK_SCHEME.into(),
            });
        }
        if proof.bytes.as_slice() != stmt.digest().0.as_slice() {
            return Err(ProofError::Rejected);
        }
        Ok(())
    }
}

impl Aggregator for MockProver {
    fn scheme(&self) -> &'static str {
        MOCK_SCHEME
    }

    fn aggregate(&self, agg_statement: &Statement, proofs: &[Proof]) -> Result<Proof, ProofError> {
        use blake3::Hasher;
        let mut h = Hasher::new();
        h.update(&agg_statement.digest().0);
        for p in proofs {
            if p.scheme != MOCK_SCHEME {
                return Err(ProofError::SchemeMismatch {
                    producer: p.scheme.clone(),
                    consumer: MOCK_SCHEME.into(),
                });
            }
            h.update(&p.bytes);
        }
        let digest = h.finalize();
        Ok(Proof {
            scheme: MOCK_SCHEME.into(),
            bytes: digest.as_bytes().to_vec(),
        })
    }
}

// ---------------------------------------------------------------------------
// Back-end hooks (feature-gated)
// ---------------------------------------------------------------------------

/// Placeholder module for the Winterfell back-end. When the feature is
/// enabled, a real `WinterfellProver` is compiled here.
#[cfg(feature = "winterfell-backend")]
pub mod winterfell_backend {
    //! Real Winterfell-backed prover (to be implemented in a future sprint;
    //! see `SPRINT_PLAN.md` S6). Compiled only with `--features winterfell-backend`.
    use super::*;

    /// Placeholder type so downstream crates can `use`-path compile-check.
    #[derive(Debug, Default)]
    pub struct WinterfellProver;

    impl Prover for WinterfellProver {
        fn scheme(&self) -> &'static str {
            "winterfell-stark"
        }

        fn prove(&self, _stmt: &Statement, _witness: &Witness) -> Result<Proof, ProofError> {
            Err(ProofError::Prover(
                "winterfell backend not yet wired".into(),
            ))
        }
    }
}

/// Placeholder module for the SP1 back-end (S5). When the feature is
/// enabled, a real `Sp1Prover` is compiled here.
#[cfg(feature = "sp1-backend")]
pub mod sp1_backend {
    //! SP1-backed prover (to be implemented in a future sprint;
    //! see `SPRINT_PLAN.md` S5). Compiled only with `--features sp1-backend`.
    use super::*;

    /// Placeholder type so downstream crates can `use`-path compile-check.
    #[derive(Debug, Default)]
    pub struct Sp1Prover;

    impl Prover for Sp1Prover {
        fn scheme(&self) -> &'static str {
            "sp1-stark"
        }

        fn prove(&self, _stmt: &Statement, _witness: &Witness) -> Result<Proof, ProofError> {
            Err(ProofError::Prover(
                "SP1 backend not yet wired — enable this feature once the SP1 SDK is integrated".into(),
            ))
        }
    }

    impl Verifier for Sp1Prover {
        fn scheme(&self) -> &'static str {
            "sp1-stark"
        }

        fn verify(&self, _stmt: &Statement, _proof: &Proof) -> Result<(), ProofError> {
            Err(ProofError::Prover(
                "SP1 backend not yet wired".into(),
            ))
        }
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn statement(kind: &str, payload: &[u8]) -> Statement {
        Statement {
            kind: kind.into(),
            public_inputs: payload.to_vec(),
        }
    }

    #[test]
    fn mock_prove_and_verify_roundtrip() {
        let p = MockProver;
        let stmt = statement("block.v1", b"state root delta");
        let proof = p.prove(&stmt, &Witness::default()).unwrap();
        assert_eq!(proof.scheme, MOCK_SCHEME);
        p.verify(&stmt, &proof).unwrap();
    }

    #[test]
    fn mock_verify_fails_on_tampered_statement() {
        let p = MockProver;
        let stmt_a = statement("block.v1", b"a");
        let stmt_b = statement("block.v1", b"b");
        let proof = p.prove(&stmt_a, &Witness::default()).unwrap();
        assert!(p.verify(&stmt_b, &proof).is_err());
    }

    #[test]
    fn mock_verify_fails_on_wrong_scheme() {
        let p = MockProver;
        let stmt = statement("block.v1", b"x");
        let mut proof = p.prove(&stmt, &Witness::default()).unwrap();
        proof.scheme = "not-mock".into();
        assert!(matches!(
            p.verify(&stmt, &proof),
            Err(ProofError::SchemeMismatch { .. })
        ));
    }

    #[test]
    fn aggregate_is_deterministic_and_verifies() {
        let p = MockProver;
        let stmts: Vec<_> = (0..4).map(|i| statement("block.v1", &[i as u8])).collect();
        let proofs: Vec<Proof> = stmts
            .iter()
            .map(|s| p.prove(s, &Witness::default()).unwrap())
            .collect();

        let agg_stmt = statement("agg.v1", b"blocks 0..4");
        let agg1 = p.aggregate(&agg_stmt, &proofs).unwrap();
        let agg2 = p.aggregate(&agg_stmt, &proofs).unwrap();
        assert_eq!(agg1.bytes, agg2.bytes);
    }

    proptest! {
        #[test]
        fn prove_then_verify_always_succeeds(bytes in proptest::collection::vec(any::<u8>(), 0..128)) {
            let p = MockProver;
            let stmt = statement("prop.v1", &bytes);
            let proof = p.prove(&stmt, &Witness::default()).unwrap();
            prop_assert!(p.verify(&stmt, &proof).is_ok());
        }
    }
}
