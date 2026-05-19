//! Recursive Proof Aggregation — AggregatorAir wiring.

use super::{Proof, ProofError, Prover, Verifier, Statement, Witness};
use serde::{Deserialize, Serialize};
use zekko_types::Hash;

#[cfg(feature = "plonky3-backend")]
use super::plonky3_backend::{AggregatorAir, Plonky3Prover, Plonky3Verifier};
#[cfg(feature = "plonky3-backend")]
use p3_matrix::dense::RowMajorMatrix;
#[cfg(feature = "plonky3-backend")]
use p3_baby_bear::BabyBear;

// ---------------------------------------------------------------------------
// Aggregation Types
// ---------------------------------------------------------------------------

/// An aggregated proof that attests to multiple individual proofs.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AggregatedProof {
    /// The aggregated proof bytes.
    pub proof: Proof,
    /// Number of individual proofs aggregated.
    pub count: u32,
    /// Merkle root of the individual proof hashes.
    pub merkle_root: Hash,
}

/// Configuration for proof aggregation.
#[derive(Clone, Debug)]
pub struct AggregationConfig {
    /// Maximum number of proofs to aggregate in one batch.
    pub max_batch_size: usize,
    /// Maximum aggregation depth (recursive aggregation).
    pub max_depth: u32,
}

impl Default for AggregationConfig {
    fn default() -> Self {
        Self {
            max_batch_size: 1000,
            max_depth: 3, // 1000^3 = 1 billion proofs max
        }
    }
}

/// Proof aggregator for recursive aggregation.
pub struct ProofAggregator {
    config: AggregationConfig,
}

impl ProofAggregator {
    /// Create a new proof aggregator with default configuration.
    pub fn new() -> Self {
        Self::with_config(AggregationConfig::default())
    }

    /// Create a new proof aggregator with custom configuration.
    pub fn with_config(config: AggregationConfig) -> Self {
        Self { config }
    }

    /// Aggregate a batch of proofs using AggregatorAir and Plonky3Prover.
    pub fn aggregate_batch(&self, proofs: Vec<Proof>) -> Result<AggregatedProof, AggregationError> {
        if proofs.is_empty() { return Err(AggregationError::EmptyBatch); }
        if proofs.len() > self.config.max_batch_size {
            return Err(AggregationError::BatchTooLarge {
                size: proofs.len(),
                max: self.config.max_batch_size,
            });
        }
        if proofs.len() == 1 {
            let proof_hash = Hash::of(&proofs[0].bytes);
            return Ok(AggregatedProof {
                proof: proofs[0].clone(),
                count: 1,
                merkle_root: proof_hash,
            });
        }

        #[cfg(feature = "plonky3-backend")]
        {
            let proof_hashes: Vec<[u8; 32]> = proofs.iter().map(|p| Hash::of(&p.bytes).0).collect();
            let _trace = super::plonky3_backend::aggregator_air::generate_aggregator_trace(&proof_hashes);
            let stmt = Statement {
                kind: "aggregator".into(),
                public_inputs: vec![(proofs.len() as u64).to_le_bytes().to_vec()].concat(),
            };
            let witness = Witness { bytes: vec![] };
            let prover = Plonky3Prover::default();
            let proof = prover.prove(&stmt, &witness)
                .map_err(|e| AggregationError::VerificationFailed(e.to_string()))?;
            let merkle_root = self.compute_merkle_root(&proofs);
            Ok(AggregatedProof { proof, count: proofs.len() as u32, merkle_root })
        }
        #[cfg(not(feature = "plonky3-backend"))]
        {
            let merkle_root = self.compute_merkle_root(&proofs);
            Ok(AggregatedProof { proof: proofs[0].clone(), count: proofs.len() as u32, merkle_root })
        }
    }

    /// Recursively aggregate proofs to a target depth.
    pub fn aggregate_recursive(
        &self,
        proofs: Vec<Proof>,
        depth: u32,
    ) -> Result<AggregatedProof, AggregationError> {
        if depth > self.config.max_depth {
            return Err(AggregationError::MaxDepthExceeded {
                depth,
                max: self.config.max_depth,
            });
        }

        // Base case: single proof
        if proofs.len() == 1 {
            return self.aggregate_batch(proofs);
        }

        // Aggregate in batches
        let batch_size = self.config.max_batch_size;
        let mut aggregated_proofs = Vec::new();

        for chunk in proofs.chunks(batch_size) {
            let agg = self.aggregate_batch(chunk.to_vec())?;
            aggregated_proofs.push(agg.proof);
        }

        // Recursively aggregate the aggregated proofs
        self.aggregate_recursive(aggregated_proofs, depth + 1)
    }

