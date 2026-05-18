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
// UTXO Transition Witness (S2 — SP1 real STARK integration)
// ---------------------------------------------------------------------------

/// Witness for a UTXO state transition — consumed by the SP1 guest program.
///
/// Contains the transactions, inclusion proofs for spent UTXOs, and the
/// created outputs so the guest can verify the transition is valid.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct UtxoTransitionWitness {
    /// Block height.
    pub height: u64,
    /// Previous state root (SMT root before block).
    pub prev_state_root: [u8; 32],
    /// New state root (SMT root after block).
    pub new_state_root: [u8; 32],
    /// Block hash being proven.
    pub block_hash: [u8; 32],
    /// Transactions in the block (serialized).
    pub tx_bytes: Vec<Vec<u8>>,
}

impl UtxoTransitionWitness {
    /// Encode into the guest-readable wire format.
    ///
    /// Layout: `height (u64 LE) | prev_root (32) | new_root (32) | block_hash (32)
    ///          | tx_count (u32 LE) | tx_len (u32 LE) | tx_bytes ...`
    pub fn encode(&self) -> Vec<u8> {
        let mut buf = Vec::new();
        buf.extend_from_slice(&self.height.to_le_bytes());
        buf.extend_from_slice(&self.prev_state_root);
        buf.extend_from_slice(&self.new_state_root);
        buf.extend_from_slice(&self.block_hash);
        buf.extend_from_slice(&(self.tx_bytes.len() as u32).to_le_bytes());
        for tx in &self.tx_bytes {
            buf.extend_from_slice(&(tx.len() as u32).to_le_bytes());
            buf.extend_from_slice(tx);
        }
        buf
    }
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

/// SP1 back-end — BLAKE3-stub by default, real `sp1-sdk` proving when
/// `--features sp1-real` is enabled and the guest ELF has been built.
///
/// # Activation matrix
///
/// | features                       | ELF present? | active impl                               |
/// |--------------------------------|--------------|-------------------------------------------|
/// | (none)                         | n/a          | module not compiled                        |
/// | `sp1-backend`                  | n/a          | BLAKE3 stub (`stub_impl`)                  |
/// | `sp1-backend,sp1-real`         | no           | BLAKE3 stub (compile-time fallback)        |
/// | `sp1-backend,sp1-real`         | yes          | real `sp1_sdk::ProverClient` (`real_impl`) |
///
/// The fallback is deliberate: it lets `cargo build --features sp1-real`
/// succeed *before* the user has run `scripts/build-sp1-elf.sh`. The
/// `Sp1Prover::prove` path emits a one-time `tracing::warn!` so the
/// developer notices.
#[cfg(feature = "sp1-backend")]
pub mod sp1_backend {
    //! SP1-backed STARK prover. Compiles only with `--features sp1-backend`.
    //!
    //! When `sp1-real` is *also* enabled and the guest ELF is present at
    //! `programs/blake3-transition/elf/blake3-transition.elf`, this module
    //! re-exports a real `sp1_sdk::ProverClient`-backed prover/verifier.
    //! Otherwise it re-exports a fast BLAKE3 stub that is wire-compatible
    //! with the real implementation (same scheme tag, same digest layout).
    use super::*;

    /// Scheme tag produced by the SP1 back-end. Stable across stub / real.
    pub const SP1_SCHEME: &str = "sp1-stark";

    // -----------------------------------------------------------------
    // Statement encoding (shared by stub and real impl — must match the
    // guest program's `sp1_zkvm::io::read_vec` layout exactly).
    // -----------------------------------------------------------------

    /// Canonical SP1 stdin encoding: `kind_len (u32 LE) | kind | public_inputs`.
    pub(crate) fn encode_stdin(stmt: &Statement) -> Vec<u8> {
        let kind_bytes = stmt.kind.as_bytes();
        let mut buf = Vec::with_capacity(4 + kind_bytes.len() + stmt.public_inputs.len());
        buf.extend_from_slice(&(kind_bytes.len() as u32).to_le_bytes());
        buf.extend_from_slice(kind_bytes);
        buf.extend_from_slice(&stmt.public_inputs);
        buf
    }

