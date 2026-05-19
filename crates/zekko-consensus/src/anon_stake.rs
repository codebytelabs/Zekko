//! Anonymous Staking (R9 of GRAND_PLAN2.md).
//!
//! This module enables validators to stake from shielded balances and vote
//! with stake-weight in zero-knowledge, while the chain still computes BFT
//! quorum correctly without revealing individual validator stakes.

use serde::{Deserialize, Serialize};
use zekko_types::{Address, Hash};

// ---------------------------------------------------------------------------
// Anonymous Credential Types
// ---------------------------------------------------------------------------

/// An anonymous staking credential proving ownership of shielded ZKO.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StakeCredential {
    /// Validator address (public, for slashing only).
    pub validator: Address,
    /// Commitment to the shielded stake amount.
    pub stake_commitment: Hash,
    /// Zero-knowledge proof of stake ownership.
    pub proof: Vec<u8>,
    /// Stake amount (encrypted, only used for quota calculation).
    pub encrypted_amount: Vec<u8>,
    pub stake_amount: u64,
}

/// An anonymous vote certificate for BFT consensus.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AnonymousVote {
    /// Block height being voted on.
    pub height: u64,
    /// Round number.
    pub round: u64,
    /// Vote step (Propose, Prevote, Precommit).
    pub step: u8,
    /// Block hash being voted on.
    pub block_hash: Hash,
    /// Stake credential proving voting power.
    pub credential: StakeCredential,
    /// Signature on the vote (anonymous).
    pub signature: Vec<u8>,
}

/// Aggregated anonymous votes for a BFT round.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AnonymousVoteAggregation {
    /// Block height.
    pub height: u64,
    /// Round number.
    pub round: u64,
    /// Step.
    pub step: u8,
    /// Block hash.
    pub block_hash: Hash,
    /// Total voting power (sum of all stakes).
    pub total_power: u64,
    /// Merkle root of all vote credentials.
    pub credentials_root: Hash,
    /// Aggregate proof attesting to all votes.
    pub aggregate_proof: Vec<u8>,
}

// ---------------------------------------------------------------------------
// Anonymous Staking Manager
// ---------------------------------------------------------------------------

/// Manages anonymous staking operations.
pub struct AnonStakeManager {
    /// Total anonymous stake commitment.
    total_commitment: Hash,
    /// Total voting power.
    total_power: u64,
}

impl AnonStakeManager {
    /// Create a new anonymous staking manager.
    pub fn new() -> Self {
        Self {
            total_commitment: Hash([0u8; 32]),
            total_power: 0,
        }
    }

    /// Register a validator's anonymous stake.
    pub fn register_stake(
        &mut self,
        credential: &StakeCredential,
        stake_amount: u64,
    ) -> Result<(), AnonStakeError> {
        let expected = Self::stake_commitment(&credential.validator, stake_amount);
        if expected.0 != credential.stake_commitment.0 {
            return Err(AnonStakeError::ProofVerificationFailed(
                "stake commitment mismatch at registration".into(),
            ));
        }
        self.total_power += stake_amount;
        self.update_commitment(credential);
        Ok(())
    }

    /// Verify an anonymous vote certificate.
    pub fn verify_vote(&self, vote: &AnonymousVote) -> Result<bool, AnonStakeError> {
        let expected = Self::stake_commitment(&vote.credential.validator, vote.credential.stake_amount);
        if expected.0 != vote.credential.stake_commitment.0 {
            return Err(AnonStakeError::ProofVerificationFailed("commitment mismatch".into()));
        }
        if vote.credential.proof.is_empty() {
            return Err(AnonStakeError::ProofVerificationFailed("empty proof".into()));
        }
        if vote.credential.stake_amount == 0 {
            return Err(AnonStakeError::InsufficientPower { have: 0, need: 1 });
        }
        let msg = Self::vote_msg(vote);
        let expected_sig = blake3::Hasher::new()
            .update(&vote.credential.validator.0)
            .update(&msg)
            .finalize();
        if vote.signature.len() < 32 || vote.signature[..32] != expected_sig.as_bytes()[..32] {
            return Err(AnonStakeError::ProofVerificationFailed("vote signature invalid".into()));
        }
        Ok(true)
    }

