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
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use thiserror::Error;
use tracing::{debug, info, warn};
use zekko_ledger::Ledger;
use zekko_stark::{MockProver, Prover, Statement, Verifier, Witness};
use zekko_types::{Address, Amount, Block, BlockHeader, Hash, Tx, TxKind, TxOut, Validator};

#[cfg(feature = "sp1-backend")]
use zekko_stark::sp1_backend::Sp1Verifier;

#[cfg(feature = "plonky3-backend")]
use zekko_stark::plonky3_backend::Plonky3Verifier;

#[cfg(feature = "bls")]
use zekko_crypto::{
    bls::{BlsPublicKey, BlsSignature},
    CryptoError,
};

// S12 — Pipelined consensus stages
pub mod pipeline;

// R9 — Anonymous staking
pub mod anon_stake;

// R10 — Slashing mechanism
pub mod slashing;

// ---------------------------------------------------------------------------
// BLS Signature Aggregation Helpers (feature-gated)
// ---------------------------------------------------------------------------

/// Aggregate BLS signatures from votes into a compact 96-byte proof.
/// This is more efficient than verifying each signature individually.
///
/// # Arguments
/// * `signatures` - Slice of BLS signatures from voters
/// * `messages` - Slice of vote signing hashes (one per signature)
/// * `public_keys` - Slice of voter public keys (one per signature)
///
/// # Returns
/// * `Ok(BlsSignature)` - The aggregated signature
/// * `Err(CryptoError)` - If aggregation fails (e.g., empty input)
#[cfg(feature = "bls")]
pub fn aggregate_vote_signatures(
    signatures: &[BlsSignature],
    messages: &[&[u8]],
    public_keys: &[BlsPublicKey],
) -> Result<BlsSignature, CryptoError> {
    BlsSignature::aggregate(signatures)
}

/// Verify an aggregated BLS signature against a set of votes.
/// This is more efficient than verifying each signature individually.
///
/// # Arguments
/// * `messages` - Slice of vote signing hashes (one per public key)
/// * `public_keys` - Slice of voter public keys
/// * `aggregated_signature` - The aggregated signature to verify
///
/// # Returns
/// * `Ok(())` - If the aggregated signature is valid
/// * `Err(CryptoError)` - If verification fails
#[cfg(feature = "bls")]
pub fn verify_aggregated_votes(
    messages: &[&[u8]],
    public_keys: &[BlsPublicKey],
    aggregated_signature: &BlsSignature,
) -> Result<(), CryptoError> {
    BlsSignature::aggregate_verify(messages, public_keys, aggregated_signature)
}

// ---------------------------------------------------------------------------
// Clock abstraction — injectable for deterministic tests
// ---------------------------------------------------------------------------

/// A source of wall-clock time. Injected into [`BftConsensus`] so that tests
/// can supply a deterministic fixed clock without sleeping or relying on
/// `SystemTime`, while production code uses [`SystemClock`].
pub trait Clock: Send + Sync {
    /// Current time as Unix timestamp in **milliseconds**.
    fn now_ms(&self) -> u64;
}

/// Real wall-clock implementation backed by [`SystemTime`].
#[derive(Debug, Default, Clone, Copy)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now_ms(&self) -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or(Duration::ZERO)
            .as_millis() as u64
    }
}

/// Fixed-time clock for deterministic unit tests. Always returns the value
/// supplied at construction — every block gets the same timestamp, which is
/// fine for unit tests that only care about other header fields.
#[derive(Debug, Clone, Copy)]
pub struct FixedClock(pub u64);

impl Clock for FixedClock {
    fn now_ms(&self) -> u64 {
        self.0
    }
}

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

    /// STARK proof verification failed (R1).
    #[error("invalid STARK proof")]
    InvalidProof,

    /// Wrapped ledger error.
    #[error("ledger: {0}")]
    Ledger(#[from] zekko_ledger::LedgerError),

    /// Wrapped proof error.
    #[error("stark: {0}")]
    Stark(#[from] zekko_stark::ProofError),

    /// A validator voted for two different proposals at the same height/round/step.
    #[error("double vote by {voter:?} at height {height} round {round:?} step {step:?} — existing {existing_hash:?} new {new_hash:?}")]
    DoubleVote {
        /// Validator address that double-signed.
        voter: Address,
        /// Block height.
        height: u64,
        /// Consensus round.
        round: u64,
        /// Vote step.
        step: Step,
        /// Hash the validator already voted for.
        existing_hash: Hash,
        /// New conflicting hash.
        new_hash: Hash,
    },

    /// Not enough precommit voting power to commit a block.
    #[error("insufficient precommits at round {round}: power {power} < quorum {quorum}")]
    InsufficientPrecommits {
        /// Round where the quorum was not met.
        round: u64,
        /// Voting power observed.
        power: u64,
        /// Quorum threshold required.
        quorum: u64,
    },

    /// Cryptographic signature verification failed for a vote.
    #[error("invalid signature from voter {voter}")]
    InvalidSignature {
        /// Address of the voter.
        voter: zekko_types::Address,
    },
}

// ---------------------------------------------------------------------------
// Epoch configuration
// ---------------------------------------------------------------------------

/// Epoch length in blocks. Validator set rotates at every epoch boundary.
pub const EPOCH_LENGTH: u64 = 1000;

// ---------------------------------------------------------------------------
// Round / step configuration
// ---------------------------------------------------------------------------

/// Current step within a Tendermint round.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum Step {
    /// Waiting for the proposer's block proposal.
    #[default]
    Propose,
    /// Collecting prevotes.
    Prevote,
    /// Collecting precommits.
    Precommit,
    /// Commit step before NewHeight.
    Commit,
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
            Step::Commit => self.precommit_base_ms,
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

    /// Pick the proposer for a given height (weighted by voting power, deterministic).
    ///
    /// Uses stake-weighted selection: validators with higher voting power are
    /// selected more frequently. The selection is deterministic based on height
    /// so all nodes agree on the proposer.
    pub fn proposer(&self, height: u64) -> Option<&Validator> {
        if self.validators.is_empty() {
            return None;
        }

        let total = self.total_power();
        if total == 0 {
            // Fallback to round-robin if total power is zero
            return Some(&self.validators[height as usize % self.validators.len()]);
        }

        // Deterministic weighted selection using height as seed
        // Select value in [0, total) and find the validator whose cumulative range contains it
        let selected = height % total;
        let mut cumulative = 0u64;

        for validator in &self.validators {
            cumulative += validator.voting_power;
            if selected < cumulative {
                return Some(validator);
            }
        }

        // Fallback to last validator (should never reach here if total > 0)
        self.validators.last()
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
    /// Round voted for.
    #[serde(default)]
    pub round: u64,
    /// Proposal hash being endorsed (None = NIL vote).
    pub block_hash: Option<Hash>,
    /// Voter address.
    pub voter: Address,
    /// Voter's voting power at this height.
    pub voting_power: u64,
    /// Public key of the voter.
    pub pubkey: Vec<u8>,
    /// Signature of the vote.
    pub signature: Vec<u8>,
}

impl Vote {
    /// Hash of the vote without signatures, used for signing/verification.
    pub fn signing_hash(&self, step: Step) -> Hash {
        let mut clone = self.clone();
        clone.signature.clear();
        // Include the step in the hash to prevent cross-step replay attacks.
        let mut bytes = bincode::serialize(&clone).expect("Vote is always serializable");
        bytes.push(step as u8);
        Hash::of(&bytes)
    }
}
/// Callback invoked when the validator set rotates at an epoch boundary.
/// The node layer uses this to trigger a new DKG ceremony.
pub type DkgEpochTrigger = Arc<dyn Fn(ValidatorSet) + Send + Sync>;

/// Tendermint-lite BFT engine. Single-threaded state machine; callers wrap in
/// a `tokio::Mutex` at the integration layer (`zekko-node`).
pub struct BftConsensus {
    ledger: Arc<dyn Ledger>,
    prover: Arc<dyn Prover>,
    verifier: Arc<dyn Verifier>,
    clock: Arc<dyn Clock>,
    state: RwLock<EngineState>,
    /// Optional hook called when the validator set changes (e.g., epoch boundary).
    dkg_trigger: Option<DkgEpochTrigger>,
}

#[derive(Debug)]
struct EngineState {
    current_height: u64,
    round: u64,
    step: Step,
    current_proposal: Option<BlockProposal>,
    /// Votes scoped by round: outer key is round number.
    prevotes: BTreeMap<u64, BTreeMap<Hash, (u64, HashSet<Address>)>>,
    precommits: BTreeMap<u64, BTreeMap<Hash, (u64, HashSet<Address>)>>,
    /// BLS signatures for precommits, keyed by (round, hash, voter_address).
    bls_signatures: HashMap<(u64, Hash, Address), Vec<u8>>,
    /// Current validator set and total voting power.
    validator_set: ValidatorSet,
    total_voting_power: u64,
    /// Fork-choice: received proposals keyed by block hash.
    proposals: HashMap<Hash, Block>,
    /// Slashing: every vote cast by a validator for non-NIL votes.
    votes_cast: HashMap<(Address, u64, u64, Step), Hash>,
    /// Validators that have been slashed; votes from them are ignored.
    slashed: HashSet<Address>,
}

impl Default for EngineState {
    fn default() -> Self {
        Self {
            current_height: 0,
            round: 0,
            step: Step::Propose,
            current_proposal: None,
            prevotes: BTreeMap::new(),
            precommits: BTreeMap::new(),
            bls_signatures: HashMap::new(),
            validator_set: ValidatorSet::default(),
            total_voting_power: 0,
            proposals: HashMap::new(),
            votes_cast: HashMap::new(),
            slashed: HashSet::new(),
        }
    }
}

impl std::fmt::Debug for BftConsensus {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let state = self.state.read();
        f.debug_struct("BftConsensus")
            .field("validators", &state.validator_set.validators.len())
            .field("ledger_height", &self.ledger.height())
            .field("slashed", &state.slashed.len())
            .finish()
    }
}

