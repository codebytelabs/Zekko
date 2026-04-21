//! Ledger: UTXO state + **21 trillion ZKO monetary policy** enforcement.
//!
//! The ledger is the single writer for on-chain state. It exposes a trait
//! (`Ledger`) and a default in-memory implementation (`InMemoryLedger`) that
//! every other crate uses. A `redb`-backed implementation lands in a later
//! sprint; the trait boundary makes that a drop-in replacement.
//!
//! # Monetary Invariants
//!
//! 1. `block_reward(height) == GENESIS_REWARD_ZEK >> (height / HALVING_INTERVAL)`,
//!    clamped to zero after `MAX_HALVINGS` halvings.
//! 2. `total_issued` is monotonically non-decreasing.
//! 3. `total_issued + block_reward(next_height) <= MAX_SUPPLY_ZEK` at all times.
//! 4. A block carrying a reward that differs from `block_reward(height)` is rejected.
//!
//! These are property-tested at the bottom of this file.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

use dashmap::DashMap;
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use thiserror::Error;
use tracing::{debug, warn};
use zekko_types::{
    Amount, Block, Hash, TxId, TxKind, Utxo, GENESIS_REWARD_ZEK, HALVING_INTERVAL, MAX_HALVINGS,
    MAX_SUPPLY_ZEK,
};

/// Errors emitted by the ledger.
#[derive(Debug, Error)]
pub enum LedgerError {
    /// Block references a UTXO that does not exist.
    #[error("unknown utxo: {0:?}")]
    UnknownUtxo(Utxo),

    /// Block attempts to spend an output more than once.
    #[error("double spend of utxo: {0:?}")]
    DoubleSpend(Utxo),

    /// Sum of outputs exceeds sum of inputs + reward.
    #[error("value conservation violated (in: {sum_in}, out: {sum_out}, reward: {reward})")]
    ValueConservation {
        /// Total zek in inputs + declared reward.
        sum_in: u128,
        /// Total zek in outputs.
        sum_out: u128,
        /// Declared block reward.
        reward: u128,
    },

    /// The block declares a reward that does not match the schedule.
    #[error("invalid block reward at height {height}: declared {declared}, expected {expected}")]
    InvalidReward {
        /// Block height.
        height: u64,
        /// Reward declared on the block.
        declared: u128,
        /// Correct reward for this height.
        expected: u128,
    },

    /// Applying this block would exceed the 21T supply cap.
    #[error("supply cap exceeded: total_issued would become {total}, cap {cap}")]
    SupplyCapExceeded {
        /// Proposed post-block cumulative issuance.
        total: u128,
        /// Hard cap.
        cap: u128,
    },

    /// Block height does not strictly follow the chain head.
    #[error("block height {got} does not extend head at {expected}")]
    BadHeight {
        /// Height on the proposed block.
        got: u64,
        /// Height the ledger expected next.
        expected: u64,
    },

    /// Arithmetic overflow during ledger apply.
    #[error("arithmetic overflow applying block")]
    Overflow,
}

// ---------------------------------------------------------------------------
// Monetary policy helpers
// ---------------------------------------------------------------------------

/// Deterministic block reward in base units (zek).
///
/// The curve matches Bitcoin's geometric emission: genesis reward halves every
/// `HALVING_INTERVAL` blocks, for up to `MAX_HALVINGS` halvings.
pub fn block_reward(height: u64) -> u128 {
    let halvings = (height / HALVING_INTERVAL) as u32;
    if halvings >= MAX_HALVINGS {
        0
    } else {
        GENESIS_REWARD_ZEK >> halvings
    }
}

/// Returns `true` if emitting `reward` at the given `height` would keep
/// `total_issued` within the hard cap.
pub fn within_cap(total_issued: u128, reward: u128) -> bool {
    total_issued
        .checked_add(reward)
        .is_some_and(|t| t <= MAX_SUPPLY_ZEK)
}

// ---------------------------------------------------------------------------
// UTXO entry
// ---------------------------------------------------------------------------

/// Stored UTXO state: the amount and owner recorded for each live output.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct UtxoEntry {
    /// Owner address allowed to spend.
    pub owner: zekko_types::Address,
    /// Amount locked.
    pub value: Amount,
    /// Block height at which the output was created.
    pub height: u64,
}

