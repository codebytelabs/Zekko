//! Pipelined consensus stages (S12).
//!
//! Traditional BFT consensus is serial: propose → pre-vote → pre-commit → commit.
//! Pipelining overlaps stages so that while slot N is being committed, slot N+1
//! is already in pre-vote, and slot N+2 is being proposed.

use std::sync::Arc;
use zekko_types::{Block, Hash};

/// Stage of a pipelined consensus slot.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Stage {
    /// Leader is collecting transactions and building a proposal.
    Propose,
    /// Validators have received the proposal and are voting.
    PreVote,
    /// 2f+1 prevotes received; validators are locking.
    PreCommit,
    /// 2f+1 precommits received; block is finalised.
    Commit,
}

/// In-flight state for a single slot.
#[derive(Clone, Debug)]
pub struct SlotState {
    /// Slot / height.
    pub height: u64,
    /// Current stage.
    pub stage: Stage,
    /// Proposed block (filled after Propose).
    pub proposal: Option<Block>,
    /// Block hash that validators have locked on.
    pub locked_hash: Option<Hash>,
    /// Number of prevotes received so far.
    pub prevote_count: usize,
    /// Number of precommits received so far.
    pub precommit_count: usize,
}

impl SlotState {
    /// Create a fresh slot at the Propose stage.
    pub fn new(height: u64) -> Self {
        Self {
            height,
            stage: Stage::Propose,
            proposal: None,
            locked_hash: None,
            prevote_count: 0,
            precommit_count: 0,
        }
    }

    /// Advance to the next stage if quorum is reached.
    /// `quorum` is 2f+1 for a committee of size 3f+1.
    pub fn advance(&mut self, quorum: usize) {
        match self.stage {
            Stage::Propose => {
                if self.proposal.is_some() {
                    self.stage = Stage::PreVote;
                }
            }
            Stage::PreVote => {
                if self.prevote_count >= quorum && self.locked_hash.is_some() {
                    self.stage = Stage::PreCommit;
                }
            }
            Stage::PreCommit => {
                if self.precommit_count >= quorum {
                    self.stage = Stage::Commit;
                }
            }
            Stage::Commit => {
                // Terminal — stays committed.
            }
        }
    }

    /// Register a prevote for `hash`.
    pub fn add_prevote(&mut self, hash: Hash) {
        if self.locked_hash.is_none() {
            self.locked_hash = Some(hash);
        }
        self.prevote_count += 1;
    }

    /// Register a precommit.
    pub fn add_precommit(&mut self) {
        self.precommit_count += 1;
    }

    /// True if this slot has reached finality.
    pub fn is_committed(&self) -> bool {
        self.stage == Stage::Commit
    }
}

/// Pipelined consensus tracker: maintains N in-flight slots simultaneously.
#[derive(Debug)]
pub struct Pipeline {
    /// Slots indexed by height.
    slots: parking_lot::RwLock<std::collections::BTreeMap<u64, SlotState>>,
    /// Quorum threshold (2f+1).
    quorum: usize,
    /// Max number of in-flight slots.
    pipeline_depth: usize,
}

impl Pipeline {
    /// Create a new pipeline.
    pub fn new(quorum: usize, pipeline_depth: usize) -> Arc<Self> {
        Arc::new(Self {
            slots: parking_lot::RwLock::new(std::collections::BTreeMap::new()),
            quorum,
            pipeline_depth,
        })
    }

    /// Start tracking a new slot.
    pub fn start_slot(&self, height: u64) {
        let mut slots = self.slots.write();
        if !slots.contains_key(&height) {
            slots.insert(height, SlotState::new(height));
        }
    }

    /// Set the proposal for a slot.
    pub fn set_proposal(&self, height: u64, block: Block) {
        let mut slots = self.slots.write();
        if let Some(slot) = slots.get_mut(&height) {
            slot.proposal = Some(block);
            slot.advance(self.quorum);
        }
    }

    /// Record a prevote.
    pub fn record_prevote(&self, height: u64, hash: Hash) {
        let mut slots = self.slots.write();
        if let Some(slot) = slots.get_mut(&height) {
            slot.add_prevote(hash);
            slot.advance(self.quorum);
        }
    }

    /// Record a precommit.
    pub fn record_precommit(&self, height: u64) {
        let mut slots = self.slots.write();
        if let Some(slot) = slots.get_mut(&height) {
            slot.add_precommit();
            slot.advance(self.quorum);
        }
    }

