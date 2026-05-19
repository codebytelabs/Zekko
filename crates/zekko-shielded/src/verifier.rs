//! Shielded transaction verifier — wraps Plonky3 for spend and output proofs.

use zekko_stark::plonky3_backend::Plonky3Verifier;
use zekko_stark::{Verifier, Statement};
use crate::ShieldedError;
use bincode;

pub struct ShieldedVerifier;

impl ShieldedVerifier {
    /// Verify a spend proof.
    pub fn verify_spend(
        proof: &[u8],
        nullifier: &[u8],
        anchor: &[u8],
        value_commitment: &[u8],
    ) -> Result<(), ShieldedError> {
        let public_inputs = [
            &[1u8, 1u8, 0, 0][..],
            nullifier,
            anchor,
            value_commitment,
        ].concat();
        
        let statement = Statement {
            kind: "shielded_spend.v1".into(),
            public_inputs,
        };
        
        let verifier = Plonky3Verifier::default();
        let proof_obj: zekko_types::Proof = bincode::deserialize(proof)
            .map_err(|e| ShieldedError::Verify(format!("proof deserialize failed: {:?}", e)))?;
        verifier.verify(&statement, &proof_obj)
            .map_err(|e| ShieldedError::Verify(format!("Plonky3 verify failed: {:?}", e)))
    }

    /// Verify an output range proof.
    pub fn verify_output(
        proof: &[u8],
        value_commitment: &[u8],
    ) -> Result<(), ShieldedError> {
        let mut public_inputs = vec![1u8, 1u8, 0, 0];
        public_inputs.extend_from_slice(value_commitment);
        
        let statement = Statement {
            kind: "shielded_output.v1".into(),
            public_inputs,
        };
        
        let verifier = Plonky3Verifier::default();
        let proof_obj: zekko_types::Proof = bincode::deserialize(proof)
            .map_err(|e| ShieldedError::Verify(format!("proof deserialize failed: {:?}", e)))?;
        verifier.verify(&statement, &proof_obj)
            .map_err(|e| ShieldedError::Verify(format!("Plonky3 verify failed: {:?}", e)))
    }
}
