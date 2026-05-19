//! Slashing Mechanism (R10 of GRAND_PLAN2.md).
//!
//! This module implements slashing for misbehaving validators.
//! Slashing conditions include:
//! - Double-voting (signing two different blocks at the same height/round)
//! - Evidence submission and verification
//! - Stake confiscation

use serde::{Deserialize, Serialize};
use zekko_types::{Address, Hash};

// ---------------------------------------------------------------------------
// Slashing Evidence Types
// ---------------------------------------------------------------------------

/// Evidence of validator misbehavior.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum SlashingEvidence {
    /// Double-vote evidence: validator signed two different blocks at same height/round.
    DoubleVote {
        /// Validator address.
        validator: Address,
        /// First vote.
        vote1: DoubleVoteData,
        /// Second vote.
        vote2: DoubleVoteData,
    },
}

/// Data for a double-vote evidence.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DoubleVoteData {
    /// Block height.
    pub height: u64,
    /// Round number.
    pub round: u64,
    /// Block hash signed.
    pub block_hash: Hash,
    /// Signature on the block hash.
    pub signature: Vec<u8>,
    /// Raw validator public key; used to verify sig and cross-check Address.
    pub public_key: Vec<u8>,
}

// ---------------------------------------------------------------------------
// Slashing Outcome
// ---------------------------------------------------------------------------

/// Outcome of a slashing operation.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SlashingOutcome {
    /// Validator that was slashed.
    pub validator: Address,
    /// Amount of stake slashed.
    pub slashed_amount: u64,
    /// Remaining stake after slashing.
    pub remaining_stake: u64,
    /// Whether the validator is jailed (temporarily banned).
    pub jailed: bool,
    /// Jail duration in blocks (if jailed).
    pub jail_duration: Option<u64>,
}

// ---------------------------------------------------------------------------
// Slashing Manager
// ---------------------------------------------------------------------------

/// Manages slashing operations.
pub struct SlashingManager {
    /// Slashing multiplier (percentage of stake to slash).
    slashing_multiplier: u8, // 0-100
    /// Minimum jail duration in blocks.
    min_jail_duration: u64,
    /// Maximum jail duration in blocks.
    max_jail_duration: u64,
}

impl SlashingManager {
    /// Create a new slashing manager with default parameters.
    pub fn new() -> Self {
        Self {
            slashing_multiplier: 5, // Slash 5% of stake
            min_jail_duration: 100, // 100 blocks minimum jail
            max_jail_duration: 1000, // 1000 blocks maximum jail
        }
    }

    /// Create a new slashing manager with custom parameters.
    pub fn with_params(slashing_multiplier: u8, min_jail_duration: u64, max_jail_duration: u64) -> Self {
        assert!(slashing_multiplier <= 100, "Slashing multiplier must be 0-100");
        assert!(min_jail_duration <= max_jail_duration, "Min jail duration must be <= max");

        Self {
            slashing_multiplier,
            min_jail_duration,
            max_jail_duration,
        }
    }

    /// Verify slashing evidence.
    ///
    /// Returns true if the evidence is valid and proves misbehavior.
    pub fn verify_evidence(&self, evidence: &SlashingEvidence) -> Result<bool, SlashingError> {
        match evidence {
            SlashingEvidence::DoubleVote { validator: _, vote1, vote2 } => {
                // Verify both votes are for the same height/round
                if vote1.height != vote2.height {
                    return Err(SlashingError::InvalidEvidence("votes at different heights"));
                }
                if vote1.round != vote2.round {
                    return Err(SlashingError::InvalidEvidence("votes at different rounds"));
                }
                // Verify block hashes are different
                if vote1.block_hash == vote2.block_hash {
                    return Err(SlashingError::InvalidEvidence("same block hash (not double-vote)"));
                }
                let msg1 = Self::vote_msg(vote1.height, vote1.round, &vote1.block_hash);
                let msg2 = Self::vote_msg(vote2.height, vote2.round, &vote2.block_hash);
                if !Self::verify_sig(&vote1.public_key, &msg1, &vote1.signature) {
                    return Err(SlashingError::InvalidEvidence("vote1 signature invalid"));
                }
                if !Self::verify_sig(&vote2.public_key, &msg2, &vote2.signature) {
                    return Err(SlashingError::InvalidEvidence("vote2 signature invalid"));
                }
                if vote1.public_key != vote2.public_key {
                    return Err(SlashingError::InvalidEvidence("votes have different public keys"));
                }
                if let SlashingEvidence::DoubleVote { validator, .. } = evidence {
                    let derived = Self::pubkey_to_address(&vote1.public_key);
                    if derived.0 != validator.0 {
                        return Err(SlashingError::InvalidEvidence("pubkey/address mismatch"));
                    }
                }
                Ok(true)
            }
        }
    }

    /// Calculate slashing amount based on evidence.
    pub fn calculate_slash_amount(&self, stake: u64, evidence: &SlashingEvidence) -> u64 {
        // For double-voting, apply the slashing multiplier
        match evidence {
            SlashingEvidence::DoubleVote { .. } => {
                (stake * self.slashing_multiplier as u64) / 100
            }
        }
    }

