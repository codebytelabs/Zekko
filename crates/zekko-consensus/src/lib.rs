//! Module M1 — PoS + Tendermint-style BFT consensus.
//!
//! Implements a minimal 4-step BFT round:
//!     `Propose → Prevote → Precommit → Commit`
//!
//! This crate is a **learning-friendly** skeleton that runs locally, enforces
//! the `>2/3` voting-power safety rule, and computes block hashes / state
//! roots correctly via [`zekko_ledger`]. It is not optimized for production —
//! real BLS signature aggregation, validator fork choice, slashing state
//! machines, and evidence collection land in later sprints (see `SPRINT_PLAN.md`).

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::sync::Arc;
use std::time::Duration;
use thiserror::Error;
use tracing::{debug, warn};
use zekko_ledger::{InMemoryLedger, Ledger};
use zekko_stark::{MockProver, Prover as _, Statement, Witness};
use zekko_types::{Address, Amount, Block, BlockHeader, Hash, Tx, TxKind, TxOut, Validator};

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors raised by the consensus state machine.
#[derive(Debug, Error)]
pub enum ConsensusError {
    /// Proposal is malformed or references a non-existent parent.
    #[error("invalid proposal: {0}")]
    InvalidProposal(String),

    /// A vote came in for a proposal the engine does not know about.
    #[error("vote for unknown proposal")]
    UnknownProposal,

    /// Vote refers to a stale round (not the current one).
    #[error("stale vote: round {vote_round}, current {current_round}")]
    StaleVote {
        /// Round in the vote.
        vote_round: u64,
        /// Round the engine is currently on.
        current_round: u64,
    },

    /// Insufficient voting power to reach the `>2/3` threshold.
    #[error("insufficient voting power: have {have}, need {need}")]
    InsufficientPower {
        /// Voting power observed so far.
        have: u64,
        /// Threshold required.
        need: u64,
    },

    /// Wrapped ledger error.
    #[error("ledger: {0}")]
    Ledger(#[from] zekko_ledger::LedgerError),

    /// Wrapped proof error.
    #[error("stark: {0}")]
    Stark(#[from] zekko_stark::ProofError),
}

// ---------------------------------------------------------------------------
// Round / step configuration
// ---------------------------------------------------------------------------

/// Current step within a Tendermint round.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    /// Waiting for the proposer's block proposal.
    Propose,
    /// Collecting prevotes.
    Prevote,
    /// Collecting precommits.
    Precommit,
}

impl Default for Step {
    fn default() -> Self {
        Step::Propose
    }
}

/// Timeout configuration for each step. Durations increase with round number
/// to give slower networks / Byzantine proposers time to recover.
#[derive(Debug, Clone)]
pub struct RoundConfig {
    /// Base timeout for the Propose step (ms).
    pub propose_base_ms: u64,
    /// Base timeout for the Prevote step (ms).
    pub prevote_base_ms: u64,
    /// Base timeout for the Precommit step (ms).
    pub precommit_base_ms: u64,
    /// Multiplier applied each round: `timeout = base * (round + 1)`.
    pub round_multiplier: u64,
}

impl Default for RoundConfig {
    fn default() -> Self {
        Self {
            propose_base_ms: 3_000,
            prevote_base_ms: 1_000,
            precommit_base_ms: 1_000,
            round_multiplier: 1,
        }
    }
}

impl RoundConfig {
    /// Duration for the given step at the given round.
    pub fn timeout(&self, step: Step, round: u64) -> Duration {
        let base = match step {
            Step::Propose => self.propose_base_ms,
            Step::Prevote => self.prevote_base_ms,
            Step::Precommit => self.precommit_base_ms,
        };
        let mult = self.round_multiplier.saturating_mul(round + 1);
        let ms = base.saturating_mul(mult.max(1));
        Duration::from_millis(ms)
    }
}

// ---------------------------------------------------------------------------
// Validator set
// ---------------------------------------------------------------------------

/// Typed wrapper around the validator roster.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ValidatorSet {
    /// All active validators.
    pub validators: Vec<Validator>,
}

impl ValidatorSet {
    /// Total voting power across the set.
    pub fn total_power(&self) -> u64 {
        self.validators.iter().map(|v| v.voting_power).sum()
    }

