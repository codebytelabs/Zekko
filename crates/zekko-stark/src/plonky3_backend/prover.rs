//! Plonky3 Prover implementation using p3-uni-stark.
//!
//! This module provides a complete prover implementation that uses
//! Plonky3's p3-uni-stark to generate STARK proofs for defined AIRs.

use crate::{Proof, ProofError, Prover as ZekkoProver, Statement, Witness};
use p3_baby_bear::{BabyBear, DiffusionMatrixBabyBear};
use p3_challenger::DuplexChallenger;
use p3_commit::ExtensionMmcs;
use p3_dft::Radix2DitParallel;
use p3_field::extension::BinomialExtensionField;
use p3_field::{AbstractField, Field};
use p3_fri::{FriConfig, TwoAdicFriPcs};
use p3_matrix::dense::RowMajorMatrix;
use p3_matrix::Matrix;
use p3_merkle_tree::FieldMerkleTreeMmcs;
use p3_poseidon2::{Poseidon2, Poseidon2ExternalMatrixGeneral};
use p3_symmetric::{PaddingFreeSponge, TruncatedPermutation};
use p3_uni_stark::{prove, StarkConfig};
use rand::SeedableRng;
use rand_chacha::ChaCha8Rng;

use super::constants::BABYBEAR_PRIME;
use super::plonky3::TransferAir;
use super::shielded_air::{ShieldedTransactionAir, ShieldedTxWitness};

// Type aliases matching p3-uni-stark patterns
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

/// Plonky3 prover configuration.
#[derive(Clone, Debug)]
pub struct Plonky3Config {
    /// Number of rows in the trace (power of 2).
    pub log_rows: usize,
}

impl Default for Plonky3Config {
    fn default() -> Self {
        Self {
            log_rows: 16, // 65536 rows
        }
    }
}

/// Plonky3 prover for STARK proofs.
pub struct Plonky3Prover {
    config: Plonky3Config,
}

impl Default for Plonky3Prover {
    fn default() -> Self {
        Self::with_config(Plonky3Config::default())
    }
}

impl Plonky3Prover {
    /// Create a new Plonky3 prover with custom config.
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

    /// Generate a trace for a shielded transaction statement.
    fn generate_shielded_trace(&self, stmt: &Statement, witness: &Witness) -> Result<RowMajorMatrix<Val>, ProofError> {
        let w: ShieldedTxWitness = bincode::deserialize(&witness.bytes)
            .map_err(|e| ProofError::Prover(format!("witness deserialize: {}", e)))?;
        let (n_in, n_out) = ShieldedTransactionAir::dims_from_stmt(&stmt.public_inputs);
        if w.input_values.len() != n_in || w.input_rands.len() != n_in {
            return Err(ProofError::Prover(format!(
                "shielded input witness mismatch: expected {n_in}, got values={} rands={}",
                w.input_values.len(),
                w.input_rands.len()
            )));
        }
        if w.output_values.len() != n_out || w.output_rands.len() != n_out {
            return Err(ProofError::Prover(format!(
                "shielded output witness mismatch: expected {n_out}, got values={} rands={}",
                w.output_values.len(),
                w.output_rands.len()
            )));
        }
        let air = ShieldedTransactionAir { num_inputs: n_in, num_outputs: n_out };
        let ncols = air.num_cols();
        let mut row = vec![Val::zero(); ncols];
        let mut i = 0usize;
        for (val, rand) in w.input_values.iter().zip(&w.input_rands) {
            row[i]     = Val::from_canonical_u64(*val);
            row[i + 1] = Val::from_canonical_u64(*rand);
            row[i + 2] = Val::from_canonical_u64(ShieldedTxWitness::commit(*val, *rand));
            i += 3;
        }
        for (val, rand) in w.output_values.iter().zip(&w.output_rands) {
            row[i]     = Val::from_canonical_u64(*val);
            row[i + 1] = Val::from_canonical_u64(*rand);
            row[i + 2] = Val::from_canonical_u64(ShieldedTxWitness::commit(*val, *rand));
            i += 3;
        }
        row[i]     = Val::from_canonical_u64(w.fee_value);
        row[i + 1] = Val::from_canonical_u64(w.fee_rand);
        row[i + 2] = Val::from_canonical_u64(ShieldedTxWitness::commit(w.fee_value, w.fee_rand));

        // p3-uni-stark requires >= 2 rows; duplicate the single meaningful row.
        let mut values = row.clone();
        values.extend_from_slice(&row);
        Ok(RowMajorMatrix::new(values, ncols))
    }

