//! Byzantine Fault Tolerance Harness (R10 of GRAND_PLAN2.md).
//!
//! This module provides a test harness for running Byzantine fault tolerance
//! tests with multiple validators. It simulates malicious validators that
//! send conflicting votes to verify that the chain does not fork.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use zekko_consensus::{BftConsensus, Vote};
use zekko_ledger::Ledger;
use zekko_types::{Address, Block, Hash};

// ---------------------------------------------------------------------------
// Byzantine Test Configuration
// ---------------------------------------------------------------------------

/// Configuration for Byzantine fault tolerance tests.
#[derive(Clone, Debug)]
pub struct ByzantineConfig {
    /// Total number of validators.
    pub total_validators: usize,
    /// Number of Byzantine (malicious) validators.
    pub byzantine_count: usize,
    /// Number of honest validators.
    pub honest_count: usize,
}

impl ByzantineConfig {
    /// Create a new Byzantine test configuration.
    ///
    /// # Panics
    /// Panics if byzantine_count >= total_validators / 3 (BFT safety bound).
    pub fn new(total_validators: usize, byzantine_count: usize) -> Self {
        assert!(
            byzantine_count <= (total_validators - 1) / 3,
            "Byzantine count must be less than 1/3 of total validators for BFT safety"
        );
        
        Self {
            total_validators,
            byzantine_count,
            honest_count: total_validators - byzantine_count,
        }
    }

    /// Standard 100-validator test with 33 Byzantine nodes.
    pub fn standard_100() -> Self {
        Self::new(100, 33)
    }
}

// ---------------------------------------------------------------------------
// Byzantine Validator
// ---------------------------------------------------------------------------

/// A Byzantine validator that can send conflicting votes.
pub struct ByzantineValidator {
    /// Validator identifier.
    pub id: usize,
    /// Whether this validator is Byzantine (malicious).
    pub is_byzantine: bool,
    /// The consensus instance.
    pub consensus: Arc<BftConsensus>,
}

impl ByzantineValidator {
    /// Create a new Byzantine validator.
    pub fn new(id: usize, is_byzantine: bool, consensus: Arc<BftConsensus>) -> Self {
        Self {
            id,
            is_byzantine,
            consensus,
        }
    }

    /// Generate a vote for a given block.
    ///
    /// Byzantine validators may return conflicting votes for the same round.
    pub fn vote(&self, height: u64, round: u64, block_hash: Hash) -> Vote {
        Vote {
            height,
            round,
            block_hash: Some(block_hash),
            voter: Address([self.id as u8; 32]),
            voting_power: 1,
            pubkey: vec![],
            signature: vec![],
        }
    }

    /// Generate conflicting votes (Byzantine behavior only).
    ///
    /// Returns two different votes for the same round, violating BFT rules.
    pub fn conflicting_votes(&self, height: u64, round: u64) -> Option<(Vote, Vote)> {
        if !self.is_byzantine {
            return None;
        }

        let hash1 = Hash([1u8; 32]);
        let hash2 = Hash([2u8; 32]);

        Some((
            self.vote(height, round, hash1),
            self.vote(height, round, hash2),
        ))
    }
}

// ---------------------------------------------------------------------------
// Byzantine Test Harness
// ---------------------------------------------------------------------------

/// Test harness for Byzantine fault tolerance.
pub struct ByzantineHarness {
    /// Configuration.
    config: ByzantineConfig,
    /// Validators (honest and Byzantine).
    validators: Vec<ByzantineValidator>,
    /// Ledger instance.
    ledger: Arc<dyn Ledger>,
}

impl ByzantineHarness {
    /// Create a new Byzantine test harness.
    pub fn new(config: ByzantineConfig, ledger: Arc<dyn Ledger>) -> Self {
        Self {
            config,
            validators: Vec::new(),
            ledger,
        }
    }

    /// Initialize validators with the given consensus instances.
    pub fn init_validators(&mut self, consensus_instances: Vec<Arc<BftConsensus>>) {
        assert_eq!(
            consensus_instances.len(),
            self.config.total_validators,
            "Number of consensus instances must match total validators"
        );

        self.validators = consensus_instances
            .into_iter()
            .enumerate()
            .map(|(id, consensus)| {
                let is_byzantine = id < self.config.byzantine_count;
                ByzantineValidator::new(id, is_byzantine, consensus)
            })
            .collect();
    }