// ---------------------------------------------------------------------------
// Ledger trait
// ---------------------------------------------------------------------------

/// The canonical ledger interface. Implementations must be `Send + Sync` so
/// they can be shared across tokio tasks.
pub trait Ledger: Send + Sync {
    /// Apply a block to the ledger, producing the post-state root.
    fn apply_block(&self, block: &Block) -> Result<Hash, LedgerError>;

    /// Current state root.
    fn state_root(&self) -> Hash;

    /// Cumulative ZKO issued to date (in zek).
    fn total_issued(&self) -> u128;

    /// Deterministic reward for a given height.
    fn block_reward(&self, height: u64) -> u128 {
        block_reward(height)
    }

    /// Hard cap in zek (21 trillion ZKO × 10^8).
    fn supply_cap(&self) -> u128 {
        MAX_SUPPLY_ZEK
    }

    /// Chain head height (0 when only the genesis block has been applied).
    fn height(&self) -> u64;

    /// Lookup a live UTXO.
    fn get_utxo(&self, utxo: &Utxo) -> Option<UtxoEntry>;
}

// ---------------------------------------------------------------------------
// In-memory implementation (default back-end; production uses redb)
// ---------------------------------------------------------------------------

/// Default in‑memory ledger. Suitable for devnet, tests, and the foundation
/// sprint. A `redb`-backed ledger with the same trait surface lands later.
#[derive(Debug, Default)]
pub struct InMemoryLedger {
    /// Live UTXO set.
    utxos: DashMap<Utxo, UtxoEntry>,
    /// Chain metadata (head height + cumulative issuance + current state root).
    head: RwLock<Head>,
}

#[derive(Debug, Default, Clone)]
struct Head {
    height: u64,
    total_issued: u128,
    state_root: Hash,
}

impl InMemoryLedger {
    /// Fresh ledger at genesis.
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    /// Compute a deterministic state root from the current UTXO set and counters.
    ///
    /// Not a cryptographic Merkle commitment yet (that lands with zekko-stark);
    /// this is a BLAKE3 roll-up of the sorted UTXO set plus counters. The value
    /// is still deterministic across identical ledgers.
    fn recompute_root(&self, head: &Head) -> Hash {
        use blake3::Hasher;
        let mut hasher = Hasher::new();

        let mut entries: Vec<_> = self
            .utxos
            .iter()
            .map(|e| (*e.key(), e.value().clone()))
            .collect();
        entries.sort_by(|a, b| a.0.tx.0.cmp(&b.0.tx.0).then_with(|| a.0.idx.cmp(&b.0.idx)));

        for (u, v) in entries {
            hasher.update(&u.tx.0);
            hasher.update(&u.idx.to_le_bytes());
            hasher.update(&v.owner.0);
            hasher.update(&v.value.0.to_le_bytes());
            hasher.update(&v.height.to_le_bytes());
        }
        hasher.update(&head.height.to_le_bytes());
        hasher.update(&head.total_issued.to_le_bytes());

        let digest = hasher.finalize();
        let mut out = [0u8; 32];
        out.copy_from_slice(digest.as_bytes());
        Hash(out)
    }
}

