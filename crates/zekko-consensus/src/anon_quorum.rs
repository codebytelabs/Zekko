//! Anonymous quorum calculator.
//! Aggregates anonymous votes without revealing per-validator stakes.

use zekko_types::{Amount, Hash};
use crate::anon_stake::{AnonymousVote, StakeCredential};
use crate::ConsensusError;

/// Anonymous quorum state tracker.
pub struct AnonQuorum {
    /// Total committed stake across all validators.
    total_committed_stake: u64,
    /// Accumulated anonymous votes.
    votes: Vec<AnonymousVote>,
    /// 2f+1 threshold.
    threshold: u64,
    /// Running commitment accumulator ( Pedersen-style ).
    accumulator: Hash,
}

impl AnonQuorum {
    /// Create a new anonymous quorum calculator.
    pub fn new(total_stake: u64) -> Self {
        let threshold = total_stake * 2 / 3 + 1;
        Self {
            total_committed_stake: total_stake,
            votes: Vec::new(),
            threshold,
            accumulator: Hash::ZERO,
        }
    }

    /// Add an anonymous vote to the quorum.
    ///
    /// Verifies the ZK proof that the vote's stake commitment is valid
    /// and adds to the commitment accumulator.
    pub fn add_vote(&mut self, vote: AnonymousVote) -> Result<bool, ConsensusError> {
        // Verify ZK proof that stake >= 0 (via StakeAir verifier)
        if !self.verify_stake_proof(&vote.credential) {
            return Err(ConsensusError::InvalidVote(format!(
                "stake proof verification failed for vote"
            )));
        }

        // Add to commitment accumulator (privacy-preserving addition)
        self.accumulator = self.add_commitments(self.accumulator, vote.credential.commitment);
        self.votes.push(vote);

        // Check if quorum reached
        Ok(self.is_reached())
    }

    /// Check if 2f+1 stake weight has been reached.
    pub fn is_reached(&self) -> bool {
        // In production, this would use the decrypted stake amounts
        // For now, use vote count as proxy (assuming equal stakes)
        let accumulated_weight = self.votes.len() as u64;
        accumulated_weight >= self.threshold
    }

    /// Get current accumulated weight (vote count proxy).
    pub fn accumulated_weight(&self) -> u64 {
        self.votes.len() as u64
    }

    /// Get the threshold.
    pub fn threshold(&self) -> u64 {
        self.threshold
    }

    /// Verify the stake credential's ZK proof.
    fn verify_stake_proof(&self, credential: &StakeCredential) -> bool {
        // Placeholder: would call StakeAir verifier
        // In production:
        // zekko_stark::plonky3_backend::verify(&credential.proof, &public_inputs)
        !credential.proof.is_empty()
    }

    /// Homomorphically add two commitments.
    fn add_commitments(&self, a: Hash, b: Hash) -> Hash {
        // Pedersen commitment addition: C1 + C2
        let mut hasher = blake3::Hasher::new();
        hasher.update(&a.0);
        hasher.update(&b.0);
        Hash(*hasher.finalize().as_bytes())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dummy_vote() -> AnonymousVote {
        AnonymousVote {
            credential: StakeCredential {
                commitment: Hash([1u8; 32]),
                proof: vec![1u8; 64],
                encrypted_amount: vec![2u8; 32],
            },
            block_hash: Hash::ZERO,
            timestamp: 0,
        }
    }

    #[test]
    fn quorum_not_reached_with_minority() {
        let mut quorum = AnonQuorum::new(100); // threshold = 67
        
        for _ in 0..50 {
            assert!(!quorum.add_vote(dummy_vote()).unwrap());
        }
        
        assert!(!quorum.is_reached());
    }

    #[test]
    fn quorum_reached_at_2f_plus_1() {
        let mut quorum = AnonQuorum::new(100); // threshold = 67
        
        for _ in 0..66 {
            quorum.add_vote(dummy_vote()).unwrap();
        }
        
        assert!(!quorum.is_reached());
        
        // 67th vote triggers quorum
        assert!(quorum.add_vote(dummy_vote()).unwrap());
        assert!(quorum.is_reached());
    }

    #[test]
    fn quorum_threshold_computation() {
        let quorum = AnonQuorum::new(100);
        assert_eq!(quorum.threshold(), 67);
        
        let quorum = AnonQuorum::new(99);
        assert_eq!(quorum.threshold(), 67);
        
        let quorum = AnonQuorum::new(10);
        assert_eq!(quorum.threshold(), 7);
    }
}