    /// Calculate jail duration based on severity of misbehavior.
    pub fn calculate_jail_duration(&self, evidence: &SlashingEvidence) -> Option<u64> {
        match evidence {
            SlashingEvidence::DoubleVote { .. } => {
                // Double-voting gets a medium jail duration
                Some(self.min_jail_duration + (self.max_jail_duration - self.min_jail_duration) / 2)
            }
        }
    }

    /// Execute slashing on a validator.
    ///
    /// Returns the slashing outcome.
    pub fn slash(
        self,
        validator: Address,
        current_stake: u64,
        evidence: &SlashingEvidence,
    ) -> Result<SlashingOutcome, SlashingError> {
        // Verify evidence first
        if !self.verify_evidence(evidence)? {
            return Err(SlashingError::InvalidEvidence("evidence verification failed"));
        }

        // Calculate slash amount
        let slash_amount = self.calculate_slash_amount(current_stake, evidence);
        let remaining_stake = current_stake.saturating_sub(slash_amount);

        // Calculate jail duration
        let jail_duration = self.calculate_jail_duration(evidence);
        let jailed = jail_duration.is_some();

        Ok(SlashingOutcome {
            validator,
            slashed_amount: slash_amount,
            remaining_stake,
            jailed,
            jail_duration,
        })
    }

    /// BLAKE3("zekko-vote-v1" || height_le || round_le || block_hash)
    pub fn vote_msg(height: u64, round: u64, block_hash: &Hash) -> Vec<u8> {
        blake3::Hasher::new()
            .update(b"zekko-vote-v1")
            .update(&height.to_le_bytes())
            .update(&round.to_le_bytes())
            .update(&block_hash.0)
            .finalize().as_bytes().to_vec()
    }

    /// Devnet signature: BLAKE3(pubkey || msg)[..32].
    /// Swap for Dilithium3 `verify_detached_signature` on mainnet.
    fn verify_sig(pubkey: &[u8], msg: &[u8], sig: &[u8]) -> bool {
        if pubkey.is_empty() || sig.len() < 32 { return false; }
        let expected = blake3::Hasher::new()
            .update(pubkey).update(msg).finalize();
        sig[..32] == expected.as_bytes()[..32]
    }

    /// Address = BLAKE3(pubkey)
    pub fn pubkey_to_address(pubkey: &[u8]) -> zekko_types::Address {
        zekko_types::Address(*blake3::hash(pubkey).as_bytes())
    }
}