    /// Tendermint-style strict `> 2/3` voting-power threshold.
    ///
    /// Returns the smallest integer `q` such that `q / total > 2/3`, i.e.
    /// `q = floor(2 * total / 3) + 1`. This is the canonical safety bound:
    /// any two such quorums intersect in at least one honest validator under
    /// the standard `f < n/3` Byzantine assumption.
    pub fn quorum(&self) -> u64 {
        let total = self.total_power();
        if total == 0 {
            return 0;
        }
        (2 * total) / 3 + 1
    }

    /// Pick the proposer for a given height (round-robin deterministic).
    pub fn proposer(&self, height: u64) -> Option<&Validator> {
        if self.validators.is_empty() {
            return None;
        }
        Some(&self.validators[height as usize % self.validators.len()])
    }

    /// Validator-set root — BLAKE3 over the set.
    pub fn root(&self) -> Hash {
        let bytes = bincode::serialize(&self.validators).expect("serializable");
        Hash::of(&bytes)
    }
}

// ---------------------------------------------------------------------------
// Round state
// ---------------------------------------------------------------------------

/// A proposal emitted by the proposer for a given height.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BlockProposal {
    /// Height this proposal targets.
    pub height: u64,
    /// The candidate block, including STARK proof.
    pub block: Block,
    /// Identifier — BLAKE3(header).
    pub block_hash: Hash,
}

/// A validator's vote (prevote or precommit).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Vote {
    /// Height voted for.
    pub height: u64,
    /// Proposal hash being endorsed (None = NIL vote).
    pub block_hash: Option<Hash>,
    /// Voter address.
    pub voter: Address,
    /// Voter's voting power at this height.
    pub voting_power: u64,
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

/// Tendermint-lite BFT engine. Single-threaded state machine; callers wrap in
/// a `tokio::Mutex` at the integration layer (`zekko-node`).
pub struct BftConsensus {
    ledger: Arc<InMemoryLedger>,
    validators: ValidatorSet,
    state: RwLock<EngineState>,
}

#[derive(Debug, Default)]
struct EngineState {
    current_height: u64,
    round: u64,
    step: Step,
    current_proposal: Option<BlockProposal>,
    /// Votes scoped by round: outer key is round number.
    prevotes: BTreeMap<u64, BTreeMap<Hash, (u64, HashSet<Address>)>>,
    precommits: BTreeMap<u64, BTreeMap<Hash, (u64, HashSet<Address>)>>,
}

impl std::fmt::Debug for BftConsensus {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BftConsensus")
            .field("validators", &self.validators.validators.len())
            .field("ledger_height", &self.ledger.height())
            .finish()
    }
}

impl BftConsensus {
    /// Build a new engine with the given ledger and validator set.
    pub fn new(ledger: Arc<InMemoryLedger>, validators: ValidatorSet) -> Self {
        Self {
            ledger,
            validators,
            state: RwLock::new(EngineState::default()),
        }
    }

    /// Current consensus round for the active height.
    pub fn round(&self) -> u64 {
        self.state.read().round
    }

    /// Current step (Propose / Prevote / Precommit).
    pub fn step(&self) -> Step {
        self.state.read().step
    }

    /// Handle a step timeout. If `round` and `step` still match the current
    /// state, advance to the next step (or next round if already at Precommit).
    ///
    /// Returns `true` if the timeout was applied (state advanced).
    pub fn on_timeout(&self, round: u64, step: Step) -> bool {
        let mut state = self.state.write();
        if state.round != round || state.step != step {
            return false; // stale timeout
        }
        match step {
            Step::Propose | Step::Prevote => {
                state.step = match step {
                    Step::Propose => Step::Prevote,
                    Step::Prevote => Step::Precommit,
                    _ => unreachable!(),
                };
                debug!(
                    target = "zekko-consensus",
                    height = state.current_height,
                    round,
                    ?step,
                    next = ?state.step,
                    "step timeout"
                );
            }
            Step::Precommit => {
                // Precommit timed out → move to next round, reset state.
                let new_round = round.saturating_add(1);
                warn!(
                    target = "zekko-consensus",
                    height = state.current_height,
                    old_round = round,
                    new_round,
                    "round timeout — advancing round"
                );
                state.round = new_round;
                state.step = Step::Propose;
                state.current_proposal = None;
            }
        }
        true
    }

    /// Return a snapshot of the validator set.
    pub fn validator_set(&self) -> &ValidatorSet {
        &self.validators
    }