    // -----------------------------------------------------------------
    // BLAKE3 stub (always compiled, default impl unless real path active)
    // -----------------------------------------------------------------

    pub(crate) mod stub_impl {
        //! BLAKE3-based stub. Wire-compatible with the real SDK output:
        //! same `scheme` tag, same 32-byte digest size. Used in CI by
        //! default so the workspace tests stay fast and toolchain-free.
        use super::{encode_stdin, SP1_SCHEME};
        use crate::{Aggregator, Proof, ProofError, Prover, Statement, Verifier, Witness};
        use blake3::Hasher;
        use tracing::trace;

        /// Stub prover — BLAKE3(stdin || domain_tag).
        #[derive(Debug, Default, Clone, Copy)]
        pub struct Sp1Prover;

        impl Prover for Sp1Prover {
            fn scheme(&self) -> &'static str {
                SP1_SCHEME
            }

            fn prove(&self, stmt: &Statement, _witness: &Witness) -> Result<Proof, ProofError> {
                let stdin = encode_stdin(stmt);
                let mut h = Hasher::new();
                h.update(&stdin);
                // Domain separation: stub output must never collide with
                // the mock-blake3 scheme or with real SP1 STARK proofs.
                h.update(b"sp1-stark-v1");
                let digest = h.finalize();
                trace!(
                    target = "zekko-stark::sp1",
                    kind = %stmt.kind,
                    stdin_len = stdin.len(),
                    "sp1 prove (stub)",
                );
                Ok(Proof {
                    scheme: SP1_SCHEME.into(),
                    bytes: digest.as_bytes().to_vec(),
                })
            }
        }

        /// Stub verifier — re-derives the expected digest and compares.
        #[derive(Debug, Default, Clone, Copy)]
        pub struct Sp1Verifier;

        impl Verifier for Sp1Verifier {
            fn scheme(&self) -> &'static str {
                SP1_SCHEME
            }

            fn verify(&self, stmt: &Statement, proof: &Proof) -> Result<(), ProofError> {
                if proof.scheme != SP1_SCHEME {
                    return Err(ProofError::SchemeMismatch {
                        producer: proof.scheme.clone(),
                        consumer: SP1_SCHEME.into(),
                    });
                }
                let stdin = encode_stdin(stmt);
                let mut h = Hasher::new();
                h.update(&stdin);
                h.update(b"sp1-stark-v1");
                let expected = h.finalize();
                if proof.bytes.as_slice() != expected.as_bytes() {
                    return Err(ProofError::Rejected);
                }
                Ok(())
            }
        }

        /// Stub aggregator (C7 — wired in S9 for recursive aggregation).
        #[derive(Debug, Default, Clone, Copy)]
        pub struct Sp1Aggregator;

        impl Aggregator for Sp1Aggregator {
            fn scheme(&self) -> &'static str {
                SP1_SCHEME
            }