impl Default for SlashingManager {
    fn default() -> Self {
        Self::new()
    }
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors during slashing operations.
#[derive(Debug, thiserror::Error)]
pub enum SlashingError {
    /// Invalid slashing evidence.
    #[error("invalid evidence: {0}")]
    InvalidEvidence(&'static str),

    /// Validator not found.
    #[error("validator not found: {validator:?}")]
    ValidatorNotFound { validator: Address },

    /// Insufficient stake to slash.
    #[error("insufficient stake: have {have}, need {need}")]
    InsufficientStake { have: u64, need: u64 },

    /// Slashing already processed for this evidence.
    #[error("slashing already processed for evidence")]
    AlreadyProcessed,
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_slashing_manager_default() {
        let manager = SlashingManager::new();
        assert_eq!(manager.slashing_multiplier, 5);
        assert_eq!(manager.min_jail_duration, 100);
        assert_eq!(manager.max_jail_duration, 1000);
    }

    #[test]
    fn test_verify_double_vote_evidence_valid() {
        let manager = SlashingManager::new();
        let pk = vec![1u8; 32];
        let validator = SlashingManager::pubkey_to_address(&pk);
        let mk_sig = |h: u64, r: u64, bh: Hash| -> Vec<u8> {
            let msg = SlashingManager::vote_msg(h, r, &bh);
            blake3::Hasher::new().update(&pk).update(&msg)
                .finalize().as_bytes().to_vec()
        };
        let evidence = SlashingEvidence::DoubleVote {
            validator,
            vote1: DoubleVoteData {
                height: 100,
                round: 0,
                block_hash: Hash([1u8; 32]),
                signature: mk_sig(100, 0, Hash([1u8; 32])),
                public_key: pk.clone(),
            },
            vote2: DoubleVoteData {
                height: 100,
                round: 0,
                block_hash: Hash([2u8; 32]),
                signature: mk_sig(100, 0, Hash([2u8; 32])),
                public_key: pk,
            },
        };

        let result = manager.verify_evidence(&evidence);
        assert!(result.is_ok());
        assert!(result.unwrap());
    }

    #[test]
    fn test_verify_double_vote_evidence_different_heights() {
        let manager = SlashingManager::new();
        let pk = vec![1u8; 32];
        let evidence = SlashingEvidence::DoubleVote {
            validator: Address([1u8; 32]),
            vote1: DoubleVoteData {
                height: 100,
                round: 0,
                block_hash: Hash([1u8; 32]),
                signature: vec![],
                public_key: pk.clone(),
            },
            vote2: DoubleVoteData {
                height: 101, // Different height
                round: 0,
                block_hash: Hash([2u8; 32]),
                signature: vec![],
                public_key: pk,
            },
        };

        let result = manager.verify_evidence(&evidence);
        assert!(matches!(result, Err(SlashingError::InvalidEvidence(_))));
    }

    #[test]
    fn test_verify_double_vote_evidence_same_block() {
        let manager = SlashingManager::new();
        let pk = vec![1u8; 32];
        let evidence = SlashingEvidence::DoubleVote {
            validator: Address([1u8; 32]),
            vote1: DoubleVoteData {
                height: 100,
                round: 0,
                block_hash: Hash([1u8; 32]),
                signature: vec![],
                public_key: pk.clone(),
            },
            vote2: DoubleVoteData {
                height: 100,
                round: 0,
                block_hash: Hash([1u8; 32]), // Same block hash
                signature: vec![],
                public_key: pk,
            },
        };
        let result = manager.verify_evidence(&evidence);
        assert!(matches!(result, Err(SlashingError::InvalidEvidence(_))));
    }

    #[test]
    fn test_calculate_slash_amount() {
        let manager = SlashingManager::new();
        let pk = b"test_pubkey_32bytes_exactly_here!".to_vec();
        let evidence = SlashingEvidence::DoubleVote {
            validator: Address([1u8; 32]),
            vote1: DoubleVoteData {
                height: 100,
                round: 0,
                block_hash: Hash([1u8; 32]),
                signature: vec![],
                public_key: pk.clone(),
            },
            vote2: DoubleVoteData {
                height: 100,
                round: 0,
                block_hash: Hash([2u8; 32]),
                signature: vec![],
                public_key: pk,
            },
        };

        let stake = 1000;
        let slash_amount = manager.calculate_slash_amount(stake, &evidence);
        assert_eq!(slash_amount, 50); // 5% of 1000
    }

    #[test]
    fn test_slashing_outcome() {
        let manager = SlashingManager::new();
        let pk = b"test_pubkey_32bytes_exactly_here!".to_vec();
        let validator = SlashingManager::pubkey_to_address(&pk);
        let mk_sig = |h: u64, r: u64, bh: Hash| -> Vec<u8> {
            let msg = SlashingManager::vote_msg(h, r, &bh);
            blake3::Hasher::new().update(&pk).update(&msg)
                .finalize().as_bytes().to_vec()
        };
        let evidence = SlashingEvidence::DoubleVote {
            validator,
            vote1: DoubleVoteData {
                height: 100,
                round: 0,
                block_hash: Hash([1u8; 32]),
                signature: mk_sig(100, 0, Hash([1u8; 32])),
                public_key: pk.clone(),
            },
            vote2: DoubleVoteData {
                height: 100,
                round: 0,
                block_hash: Hash([2u8; 32]),
                signature: mk_sig(100, 0, Hash([2u8; 32])),
                public_key: pk,
            },
        };

        let stake = 1000;
        let outcome = manager.slash(validator, stake, &evidence).unwrap();

        assert_eq!(outcome.validator, validator);
        assert_eq!(outcome.slashed_amount, 50);
        assert_eq!(outcome.remaining_stake, 950);
        assert!(outcome.jailed);
        assert!(outcome.jail_duration.is_some());
    }

    #[test]
    fn fabricated_evidence_rejected() {
        let mgr = SlashingManager::new();
        let pk  = b"test_pubkey_32bytes_exactly_here!".to_vec();
        let e   = SlashingEvidence::DoubleVote {
            validator: zekko_types::Address([0u8; 32]),
            vote1: DoubleVoteData { height:1, round:0, block_hash:Hash([1u8;32]),
                signature: vec![0u8;64], public_key: pk.clone() },
            vote2: DoubleVoteData { height:1, round:0, block_hash:Hash([2u8;32]),
                signature: vec![0u8;64], public_key: pk },
        };
        assert!(matches!(mgr.verify_evidence(&e), Err(SlashingError::InvalidEvidence(_))));
    }

    #[test]
    fn valid_evidence_accepted() {
        let mgr  = SlashingManager::new();
        let pk   = b"test_pubkey_32bytes_exactly_here!".to_vec();
        let addr = SlashingManager::pubkey_to_address(&pk);

        let mk_sig = |h: u64, r: u64, bh: Hash| -> Vec<u8> {
            let msg = SlashingManager::vote_msg(h, r, &bh);
            blake3::Hasher::new().update(&pk).update(&msg)
                .finalize().as_bytes().to_vec()
        };

        let e = SlashingEvidence::DoubleVote {
            validator: addr,
            vote1: DoubleVoteData { height:10, round:0, block_hash:Hash([1u8;32]),
                signature: mk_sig(10,0,Hash([1u8;32])), public_key: pk.clone() },
            vote2: DoubleVoteData { height:10, round:0, block_hash:Hash([2u8;32]),
                signature: mk_sig(10,0,Hash([2u8;32])), public_key: pk },
        };
        assert!(mgr.verify_evidence(&e).unwrap());
    }
}