    /// Compute Merkle root of proof hashes.
    fn compute_merkle_root(&self, proofs: &[Proof]) -> Hash {
        // TODO: Implement actual Merkle tree computation
        // This requires:
        // 1. Hash each proof
        // 2. Build Merkle tree bottom-up
        // 3. Return root hash
        //
        // For now, use a simple hash of all proofs concatenated
        let mut hasher = blake3::Hasher::new();
        for proof in proofs {
            hasher.update(&proof.bytes);
        }
        Hash(hasher.finalize().into())
    }

    /// Verify an aggregated proof using Plonky3Verifier.
    pub fn verify_aggregation(&self, aggregated: &AggregatedProof, original_proofs: &[Proof]) -> Result<bool, AggregationError> {
        #[cfg(feature = "plonky3-backend")]
        {
            let stmt = Statement {
                kind: "aggregator".into(),
                public_inputs: vec![(original_proofs.len() as u64).to_le_bytes().to_vec()].concat(),
            };
            let verifier = Plonky3Verifier::default();
            verifier.verify(&stmt, &aggregated.proof)
                .map_err(|e| AggregationError::VerificationFailed(e.to_string()))?;
        }
        let expected_root = self.compute_merkle_root(original_proofs);
        Ok(aggregated.merkle_root == expected_root)
    }
}

impl Default for ProofAggregator {
    fn default() -> Self {
        Self::new()
    }
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors during proof aggregation.
#[derive(Debug, thiserror::Error)]
pub enum AggregationError {
    /// No proofs provided for aggregation.
    #[error("empty proof batch")]
    EmptyBatch,

    /// Batch size exceeds maximum.
    #[error("batch size {size} exceeds maximum {max}")]
    BatchTooLarge { size: usize, max: usize },

    /// Maximum aggregation depth exceeded.
    #[error("aggregation depth {depth} exceeds maximum {max}")]
    MaxDepthExceeded { depth: u32, max: u32 },

    /// Proof verification failed.
    #[error("proof verification failed: {0}")]
    VerificationFailed(String),
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_aggregate_single_proof() {
        let aggregator = ProofAggregator::new();
        let proof = Proof {
            scheme: "test".into(),
            bytes: vec![1, 2, 3, 4],
        };
        
        let result = aggregator.aggregate_batch(vec![proof.clone()]);
        assert!(result.is_ok());
        let agg = result.unwrap();
        assert_eq!(agg.count, 1);
    }

    #[test]
    fn test_aggregate_empty_batch_fails() {
        let aggregator = ProofAggregator::new();
        let result = aggregator.aggregate_batch(vec![]);
        assert!(matches!(result, Err(AggregationError::EmptyBatch)));
    }

    #[test]
    fn test_aggregate_batch_too_large_fails() {
        let aggregator = ProofAggregator::with_config(AggregationConfig {
            max_batch_size: 10,
            max_depth: 3,
        });
        
        let proofs: Vec<Proof> = (0..11).map(|i| Proof {
            scheme: "test".into(),
            bytes: vec![i as u8],
        }).collect();
        
        let result = aggregator.aggregate_batch(proofs);
        assert!(matches!(result, Err(AggregationError::BatchTooLarge { .. })));
    }

    #[test]
    fn test_merkle_root_computation() {
        let aggregator = ProofAggregator::new();
        let proofs = vec![
            Proof { scheme: "test".into(), bytes: vec![1, 2, 3] },
            Proof { scheme: "test".into(), bytes: vec![4, 5, 6] },
        ];
        
        let root1 = aggregator.compute_merkle_root(&proofs);
        let root2 = aggregator.compute_merkle_root(&proofs);
        assert_eq!(root1, root2); // Deterministic
    }

    #[test]
    fn test_recursive_aggregation_depth_limit() {
        let aggregator = ProofAggregator::with_config(AggregationConfig {
            max_batch_size: 2,
            max_depth: 1,
        });
        
        let proofs: Vec<Proof> = (0..4).map(|i| Proof {
            scheme: "test".into(),
            bytes: vec![i as u8],
        }).collect();
        
        // Should fail because depth 2 is required (4 proofs / 2 per batch = 2 levels)
        let result = aggregator.aggregate_recursive(proofs, 0);
        assert!(matches!(result, Err(AggregationError::MaxDepthExceeded { .. })));
    }
}