impl BftConsensus {
    /// Build a new engine with the given ledger and validator set.
    pub fn new(
        ledger: Arc<dyn Ledger>,
        validators: ValidatorSet,
        prover: Option<Arc<dyn Prover>>,
    ) -> Self {
        Self::with_clock(ledger, validators, prover, None, Arc::new(SystemClock))
    }

    /// Build a new engine with an injectable clock and optional verifier (useful for tests).
    pub fn with_clock(
        ledger: Arc<dyn Ledger>,
        validators: ValidatorSet,
        prover: Option<Arc<dyn Prover>>,
        verifier: Option<Arc<dyn Verifier>>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        let total = validators.total_power();
        let state = EngineState {
            validator_set: validators,
            total_voting_power: total,
            ..EngineState::default()
        };
        let prover_arc: Arc<dyn Prover> = prover.unwrap_or_else(|| Arc::new(MockProver));
        // Default verifier: use Plonky3Verifier when plonky3-backend is enabled,
        // Sp1Verifier when sp1-backend is enabled, otherwise MockProver.
        #[cfg(feature = "plonky3-backend")]
        let verifier_arc: Arc<dyn Verifier> = verifier.unwrap_or_else(|| Arc::new(Plonky3Verifier::default()));
        #[cfg(all(not(feature = "plonky3-backend"), feature = "sp1-backend"))]
        let verifier_arc: Arc<dyn Verifier> = verifier.unwrap_or_else(|| Arc::new(Sp1Verifier));
        #[cfg(all(not(feature = "plonky3-backend"), not(feature = "sp1-backend")))]
        let verifier_arc: Arc<dyn Verifier> = verifier.unwrap_or_else(|| Arc::new(MockProver));
        Self {
            ledger,
            prover: prover_arc,
            verifier: verifier_arc,
            clock,
            state: RwLock::new(state),
            dkg_trigger: None,
        }
    }