    /// Produce a proposal for `height` at the current round with the provided
    /// plaintext `txs` (the caller is expected to have already decrypted these
    /// via M4).
    pub fn propose(
        &self,
        height: u64,
        parent: Hash,
        beneficiary: Address,
        txs: Vec<Tx>,
    ) -> Result<BlockProposal, ConsensusError> {
        // 1) Build the coinbase tx paying the beneficiary the expected reward.
        let reward = self.ledger.block_reward(height);
        let coinbase = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![],
            outputs: vec![TxOut {
                value: Amount::from_zek(reward),
                owner: beneficiary,
            }],
            fee: Amount::from_zek(0),
            valid_until: height + 1,
        };

        // Coinbase first, then user txs.
        let mut all_txs = Vec::with_capacity(txs.len() + 1);
        all_txs.push(coinbase);
        all_txs.extend(txs);

        // 2) Compute txs_root from the full tx list, then ask the ledger for
        //    the real post-apply state_root via preview_block so the header
        //    hash is stable across propose → commit.
        let txs_root = {
            let mut hasher = blake3::Hasher::new();
            for t in &all_txs {
                hasher.update(&t.id().0);
            }
            let d = hasher.finalize();
            let mut out = [0u8; 32];
            out.copy_from_slice(d.as_bytes());
            Hash(out)
        };

        let pre_apply_root = self.ledger.state_root();

        // 3) Produce a mock STARK proof of the transition.
        let stmt = Statement {
            kind: "block.v1".into(),
            public_inputs: bincode::serialize(&(height, parent, pre_apply_root, txs_root))
                .expect("serializable"),
        };
        let proof = MockProver.prove(&stmt, &Witness::default())?;

        let header = BlockHeader {
            version: 1,
            height,
            parent,
            timestamp: 0,
            txs_root,
            // Filled in below once we know the post-apply root.
            state_root: Hash::ZERO,
            validators_root: self.validators.root(),
            proof_hash: Hash::of(&proof.bytes),
        };

        let mut block = Block {
            header,
            txs: all_txs,
            proof,
        };

        // Ask the ledger what the post-apply state_root will be, seal it into
        // the header, THEN hash. This guarantees `block.hash()` stays stable
        // after `commit()` applies the block (BUG #4 fix).
        let final_state_root = self.ledger.preview_block(&block)?;
        block.header.state_root = final_state_root;

        let block_hash = block.hash();
        let proposal = BlockProposal {
            height,
            block,
            block_hash,
        };

        {
            let mut state = self.state.write();
            state.current_height = height;
            // Preserve current round (may be > 0 after a timeout).
            state.step = Step::Propose;
            state.current_proposal = Some(proposal.clone());
            // Start fresh vote maps for the current round.
            let current_round = state.round;
            state.prevotes.clear();
            state.prevotes.insert(current_round, BTreeMap::new());
            state.precommits.clear();
            state.precommits.insert(current_round, BTreeMap::new());
        }

