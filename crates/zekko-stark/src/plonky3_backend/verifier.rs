//! Plonky3 Verifier implementation using p3-uni-stark.
//!
//! This module provides a complete verifier implementation that uses
//! Plonky3's p3-uni-stark to verify STARK proofs for defined AIRs.

use crate::{Proof, ProofError, Statement, Verifier as ZekkoVerifier};
use p3_baby_bear::{BabyBear, DiffusionMatrixBabyBear};
use p3_challenger::DuplexChallenger;
use p3_commit::ExtensionMmcs;
use p3_dft::Radix2DitParallel;
use p3_field::extension::BinomialExtensionField;
use p3_field::{AbstractField, Field};
use p3_fri::{FriConfig, TwoAdicFriPcs};
use p3_merkle_tree::FieldMerkleTreeMmcs;
use p3_poseidon2::{Poseidon2, Poseidon2ExternalMatrixGeneral};
use p3_symmetric::{PaddingFreeSponge, TruncatedPermutation};
use p3_uni_stark::{verify, StarkConfig};
use rand::SeedableRng;
use rand_chacha::ChaCha8Rng;

use super::constants::BABYBEAR_PRIME;
use super::plonky3::TransferAir;
use super::shielded_air::ShieldedTransactionAir;

// Type aliases matching p3-uni-stark patterns (same as prover)
type Val = BabyBear;
type Perm = Poseidon2<Val, Poseidon2ExternalMatrixGeneral, DiffusionMatrixBabyBear, 16, 7>;
type MyHash = PaddingFreeSponge<Perm, 16, 8, 8>;
type MyCompress = TruncatedPermutation<Perm, 2, 8, 16>;
type ValMmcs =
    FieldMerkleTreeMmcs<<Val as Field>::Packing, <Val as Field>::Packing, MyHash, MyCompress, 8>;
type Challenge = BinomialExtensionField<Val, 4>;
type ChallengeMmcs = ExtensionMmcs<Val, Challenge, ValMmcs>;
type Challenger = DuplexChallenger<Val, Perm, 16, 8>;
type Dft = Radix2DitParallel;
type Pcs = TwoAdicFriPcs<Val, Dft, ValMmcs, ChallengeMmcs>;
type MyConfig = StarkConfig<Pcs, Challenge, Challenger>;

/// Plonky3 verifier configuration.
#[derive(Clone, Debug)]
pub struct Plonky3Config {
    /// Number of rows in the trace (power of 2).
    pub log_rows: usize,
}

impl Default for Plonky3Config {
    fn default() -> Self {
        Self {
            log_rows: 16,
        }
    }
}

/// Plonky3 verifier for STARK proofs.
pub struct Plonky3Verifier {
    config: Plonky3Config,
}

impl Default for Plonky3Verifier {
    fn default() -> Self {
        Self::with_config(Plonky3Config::default())
    }
}

impl Plonky3Verifier {
    /// Create a new Plonky3 verifier with custom config.
    pub fn with_config(config: Plonky3Config) -> Self {
        Self { config }
    }

    /// Create STARK configuration (created fresh each time to avoid Clone requirements).
    /// Uses deterministic RNG with fixed seed to ensure prover and verifier use same config.
    fn create_stark_config() -> (Perm, MyConfig) {
        let mut rng = ChaCha8Rng::seed_from_u64(42);
        let perm = Perm::new_from_rng_128(
            Poseidon2ExternalMatrixGeneral,
            DiffusionMatrixBabyBear::default(),
            &mut rng,
        );
        let hash = MyHash::new(perm.clone());
        let compress = MyCompress::new(perm.clone());
        let val_mmcs = ValMmcs::new(hash, compress);
        let challenge_mmcs = ChallengeMmcs::new(val_mmcs.clone());
        let dft = Dft {};
        let fri_config = FriConfig {
            log_blowup: 2,
            num_queries: 28,
            proof_of_work_bits: 8,
            mmcs: challenge_mmcs,
        };
        let pcs = Pcs::new(dft, val_mmcs, fri_config);
        let stark_config = MyConfig::new(pcs);
        (perm, stark_config)
    }
}

impl ZekkoVerifier for Plonky3Verifier {
    fn scheme(&self) -> &'static str {
        "plonky3-v0.2"
    }

    fn verify(&self, stmt: &Statement, proof: &Proof) -> Result<(), ProofError> {
        if proof.scheme != "plonky3-v0.2" {
            return Err(ProofError::SchemeMismatch {
                producer: proof.scheme.clone(),
                consumer: "plonky3-v0.2".into(),
            });
        }
        if proof.bytes.is_empty() { return Err(ProofError::Rejected); }
        let p3_proof: p3_uni_stark::Proof<MyConfig> = bincode::deserialize(&proof.bytes)
            .map_err(|e| ProofError::Prover(format!("proof deserialization failed: {}", e)))?;
        let public_values: Vec<Val> = stmt.public_inputs
            .chunks(8)
            .take(3)
            .map(|chunk| {
                let mut bytes = [0u8; 8];
                bytes[..chunk.len().min(8)].copy_from_slice(&chunk[..chunk.len().min(8)]);
                Val::from_canonical_u64(u64::from_le_bytes(bytes) % BABYBEAR_PRIME)
            })
            .collect();
        let (perm, stark_config) = Self::create_stark_config();
        let mut challenger = Challenger::new(perm.clone());
        let is_shielded = matches!(
            stmt.kind.as_str(),
            "shielded" | "shielded.v1" | "shielded_spend.v1" | "shielded_output.v1"
        );
        let result = if is_shielded {
            let (n_in, n_out) = ShieldedTransactionAir::dims_from_stmt(&stmt.public_inputs);
            let air = ShieldedTransactionAir { num_inputs: n_in, num_outputs: n_out };
            verify(&stark_config, &air, &mut challenger, &p3_proof, &public_values)
        } else {
            let air = TransferAir {};
            verify(&stark_config, &air, &mut challenger, &p3_proof, &public_values)
        };
        result.map_err(|e| ProofError::Prover(format!("p3-uni-stark verification failed: {:?}", e)))?;
        tracing::debug!(
            target = "zekko-stark::plonky3",
            kind = %stmt.kind,
            proof_bytes = proof.bytes.len(),
            "plonky3 verify (real p3-uni-stark implementation)",
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_plonky3_verifier_scheme() {
        let verifier = Plonky3Verifier::default();
        assert_eq!(verifier.scheme(), "plonky3-v0.2");
    }

    #[test]
    fn test_scheme_mismatch() {
        let verifier = Plonky3Verifier::default();
        let stmt = Statement {
            kind: "transfer".into(),
            public_inputs: vec![],
        };
        let proof = Proof {
            scheme: "other-scheme".into(),
            bytes: vec![1, 2, 3],
        };

        let result = verifier.verify(&stmt, &proof);
        assert!(matches!(result, Err(ProofError::SchemeMismatch { .. })));
    }

    #[test]
    fn test_empty_proof_rejected() {
        let verifier = Plonky3Verifier::default();
        let stmt = Statement {
            kind: "transfer".into(),
            public_inputs: vec![],
        };
        let proof = Proof {
            scheme: "plonky3-v0.2".into(),
            bytes: vec![],
        };

        let result = verifier.verify(&stmt, &proof);
        assert!(matches!(result, Err(ProofError::Rejected)));
    }
}
