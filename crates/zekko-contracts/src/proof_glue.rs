//! Proof glue layer for converting between zkVM proofs and on-chain verification.
//!
//! This module bridges the gap between the Plonky3 proof system used by
//! shielded transactions and the contract verification layer.

use zekko_types::Hash;
use serde::{Deserialize, Serialize};

/// Serialized proof format for on-chain verification.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SerializedProof {
    /// The proof bytes.
    pub proof_bytes: Vec<u8>,
    /// Public inputs for the proof.
    pub public_inputs: Vec<u8>,
}

/// Glue layer for proof conversion and verification.
pub struct ProofGlue;

impl ProofGlue {
    /// Convert a Plonky3 proof to serialized format.
    pub fn serialize_proof(proof: &[u8], public_inputs: &[u8]) -> SerializedProof {
        SerializedProof {
            proof_bytes: proof.to_vec(),
            public_inputs: public_inputs.to_vec(),
        }
    }

    /// Deserialize a proof from on-chain format.
    pub fn deserialize_proof(serialized: &SerializedProof) -> (&[u8], &[u8]) {
        (&serialized.proof_bytes, &serialized.public_inputs)
    }

    /// Compute the proof hash for on-chain storage.
    pub fn proof_hash(serialized: &SerializedProof) -> Hash {
        let mut hasher = blake3::Hasher::new();
        hasher.update(&serialized.proof_bytes);
        hasher.update(&serialized.public_inputs);
        Hash(hasher.finalize().into())
    }

    /// Verify that a proof hash matches expected value.
    pub fn verify_hash(serialized: &SerializedProof, expected: &Hash) -> bool {
        &Self::proof_hash(serialized) == expected
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proof_serialization_roundtrip() {
        let proof = vec![1u8; 128];
        let public_inputs = vec![2u8; 64];
        
        let serialized = ProofGlue::serialize_proof(&proof, &public_inputs);
        let (proof_out, inputs_out) = ProofGlue::deserialize_proof(&serialized);
        
        assert_eq!(proof_out, proof.as_slice());
        assert_eq!(inputs_out, public_inputs.as_slice());
    }

    #[test]
    fn proof_hash_deterministic() {
        let proof = vec![1u8; 128];
        let public_inputs = vec![2u8; 64];
        
        let serialized = ProofGlue::serialize_proof(&proof, &public_inputs);
        let hash1 = ProofGlue::proof_hash(&serialized);
        let hash2 = ProofGlue::proof_hash(&serialized);
        
        assert_eq!(hash1, hash2);
    }
}