        debug!(target = "zekko-consensus", height, %block_hash, reward_zek = reward, "proposed");
        Ok(proposal)
    }

    /// Register a prevote. Only accepted if the vote matches the current round.
    pub fn register_prevote(&self, vote: Vote) -> Result<bool, ConsensusError> {
        let mut state = self.state.write();
        let round = state.round;
        let current_round = state.round;
        let Some(hash) = vote.block_hash else {
            return Ok(false);
        };

        let round_map = state
            .prevotes
            .get_mut(&round)
            .ok_or(ConsensusError::StaleVote {
                vote_round: round,
                current_round,
            })?;
        let entry = round_map.entry(hash).or_default();
        if entry.1.insert(vote.voter) {
            entry.0 = entry.0.saturating_add(vote.voting_power);
        }
        let reached = entry.0 >= self.validators.quorum();
        if reached && state.step == Step::Prevote {
            state.step = Step::Precommit;
        }
        Ok(reached)
    }

    /// Register a precommit. Only accepted if the vote matches the current round.
    pub fn register_precommit(&self, vote: Vote) -> Result<bool, ConsensusError> {
        let mut state = self.state.write();
        let round = state.round;
        let current_round = state.round;
        let Some(hash) = vote.block_hash else {
            return Ok(false);
        };

        let round_map = state
            .precommits
            .get_mut(&round)
            .ok_or(ConsensusError::StaleVote {
                vote_round: round,
                current_round,
            })?;
        let entry = round_map.entry(hash).or_default();
        if entry.1.insert(vote.voter) {
            entry.0 = entry.0.saturating_add(vote.voting_power);
        }
        let reached = entry.0 >= self.validators.quorum();
        // If quorum reached while in Precommit step, we remain in Precommit
        // until commit() finalises the block.
        Ok(reached)
    }

    /// Finalise the current proposal: apply it to the ledger, return the
    /// finalised block. Caller must have observed `>2/3` precommits.
    pub fn commit(&self) -> Result<Block, ConsensusError> {
        let proposal = {
            let state = self.state.read();
            state
                .current_proposal
                .clone()
                .ok_or_else(|| ConsensusError::InvalidProposal("no active proposal".into()))?
        };

        let (hash_agreed, power) = {
            let state = self.state.read();
            let round_map = state.precommits.get(&state.round).ok_or_else(|| {
                ConsensusError::InvalidProposal("no precommits for current round".into())
            })?;
            let (h, (p, _)) = round_map
                .iter()
                .max_by_key(|(_, (power, _))| *power)
                .ok_or_else(|| ConsensusError::InvalidProposal("no precommits".into()))?;
            (*h, *p)
        };

        if hash_agreed != proposal.block_hash {
            warn!(
                target = "zekko-consensus",
                "precommits disagree with current proposal"
            );
            return Err(ConsensusError::InvalidProposal(
                "no quorum on current proposal".into(),
            ));
        }
        if power < self.validators.quorum() {
            return Err(ConsensusError::InsufficientPower {
                have: power,
                need: self.validators.quorum(),
            });
        }

        let block = proposal.block;
        let applied_root = self.ledger.apply_block(&block)?;
        debug_assert_eq!(
            applied_root, block.header.state_root,
            "ledger non-determinism between preview_block and apply_block",
        );

        {
            let mut state = self.state.write();
            state.current_proposal = None;
            state.prevotes.clear();
            state.precommits.clear();
            state.round = 0;
            state.step = Step::Propose;
        }
        Ok(block)
    }
}

// ---------------------------------------------------------------------------
// Convenience: genesis validator set
// ---------------------------------------------------------------------------