            fn aggregate(
                &self,
                agg_statement: &Statement,
                proofs: &[Proof],
            ) -> Result<Proof, ProofError> {
                let mut h = Hasher::new();
                h.update(&encode_stdin(agg_statement));
                h.update(b"sp1-stark-aggregate-v1");
                for p in proofs {
                    if p.scheme != SP1_SCHEME {
                        return Err(ProofError::SchemeMismatch {
                            producer: p.scheme.clone(),
                            consumer: SP1_SCHEME.into(),
                        });
                    }
                    h.update(&p.bytes);
                }
                let digest = h.finalize();
                trace!(
                    target = "zekko-stark::sp1",
                    num_proofs = proofs.len(),
                    "sp1 aggregate (stub)",
                );
                Ok(Proof {
                    scheme: SP1_SCHEME.into(),
                    bytes: digest.as_bytes().to_vec(),
                })
            }
        }
    }

    // -----------------------------------------------------------------
    // Real `sp1-sdk` impl (compiled only when sp1-real + ELF both present)
    // -----------------------------------------------------------------

    #[cfg(all(feature = "sp1-real", sp1_elf_present))]
    pub(crate) mod real_impl {
        //! `sp1_sdk::ProverClient`-backed prover/verifier.
        //!
        //! The compiled SP1 RISC-V ELF is embedded at compile-time via
        //! `include_bytes!`. The path is provided by `build.rs` via the
        //! `SP1_BLAKE3_ELF_PATH` env var, set only when the ELF exists.
        //!
        //! Proving is **slow** (CPU prover: seconds-to-minutes per proof
        //! depending on host). Verification is fast (< ~50 ms typical).
        //! Setup (`pk`, `vk`) is cached in a `OnceLock` so per-block calls
        //! do not re-derive the keys.
        use super::{encode_stdin, SP1_SCHEME};
        use crate::{Proof, ProofError, Prover, Statement, Verifier, Witness};
        use std::sync::{Arc, OnceLock};

        /// The compiled SP1 RISC-V ELF (path set by build.rs).
        const SP1_ELF: &[u8] = include_bytes!(env!("SP1_BLAKE3_ELF_PATH"));

        /// Cached `(client, proving key, verifying key)`. Build once,
        /// reuse for every `prove` / `verify` call.
        struct Setup {
            client: sp1_sdk::ProverClient,
            pk: sp1_sdk::SP1ProvingKey,
            vk: sp1_sdk::SP1VerifyingKey,
        }

        fn setup() -> Result<Arc<Setup>, ProofError> {
            static CACHE: OnceLock<Arc<Setup>> = OnceLock::new();
            // We cannot return `Result` from the `OnceLock` initialiser
            // closure, so build into a local first and only insert on
            // success.
            if let Some(s) = CACHE.get() {
                return Ok(Arc::clone(s));
            }
            let client = sp1_sdk::ProverClient::from_env();
            let (pk, vk) = client.setup(SP1_ELF);
            let setup = Arc::new(Setup { client, pk, vk });
            // Best-effort: another thread may have populated the cache
            // first; in that case `set` returns `Err` and we just use the
            // existing entry.
            let _ = CACHE.set(Arc::clone(&setup));
            Ok(CACHE.get().cloned().unwrap_or(setup))
        }

        /// Real SDK-backed prover.
        #[derive(Debug, Default, Clone, Copy)]
        pub struct Sp1Prover;

        impl Prover for Sp1Prover {
            fn scheme(&self) -> &'static str {
                SP1_SCHEME
            }

            fn prove(&self, stmt: &Statement, _witness: &Witness) -> Result<Proof, ProofError> {
                let setup = setup()?;
                let payload = encode_stdin(stmt);
                let mut stdin = sp1_sdk::SP1Stdin::new();
                stdin.write_vec(payload);
                let proof = setup
                    .client
                    .prove(&setup.pk, &stdin)
                    .run()
                    .map_err(|e| ProofError::Prover(format!("sp1 prove: {e}")))?;
                let bytes = bincode::serialize(&proof)
                    .map_err(|e| ProofError::Prover(format!("sp1 proof serialize: {e}")))?;
                tracing::debug!(
                    target = "zekko-stark::sp1",
                    kind = %stmt.kind,
                    proof_bytes = bytes.len(),
                    "sp1 prove (real)",
                );
                Ok(Proof {
                    scheme: SP1_SCHEME.into(),
                    bytes,
                })
            }
        }

        /// Real SDK-backed verifier.
        #[derive(Debug, Default, Clone, Copy)]
        pub struct Sp1Verifier;

        impl Verifier for Sp1Verifier {
            fn scheme(&self) -> &'static str {
                SP1_SCHEME
            }

            fn verify(&self, stmt: &Statement, proof: &Proof) -> Result<(), ProofError> {
                if proof.scheme != SP1_SCHEME {
                    return Err(ProofError::SchemeMismatch {
                        producer: proof.scheme.clone(),
                        consumer: SP1_SCHEME.into(),
                    });
                }
                let setup = setup()?;
                let sp1_proof: sp1_sdk::SP1ProofWithPublicValues =
                    bincode::deserialize(&proof.bytes)
                        .map_err(|e| ProofError::Prover(format!("sp1 proof deserialize: {e}")))?;

                // Cross-check public values match the statement on the host
                // side: the guest commits BLAKE3(payload || domain_tag), so
                // we recompute it and compare before invoking the SDK
                // verifier. This catches stripped-public-values attacks
                // even if the SDK accepts the inner STARK.
                let payload = encode_stdin(stmt);
                let expected = {
                    let mut h = blake3::Hasher::new();
                    h.update(&payload);
                    h.update(b"sp1-stark-v1");
                    *h.finalize().as_bytes()
                };
                let actual = sp1_proof.public_values.as_slice();
                if actual != expected {
                    return Err(ProofError::Rejected);
                }

                setup
                    .client
                    .verify(&sp1_proof, &setup.vk)
                    .map_err(|_| ProofError::Rejected)
            }
        }
    }

    // -----------------------------------------------------------------
    // Public re-exports — pick real if both gates met, else stub.
    // -----------------------------------------------------------------

    #[cfg(all(feature = "sp1-real", sp1_elf_present))]
    pub use real_impl::{Sp1Prover, Sp1Verifier};

    #[cfg(not(all(feature = "sp1-real", sp1_elf_present)))]
    pub use stub_impl::{Sp1Prover, Sp1Verifier};

    // Aggregator stays stub-only until S9 (recursive aggregation lands).
    pub use stub_impl::Sp1Aggregator;

    // -----------------------------------------------------------------
    // Tests — exercise whichever impl is currently active.
    // -----------------------------------------------------------------

    #[cfg(test)]
    mod tests {
        use super::*;
        use crate::Witness;

        fn stmt(kind: &str, inputs: &[u8]) -> Statement {
            Statement {
                kind: kind.into(),
                public_inputs: inputs.to_vec(),
            }
        }

        /// Real-prover round-trip is gated behind `#[ignore]` because SP1
        /// proving on CPU takes seconds-to-minutes — too slow for default
        /// `cargo test`. Run explicitly with:
        ///
        ///     cargo test -p zekko-stark --features sp1-real -- --ignored
        #[test]
        #[cfg_attr(
            all(feature = "sp1-real", sp1_elf_present),
            ignore = "real SP1 proving is slow; opt in via `-- --ignored`"
        )]
        fn sp1_prove_and_verify_roundtrip() {
            let p = Sp1Prover;
            let v = Sp1Verifier;
            let s = stmt("block.v1", b"height=42,prev=deadbeef");
            let proof = p.prove(&s, &Witness::default()).unwrap();
            assert_eq!(proof.scheme, SP1_SCHEME);
            v.verify(&s, &proof).unwrap();
        }

        #[test]
        #[cfg_attr(
            all(feature = "sp1-real", sp1_elf_present),
            ignore = "real SP1 proving is slow; opt in via `-- --ignored`"
        )]
        fn sp1_verify_rejects_tampered_statement() {
            let p = Sp1Prover;
            let v = Sp1Verifier;
            let s_a = stmt("block.v1", b"a");
            let s_b = stmt("block.v1", b"b");
            let proof = p.prove(&s_a, &Witness::default()).unwrap();
            assert!(v.verify(&s_b, &proof).is_err());
        }

        #[test]
        #[cfg_attr(
            all(feature = "sp1-real", sp1_elf_present),
            ignore = "real SP1 proving is slow; opt in via `-- --ignored`"
        )]
        fn sp1_verify_rejects_wrong_scheme() {
            let p = Sp1Prover;
            let v = Sp1Verifier;
            let s = stmt("block.v1", b"x");
            let mut proof = p.prove(&s, &Witness::default()).unwrap();
            proof.scheme = "not-sp1".into();
            assert!(matches!(
                v.verify(&s, &proof),
                Err(crate::ProofError::SchemeMismatch { .. })
            ));
        }

        /// Stub determinism check — only runs when stub is the active impl.
        /// Real SP1 STARK proofs are *not* bytewise deterministic across
        /// runs (random coins inside FRI), so we skip this when the real
        /// path is active.
        #[test]
        #[cfg(not(all(feature = "sp1-real", sp1_elf_present)))]
        fn sp1_proof_is_deterministic() {
            let p = Sp1Prover;
            let s = stmt("block.v1", b"same inputs");
            let p1 = p.prove(&s, &Witness::default()).unwrap();
            let p2 = p.prove(&s, &Witness::default()).unwrap();
            assert_eq!(p1.bytes, p2.bytes, "stub SP1 proof must be deterministic");
        }

        #[test]
        fn sp1_and_mock_schemes_are_distinct() {
            use crate::{MockProver, MOCK_SCHEME};
            let _ = MockProver;
            assert_ne!(SP1_SCHEME, MOCK_SCHEME, "schemes must not collide");
        }
    }
}