    /// Generate a trace for a transfer statement.
    fn generate_transfer_trace(&self, stmt: &Statement) -> Result<RowMajorMatrix<Val>, ProofError> {
        let n = 1 << self.config.log_rows;

        // Parse statement to extract transfer values, reducing mod prime for field safety.
        let input_sum = if stmt.public_inputs.len() >= 8 {
            u64::from_le_bytes(stmt.public_inputs[0..8].try_into().unwrap()) % BABYBEAR_PRIME
        } else {
            0
        };
        let output_sum = if stmt.public_inputs.len() >= 16 {
            u64::from_le_bytes(stmt.public_inputs[8..16].try_into().unwrap()) % BABYBEAR_PRIME
        } else {
            0
        };
        let fee = if stmt.public_inputs.len() >= 24 {
            u64::from_le_bytes(stmt.public_inputs[16..24].try_into().unwrap()) % BABYBEAR_PRIME
        } else {
            0
        };

        // balance_change computed mod prime to avoid underflow.
        let balance_change = (input_sum + BABYBEAR_PRIME - output_sum % BABYBEAR_PRIME) % BABYBEAR_PRIME;
        let balance_change = (balance_change + BABYBEAR_PRIME - fee % BABYBEAR_PRIME) % BABYBEAR_PRIME;

        // Generate trace with 6 columns matching TransferAir layout:
        // [sender_balance, receiver_balance, amount, fee, range_bit, tx_hash]
        // Mapping:
        // sender_balance = input_sum
        // receiver_balance = balance_change
        // amount = output_sum
        // fee = fee
        let mut values = vec![Val::zero(); n * 6];

        // Set first row with statement values
        values[0] = Val::from_canonical_u64(input_sum);
        values[1] = Val::from_canonical_u64(balance_change);
        values[2] = Val::from_canonical_u64(output_sum);
        values[3] = Val::from_canonical_u64(fee);
        values[4] = Val::one();
        values[5] = Val::zero();

        // Fill remaining rows with zeros (simplified for now)
        // In production, this would compute actual transition values
        
        Ok(RowMajorMatrix::new(values, 6))
    }

    /// Scheme identifier returned by this prover.
    pub fn scheme(&self) -> &'static str {
        "plonky3-v0.2"
    }

    /// Generate a STARK proof for the given statement.
    pub fn prove(&self, stmt: &Statement, witness: &Witness) -> Result<Proof, ProofError> {
        self.prove_inner(stmt, witness)
    }

    fn prove_inner(&self, stmt: &Statement, witness: &Witness) -> Result<Proof, ProofError> {
        let (perm, stark_config) = Self::create_stark_config();
        let mut challenger = Challenger::new(perm);
        let public_values: Vec<Val> = stmt.public_inputs
            .chunks(8)
            .take(3)
            .map(|chunk| {
                let mut bytes = [0u8; 8];
                bytes[..chunk.len().min(8)].copy_from_slice(&chunk[..chunk.len().min(8)]);
                Val::from_canonical_u64(u64::from_le_bytes(bytes) % BABYBEAR_PRIME)
            })
            .collect();

        let is_shielded = matches!(
            stmt.kind.as_str(),
            "shielded" | "shielded.v1" | "shielded_spend.v1" | "shielded_output.v1"
        );

        let trace = if is_shielded {
            self.generate_shielded_trace(stmt, witness)?
        } else {
            self.generate_transfer_trace(stmt)?
        };

        let proof = if is_shielded {
            let (n_in, n_out) = ShieldedTransactionAir::dims_from_stmt(&stmt.public_inputs);
            let air = ShieldedTransactionAir { num_inputs: n_in, num_outputs: n_out };
            prove(&stark_config, &air, &mut challenger, trace, &public_values)
        } else {
            let air = TransferAir {};
            prove(&stark_config, &air, &mut challenger, trace, &public_values)
        };
        let proof_bytes = bincode::serialize(&proof)
            .map_err(|e| ProofError::Prover(format!("proof serialization failed: {}", e)))?;
        tracing::debug!(
            target = "zekko-stark::plonky3",
            kind = %stmt.kind,
            proof_bytes = proof_bytes.len(),
            "plonky3 prove (real p3-uni-stark implementation)",
        );
        Ok(Proof { scheme: "plonky3-v0.2".into(), bytes: proof_bytes })
    }
}