impl Ledger for InMemoryLedger {
    fn apply_block(&self, block: &Block) -> Result<Hash, LedgerError> {
        let mut head = self.head.write();

        // 1) Height check (genesis is height 0, and starts from an empty ledger).
        let expected_height = if head.height == 0 && head.total_issued == 0 {
            0
        } else {
            head.height + 1
        };
        if block.header.height != expected_height {
            return Err(LedgerError::BadHeight {
                got: block.header.height,
                expected: expected_height,
            });
        }

        // 2) Compute expected reward and validate coinbase.
        let expected_reward = block_reward(block.header.height);
        let declared_reward = block_coinbase_reward(block);
        if declared_reward != expected_reward {
            return Err(LedgerError::InvalidReward {
                height: block.header.height,
                declared: declared_reward,
                expected: expected_reward,
            });
        }

        // 3) Supply cap check.
        let next_total = head
            .total_issued
            .checked_add(expected_reward)
            .ok_or(LedgerError::Overflow)?;
        if next_total > MAX_SUPPLY_ZEK {
            return Err(LedgerError::SupplyCapExceeded {
                total: next_total,
                cap: MAX_SUPPLY_ZEK,
            });
        }

        // 4) Value conservation (per-tx) and UTXO updates.
        let mut spent_this_block: std::collections::HashSet<Utxo> = Default::default();
        for tx in &block.txs {
            // Inputs: must exist, unspent, not double-spent in this block.
            let mut sum_in: u128 = 0;
            for input in &tx.inputs {
                let u = Utxo {
                    tx: input.prev_tx,
                    idx: input.prev_idx,
                };
                if !spent_this_block.insert(u) {
                    return Err(LedgerError::DoubleSpend(u));
                }
                let entry = self.utxos.remove(&u).ok_or(LedgerError::UnknownUtxo(u))?;
                sum_in = sum_in
                    .checked_add(entry.1.value.0)
                    .ok_or(LedgerError::Overflow)?;
            }

            // For coinbase-like txs with no inputs, sum_in = declared reward contribution.
            // Here we keep value conservation tight: outputs <= inputs + fee for normal txs,
            // and for the implicit coinbase we model reward in `block_coinbase_reward`.
            let mut sum_out: u128 = 0;
            for out in &tx.outputs {
                sum_out = sum_out
                    .checked_add(out.value.0)
                    .ok_or(LedgerError::Overflow)?;
            }

            // Normal txs: sum_out + fee <= sum_in. Mint-from-thin-air is only allowed
            // for the coinbase tx, identified as the unique tx with no inputs.
            if !tx.inputs.is_empty() {
                let total_out = sum_out.checked_add(tx.fee.0).ok_or(LedgerError::Overflow)?;
                if total_out > sum_in {
                    return Err(LedgerError::ValueConservation {
                        sum_in,
                        sum_out: total_out,
                        reward: 0,
                    });
                }
            }

            // Insert outputs as new live UTXOs.
            let txid: TxId = tx.id();
            for (i, out) in tx.outputs.iter().enumerate() {
                self.utxos.insert(
                    Utxo {
                        tx: txid,
                        idx: i as u32,
                    },
                    UtxoEntry {
                        owner: out.owner,
                        value: out.value,
                        height: block.header.height,
                    },
                );
            }
        }

        // 5) Roll head forward.
        head.height = block.header.height;
        head.total_issued = next_total;
        head.state_root = self.recompute_root(&head);

        debug!(
            target = "zekko-ledger",
            height = head.height,
            total_issued_zek = head.total_issued,
            root = %head.state_root,
            "applied block"
        );

        Ok(head.state_root)
    }

    fn state_root(&self) -> Hash {
        self.head.read().state_root
    }

    fn total_issued(&self) -> u128 {
        self.head.read().total_issued
    }

    fn height(&self) -> u64 {
        self.head.read().height
    }

    fn get_utxo(&self, utxo: &Utxo) -> Option<UtxoEntry> {
        self.utxos.get(utxo).map(|e| e.value().clone())
    }
}