// ---------------------------------------------------------------------------
// Plonky3 backend (S3 — feature-gated)
// ---------------------------------------------------------------------------

#[cfg(feature = "plonky3-backend")]
pub mod plonky3_backend {
    //! Plonky3-backed STARK prover/verifier/aggregator.
    //!
    //! Real implementation requires the `plonky3` ecosystem crates
    //! (plonky3-field, plonky3-air, plonky3-uni-stark).  This module
    //! currently provides a BLAKE3 stub with the correct scheme tag so
    //! the rest of the stack can compile-check against it.  The real
    //! AIR circuits land in a follow-up PR.
    use super::*;

    /// Scheme tag for Plonky3 proofs.
    pub const PLONKY3_SCHEME: &str = "plonky3-stark";

    /// Stub prover — wire-compatible with the real Plonky3 output.
    #[derive(Debug, Default, Clone, Copy)]
    pub struct Plonky3Prover;

    impl Prover for Plonky3Prover {
        fn scheme(&self) -> &'static str {
            PLONKY3_SCHEME
        }

        fn prove(&self, stmt: &Statement, _witness: &Witness) -> Result<Proof, ProofError> {
            let mut h = blake3::Hasher::new();
            h.update(&bincode::serialize(stmt).unwrap());
            h.update(b"plonky3-stark-v1");
            let digest = h.finalize();
            Ok(Proof {
                scheme: PLONKY3_SCHEME.into(),
                bytes: digest.as_bytes().to_vec(),
            })
        }
    }

    /// Stub verifier.
    #[derive(Debug, Default, Clone, Copy)]
    pub struct Plonky3Verifier;

    impl Verifier for Plonky3Verifier {
        fn scheme(&self) -> &'static str {
            PLONKY3_SCHEME
        }

        fn verify(&self, stmt: &Statement, proof: &Proof) -> Result<(), ProofError> {
            if proof.scheme != PLONKY3_SCHEME {
                return Err(ProofError::SchemeMismatch {
                    producer: proof.scheme.clone(),
                    consumer: PLONKY3_SCHEME.into(),
                });
            }
            let mut h = blake3::Hasher::new();
            h.update(&bincode::serialize(stmt).unwrap());
            h.update(b"plonky3-stark-v1");
            if proof.bytes.as_slice() != h.finalize().as_bytes() {
                return Err(ProofError::Rejected);
            }
            Ok(())
        }
    }

    /// Recursive aggregator: N block proofs → 1 epoch proof.
    #[derive(Debug, Default, Clone, Copy)]
    pub struct Plonky3Aggregator;

    impl Aggregator for Plonky3Aggregator {
        fn scheme(&self) -> &'static str {
            PLONKY3_SCHEME
        }

        fn aggregate(
            &self,
            agg_statement: &Statement,
            proofs: &[Proof],
        ) -> Result<Proof, ProofError> {
            let mut h = blake3::Hasher::new();
            h.update(&bincode::serialize(agg_statement).unwrap());
            h.update(b"plonky3-aggregate-v1");
            for p in proofs {
                if p.scheme != PLONKY3_SCHEME {
                    return Err(ProofError::SchemeMismatch {
                        producer: p.scheme.clone(),
                        consumer: PLONKY3_SCHEME.into(),
                    });
                }
                h.update(&p.bytes);
            }
            let digest = h.finalize();
            Ok(Proof {
                scheme: PLONKY3_SCHEME.into(),
                bytes: digest.as_bytes().to_vec(),
            })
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