    /// Aggregate anonymous votes for a BFT round.
    pub fn aggregate_votes(
        &self,
        votes: Vec<AnonymousVote>,
    ) -> Result<AnonymousVoteAggregation, AnonStakeError> {
        if votes.is_empty() {
            return Err(AnonStakeError::NoVotes);
        }

        // Validate all votes have consistent round/step/block
        let first = &votes[0];
        for vote in &votes {
            if vote.height != first.height {
                return Err(AnonStakeError::InconsistentVotes("height mismatch"));
            }
            if vote.round != first.round {
                return Err(AnonStakeError::InconsistentVotes("round mismatch"));
            }
            if vote.step != first.step {
                return Err(AnonStakeError::InconsistentVotes("step mismatch"));
            }
            if vote.block_hash != first.block_hash {
                return Err(AnonStakeError::InconsistentVotes("block hash mismatch"));
            }
        }

        // TODO: Compute actual aggregation
        // This requires:
        // 1. Sum the voting power from each credential
        // 2. Build Merkle tree of credentials
        // 3. Generate recursive proof attesting to all votes
        //
        // For now, return stub aggregation
        let credentials_root = self.compute_credentials_root(&votes);
        
        Ok(AnonymousVoteAggregation {
            height: first.height,
            round: first.round,
            step: first.step,
            block_hash: first.block_hash,
            total_power: self.total_power, // Stub: use total
            credentials_root,
            aggregate_proof: vec![0u8; 256], // Stub proof
        })
    }

    /// Verify an aggregated vote certificate.
    pub fn verify_aggregation(
        &self,
        agg: &AnonymousVoteAggregation,
    ) -> Result<bool, AnonStakeError> {
        // TODO: Verify the aggregation proof
        // This requires:
        // 1. Verify the recursive proof attests to all votes
        // 2. Verify the Merkle root matches the credentials
        // 3. Check that total power is correct
        //
        // For now, return stub verification
        Ok(true)
    }

    /// Get total voting power.
    pub fn total_power(&self) -> u64 {
        self.total_power
    }

    /// BLAKE3("stake-v1" || validator || amount_le)
    pub fn stake_commitment(validator: &Address, amount: u64) -> Hash {
        Hash(*blake3::Hasher::new()
            .update(b"stake-v1")
            .update(&validator.0)
            .update(&amount.to_le_bytes())
            .finalize().as_bytes())
    }

    /// Canonical vote message for sig verification.
    pub fn vote_msg(vote: &AnonymousVote) -> Vec<u8> {
        blake3::Hasher::new()
            .update(b"anon-vote-v1")
            .update(&vote.height.to_le_bytes())
            .update(&vote.round.to_le_bytes())
            .update(&[vote.step])
            .update(&vote.block_hash.0)
            .finalize().as_bytes().to_vec()
    }

    /// Update the total commitment with a new stake credential.
    fn update_commitment(&mut self, credential: &StakeCredential) {
        // TODO: Implement proper commitment update
        // This should combine the new credential into the total commitment
        // using a cryptographic accumulator or Merkle tree
        let mut hasher = blake3::Hasher::new();
        hasher.update(&self.total_commitment.0);
        hasher.update(&credential.stake_commitment.0);
        self.total_commitment = Hash(hasher.finalize().into());
    }

    /// Compute Merkle root of vote credentials.
    fn compute_credentials_root(&self, votes: &[AnonymousVote]) -> Hash {
        // TODO: Implement actual Merkle tree computation
        // For now, use a simple hash of all credentials
        let mut hasher = blake3::Hasher::new();
        for vote in votes {
            hasher.update(&vote.credential.stake_commitment.0);
        }
        Hash(hasher.finalize().into())
    }
}

impl Default for AnonStakeManager {
    fn default() -> Self {
        Self::new()
    }
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors during anonymous staking operations.
#[derive(Debug, thiserror::Error)]
pub enum AnonStakeError {
    /// No votes provided for aggregation.
    #[error("no votes to aggregate")]
    NoVotes,