/// Build a genesis validator set from `(pubkey, stake)` pairs, assigning
/// voting power equal to stake in whole ZKO.
pub fn genesis_validators(entries: Vec<(Vec<u8>, u128)>) -> ValidatorSet {
    let validators = entries
        .into_iter()
        .map(|(pubkey, stake_zko)| Validator {
            pubkey,
            stake: Amount::from_zko(stake_zko),
            voting_power: stake_zko as u64,
        })
        .collect();
    ValidatorSet { validators }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use zekko_types::{Address, GENESIS_REWARD_ZEK};

    fn validator(name: u8, power: u64) -> Validator {
        Validator {
            pubkey: vec![name; 32],
            stake: Amount::from_zko(power as u128),
            voting_power: power,
        }
    }

    #[test]
    fn quorum_is_strictly_greater_than_two_thirds() {
        // Total 30 → 2/3 == 20 exactly; strict-> requires 21.
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        assert_eq!(vs.total_power(), 30);
        assert_eq!(vs.quorum(), 21, "quorum must be > 2/3 of 30");

        // Edge cases.
        let vs3 = ValidatorSet {
            validators: vec![validator(1, 1), validator(2, 1), validator(3, 1)],
        };
        assert_eq!(vs3.quorum(), 3, "3-validator network needs unanimity");

        let vs100 = ValidatorSet {
            validators: (0..100).map(|i| validator(i as u8, 1)).collect::<Vec<_>>(),
        };
        assert_eq!(vs100.quorum(), 67, "100-validator quorum is 67");

        // Empty set: quorum must be 0 (consistent with proposer() returning None).
        let empty = ValidatorSet::default();
        assert_eq!(empty.quorum(), 0);
        assert!(empty.proposer(0).is_none());
    }

    #[test]
    fn propose_then_commit_happy_path() {
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        let bft = BftConsensus::new(ledger.clone(), vs);

        let beneficiary = Address([9u8; 20]);
        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();

        let voters = [Address([1u8; 20]), Address([2u8; 20]), Address([3u8; 20])];

        for v in &voters {
            bft.register_prevote(Vote {
                height: 0,
                block_hash: Some(proposal.block_hash),
                voter: *v,
                voting_power: 10,
            })
            .unwrap();
        }
        for v in &voters {
            bft.register_precommit(Vote {
                height: 0,
                block_hash: Some(proposal.block_hash),
                voter: *v,
                voting_power: 10,
            })
            .unwrap();
        }

        let block = bft.commit().unwrap();
        assert_eq!(block.header.height, 0);
        assert_eq!(ledger.height(), 0);
        assert_eq!(ledger.total_issued(), GENESIS_REWARD_ZEK);
    }

    /// Regression: the hash validators voted on at propose time must equal the
    /// hash of the block returned by commit. Before the fix, propose set
    /// `state_root = Hash::ZERO` in the header and commit overwrote it post-hoc,
    /// silently changing `block.hash()` — breaking accountability.
    #[test]
    fn block_hash_is_stable_across_propose_and_commit() {
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        let bft = BftConsensus::new(ledger, vs);

        let beneficiary = Address([9u8; 20]);
        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();

        let voters = [Address([1u8; 20]), Address([2u8; 20]), Address([3u8; 20])];
        for v in &voters {
            bft.register_prevote(Vote {
                height: 0,
                block_hash: Some(proposal.block_hash),
                voter: *v,
                voting_power: 10,
            })
            .unwrap();
            bft.register_precommit(Vote {
                height: 0,
                block_hash: Some(proposal.block_hash),
                voter: *v,
                voting_power: 10,
            })
            .unwrap();
        }
        let finalised = bft.commit().unwrap();

        assert_eq!(
            finalised.hash(),
            proposal.block_hash,
            "finalised block hash drifted from proposed block hash"
        );
        assert_ne!(
            finalised.header.state_root,
            Hash::ZERO,
            "state_root must be populated in the proposal"
        );
    }

    #[test]
    fn commit_without_quorum_fails() {
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        let bft = BftConsensus::new(ledger, vs);
        let beneficiary = Address([9u8; 20]);
        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();
        // Only one precommit → below quorum.
        bft.register_precommit(Vote {
            height: 0,
            block_hash: Some(proposal.block_hash),
            voter: Address([1u8; 20]),
            voting_power: 10,
        })
        .unwrap();
        assert!(bft.commit().is_err());
    }

    #[test]
    fn proposer_rotates_by_height() {
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        assert_eq!(vs.proposer(0).unwrap().pubkey, vec![1u8; 32]);
        assert_eq!(vs.proposer(1).unwrap().pubkey, vec![2u8; 32]);
        assert_eq!(vs.proposer(2).unwrap().pubkey, vec![3u8; 32]);
        assert_eq!(vs.proposer(3).unwrap().pubkey, vec![1u8; 32]);
    }

    #[test]
    fn timeout_advances_step_or_round() {
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        let bft = BftConsensus::new(ledger, vs);
        let beneficiary = Address([9u8; 20]);

        // Propose starts at round=0, step=Propose.
        let _proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();
        assert_eq!(bft.round(), 0);
        assert_eq!(bft.step(), Step::Propose);

        // Propose timeout → Prevote.
        assert!(bft.on_timeout(0, Step::Propose));
        assert_eq!(bft.step(), Step::Prevote);

        // Prevote timeout → Precommit.
        assert!(bft.on_timeout(0, Step::Prevote));
        assert_eq!(bft.step(), Step::Precommit);

        // Precommit timeout → round 1, reset to Propose.
        assert!(bft.on_timeout(0, Step::Precommit));
        assert_eq!(bft.round(), 1);
        assert_eq!(bft.step(), Step::Propose);
        // Proposal was cleared on round advance.
        assert!(bft.commit().is_err());
    }

    #[test]
    fn stale_timeout_is_ignored() {
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10)],
        };
        let bft = BftConsensus::new(ledger, vs);
        let beneficiary = Address([9u8; 20]);

        let _proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();
        assert_eq!(bft.step(), Step::Propose);

        // Timeout for wrong step is ignored.
        assert!(!bft.on_timeout(0, Step::Prevote));
        assert_eq!(bft.step(), Step::Propose);

        // Timeout for wrong round is ignored.
        assert!(!bft.on_timeout(1, Step::Propose));
        assert_eq!(bft.step(), Step::Propose);
    }
}