    /// Get the stage of a slot.
    pub fn stage(&self, height: u64) -> Option<Stage> {
        self.slots.read().get(&height).map(|s| s.stage)
    }

    /// Prune committed slots up to (and including) `height`.
    pub fn prune_committed(&self, up_to: u64) {
        let mut slots = self.slots.write();
        let to_remove: Vec<_> = slots
            .range(..=up_to)
            .filter(|(_, s)| s.is_committed())
            .map(|(h, _)| *h)
            .collect();
        for h in to_remove {
            slots.remove(&h);
        }
    }

    /// Number of in-flight slots.
    pub fn in_flight(&self) -> usize {
        self.slots.read().len()
    }

    /// Max allowed in-flight slots.
    pub fn max_depth(&self) -> usize {
        self.pipeline_depth
    }

    /// True if we can start a new slot (in-flight < max_depth).
    pub fn can_advance(&self) -> bool {
        self.in_flight() < self.pipeline_depth
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use zekko_types::{Address, Amount, Block, BlockHeader, Hash, Tx, TxKind, TxOut};

    fn dummy_block(height: u64) -> Block {
        Block {
            header: BlockHeader {
                version: 1,
                height,
                parent: Hash::ZERO,
                timestamp: 0,
                txs_root: Hash::ZERO,
                state_root: Hash::ZERO,
                validators_root: Hash::ZERO,
                proof_hash: Hash::ZERO,
                bls_aggregate_sig: vec![],
            },
            txs: vec![Tx {
                version: 1,
                kind: TxKind::Transfer,
                inputs: vec![],
                outputs: vec![TxOut {
                    value: Amount::from_zek(1),
                    owner: Address([1u8; 32]),
                }],
                fee: Amount::from_zek(0),
                valid_until: 0,
            }],
            proof: zekko_types::Proof {
                scheme: "mock".to_string(),
                bytes: vec![],
            },
        }
    }

    #[test]
    fn single_slot_pipeline() {
        let pipeline = Pipeline::new(3, 5); // quorum 3, depth 5
        pipeline.start_slot(1);

        let block = dummy_block(1);
        let hash = block.hash();
        pipeline.set_proposal(1, block);
        assert_eq!(pipeline.stage(1), Some(Stage::PreVote));

        // 3 prevotes → PreCommit
        pipeline.record_prevote(1, hash);
        pipeline.record_prevote(1, hash);
        pipeline.record_prevote(1, hash);
        assert_eq!(pipeline.stage(1), Some(Stage::PreCommit));

        // 3 precommits → Commit
        pipeline.record_precommit(1);
        pipeline.record_precommit(1);
        pipeline.record_precommit(1);
        assert_eq!(pipeline.stage(1), Some(Stage::Commit));
    }

    #[test]
    fn pipelined_multi_slot() {
        let pipeline = Pipeline::new(2, 3);

        // Slot 1: propose
        pipeline.start_slot(1);
        pipeline.set_proposal(1, dummy_block(1));
        assert_eq!(pipeline.stage(1), Some(Stage::PreVote));

        // Slot 2 can start while slot 1 is still in prevote
        pipeline.start_slot(2);
        pipeline.set_proposal(2, dummy_block(2));
        assert_eq!(pipeline.stage(2), Some(Stage::PreVote));

        // Slot 3 starts (max depth reached)
        pipeline.start_slot(3);
        assert_eq!(pipeline.in_flight(), 3);
        assert!(!pipeline.can_advance());

        // Advance slot 1 to commit
        let h1 = dummy_block(1).hash();
        pipeline.record_prevote(1, h1);
        pipeline.record_prevote(1, h1);
        pipeline.record_precommit(1);
        pipeline.record_precommit(1);
        assert_eq!(pipeline.stage(1), Some(Stage::Commit));

        // Prune and start slot 4
        pipeline.prune_committed(1);
        assert_eq!(pipeline.in_flight(), 2);
        assert!(pipeline.can_advance());
    }

    #[test]
    fn prune_only_committed() {
        let pipeline = Pipeline::new(2, 3);
        pipeline.start_slot(1);
        pipeline.start_slot(2);

        pipeline.prune_committed(2);
        assert_eq!(pipeline.in_flight(), 2); // neither committed
    }
}
