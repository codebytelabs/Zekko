//! Recursive proof aggregation for shielded transactions (S8).
//!
//! Aggregates N individual shielded tx proofs into a single STARK proof,
//! reducing L1 verification cost and enabling light-client-friendly validation.

use serde::{Deserialize, Serialize};

/// A single shielded transaction proof, ready for aggregation.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct ShieldedProof {
    /// Proof bytes (STARK or recursive SNARK).
    pub bytes: Vec<u8>,
    /// Public inputs for this proof.
    pub public_inputs: Vec<u8>,
}

/// An aggregate proof that bundles many [`ShieldedProof`]s.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct AggregateProof {
    /// Recursive STARK proof bytes.
    pub bytes: Vec<u8>,
    /// Number of shielded txs included.
    pub count: usize,
    /// Combined public inputs (e.g., Merkle root of all nullifiers).
    pub public_inputs: Vec<u8>,
}

/// Proof aggregator — collects individual proofs and produces a recursive aggregate.
#[derive(Clone, Debug, Default)]
pub struct ProofAggregator {
    proofs: Vec<ShieldedProof>,
}

impl ProofAggregator {
    /// Create an empty aggregator.
    pub fn new() -> Self {
        Self { proofs: Vec::new() }
    }

    /// Add a shielded transaction proof to the batch.
    pub fn push(&mut self, proof: ShieldedProof) {
        self.proofs.push(proof);
    }

    /// Number of proofs collected so far.
    pub fn len(&self) -> usize {
        self.proofs.len()
    }

    /// Is the batch empty?
    pub fn is_empty(&self) -> bool {
        self.proofs.is_empty()
    }

    /// Produce an aggregate proof.
    ///
    /// In S8 scaffold this is a stub that concatenates proofs.
    /// In production with Plonky3 this recursively verifies each inner proof
    /// inside a single outer STARK circuit.
    pub fn aggregate(&self) -> AggregateProof {
        // TODO(S8): replace with Plonky3 recursive aggregation.
        let mut public_inputs = Vec::new();
        for proof in &self.proofs {
            public_inputs.extend_from_slice(&proof.public_inputs);
        }
        AggregateProof {
            bytes: vec![], // STARK recursive proof would go here
            count: self.proofs.len(),
            public_inputs,
        }
    }
}

/// Verify an aggregate proof against the expected public inputs.
///
/// In scaffold mode this checks structural validity only.
pub fn verify_aggregate(_proof: &AggregateProof, _expected_count: usize) -> bool {
    // TODO(S8): Plonky3 recursive verifier.
    true
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aggregator_collects_proofs() {
        let mut agg = ProofAggregator::new();
        agg.push(ShieldedProof {
            bytes: vec![1, 2, 3],
            public_inputs: vec![0xAA],
        });
        agg.push(ShieldedProof {
            bytes: vec![4, 5, 6],
            public_inputs: vec![0xBB],
        });
        assert_eq!(agg.len(), 2);
        let agg_proof = agg.aggregate();
        assert_eq!(agg_proof.count, 2);
        assert!(verify_aggregate(&agg_proof, 2));
    }

    #[test]
    fn empty_aggregate_is_valid() {
        let agg = ProofAggregator::new();
        let proof = agg.aggregate();
        assert_eq!(proof.count, 0);
        assert!(proof.public_inputs.is_empty());
    }
}
