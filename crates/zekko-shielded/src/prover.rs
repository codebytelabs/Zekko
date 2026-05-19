//! Shielded transaction prover — wraps Plonky3 for spend and output proofs.

use bincode;
use crate::{OutputDescription, ShieldedError, SpendDescription};
use zekko_stark::plonky3_backend::shielded_air::ShieldedTxWitness;
use zekko_stark::plonky3_backend::Plonky3Prover;
use zekko_stark::{Prover, Statement, Witness};

pub struct ShieldedProver;

impl ShieldedProver {
    /// Prove a spend: membership ∧ nullifier-derivation ∧ value-balance.
    pub fn prove_spend(
        spend: &SpendDescription,
        input_value: u64,
        input_rand: u64,
        output_values: Vec<u64>,
        output_rands: Vec<u64>,
        fee_value: u64,
        fee_rand: u64,
    ) -> Result<Vec<u8>, ShieldedError> {
        if output_values.len() != output_rands.len() || output_values.is_empty() {
            return Err(ShieldedError::Prove(
                "output witness vectors must be non-empty and same length".into(),
            ));
        }
        let n_out = output_values.len() as u8;

        let witness = ShieldedTxWitness {
            input_values: vec![input_value],
            input_rands: vec![input_rand],
            output_values,
            output_rands,
            fee_value,
            fee_rand,
        };

        let witness = Witness {
            bytes: bincode::serialize(&witness)
                .map_err(|e| ShieldedError::Serialization(format!("failed to serialize witness: {}", e)))?,
        };

        let public_inputs = [
            &[1u8, n_out, 0, 0][..],
            spend.nullifier.0.as_slice(),
            spend.anchor.as_slice(),
        ]
        .concat();

        let statement = Statement {
            kind: "shielded_spend.v1".into(),
            public_inputs,
        };

        let prover = Plonky3Prover::default();
        let proof = prover.prove(&statement, &witness)
            .map_err(|e| ShieldedError::Prove(format!("Plonky3 prove failed: {:?}", e)))?;

        let proof_bytes = bincode::serialize(&proof)
            .map_err(|e| ShieldedError::Prove(format!("proof serialize failed: {:?}", e)))?;

        Ok(proof_bytes)
    }

    /// Prove an output: range proof over [0, 2^64).
    pub fn prove_output(output: &OutputDescription, value: u64, rand: u64) -> Result<Vec<u8>, ShieldedError> {
        let witness_bytes = bincode::serialize(&ShieldedTxWitness {
            input_values: vec![value],
            input_rands: vec![rand],
            output_values: vec![value],
            output_rands: vec![rand],
            fee_value: 0,
            fee_rand: 0,
        })
        .map_err(|e| ShieldedError::Serialization(format!("failed to serialize output witness: {}", e)))?;

        let witness = Witness {
            bytes: witness_bytes,
        };

        let mut public_inputs = vec![1u8, 1u8, 0, 0];
        public_inputs.extend_from_slice(&output.commitment.0);

        let statement = Statement {
            kind: "shielded_output.v1".into(),
            public_inputs,
        };

        let prover = Plonky3Prover::default();
        let proof = prover.prove(&statement, &witness)
            .map_err(|e| ShieldedError::Prove(format!("Plonky3 prove failed: {:?}", e)))?;

        let proof_bytes = bincode::serialize(&proof)
            .map_err(|e| ShieldedError::Prove(format!("proof serialize failed: {:?}", e)))?;

        Ok(proof_bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{derive_nullifier, pedersen_commit, Commitment};

    #[test]
    fn prove_spend_and_output_succeed() {
        let spend = SpendDescription {
            nullifier: derive_nullifier(&[1u8; 32], 0),
            anchor: [0u8; 32],
            proof: vec![],
        };

        let spend_proof = ShieldedProver::prove_spend(&spend, 100, 7, vec![100], vec![7], 0, 0);
        assert!(spend_proof.is_ok(), "prove_spend failed: {:?}", spend_proof.err());

        let commitment = pedersen_commit(80, &[9u8; 32], &[2u8; 32]);
        let output = OutputDescription {
            commitment,
            range_proof: vec![],
            epk: [0u8; 32],
        };
        let output_proof = ShieldedProver::prove_output(&output, 80, 0);
        assert!(output_proof.is_ok(), "prove_output failed: {:?}", output_proof.err());
    }
}