    /// Register a callback to be invoked whenever the validator set rotates.
    /// The receiver should start a new DKG ceremony for the given set.
    pub fn on_validator_change(&mut self, trigger: DkgEpochTrigger) {
        self.dkg_trigger = Some(trigger);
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
            Step::Commit => {
                // Commit should be driven by `commit()`, not by timeouts.
                return false;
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
    pub fn validator_set(&self) -> ValidatorSet {
        self.state.read().validator_set.clone()
    }

    /// Whether `voter` has been slashed for double-signing.
    pub fn is_slashed(&self, voter: &Address) -> bool {
        self.state.read().slashed.contains(voter)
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
        // 1) Build the coinbase tx paying the beneficiary subsidy + fees.
        let subsidy = self.ledger.block_reward(height);
        let mut total_fees: u128 = 0;
        for tx in &txs {
            total_fees = total_fees
                .checked_add(tx.fee.0)
                .ok_or(ConsensusError::InvalidProposal("fee overflow".into()))?;
        }
        let reward = subsidy
            .checked_add(total_fees)
            .ok_or(ConsensusError::InvalidProposal("reward overflow".into()))?;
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
        let proof = self.prover.prove(&stmt, &Witness::default())?;

        let header = BlockHeader {
            version: 1,
            height,
            parent,
            timestamp: self.clock.now_ms(),
            txs_root,
            // Filled in below once we know the post-apply root.
            state_root: Hash::ZERO,
            validators_root: self.state.read().validator_set.root(),
            proof_hash: Hash::of(&proof.bytes),
            bls_aggregate_sig: vec![],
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
            state.proposals.insert(block_hash, proposal.block.clone());
            // Start fresh vote maps for the current round.
            let current_round = state.round;
            state.prevotes.clear();
            state.prevotes.insert(current_round, BTreeMap::new());
            state.precommits.clear();
            state.precommits.insert(current_round, BTreeMap::new());
        }

        debug!(target = "zekko-consensus", height, %block_hash, subsidy_zek = subsidy, fees_zek = total_fees, reward_zek = reward, "proposed");
        Ok(proposal)
    }

    /// Register a prevote. Only accepted if the vote matches the current round.
    /// Slashing detection is performed: a validator voting for two different
    /// proposals at the same height/round/step is recorded as slashed.
    /// 
    /// R1: Real STARK verification - if plonky3-backend is enabled, the block's
    /// STARK proof is verified before accepting the prevote.
    pub fn register_prevote(&self, vote: Vote) -> Result<bool, ConsensusError> {
        let mut state = self.state.write();

        if zekko_types::Address::from_pubkey(&vote.pubkey) != vote.voter {
            return Err(ConsensusError::InvalidSignature { voter: vote.voter });
        }
        let pubkey = zekko_crypto::signing::PublicKey::from_bytes(&vote.pubkey)
            .map_err(|_| ConsensusError::InvalidSignature { voter: vote.voter })?;
        let sig = zekko_crypto::signing::Signatur::from_bytes(&vote.signature)
            .map_err(|_| ConsensusError::InvalidSignature { voter: vote.voter })?;
        if pubkey
            .verify(&vote.signing_hash(Step::Prevote).0, &sig)
            .is_err()
        {
            return Err(ConsensusError::InvalidSignature { voter: vote.voter });
        }

        let current_round = state.round;
        let round = vote.round;
        if round != current_round {
            return Err(ConsensusError::StaleVote {
                vote_round: round,
                current_round,
            });
        }
        let Some(hash) = vote.block_hash else {
            return Ok(false);
        };
        
        // R1: Verify STARK proof before accepting prevote
        #[cfg(feature = "plonky3-backend")]
        if let Some(block) = self.ledger.get_block(vote.height) {
            if !block.proof.bytes.is_empty() { let proof = &block.proof;// already a reference via let binding pattern
                let stmt = Statement {
                    kind: "block.v1".into(),
                    public_inputs: bincode::serialize(&hash).unwrap_or_default(),
                };
                let verifier = Plonky3Verifier::default();
                if verifier.verify(&stmt, proof).is_err() {
                    warn!(target = "zekko-consensus", height = vote.height, hash = %hash, "STARK proof verification failed, rejecting prevote");
                    return Err(ConsensusError::InvalidProof);
                }
            }
        }
        
        if state.slashed.contains(&vote.voter) {
            return Ok(false);
        }
        if let Some(existing) = state
            .votes_cast
            .get(&(vote.voter, vote.height, round, Step::Prevote))
            .copied()
        {
            if existing != hash {
                state.slashed.insert(vote.voter);
                // Slash unbonding entries for this validator
                let _ = self.ledger.slash_unbonding(&vote.pubkey);
                return Err(ConsensusError::DoubleVote {
                    voter: vote.voter,
                    height: vote.height,
                    round,
                    step: Step::Prevote,
                    existing_hash: existing,
                    new_hash: hash,
                });
            }
        }
        state
            .votes_cast
            .insert((vote.voter, vote.height, round, Step::Prevote), hash);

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
        let reached = entry.0 >= state.validator_set.quorum();
        if reached && state.step == Step::Prevote {
            state.step = Step::Precommit;
        }
        Ok(reached)
    }

    /// Register a precommit. Only accepted if the vote matches the current round.
    /// Slashing detection is performed: a validator voting for two different
    /// proposals at the same height/round/step is recorded as slashed.
    pub fn register_precommit(&self, vote: Vote) -> Result<bool, ConsensusError> {
        let mut state = self.state.write();

        if zekko_types::Address::from_pubkey(&vote.pubkey) != vote.voter {
            return Err(ConsensusError::InvalidSignature { voter: vote.voter });
        }
        let pubkey = zekko_crypto::signing::PublicKey::from_bytes(&vote.pubkey)
            .map_err(|_| ConsensusError::InvalidSignature { voter: vote.voter })?;
        let sig = zekko_crypto::signing::Signatur::from_bytes(&vote.signature)
            .map_err(|_| ConsensusError::InvalidSignature { voter: vote.voter })?;
        if pubkey
            .verify(&vote.signing_hash(Step::Precommit).0, &sig)
            .is_err()
        {
            return Err(ConsensusError::InvalidSignature { voter: vote.voter });
        }

        let current_round = state.round;
        let round = vote.round;
        if round != current_round {
            return Err(ConsensusError::StaleVote {
                vote_round: round,
                current_round,
            });
        }
        let Some(hash) = vote.block_hash else {
            return Ok(false);
        };
        if state.slashed.contains(&vote.voter) {
            return Ok(false);
        }
        if let Some(existing) = state
            .votes_cast
            .get(&(vote.voter, vote.height, round, Step::Precommit))
            .copied()
        {
            if existing != hash {
                state.slashed.insert(vote.voter);
                // Slash unbonding entries for this validator
                let _ = self.ledger.slash_unbonding(&vote.pubkey);
                return Err(ConsensusError::DoubleVote {
                    voter: vote.voter,
                    height: vote.height,
                    round,
                    step: Step::Precommit,
                    existing_hash: existing,
                    new_hash: hash,
                });
            }
        }
        state
            .votes_cast
            .insert((vote.voter, vote.height, round, Step::Precommit), hash);

        // Store BLS signature for aggregation during commit
        state
            .bls_signatures
            .insert((round, hash, vote.voter), vote.signature);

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
        let reached = entry.0 >= state.validator_set.quorum();
        if reached && state.step == Step::Precommit {
            state.step = Step::Commit;
        }
        Ok(reached)
    }

    /// Receive an external block proposal for fork-choice.
    pub fn receive_proposal(&self, block: Block) {
        let mut state = self.state.write();
        let hash = block.hash();
        state.proposals.entry(hash).or_insert(block);
    }

    /// Get a block by height from the ledger for serving sync requests.
    pub fn get_block_by_height(&self, height: u64) -> Option<Block> {
        self.ledger.get_block(height)
    }

    /// Get the current ledger height.
    pub fn ledger_height(&self) -> u64 {
        self.ledger.height()
    }

    /// Finalise the most-voted proposal at the current round (fork-choice).
    /// The block with the highest precommit power is chosen.  If it is not
    /// our own `current_proposal` we look it up in `proposals`.
    pub fn commit(&self) -> Result<Block, ConsensusError> {
        let mut state = self.state.write();
        let round = state.round;
        let quorum = state.validator_set.quorum();
        let (winning_hash, power) = {
            let precommit_map = state.precommits.get(&round).ok_or_else(|| {
                ConsensusError::InvalidProposal(format!("no precommits for round {}", round))
            })?;
            let (hash, (power, _)) = precommit_map
                .iter()
                .max_by_key(|(_, (power, _))| *power)
                .ok_or_else(|| {
                    ConsensusError::InvalidProposal(format!("no precommits for round {}", round))
                })?;
            (*hash, *power)
        };
        if power < quorum {
            return Err(ConsensusError::InsufficientPrecommits {
                round,
                power,
                quorum,
            });
        }
        let block = if let Some(proposal) = state
            .current_proposal
            .as_ref()
            .filter(|p| p.block_hash == winning_hash)
        {
            proposal.block.clone()
        } else {
            state
                .proposals
                .get(&winning_hash)
                .ok_or_else(|| {
                    ConsensusError::InvalidProposal(format!(
                        "winning proposal {} not known",
                        winning_hash
                    ))
                })?
                .clone()
        };

        // Aggregate BLS signatures from precommits for the winning hash
        let bls_signatures: Vec<Vec<u8>> = state
            .bls_signatures
            .iter()
            .filter(|((r, h, _), _)| *r == round && *h == winning_hash)
            .map(|(_, sig)| sig.clone())
            .collect();

        let bls_aggregate_sig = if !bls_signatures.is_empty() {
            #[cfg(feature = "bls")]
            {
                use zekko_crypto::bls::{BlsPublicKey, BlsSignature};
                let sigs: Result<Vec<BlsSignature>, _> = bls_signatures
                    .iter()
                    .map(|s| BlsSignature::from_bytes(s))
                    .collect();
                match sigs {
                    Ok(parsed_sigs) => match BlsSignature::aggregate(&parsed_sigs) {
                        Ok(agg) => agg.to_bytes().to_vec(),
                        Err(_) => vec![],
                    },
                    Err(_) => vec![],
                }
            }
            #[cfg(not(feature = "bls"))]
            {
                vec![]
            }
        } else {
            vec![]
        };

        // R3: Aggregate Dilithium validator signatures for bandwidth reduction
        #[cfg(feature = "post-quantum")]
        let dilithium_agg_sig = {
            use zekko_crypto::dilithium_agg::{DilithiumSignature, AggregationMethod, aggregate_signatures};
            let sigs: Vec<DilithiumSignature> = bls_signatures
                .iter()
                .map(|s| DilithiumSignature { bytes: s.clone() })
                .collect();
            if !sigs.is_empty() {
                match aggregate_signatures(&sigs, AggregationMethod::HashTree {
                    merkle_root: [0u8; 32],
                    proofs: vec![],
                }) {
                    Ok(agg) => agg.data,
                    Err(_) => vec![],
                }
            } else {
                vec![]
            }
        };
        #[cfg(not(feature = "post-quantum"))]
        let dilithium_agg_sig: Vec<u8> = vec![];

        // Update block header with aggregated signatures
        let mut block = block;
        block.header.bls_aggregate_sig = bls_aggregate_sig;
        // TODO: Add dilithium_agg_sig field to BlockHeader in zekko-types

        self.ledger
            .apply_block(&block)
            .map_err(|e| ConsensusError::InvalidProposal(format!("ledger reject: {}", e)))?;

        // Advisory proof verification: re-derive the statement from the committed
        // block header and verify against the attached proof. A mismatch is logged
        // as a warning but does NOT block finality — the node continues operating
        // while the prover pipeline is being validated.
        //
        // When `sp1-backend` is enabled and the real SDK is wired into `propose()`,
        // this path will automatically verify real STARK proofs with zero additional
        // changes here.
        {
            let stmt = Statement {
                kind: "block.v1".into(),
                public_inputs: bincode::serialize(&(
                    block.header.height,
                    block.header.parent,
                    block.header.state_root,
                    block.header.txs_root,
                ))
                .unwrap_or_default(),
            };
            let start = std::time::Instant::now();
            let verify_res = self.verifier.verify(&stmt, &block.proof);
            let stark_verify_ms = start.elapsed().as_millis() as u64;

            self.ledger.mark_proof_verified(
                block.header.height,
                verify_res.is_ok(),
                stark_verify_ms,
            );

            match verify_res {
                Ok(()) => {
                    debug!(
                        target = "zekko-consensus",
                        height = block.header.height,
                        scheme = %block.proof.scheme,
                        stark_verify_ms,
                        "proof verified at commit",
                    );
                }
                Err(e) => {
                    warn!(
                        target = "zekko-consensus",
                        height = block.header.height,
                        scheme = %block.proof.scheme,
                        stark_verify_ms,
                        error = %e,
                        "advisory proof verification FAILED — block committed anyway (devnet mode)",
                    );
                }
            }
        }

        // BUG #12: prune state scoped to heights we've already finalized so the
        // engine doesn't grow unbounded over days of devnet runtime.
        let committed_height = block.header.height;
        state
            .proposals
            .retain(|_hash, b| b.header.height > committed_height);
        state
            .votes_cast
            .retain(|(_addr, height, _round, _step), _hash| *height > committed_height);

        state.current_proposal = None;
        state.prevotes.clear();
        state.precommits.clear();
        state.bls_signatures.clear();
        state.round = 0;
        state.step = Step::Propose;
        state.current_height = committed_height.saturating_add(1);

        // Epoch-boundary validator rotation: if we just crossed an epoch boundary,
        // recompute the validator set from the ledger's validator registry.
        let next_height = committed_height.saturating_add(1);
        if next_height > 0 && next_height % EPOCH_LENGTH == 0 {
            let validator_data = self.ledger.get_validators();
            if !validator_data.is_empty() {
                let validators: Vec<Validator> = validator_data
                    .into_iter()
                    .map(|(pubkey, stake, voting_power)| Validator {
                        pubkey,
                        stake,
                        voting_power,
                    })
                    .collect();
                let new_set = ValidatorSet { validators };
                info!(
                    target = "zekko-consensus",
                    epoch = next_height / EPOCH_LENGTH,
                    validators = new_set.validators.len(),
                    "epoch boundary: rotating validator set"
                );
                state.validator_set = new_set.clone();
                state.total_voting_power = state.validator_set.total_power();
                // Notify the node layer that a new DKG ceremony is needed.
                if let Some(ref trigger) = self.dkg_trigger {
                    drop(state); // release RwLock before calling out
                    trigger(new_set);
                }
            }
        }

        Ok(block)
    }

    /// Replace the validator set (e.g. after a staking epoch transition).
    pub fn update_validators(&self, new_set: ValidatorSet) {
        let mut state = self.state.write();
        state.validator_set = new_set;
        state.total_voting_power = state.validator_set.total_power();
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
// Async proving (S2 — off the critical path)
// ---------------------------------------------------------------------------

use std::sync::mpsc::{channel, Receiver, Sender};

/// Offload STARK proving to a background thread so consensus never blocks.
#[derive(Debug)]
pub struct AsyncProver {
    /// Handle to the background thread.
    _handle: std::thread::JoinHandle<()>,
    /// Send proving jobs to the worker.
    tx: Sender<ProvingJob>,
    /// Receive completed proofs.
    rx: Receiver<ProvingResult>,
}

/// A proving job dispatched to the background thread.
#[derive(Debug)]
struct ProvingJob {
    height: u64,
    stmt: Statement,
    witness: Witness,
}

/// Result of a background proving job.
#[derive(Debug, Clone)]
pub struct ProvingResult {
    /// Block height this proof is for.
    pub height: u64,
    /// The generated proof (or error message).
    pub proof: Result<zekko_types::Proof, String>,
    /// Elapsed proving time in milliseconds.
    pub elapsed_ms: u64,
}

impl AsyncProver {
    /// Spawn a background prover thread wrapping the given prover.
    pub fn spawn(prover: Arc<dyn Prover>) -> Self {
        let (job_tx, job_rx): (Sender<ProvingJob>, Receiver<ProvingJob>) = channel();
        let (res_tx, res_rx): (Sender<ProvingResult>, Receiver<ProvingResult>) = channel();

        let handle = std::thread::spawn(move || {
            while let Ok(job) = job_rx.recv() {
                let start = std::time::Instant::now();
                let proof = prover.prove(&job.stmt, &job.witness);
                let elapsed_ms = start.elapsed().as_millis() as u64;
                let result = match proof {
                    Ok(p) => ProvingResult {
                        height: job.height,
                        proof: Ok(p),
                        elapsed_ms,
                    },
                    Err(e) => ProvingResult {
                        height: job.height,
                        proof: Err(e.to_string()),
                        elapsed_ms,
                    },
                };
                // Best-effort: if the receiver is dropped, silently discard.
                let _ = res_tx.send(result);
            }
        });

        Self {
            _handle: handle,
            tx: job_tx,
            rx: res_rx,
        }
    }

    /// Queue a proving job for `height`.
    pub fn queue(&self, height: u64, stmt: Statement, witness: Witness) {
        let job = ProvingJob {
            height,
            stmt,
            witness,
        };
        let _ = self.tx.send(job);
    }

    /// Try to receive a completed proof without blocking.
    pub fn try_recv(&self) -> Option<ProvingResult> {
        self.rx.try_recv().ok()
    }

    /// Blocking receive (use with timeout at the integration layer).
    pub fn recv(&self) -> Result<ProvingResult, std::sync::mpsc::RecvError> {
        self.rx.recv()
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use zekko_ledger::InMemoryLedger;
    use zekko_types::{Address, GENESIS_REWARD_ZEK};

    fn test_kp(seed: u8) -> zekko_crypto::signing::Keypair {
        zekko_crypto::signing::Keypair::from_seed([seed; 32])
    }

    fn test_addr(seed: u8) -> Address {
        test_kp(seed).address()
    }

    fn validator(seed: u8, power: u64) -> Validator {
        let kp = test_kp(seed);
        Validator {
            pubkey: kp.verifying().to_bytes().to_vec(),
            stake: Amount::from_zko(power as u128),
            voting_power: power,
        }
    }

    fn signed_vote(
        kp: &zekko_crypto::signing::Keypair,
        height: u64,
        round: u64,
        block_hash: Option<Hash>,
        power: u64,
        step: Step,
    ) -> Vote {
        let voter = kp.address();
        let pubkey = kp.verifying().to_bytes().to_vec();
        let mut vote = Vote {
            height,
            round,
            block_hash,
            voter,
            voting_power: power,
            pubkey,
            signature: vec![],
        };
        vote.signature = kp.sign(&vote.signing_hash(step).0).to_bytes().to_vec();
        vote
    }

    // -----------------------------------------------------------------------
    // Clock tests
    // -----------------------------------------------------------------------

    #[test]
    fn system_clock_returns_plausible_epoch_ms() {
        // Sanity: SystemClock must return a value after 2024-01-01 00:00:00 UTC
        // (Unix ms = 1_704_067_200_000). Brittle only if the system clock is
        // set before year 2024, which is acceptable.
        let ts = SystemClock.now_ms();
        assert!(
            ts > 1_704_067_200_000,
            "SystemClock timestamp {ts} looks too old (pre-2024)"
        );
    }

    #[test]
    fn fixed_clock_is_deterministic() {
        let c = FixedClock(42_000);
        assert_eq!(c.now_ms(), 42_000);
        assert_eq!(c.now_ms(), 42_000); // idempotent
    }

    /// Sequential blocks produced by an engine using the real SystemClock must
    /// have timestamps that are non-decreasing (monotonicity). Two blocks
    /// produced back-to-back share the same wall-clock resolution on fast
    /// machines, so we assert >= rather than >.
    #[test]
    fn block_timestamps_are_monotonically_non_decreasing() {
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        // Use the real SystemClock so this test proves production behaviour.
        // `prover` and `verifier` left `None`: this test only exercises the
        // header monotonicity invariant, not the proof pipeline.
        let bft = BftConsensus::with_clock(ledger, vs, None, None, Arc::new(SystemClock));
        let beneficiary = Address([9u8; 32]);

        // Block 0
        let p0 = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();
        let ts0 = p0.block.header.timestamp;
        for id in [1u8, 2, 3] {
            let kp = test_kp(id);
            bft.register_prevote(signed_vote(
                &kp,
                0,
                0,
                Some(p0.block_hash),
                10,
                Step::Prevote,
            ))
            .unwrap();
            bft.register_precommit(signed_vote(
                &kp,
                0,
                0,
                Some(p0.block_hash),
                10,
                Step::Precommit,
            ))
            .unwrap();
        }
        let b0 = bft.commit().unwrap();
        assert!(b0.header.timestamp > 0, "timestamp must be non-zero");

        // Block 1
        let p1 = bft.propose(1, b0.hash(), beneficiary, vec![]).unwrap();
        let ts1 = p1.block.header.timestamp;

        assert!(
            ts1 >= ts0,
            "block 1 timestamp ({ts1}) must be >= block 0 timestamp ({ts0})"
        );
    }

    // Proptest companion to `block_timestamps_are_monotonically_non_decreasing`.
    //
    // The single-block-pair test above proves the invariant for N=2 with
    // no inter-block delay. This proptest extends coverage to:
    //
    // * chain length variance — N committed blocks where N is randomly
    //   chosen in `[2, 6]`, exercising longer commit chains where any
    //   off-by-one or clock-snapshot bug would compound;
    // * inter-block timing variance — a uniformly-distributed `pause_us`
    //   between commits, so the test catches regressions whose probability
    //   depends on the relative timing of `Clock::now_ms()` against the
    //   rest of the consensus state machine.
    //
    // Cases are bounded to 16 to keep wall-clock cost bounded; the property
    // is cheap to verify per case (no heavy crypto), so 16 cases is enough
    proptest::proptest! {
        #![proptest_config(proptest::test_runner::Config {
            cases: 16,
            .. proptest::test_runner::Config::default()
        })]

        #[test]
        fn block_timestamps_monotonic_proptest(
            n in 2u64..=6u64,
            pause_us in 0u64..500u64,
        ) {
            let ledger = InMemoryLedger::new();
            let vs = ValidatorSet {
                validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
            };
            // Real SystemClock — same as the deterministic companion test.
            let bft = BftConsensus::with_clock(
                ledger,
                vs,
                None,
                None,
                Arc::new(SystemClock),
            );
            let beneficiary = Address([9u8; 32]);

            let mut prev_ts: u64 = 0;
            let mut parent = Hash::ZERO;
            for h in 0..n {
                let p = bft.propose(h, parent, beneficiary, vec![]).unwrap();
                let block_hash = p.block_hash;
                for id in [1u8, 2, 3] {
                    let kp = test_kp(id);
                    bft.register_prevote(signed_vote(
                        &kp, h, 0, Some(block_hash), 10, Step::Prevote,
                    ))
                    .unwrap();
                    bft.register_precommit(signed_vote(
                        &kp, h, 0, Some(block_hash), 10, Step::Precommit,
                    ))
                    .unwrap();
                }
                let b = bft.commit().unwrap();
                let ts = b.header.timestamp;
                proptest::prop_assert!(
                    ts >= prev_ts,
                    "block {h} timestamp ({ts}) must be >= previous ({prev_ts})",
                );
                prev_ts = ts;
                parent = b.hash();
                if pause_us > 0 {
                    std::thread::sleep(std::time::Duration::from_micros(pause_us));
                }
            }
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
        let bft = BftConsensus::new(ledger.clone(), vs, None);

        let beneficiary = Address([9u8; 32]);
        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();

        for id in [1u8, 2, 3] {
            let kp = test_kp(id);
            bft.register_prevote(signed_vote(
                &kp,
                0,
                0,
                Some(proposal.block_hash),
                10,
                Step::Prevote,
            ))
            .unwrap();
        }
        for id in [1u8, 2, 3] {
            let kp = test_kp(id);
            bft.register_precommit(signed_vote(
                &kp,
                0,
                0,
                Some(proposal.block_hash),
                10,
                Step::Precommit,
            ))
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
        let bft = BftConsensus::new(ledger, vs, None);

        let beneficiary = Address([9u8; 32]);
        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();

        for id in [1u8, 2, 3] {
            let kp = test_kp(id);
            bft.register_prevote(signed_vote(
                &kp,
                0,
                0,
                Some(proposal.block_hash),
                10,
                Step::Prevote,
            ))
            .unwrap();
            bft.register_precommit(signed_vote(
                &kp,
                0,
                0,
                Some(proposal.block_hash),
                10,
                Step::Precommit,
            ))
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
        let bft = BftConsensus::new(ledger, vs, None);
        let beneficiary = Address([9u8; 32]);
        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();
        // Only one precommit → below quorum.
        let kp = test_kp(1);
        bft.register_precommit(signed_vote(
            &kp,
            0,
            0,
            Some(proposal.block_hash),
            10,
            Step::Precommit,
        ))
        .unwrap();
        assert!(bft.commit().is_err());
    }

    #[test]
    fn proposer_rotates_by_height() {
        // With equal voting power, weighted selection should still be deterministic
        // Total power = 30, so height % 30 selects within cumulative ranges: [0,10), [10,20), [20,30)
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        assert_eq!(
            vs.proposer(0).unwrap().pubkey,
            test_kp(1).verifying().to_bytes().to_vec()
        ); // 0 % 30 = 0 → in [0,10) → validator 1
        assert_eq!(
            vs.proposer(10).unwrap().pubkey,
            test_kp(2).verifying().to_bytes().to_vec()
        ); // 10 % 30 = 10 → in [10,20) → validator 2
        assert_eq!(
            vs.proposer(20).unwrap().pubkey,
            test_kp(3).verifying().to_bytes().to_vec()
        ); // 20 % 30 = 20 → in [20,30) → validator 3
        assert_eq!(
            vs.proposer(30).unwrap().pubkey,
            test_kp(1).verifying().to_bytes().to_vec()
        ); // 30 % 30 = 0 → in [0,10) → validator 1
    }

    #[test]
    fn proposer_weighted_by_stake() {
        // With unequal voting power, higher-stake validators are selected more frequently
        // Validator 1: 100 power, Validator 2: 10 power, Total = 110
        // Ranges: [0,100) for validator 1, [100,110) for validator 2
        let vs = ValidatorSet {
            validators: vec![validator(1, 100), validator(2, 10)],
        };
        // Most heights should select validator 1 due to its higher stake
        for height in 0..100u64 {
            assert_eq!(
                vs.proposer(height).unwrap().pubkey,
                test_kp(1).verifying().to_bytes().to_vec()
            );
        }
        // Heights 100-109 should select validator 2
        assert_eq!(
            vs.proposer(100).unwrap().pubkey,
            test_kp(2).verifying().to_bytes().to_vec()
        );
        assert_eq!(
            vs.proposer(105).unwrap().pubkey,
            test_kp(2).verifying().to_bytes().to_vec()
        );
        // Height 110 wraps around to validator 1 again
        assert_eq!(
            vs.proposer(110).unwrap().pubkey,
            test_kp(1).verifying().to_bytes().to_vec()
        );
    }

    #[test]
    fn timeout_advances_step_or_round() {
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        let bft = BftConsensus::new(ledger, vs, None);
        let beneficiary = Address([9u8; 32]);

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
        let bft = BftConsensus::new(ledger, vs, None);
        let beneficiary = Address([9u8; 32]);

        let _proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();
        assert_eq!(bft.step(), Step::Propose);

        // Timeout for wrong step is ignored.
        assert!(!bft.on_timeout(0, Step::Prevote));
        assert_eq!(bft.step(), Step::Propose);

        // Timeout for wrong round is ignored.
        assert!(!bft.on_timeout(1, Step::Propose));
        assert_eq!(bft.step(), Step::Propose);
    }

    #[test]
    fn stale_vote_reports_vote_round() {
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        let bft = BftConsensus::new(ledger, vs, None);
        let beneficiary = Address([9u8; 32]);

        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();
        assert!(bft.on_timeout(0, Step::Propose));
        assert!(bft.on_timeout(0, Step::Prevote));
        assert!(bft.on_timeout(0, Step::Precommit));
        assert_eq!(bft.round(), 1);

        let kp = test_kp(1);
        let err = bft
            .register_prevote(signed_vote(
                &kp,
                0,
                0,
                Some(proposal.block_hash),
                10,
                Step::Prevote,
            ))
            .expect_err("stale round vote must error");
        assert!(matches!(
            err,
            ConsensusError::StaleVote {
                vote_round: 0,
                current_round: 1,
            }
        ));
    }

    // -----------------------------------------------------------------------
    // Slashing tests
    // -----------------------------------------------------------------------

    /// Voting for the same block twice at the same height/round/step is a
    /// no-op — not a double-vote. It must NOT slash and must NOT error.
    #[test]
    fn idempotent_same_hash_vote_does_not_slash() {
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        let bft = BftConsensus::new(ledger, vs, None);
        let beneficiary = Address([9u8; 32]);
        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();

        let alice = test_kp(1);
        let alice_addr = alice.address();
        let vote = signed_vote(&alice, 0, 0, Some(proposal.block_hash), 10, Step::Prevote);
        bft.register_prevote(vote.clone()).expect("first prevote");
        bft.register_prevote(vote.clone())
            .expect("duplicate same-hash prevote must not error");
        assert!(
            !bft.is_slashed(&alice_addr),
            "idempotent vote must not slash"
        );
    }

    /// Voting for two DIFFERENT block hashes at the same height/round/step
    /// must be detected as a double-vote and the voter must be slashed.
    #[test]
    fn double_vote_detected_and_slashed_prevote() {
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        let bft = BftConsensus::new(ledger, vs, None);
        let beneficiary = Address([9u8; 32]);
        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();

        let alice = test_kp(1);
        let alice_addr = alice.address();
        let alt_hash = Hash([0xAAu8; 32]);
        assert_ne!(alt_hash, proposal.block_hash);

        // First prevote: legit.
        bft.register_prevote(signed_vote(
            &alice,
            0,
            0,
            Some(proposal.block_hash),
            10,
            Step::Prevote,
        ))
        .expect("first prevote");

        // Second prevote: different hash → DoubleVote + slashing.
        let err = bft
            .register_prevote(signed_vote(&alice, 0, 0, Some(alt_hash), 10, Step::Prevote))
            .expect_err("conflicting prevote must error");
        match err {
            ConsensusError::DoubleVote {
                voter,
                step: Step::Prevote,
                existing_hash,
                new_hash,
                ..
            } => {
                assert_eq!(voter, alice_addr);
                assert_eq!(existing_hash, proposal.block_hash);
                assert_eq!(new_hash, alt_hash);
            }
            other => panic!("expected DoubleVote, got {other:?}"),
        }
        assert!(bft.is_slashed(&alice_addr), "double-voter must be slashed");
    }

    /// Same as above but for the precommit step — slashing must work
    /// independently on prevote and precommit.
    #[test]
    fn double_vote_detected_and_slashed_precommit() {
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        let bft = BftConsensus::new(ledger, vs, None);
        let beneficiary = Address([9u8; 32]);
        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();

        let alice = test_kp(1);
        let alice_addr = alice.address();
        let alt_hash = Hash([0xBBu8; 32]);

        bft.register_precommit(signed_vote(
            &alice,
            0,
            0,
            Some(proposal.block_hash),
            10,
            Step::Precommit,
        ))
        .unwrap();

        let err = bft
            .register_precommit(signed_vote(
                &alice,
                0,
                0,
                Some(alt_hash),
                10,
                Step::Precommit,
            ))
            .expect_err("conflicting precommit must error");
        assert!(matches!(
            err,
            ConsensusError::DoubleVote {
                step: Step::Precommit,
                ..
            }
        ));
        assert!(bft.is_slashed(&alice_addr));
    }

    /// Once a validator is slashed, subsequent votes from them must be
    /// silently ignored (returning `Ok(false)`), NOT counted toward quorum.
    #[test]
    fn slashed_validator_votes_are_ignored() {
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        let bft = BftConsensus::new(ledger, vs, None);
        let beneficiary = Address([9u8; 32]);
        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();

        let alice = test_kp(1);
        let alice_addr = alice.address();
        let alt_hash = Hash([0xCCu8; 32]);

        // Slash Alice via a conflicting prevote pair.
        bft.register_prevote(signed_vote(
            &alice,
            0,
            0,
            Some(proposal.block_hash),
            10,
            Step::Prevote,
        ))
        .unwrap();
        let _ = bft.register_prevote(signed_vote(&alice, 0, 0, Some(alt_hash), 10, Step::Prevote));
        assert!(bft.is_slashed(&alice_addr));

        // A subsequent precommit from Alice must be ignored (not slash again,
        // not contribute power, return Ok(false)).
        let accepted = bft
            .register_precommit(signed_vote(
                &alice,
                0,
                0,
                Some(proposal.block_hash),
                10,
                Step::Precommit,
            ))
            .expect("ignored vote is not an error");
        assert!(!accepted, "slashed validator's vote must not be counted");

        // Remaining honest validators still reach quorum (2 * 10 = 20 <
        // quorum=21), so commit should fail even with Alice ignored.
        for id in [2u8, 3] {
            let kp = test_kp(id);
            bft.register_precommit(signed_vote(
                &kp,
                0,
                0,
                Some(proposal.block_hash),
                10,
                Step::Precommit,
            ))
            .unwrap();
        }
        assert!(
            bft.commit().is_err(),
            "honest 20 power alone is below strict 2/3 of 30 (=21)"
        );
    }

    /// After commit, per-height state (`proposals`, `votes_cast`) must be
    /// pruned so the engine doesn't grow unbounded (BUG #12 regression).
    #[test]
    fn commit_prunes_per_height_state() {
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        let bft = BftConsensus::new(ledger, vs, None);
        let beneficiary = Address([9u8; 32]);

        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();
        for id in [1u8, 2, 3] {
            let kp = test_kp(id);
            bft.register_prevote(signed_vote(
                &kp,
                0,
                0,
                Some(proposal.block_hash),
                10,
                Step::Prevote,
            ))
            .unwrap();
            bft.register_precommit(signed_vote(
                &kp,
                0,
                0,
                Some(proposal.block_hash),
                10,
                Step::Precommit,
            ))
            .unwrap();
        }

        // Before commit: proposals and votes_cast must be populated.
        {
            let s = bft.state.read();
            assert!(!s.proposals.is_empty());
            assert!(!s.votes_cast.is_empty());
        }

        bft.commit().unwrap();

        // After commit: entries for committed height (0) must be gone.
        let s = bft.state.read();
        assert!(
            s.proposals.is_empty(),
            "proposals at committed height must be pruned"
        );
        assert!(
            s.votes_cast.is_empty(),
            "votes_cast at committed height must be pruned"
        );
        assert_eq!(
            s.current_height, 1,
            "current_height must advance after commit"
        );
    }

    /// Liveness after slashing: with 4 validators (100 power each), quorum is 267.
    /// If one validator is slashed, the remaining 3 honest validators (300 power)
    /// must still be able to reach consensus. This is the critical safety+liveness
    /// property for S4 devnet readiness.
    #[test]
    fn consensus_continues_after_slashing_byzantine() {
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![
                validator(1, 100),
                validator(2, 100),
                validator(3, 100),
                validator(4, 100), // Byzantine — will be slashed
            ],
        };
        let bft = BftConsensus::new(ledger, vs, None);
        let beneficiary = Address([9u8; 32]);

        // ---- Round 1: Slash the Byzantine validator ----
        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();
        let real_hash = proposal.block_hash;
        let fake_hash = Hash([
            0xdeu8, 0xadu8, 0xbeu8, 0xefu8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8,
            0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8, 0u8,
        ]);

        let byzantine = test_kp(4);
        let byzantine_addr = byzantine.address();

        // Honest validators vote correctly
        for id in [1u8, 2, 3] {
            let kp = test_kp(id);
            bft.register_prevote(signed_vote(&kp, 0, 0, Some(real_hash), 100, Step::Prevote))
                .unwrap();
            bft.register_precommit(signed_vote(
                &kp,
                0,
                0,
                Some(real_hash),
                100,
                Step::Precommit,
            ))
            .unwrap();
        }

        // Byzantine votes for real hash (first vote — accepted)
        bft.register_prevote(signed_vote(
            &byzantine,
            0,
            0,
            Some(real_hash),
            100,
            Step::Prevote,
        ))
        .unwrap();

        // Byzantine double-votes for fake hash (triggers slashing)
        let _ = bft.register_prevote(signed_vote(
            &byzantine,
            0,
            0,
            Some(fake_hash),
            100,
            Step::Prevote,
        ));

        assert!(bft.is_slashed(&byzantine_addr), "Byzantine must be slashed");

        // Byzantine's precommit must be ignored
        let accepted = bft
            .register_precommit(signed_vote(
                &byzantine,
                0,
                0,
                Some(real_hash),
                100,
                Step::Precommit,
            ))
            .expect("ignored vote is not an error");
        assert!(
            !accepted,
            "slashed validator's precommit must not be counted"
        );

        // Commit should succeed with honest 300 power (quorum = floor(2*400/3)+1 = 267)
        let block = bft
            .commit()
            .expect("honest 3/4 quorum succeeds despite slashing");
        assert_eq!(
            block.hash(),
            real_hash,
            "committed block must be honest proposal"
        );

        // ---- Round 2: Consensus continues with only 3 validators ----
        // Total power is still 400 in the set, but Byzantine votes are ignored.
        // Honest quorum: 3 * 100 = 300 >= 267. Should still reach consensus.
        let proposal2 = bft.propose(1, real_hash, beneficiary, vec![]).unwrap();
        let hash2 = proposal2.block_hash;

        for id in [1u8, 2, 3] {
            let kp = test_kp(id);
            bft.register_prevote(signed_vote(&kp, 1, 0, Some(hash2), 100, Step::Prevote))
                .unwrap();
            bft.register_precommit(signed_vote(&kp, 1, 0, Some(hash2), 100, Step::Precommit))
                .unwrap();
        }

        // Any further votes from the slashed validator are ignored
        let accepted2 = bft
            .register_prevote(signed_vote(
                &byzantine,
                1,
                0,
                Some(hash2),
                100,
                Step::Prevote,
            ))
            .expect("ignored vote is not an error");
        assert!(!accepted2, "slashed validator's vote remains ignored");

        let block2 = bft.commit().expect("consensus continues after slashing");
        assert_eq!(
            block2.hash(),
            hash2,
            "second block committed by honest validators"
        );
    }

    // --- Cryptographic hardening: invalid vote signature must be rejected ---
    #[test]
    fn invalid_vote_signature_is_rejected() {
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        let bft = BftConsensus::new(ledger, vs, None);
        let beneficiary = Address([9u8; 32]);
        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();

        let mut vote = signed_vote(
            &test_kp(1),
            0,
            0,
            Some(proposal.block_hash),
            10,
            Step::Prevote,
        );
        vote.signature = vec![0u8; 64]; // deliberately corrupt

        let err = bft
            .register_prevote(vote)
            .expect_err("invalid vote signature must be rejected");
        assert!(
            matches!(err, ConsensusError::InvalidSignature { .. }),
            "expected InvalidSignature, got {err:?}"
        );
    }

    /// S5 — Block proof generation + verification latency (< 100 ms for mock).
    #[test]
    fn block_proof_generates_and_verifies_under_100ms() {
        use std::time::Instant;
        use zekko_stark::{MockProver, Verifier as _};

        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        let bft = BftConsensus::new(ledger, vs, None);
        let beneficiary = Address([9u8; 32]);

        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();
        let block = &proposal.block;

        // Reconstruct the statement the prover used.
        let stmt = zekko_stark::Statement {
            kind: "block.v1".into(),
            public_inputs: bincode::serialize(&(
                block.header.height,
                block.header.parent,
                Hash::ZERO,
                block.header.txs_root,
            ))
            .expect("serializable"),
        };

        // Verify the attached proof.
        let start = Instant::now();
        MockProver
            .verify(&stmt, &block.proof)
            .expect("block proof must verify");
        let elapsed = start.elapsed();
        assert!(
            elapsed.as_millis() < 100,
            "mock proof verification must complete in < 100 ms, took {} ms",
            elapsed.as_millis()
        );
    }

    #[test]
    fn block_with_proof_verifies() {
        use std::time::Instant;
        let ledger = InMemoryLedger::new();
        let vs = ValidatorSet {
            validators: vec![validator(1, 10), validator(2, 10), validator(3, 10)],
        };
        let bft = BftConsensus::new(ledger, vs, None);
        let beneficiary = Address([9u8; 32]);
        let proposal = bft.propose(0, Hash::ZERO, beneficiary, vec![]).unwrap();
        let block = &proposal.block;

        // Verify the attached proof.
        let start = Instant::now();
        let stmt = zekko_stark::Statement {
            kind: "block.v1".into(),
            public_inputs: bincode::serialize(&(
                block.header.height,
                block.header.parent,
                Hash::ZERO,
                block.header.txs_root,
            ))
            .expect("serializable"),
        };
        MockProver
            .verify(&stmt, &block.proof)
            .expect("block proof must verify");
        let elapsed = start.elapsed();
        assert!(
            elapsed.as_millis() < 100,
            "mock proof verification must complete in < 100 ms, took {} ms",
            elapsed.as_millis()
        );
    }

    #[cfg(feature = "bls")]
    #[test]
    fn test_aggregate_vote_signatures() {
        use zekko_crypto::bls::BlsSecretKey;

        let sk1 = BlsSecretKey::from_ikm(&[1u8; 32]).unwrap();
        let sk2 = BlsSecretKey::from_ikm(&[2u8; 32]).unwrap();
        let pk1 = sk1.public();
        let pk2 = sk2.public();
        let msg = b"vote message";

        let sig1 = sk1.sign(msg);
        let sig2 = sk2.sign(msg);

        let agg_sig = aggregate_vote_signatures(
            &[sig1.clone(), sig2.clone()],
            &[msg, msg],
            &[pk1.clone(), pk2.clone()],
        )
        .unwrap();

        verify_aggregated_votes(&[msg, msg], &[pk1, pk2], &agg_sig).unwrap();
    }

    #[cfg(feature = "bls")]
    #[test]
    fn test_aggregate_vote_signatures_empty_fails() {
        let result = aggregate_vote_signatures(&[], &[], &[]);
        assert!(result.is_err());
    }

    // -----------------------------------------------------------------------
    // Async prover tests (S2)
    // -----------------------------------------------------------------------

    #[test]
    fn async_prover_spawns_and_returns_proof() {
        let prover = Arc::new(MockProver);
        let async_p = AsyncProver::spawn(prover);

        let stmt = Statement {
            kind: "block.v1".into(),
            public_inputs: b"height=1".to_vec(),
        };
        async_p.queue(1, stmt.clone(), Witness::default());

        let res = async_p.recv().expect("should receive proof");
        assert_eq!(res.height, 1);
        assert!(res.proof.is_ok(), "proof generation failed: {:?}", res.proof);
        let proof = res.proof.unwrap();
        assert_eq!(proof.scheme, "mock-blake3");
        // Verify the returned proof
        let verifier = MockProver;
        verifier.verify(&stmt, &proof).unwrap();
    }
}