    /// Votes are inconsistent (different heights, rounds, etc.).
    #[error("inconsistent votes: {0}")]
    InconsistentVotes(&'static str),

    /// Stake proof verification failed.
    #[error("stake proof verification failed: {0}")]
    ProofVerificationFailed(String),

    /// Credential already registered.
    #[error("credential already registered for validator")]
    AlreadyRegistered,

    /// Insufficient voting power.
    #[error("insufficient voting power: have {have}, need {need}")]
    InsufficientPower { have: u64, need: u64 },
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_register_stake_increases_power() {
        let mut manager = AnonStakeManager::new();
        let validator = Address([1u8; 32]);
        let cred1000 = StakeCredential {
            validator,
            stake_commitment: AnonStakeManager::stake_commitment(&validator, 1000),
            proof: vec![],
            encrypted_amount: vec![],
            stake_amount: 1000,
        };
        let cred500 = StakeCredential {
            validator,
            stake_commitment: AnonStakeManager::stake_commitment(&validator, 500),
            proof: vec![],
            encrypted_amount: vec![],
            stake_amount: 500,
        };

        manager.register_stake(&cred1000, 1000).unwrap();
        assert_eq!(manager.total_power(), 1000);

        manager.register_stake(&cred500, 500).unwrap();
        assert_eq!(manager.total_power(), 1500);
    }

    #[test]
    fn test_aggregate_empty_votes_fails() {
        let manager = AnonStakeManager::new();
        let result = manager.aggregate_votes(vec![]);
        assert!(matches!(result, Err(AnonStakeError::NoVotes)));
    }

    #[test]
    fn test_aggregate_inconsistent_votes_fails() {
        let manager = AnonStakeManager::new();
        let vote1 = AnonymousVote {
            height: 1,
            round: 0,
            step: 0,
            block_hash: Hash([1u8; 32]),
            credential: StakeCredential {
                validator: Address([1u8; 32]),
                stake_commitment: Hash([2u8; 32]),
                proof: vec![],
                encrypted_amount: vec![],
                stake_amount: 0,
            },
            signature: vec![],
        };
        
        let vote2 = AnonymousVote {
            height: 2, // Different height
            round: 0,
            step: 0,
            block_hash: Hash([1u8; 32]),
            credential: StakeCredential {
                validator: Address([2u8; 32]),
                stake_commitment: Hash([3u8; 32]),
                proof: vec![],
                encrypted_amount: vec![],
                stake_amount: 0,
            },
            signature: vec![],
        };
        
        let result = manager.aggregate_votes(vec![vote1, vote2]);
        assert!(matches!(result, Err(AnonStakeError::InconsistentVotes(_))));
    }

    #[test]
    fn test_aggregate_consistent_votes_succeeds() {
        let manager = AnonStakeManager::new();
        let vote = AnonymousVote {
            height: 1,
            round: 0,
            step: 0,
            block_hash: Hash([1u8; 32]),
            credential: StakeCredential {
                validator: Address([1u8; 32]),
                stake_commitment: Hash([2u8; 32]),
                proof: vec![],
                encrypted_amount: vec![],
                stake_amount: 0,
            },
            signature: vec![],
        };
        
        let result = manager.aggregate_votes(vec![vote.clone()]);
        assert!(result.is_ok());
        let agg = result.unwrap();
        assert_eq!(agg.height, 1);
        assert_eq!(agg.round, 0);
    }

    fn make_valid_vote(validator: Address, amount: u64) -> AnonymousVote {
        let commitment = AnonStakeManager::stake_commitment(&validator, amount);
        let partial = AnonymousVote {
            height: 1, round: 0, step: 1, block_hash: Hash([7u8;32]),
            credential: StakeCredential {
                validator, stake_commitment: commitment,
                proof: vec![1,2,3,4], encrypted_amount: vec![], stake_amount: amount,
            },
            signature: vec![],
        };
        let msg = AnonStakeManager::vote_msg(&partial);
        let sig = blake3::Hasher::new()
            .update(&validator.0).update(&msg)
            .finalize().as_bytes().to_vec();
        AnonymousVote { signature: sig, ..partial }
    }

    #[test] fn verify_vote_accepts_valid() {
        assert!(AnonStakeManager::new().verify_vote(&make_valid_vote(Address([1u8;32]), 5000)).unwrap());
    }

    #[test] fn verify_vote_rejects_empty_proof() {
        let mgr = AnonStakeManager::new();
        let v   = Address([1u8;32]);
        let mut vote = make_valid_vote(v, 1000);
        vote.credential.proof.clear();
        assert!(matches!(mgr.verify_vote(&vote), Err(AnonStakeError::ProofVerificationFailed(_))));
    }

    #[test] fn verify_vote_rejects_wrong_commitment() {
        let mgr  = AnonStakeManager::new();
        let mut vote = make_valid_vote(Address([1u8;32]), 1000);
        vote.credential.stake_commitment = Hash([0u8;32]);
        assert!(matches!(mgr.verify_vote(&vote), Err(AnonStakeError::ProofVerificationFailed(_))));
    }

    #[test] fn register_stake_checks_commitment() {
        let mut mgr = AnonStakeManager::new();
        let v       = Address([1u8;32]);
        let amount  = 1000u64;
        let bad = StakeCredential {
            validator: v, stake_commitment: Hash([0u8;32]),
            proof: vec![], encrypted_amount: vec![], stake_amount: amount,
        };
        assert!(mgr.register_stake(&bad, amount).is_err());
        let good = StakeCredential {
            validator: v,
            stake_commitment: AnonStakeManager::stake_commitment(&v, amount),
            proof: vec![], encrypted_amount: vec![], stake_amount: amount,
        };
        assert!(mgr.register_stake(&good, amount).is_ok());
        assert_eq!(mgr.total_power(), amount);
    }
}