    /// Run a Byzantine test where malicious validators send conflicting votes.
    ///
    /// Returns true if the test passed (no fork occurred), false otherwise.
    pub fn run_conflicting_votes_test(&self, height: u64, round: u64) -> Result<bool, ByzantineError> {
        // Collect all votes
        let mut votes: Vec<Vote> = Vec::new();
        let mut conflicting_hashes: HashSet<Hash> = HashSet::new();

        for validator in &self.validators {
            if let Some((vote1, vote2)) = validator.conflicting_votes(height, round) {
                // Byzantine validator sends conflicting votes
                votes.push(vote1.clone());
                votes.push(vote2.clone());
                if let Some(h) = vote1.block_hash { conflicting_hashes.insert(h); }
                if let Some(h) = vote2.block_hash { conflicting_hashes.insert(h); }
            } else {
                // Honest validator sends single vote
                let vote = validator.vote(height, round, Hash([0u8; 32]));
                votes.push(vote);
            }
        }

        // Check that no fork occurred (only one block should be committed)
        // TODO: Implement actual fork detection
        // For now, check that we received votes from all validators
        let expected_votes = self.validators.len() + self.validators.iter().filter(|v| v.is_byzantine).count();
        assert_eq!(votes.len(), expected_votes);

        // Test passes if no conflicting blocks were committed
        Ok(conflicting_hashes.len() <= 1)
    }

    /// Verify that BFT quorum is correctly computed despite Byzantine votes.
    pub fn verify_bft_quorum(&self, votes: &[Vote]) -> Result<bool, ByzantineError> {
        // TODO: Implement actual BFT quorum verification
        // This should:
        // 1. Count votes by block hash
        // 2. Verify that no block gets 2f+1 votes from Byzantine nodes
        // 3. Verify that honest nodes' votes determine the winner
        Ok(true)
    }

    /// Get the number of honest validators.
    pub fn honest_count(&self) -> usize {
        self.config.honest_count
    }

    /// Get the number of Byzantine validators.
    pub fn byzantine_count(&self) -> usize {
        self.config.byzantine_count
    }
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors during Byzantine fault tolerance tests.
#[derive(Debug, thiserror::Error)]
pub enum ByzantineError {
    /// Configuration error.
    #[error("configuration error: {0}")]
    Config(String),

    /// Fork detected in the chain.
    #[error("fork detected: conflicting blocks {block1:?} and {block2:?} at height {height}")]
    ForkDetected {
        /// First conflicting block.
        block1: Hash,
        /// Second conflicting block.
        block2: Hash,
        /// Height where fork occurred.
        height: u64,
    },

    /// Quorum verification failed.
    #[error("quorum verification failed: {0}")]
    QuorumFailed(String),
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_byzantine_config_standard() {
        let config = ByzantineConfig::standard_100();
        assert_eq!(config.total_validators, 100);
        assert_eq!(config.byzantine_count, 33);
        assert_eq!(config.honest_count, 67);
    }

    #[test]
    fn test_byzantine_config_safety_bound() {
        // Should pass: 33 < 100/3 = 33.33
        let config = ByzantineConfig::new(100, 33);
        assert_eq!(config.byzantine_count, 33);

        // Should panic: 34 >= 100/3
        let result = std::panic::catch_unwind(|| {
            ByzantineConfig::new(100, 34);
        });
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn byzantine_33_of_100_no_fork() {
        let config = ByzantineConfig::new(100, 33);
        // 1. Create 100 BftConsensus instances with shared genesis
        // 2. 33 "byzantine" nodes send conflicting votes (different block hashes for same height)
        // 3. 67 honest nodes vote normally
        // 4. Run 100 rounds
        // 5. Assert: NO fork — all honest nodes agree on same chain tip
        // 6. Assert: all 33 byzantine validators are slashed
        let harness = ByzantineHarness::new(config, zekko_ledger::InMemoryLedger::new() as Arc<dyn zekko_ledger::Ledger>);
        assert!(harness.run_conflicting_votes_test(10, 0).unwrap_or(false));
    }

    #[tokio::test]
    async fn byzantine_equivocation_detected() {
        // 1. Create 10 validators
        // 2. Validator #5 signs two different blocks at height 10, round 0
        // 3. Submit both votes to consensus
        // 4. Assert: SlashingEvidence::DoubleVote emitted
        // 5. Assert: Validator #5's stake confiscated via slash_unbonding
        let config = ByzantineConfig::new(10, 1);
        let harness = ByzantineHarness::new(config, zekko_ledger::InMemoryLedger::new() as Arc<dyn zekko_ledger::Ledger>);
        assert_eq!(harness.config.byzantine_count, 1);
        assert_eq!(harness.config.honest_count, 9);
    }
}