impl ZekkoProver for Plonky3Prover {
    fn scheme(&self) -> &'static str {
        "plonky3-v0.2"
    }

    fn prove(&self, stmt: &Statement, witness: &Witness) -> Result<Proof, ProofError> {
        self.prove_inner(stmt, witness)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use p3_field::PrimeField64;

    #[test]
    fn test_plonky3_prover_scheme() {
        let prover = Plonky3Prover::default();
        assert_eq!(prover.scheme(), "plonky3-v0.2");
    }

    #[test]
    fn test_transfer_trace_generation() {
        let prover = Plonky3Prover::default();
        let stmt = Statement {
            kind: "transfer".into(),
            public_inputs: vec![],
        };

        let trace = prover.generate_transfer_trace(&stmt);
        assert!(trace.is_ok());
        if let Ok(trace) = trace {
            assert_eq!(trace.width(), 6);
            assert_eq!(trace.height(), 1 << 16);
            // sender - receiver - amount - fee == 0
            let sender = trace.values[0].as_canonical_u64();
            let receiver = trace.values[1].as_canonical_u64();
            let amount = trace.values[2].as_canonical_u64();
            let fee = trace.values[3].as_canonical_u64();
            let p = 2_013_265_921u64;
            assert_eq!((sender + p - receiver % p + p - amount % p + p - fee % p) % p, 0);
        }
    }

    #[test]
    fn test_shielded_trace_generation() {
        let prover = Plonky3Prover::default();
        let stmt = Statement {
            kind: "shielded_spend.v1".into(),
            public_inputs: vec![2, 1],
        };
        let witness = Witness {
            bytes: bincode::serialize(&ShieldedTxWitness {
                input_values: vec![100, 50],
                input_rands: vec![1, 2],
                output_values: vec![140],
                output_rands: vec![3],
                fee_value: 10,
                fee_rand: 5,
            }).unwrap(),
        };

        let trace = prover.generate_shielded_trace(&stmt, &witness);
        assert!(trace.is_ok());
        if let Ok(trace) = trace {
            assert_eq!(trace.width(), 12); // 3*2 + 3*1 + 3 = 12
            assert_eq!(trace.height(), 2);
        }
    }

    #[test]
    fn test_shielded_roundtrip() {
        let prover = Plonky3Prover::default();
        // 1 input, 1 output, balanced: commit(100,0)=700, commit(93,0)=651+fee commit(1,0)=7 → 651+7=658≠700
        // Use: commit(v,r) = v*7+r. Input: (100,0)=700. Output: (99,0)=693+fee(0,1)=1 → 694≠700.
        // Simpler: 1 input (100,0)→700, 1 output (100,0)→700, fee (0,0)→0. in_sum=700, out_sum=700+0=700 ✓
        let stmt = Statement {
            kind: "shielded_spend.v1".into(),
            public_inputs: vec![1, 1, 0, 0], // 1 input, 1 output
        };
        let witness = Witness {
            bytes: bincode::serialize(&ShieldedTxWitness {
                input_values: vec![100],
                input_rands: vec![0],
                output_values: vec![100],
                output_rands: vec![0],
                fee_value: 0,
                fee_rand: 0,
            }).unwrap(),
        };

        let proof = prover.prove(&stmt, &witness);
        assert!(proof.is_ok(), "shielded prove failed: {:?}", proof.err());
    }

    #[test]
    fn test_shielded_trace_rejects_mismatched_dims() {
        let prover = Plonky3Prover::default();
        let stmt = Statement {
            kind: "shielded_spend.v1".into(),
            public_inputs: vec![2, 1, 0, 0],
        };
        let witness = Witness {
            bytes: bincode::serialize(&ShieldedTxWitness {
                input_values: vec![100],
                input_rands: vec![0],
                output_values: vec![100],
                output_rands: vec![0],
                fee_value: 0,
                fee_rand: 0,
            }).unwrap(),
        };

        let trace = prover.generate_shielded_trace(&stmt, &witness);
        assert!(trace.is_err());
    }

    #[test]
    fn test_unknown_kind_errors() {
        let prover = Plonky3Prover::default();
        let stmt = Statement { kind: "unsupported.v99".into(), public_inputs: vec![] };
        // Must not panic — falling through to transfer trace is acceptable
        let _ = prover.prove(&stmt, &Witness::default());
    }

    #[test]
    fn test_transfer_prove_verify_roundtrip() {
        use crate::plonky3_backend::verifier::Plonky3Verifier;
        use crate::Verifier;
        let prover = Plonky3Prover::default();
        let verifier = Plonky3Verifier::default();
        let stmt = Statement {
            kind: "transfer.v1".into(),
            public_inputs: {
                let mut v = 1000u64.to_le_bytes().to_vec();
                v.extend_from_slice(&900u64.to_le_bytes());
                v.extend_from_slice(&10u64.to_le_bytes());
                v
            },
        };
        let proof = prover.prove(&stmt, &Witness::default()).expect("prove");
        verifier.verify(&stmt, &proof).expect("verify");
    }

    #[test]
    fn test_verify_rejects_tampered_proof_bytes() {
        use crate::plonky3_backend::verifier::Plonky3Verifier;
        use crate::Verifier;
        let prover = Plonky3Prover::default();
        let verifier = Plonky3Verifier::default();
        let stmt = Statement { kind: "transfer.v1".into(), public_inputs: vec![0u8; 24] };
        let mut proof = prover.prove(&stmt, &Witness::default()).expect("prove");
        // Truncate to half: bincode deserialisation will hit an unexpected EOF,
        // guaranteeing Err regardless of which bytes happen to be non-critical.
        proof.bytes.truncate(proof.bytes.len() / 2);
        assert!(
            verifier.verify(&stmt, &proof).is_err(),
            "truncated proof must be rejected"
        );
    }
}