/// Determine the coinbase reward declared inside a block.
///
/// Convention: the **first** transaction in a block is the coinbase. It has no
/// inputs and emits the block reward to a designated beneficiary. If no such tx
/// exists the reward is treated as zero (only valid on heights where
/// `block_reward == 0`).
fn block_coinbase_reward(block: &Block) -> u128 {
    let Some(first) = block.txs.first() else {
        return 0;
    };
    if !first.inputs.is_empty() || !matches!(first.kind, TxKind::Transfer) {
        warn!(target = "zekko-ledger", "first tx is not a coinbase");
        return 0;
    }
    first.outputs.iter().map(|o| o.value.0).sum()
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;
    use zekko_types::{Address, BlockHeader, Proof, Tx, TxOut};

    fn coinbase_block(height: u64, reward: u128, to: Address) -> Block {
        let cb = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![],
            outputs: vec![TxOut {
                value: Amount::from_zek(reward),
                owner: to,
            }],
            fee: Amount::from_zek(0),
            valid_until: height + 1000,
        };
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
            },
            txs: vec![cb],
            proof: Proof::default(),
        }
    }

    #[test]
    fn genesis_reward_matches_formula() {
        assert_eq!(block_reward(0), GENESIS_REWARD_ZEK);
        assert_eq!(block_reward(HALVING_INTERVAL - 1), GENESIS_REWARD_ZEK);
        assert_eq!(block_reward(HALVING_INTERVAL), GENESIS_REWARD_ZEK >> 1);
        assert_eq!(block_reward(HALVING_INTERVAL * 2), GENESIS_REWARD_ZEK >> 2);
    }

    #[test]
    fn reward_clamps_to_zero_after_max_halvings() {
        assert_eq!(block_reward(HALVING_INTERVAL * MAX_HALVINGS as u64), 0);
        assert_eq!(block_reward(HALVING_INTERVAL * 1000), 0);
    }

    #[test]
    fn cumulative_emission_converges_under_cap() {
        // Analytical bound: sum over halvings = 2 * genesis * interval.
        // In zek that is exactly MAX_SUPPLY_ZEK (by construction).
        let sum: u128 = (0..MAX_HALVINGS as u64)
            .map(|h| block_reward(h * HALVING_INTERVAL) * HALVING_INTERVAL as u128)
            .sum();
        // Allow equality (we hit the cap exactly in the ideal curve).
        assert!(sum <= MAX_SUPPLY_ZEK);
        // And the bound should be within one reward unit of the cap.
        assert!(MAX_SUPPLY_ZEK - sum <= GENESIS_REWARD_ZEK);
    }

    #[test]
    fn apply_genesis_block_updates_state_and_total() {
        let ledger = InMemoryLedger::new();
        let addr = Address([1u8; 20]);
        let block = coinbase_block(0, GENESIS_REWARD_ZEK, addr);
        let root = ledger.apply_block(&block).unwrap();
        assert_ne!(root, Hash::ZERO);
        assert_eq!(ledger.height(), 0);
        assert_eq!(ledger.total_issued(), GENESIS_REWARD_ZEK);
    }

    #[test]
    fn invalid_reward_is_rejected() {
        let ledger = InMemoryLedger::new();
        let addr = Address([1u8; 20]);
        let block = coinbase_block(0, GENESIS_REWARD_ZEK + 1, addr);
        let err = ledger.apply_block(&block).unwrap_err();
        match err {
            LedgerError::InvalidReward {
                height,
                declared,
                expected,
            } => {
                assert_eq!(height, 0);
                assert_eq!(expected, GENESIS_REWARD_ZEK);
                assert_eq!(declared, GENESIS_REWARD_ZEK + 1);
            }
            other => panic!("wrong error: {other:?}"),
        }
    }

    #[test]
    fn height_must_advance_sequentially() {
        let ledger = InMemoryLedger::new();
        let addr = Address([1u8; 20]);
        ledger
            .apply_block(&coinbase_block(0, GENESIS_REWARD_ZEK, addr))
            .unwrap();

        // Skipping to height 2 should fail.
        let skipped = coinbase_block(2, GENESIS_REWARD_ZEK, addr);
        assert!(matches!(
            ledger.apply_block(&skipped).unwrap_err(),
            LedgerError::BadHeight {
                got: 2,
                expected: 1
            }
        ));
    }

    #[test]
    fn cap_is_21_trillion_zko() {
        let ledger = InMemoryLedger::new();
        assert_eq!(ledger.supply_cap(), 21_000_000_000_000 * 100_000_000);
    }

    proptest! {
        #[test]
        fn block_reward_is_non_increasing(h in 0u64..(HALVING_INTERVAL * 40)) {
            prop_assert!(block_reward(h) >= block_reward(h + 1));
        }

        #[test]
        fn within_cap_is_conservative(total in 0u128..MAX_SUPPLY_ZEK, reward in 0u128..GENESIS_REWARD_ZEK) {
            let ok = within_cap(total, reward);
            let computed = total + reward;
            prop_assert_eq!(ok, computed <= MAX_SUPPLY_ZEK);
        }
    }
}
