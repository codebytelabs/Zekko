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
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use thiserror::Error;
use tracing::{debug, warn};
use zekko_types::{
    Address, Amount, Block, Hash, TxKind, Utxo, GENESIS_REWARD_ZEK, HALVING_INTERVAL, MAX_HALVINGS,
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

    /// Internal storage error (e.g. redb I/O failure).
    #[error("internal ledger error: {0}")]
    Internal(String),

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

    /// A transaction other than the coinbase has no inputs.
    #[error("non-coinbase transaction with empty inputs at index {index}")]
    NonCoinbaseEmptyInputs {
        /// Index of the offending transaction in the block.
        index: usize,
    },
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

    /// Preview what the state root would be after applying `block`, without
    /// persisting any side-effects. This is used by the consensus proposer to
    /// seal the correct `state_root` into the block header before voting.
    fn preview_block(&self, block: &Block) -> Result<Hash, LedgerError>;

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

    /// Hash of the latest applied block, or zero at genesis.
    fn tip_hash(&self) -> Hash;

    /// Lookup a live UTXO.
    fn get_utxo(&self, utxo: &Utxo) -> Option<UtxoEntry>;

    /// Snapshot the live UTXO set.
    fn live_utxos(&self) -> Result<Vec<(Utxo, UtxoEntry)>, LedgerError>;

    // -----------------------------------------------------------------------
    // Explorer indexes (optional — default to no-op so InMemoryLedger and
    // early PersistentLedger impls compile).
    // -----------------------------------------------------------------------

    /// Store a block in the ledger index. Called by the node on successful
    /// application so RPC layers can query it later.
    fn index_block(&self, _block: &Block) -> Result<(), LedgerError> {
        Ok(())
    }

    /// Retrieve a full block by its height. Returns `None` if not indexed.
    fn block_by_height(&self, _height: u64) -> Option<Arc<Block>> {
        None
    }

    /// Retrieve a block by its hash. Returns `None` if not indexed.
    fn block_by_hash(&self, _hash: &Hash) -> Option<Arc<Block>> {
        None
    }

    /// Fetch the last `n` blocks in descending height order.
    fn recent_blocks(&self, _n: usize) -> Vec<Arc<Block>> {
        Vec::new()
    }

    /// Retrieve a transaction by its txid. Returns the block it was mined in
    /// and its index within that block.
    fn tx_by_id(&self, _txid: &Hash) -> Option<(Arc<Block>, usize)> {
        None
    }

    /// Retrieve all transactions involving `address`, most recent first.
    fn address_txs(
        &self,
        _address: &Address,
        _limit: usize,
        _offset: usize,
    ) -> Vec<(Arc<Block>, usize)> {
        Vec::new()
    }

    /// Number of transactions recorded for an address.
    fn address_tx_count(&self, _address: &Address) -> usize {
        0
    }

    /// Mark a block's proof as verified (or failed) with its latency.
    fn mark_proof_verified(&self, _height: u64, _verified: bool, _verify_ms: u64) {}

    /// Retrieve the proof verification status for a block height.
    fn is_proof_verified(&self, _height: u64) -> bool {
        false
    }

    /// Retrieve the average proof verification latency in milliseconds.
    fn avg_proof_verify_ms(&self) -> u64 {
        0
    }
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
    // Explorer indexes (optional — maintained on best-effort basis).
    /// Blocks keyed by height.
    blocks_by_height: DashMap<u64, Arc<Block>>,
    /// Height keyed by block hash.
    blocks_by_hash: DashMap<Hash, u64>,
    /// Transaction id → (block, tx_index_in_block).
    tx_index: DashMap<Hash, (Arc<Block>, usize)>,
    /// Address → list of (block, tx_index_in_block) descending by height.
    address_tx_index: DashMap<Address, Vec<(Arc<Block>, usize)>>,
    /// Proof verification status keyed by height.
    verified_blocks: DashMap<u64, bool>,
    /// STARK verification latency (in ms) keyed by height. Populated by
    /// `mark_proof_verified` so `avg_proof_verify_ms` can return a rolling
    /// average across the entire chain. Memory grows linearly with chain
    /// height — for long-running devnets this should be bounded; for now
    /// we accept the cost (verified_blocks has the same growth profile).
    verify_ms_history: DashMap<u64, u64>,
}

#[derive(Debug, Default, Clone, serde::Serialize, serde::Deserialize)]
struct Head {
    height: u64,
    total_issued: u128,
    state_root: Hash,
    tip_hash: Hash,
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
        let entries: Vec<_> = self
            .utxos
            .iter()
            .map(|e| (*e.key(), e.value().clone()))
            .collect();
        self.recompute_root_from_entries(&entries, head)
    }

    fn recompute_root_from_entries(&self, entries: &[(Utxo, UtxoEntry)], head: &Head) -> Hash {
        crate::recompute_root_from_entries(entries, head)
    }
}

/// Delta produced by validating a block against a head + UTXO set snapshot.
/// Both [`InMemoryLedger::apply_block`] and [`InMemoryLedger::preview_block`]
/// go through this to guarantee identical validation semantics.
#[derive(Debug)]
struct BlockDelta {
    post_head: Head,
    consumed: Vec<Utxo>,
    created: HashMap<Utxo, UtxoEntry>,
}

// ---------------------------------------------------------------------------
// Shared ledger logic (deduplicated between InMemoryLedger and PersistentLedger)
// ---------------------------------------------------------------------------

/// Compute a deterministic state root from a sorted UTXO entry list and head.
///
/// TODO(S2): Replace this O(n log n) sort-then-hash roll-up with a proper
/// authenticated data structure (Merkle Patricia Trie or binary Merkle tree
/// over the UTXO set). The current scheme is deterministic and sufficient
/// for devnet / consensus-hash stability.
pub(crate) fn recompute_root_from_entries(entries: &[(Utxo, UtxoEntry)], head: &Head) -> Hash {
    use blake3::Hasher;
    let mut hasher = Hasher::new();

    let mut sorted = entries.to_vec();
    sorted.sort_by(|a, b| a.0.tx.0.cmp(&b.0.tx.0).then_with(|| a.0.idx.cmp(&b.0.idx)));

    for (u, v) in sorted {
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

/// Shared validation + delta extraction. `lookup` resolves a [`Utxo`] into an
/// [`UtxoEntry`] from the current live set ( DashMap for in-memory,
/// redb read for persistent).
fn validate_and_delta(
    block: &Block,
    head: &Head,
    mut lookup: impl FnMut(&Utxo) -> Option<UtxoEntry>,
) -> Result<BlockDelta, LedgerError> {
    // 1) Height check.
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

    // 2) Reward check.
    // Coinbase must pay: block subsidy + all user tx fees in this block.
    // Fees are not newly minted — they are transferred from users to the
    // block proposer — so total_issued only grows by the subsidy.
    let subsidy = block_reward(block.header.height);
    let mut total_fees: u128 = 0;
    for tx in block.txs.iter().skip(1) {
        total_fees = total_fees
            .checked_add(tx.fee.0)
            .ok_or(LedgerError::Overflow)?;
    }
    let expected_reward = subsidy
        .checked_add(total_fees)
        .ok_or(LedgerError::Overflow)?;
    let declared_reward = block_coinbase_reward(block);
    if declared_reward != expected_reward {
        return Err(LedgerError::InvalidReward {
            height: block.header.height,
            declared: declared_reward,
            expected: expected_reward,
        });
    }

    // 3) Supply cap (only subsidy counts toward issuance).
    let next_total = head
        .total_issued
        .checked_add(subsidy)
        .ok_or(LedgerError::Overflow)?;
    if next_total > MAX_SUPPLY_ZEK {
        return Err(LedgerError::SupplyCapExceeded {
            total: next_total,
            cap: MAX_SUPPLY_ZEK,
        });
    }

    // 4) Per-tx validation and delta extraction.
    let mut consumed = Vec::<Utxo>::new();
    let mut created = HashMap::<Utxo, UtxoEntry>::new();
    let mut spent_this_block = HashSet::<Utxo>::new();

    for (idx, tx) in block.txs.iter().enumerate() {
        let mut sum_in: u128 = 0;

        for input in &tx.inputs {
            let u = Utxo {
                tx: input.prev_tx,
                idx: input.prev_idx,
            };
            if !spent_this_block.insert(u) {
                return Err(LedgerError::DoubleSpend(u));
            }
            let entry = created.remove(&u).or_else(|| {
                let e = lookup(&u)?;
                consumed.push(u);
                Some(e)
            });
            let entry = entry.ok_or(LedgerError::UnknownUtxo(u))?;
            sum_in = sum_in
                .checked_add(entry.value.0)
                .ok_or(LedgerError::Overflow)?;
        }

        let mut sum_out: u128 = 0;
        for out in &tx.outputs {
            sum_out = sum_out
                .checked_add(out.value.0)
                .ok_or(LedgerError::Overflow)?;
        }

        if tx.inputs.is_empty() {
            // Only the first tx may be a coinbase (no inputs).
            if idx != 0 || !matches!(tx.kind, TxKind::Transfer) {
                return Err(LedgerError::NonCoinbaseEmptyInputs { index: idx });
            }
            // Coinbase value is already checked against the schedule above;
            // no per-tx conservation needed.
        } else {
            let total_out = sum_out.checked_add(tx.fee.0).ok_or(LedgerError::Overflow)?;
            if total_out > sum_in {
                return Err(LedgerError::ValueConservation {
                    sum_in,
                    sum_out: total_out,
                    reward: 0,
                });
            }
        }

        let txid = tx.id();
        for (i, out) in tx.outputs.iter().enumerate() {
            let u = Utxo {
                tx: txid,
                idx: i as u32,
            };
            created.insert(
                u,
                UtxoEntry {
                    owner: out.owner,
                    value: out.value,
                    height: block.header.height,
                },
            );
        }
    }

    let post_head = Head {
        height: block.header.height,
        total_issued: next_total,
        state_root: Hash::ZERO, // computed separately
        tip_hash: Hash::ZERO,
    };
    Ok(BlockDelta {
        post_head,
        consumed,
        created,
    })
}

impl InMemoryLedger {
    fn validate_and_delta_in_memory(
        &self,
        block: &Block,
        head: &Head,
        utxos: &DashMap<Utxo, UtxoEntry>,
    ) -> Result<BlockDelta, LedgerError> {
        crate::validate_and_delta(block, head, |u| utxos.get(u).map(|e| e.value().clone()))
    }
}

impl Ledger for InMemoryLedger {
    fn apply_block(&self, block: &Block) -> Result<Hash, LedgerError> {
        let head = self.head.read().clone();
        let BlockDelta {
            mut post_head,
            consumed,
            created,
        } = self.validate_and_delta_in_memory(block, &head, &self.utxos)?;

        // ---- Explorer indexes (snapshot BEFORE mutating UTXO set) ----
        let block_arc = Arc::new(block.clone());

        // Resolve owners of consumed outputs while they still live in the map.
        let mut consumed_owners = std::collections::HashMap::<Utxo, UtxoEntry>::new();
        for u in &consumed {
            if let Some(entry) = self.utxos.get(u).map(|e| e.value().clone()) {
                consumed_owners.insert(*u, entry);
            }
        }

        // Index transactions and addresses.
        for (tx_idx, tx) in block.txs.iter().enumerate() {
            let txid = tx.id();
            self.tx_index.insert(txid, (block_arc.clone(), tx_idx));

            let mut addrs = HashSet::new();
            for input in &tx.inputs {
                let u = Utxo {
                    tx: input.prev_tx,
                    idx: input.prev_idx,
                };
                if let Some(entry) = consumed_owners.get(&u) {
                    addrs.insert(entry.owner);
                }
            }
            for out in &tx.outputs {
                addrs.insert(out.owner);
            }
            for addr in addrs {
                self.address_tx_index
                    .entry(addr)
                    .and_modify(|v| v.push((block_arc.clone(), tx_idx)))
                    .or_insert_with(|| vec![(block_arc.clone(), tx_idx)]);
            }
        }

        self.blocks_by_height
            .insert(block.header.height, block_arc.clone());
        self.blocks_by_hash
            .insert(block.hash(), block.header.height);

        // ---- Apply UTXO mutations ----
        for u in consumed {
            self.utxos.remove(&u);
        }
        for (u, entry) in created {
            self.utxos.insert(u, entry);
        }

        post_head.state_root = self.recompute_root(&post_head);
        post_head.tip_hash = block.hash();
        let root = post_head.state_root;

        *self.head.write() = post_head;

        debug!(
            target = "zekko-ledger",
            height = self.head.read().height,
            total_issued_zek = self.head.read().total_issued,
            root = %root,
            "applied block"
        );

        Ok(root)
    }

    fn preview_block(&self, block: &Block) -> Result<Hash, LedgerError> {
        let head = self.head.read().clone();
        let BlockDelta {
            mut post_head,
            consumed,
            created,
        } = self.validate_and_delta_in_memory(block, &head, &self.utxos)?;

        // Build a temporary post-apply view of the UTXO set:
        //   live  = (current utxos \ consumed) ∪ created
        let consumed_set: HashSet<Utxo> = consumed.into_iter().collect();
        let mut entries: Vec<_> = self
            .utxos
            .iter()
            .filter_map(|e| {
                let u = *e.key();
                if consumed_set.contains(&u) {
                    None
                } else {
                    Some((u, e.value().clone()))
                }
            })
            .collect();
        for (u, entry) in created {
            entries.push((u, entry));
        }

        post_head.state_root = self.recompute_root_from_entries(&entries, &post_head);
        Ok(post_head.state_root)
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

    fn tip_hash(&self) -> Hash {
        self.head.read().tip_hash
    }

    fn get_utxo(&self, utxo: &Utxo) -> Option<UtxoEntry> {
        self.utxos.get(utxo).map(|e| e.value().clone())
    }

    fn live_utxos(&self) -> Result<Vec<(Utxo, UtxoEntry)>, LedgerError> {
        Ok(self
            .utxos
            .iter()
            .map(|entry| (*entry.key(), entry.value().clone()))
            .collect())
    }

    // -- Explorer indexes (InMemoryLedger) --------------------------------

    fn index_block(&self, block: &Block) -> Result<(), LedgerError> {
        // apply_block already indexes; this is a no-op for in-memory.
        let _ = block;
        Ok(())
    }

    fn block_by_height(&self, height: u64) -> Option<Arc<Block>> {
        self.blocks_by_height
            .get(&height)
            .map(|e| e.value().clone())
    }

    fn block_by_hash(&self, hash: &Hash) -> Option<Arc<Block>> {
        self.blocks_by_hash.get(hash).and_then(|e| {
            self.blocks_by_height
                .get(e.value())
                .map(|b| b.value().clone())
        })
    }

    fn recent_blocks(&self, n: usize) -> Vec<Arc<Block>> {
        let height = self.height();
        let mut out = Vec::with_capacity(n);
        for h in (0..=height).rev().take(n) {
            if let Some(b) = self.block_by_height(h) {
                out.push(b);
            }
        }
        out
    }

    fn tx_by_id(&self, txid: &Hash) -> Option<(Arc<Block>, usize)> {
        self.tx_index.get(txid).map(|e| e.value().clone())
    }

    fn address_txs(
        &self,
        address: &Address,
        limit: usize,
        offset: usize,
    ) -> Vec<(Arc<Block>, usize)> {
        self.address_tx_index
            .get(address)
            .map(|e| {
                let vec = e.value();
                vec.iter().rev().skip(offset).take(limit).cloned().collect()
            })
            .unwrap_or_default()
    }

    fn address_tx_count(&self, address: &Address) -> usize {
        self.address_tx_index
            .get(address)
            .map(|e| e.value().len())
            .unwrap_or(0)
    }

    fn mark_proof_verified(&self, height: u64, verified: bool, verify_ms: u64) {
        self.verified_blocks.insert(height, verified);
        // Only successful verifications contribute to the latency average —
        // a rejected proof's elapsed time is dominated by error paths and
        // would skew the metric.
        if verified {
            self.verify_ms_history.insert(height, verify_ms);
        }
    }

    fn is_proof_verified(&self, height: u64) -> bool {
        self.verified_blocks
            .get(&height)
            .map(|e| *e.value())
            .unwrap_or(false)
    }

    fn avg_proof_verify_ms(&self) -> u64 {
        // Plain mean over the full history. DashMap iteration is O(n) but
        // n == verified-block count and this is a metrics endpoint, not a
        // hot path. Returns 0 on an empty history (matches trait default).
        let mut count: u64 = 0;
        let mut total: u128 = 0;
        for entry in self.verify_ms_history.iter() {
            total = total.saturating_add(*entry.value() as u128);
            count = count.saturating_add(1);
        }
        if count == 0 {
            0
        } else {
            (total / count as u128) as u64
        }
    }
}

/// Determine the coinbase reward declared inside a block.
///
/// Convention: the **first** transaction in a block is the coinbase. It has no
/// inputs and emits the block reward plus any included transaction fees. If no
/// such tx exists the reward is treated as zero.
///
/// The sum of **all** outputs of the coinbase tx counts toward the declared
/// reward. This allows the proposer to split subsidy + fees across multiple
/// beneficiaries, but the total must equal `block_reward(height) + sum(fees)`.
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
    use zekko_types::{Address, BlockHeader, Proof, Tx, TxIn, TxOut};

    fn coinbase_tx(height: u64, reward: u128, to: Address) -> Tx {
        Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![],
            outputs: vec![TxOut {
                value: Amount::from_zek(reward),
                owner: to,
            }],
            fee: Amount::from_zek(0),
            valid_until: height + 1000,
        }
    }

    fn wrap_block(height: u64, txs: Vec<Tx>) -> Block {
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
            txs,
            proof: Proof::default(),
        }
    }

    fn coinbase_block(height: u64, reward: u128, to: Address) -> Block {
        wrap_block(height, vec![coinbase_tx(height, reward, to)])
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
        let addr = Address([1u8; 32]);
        let block = coinbase_block(0, GENESIS_REWARD_ZEK, addr);
        let root = ledger.apply_block(&block).unwrap();
        assert_ne!(root, Hash::ZERO);
        assert_eq!(ledger.height(), 0);
        assert_eq!(ledger.total_issued(), GENESIS_REWARD_ZEK);
        assert_eq!(ledger.tip_hash(), block.hash());
    }

    #[test]
    fn invalid_reward_is_rejected() {
        let ledger = InMemoryLedger::new();
        let addr = Address([1u8; 32]);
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
        let addr = Address([1u8; 32]);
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
        // 21 trillion ZKO at 18 decimals — must match `MAX_SUPPLY_ZEK`.
        assert_eq!(ledger.supply_cap(), MAX_SUPPLY_ZEK);
        assert_eq!(
            MAX_SUPPLY_ZEK,
            21_000_000_000_000 * zekko_types::ZEK_PER_ZKO
        );
    }

    // --- Regression: non-coinbase empty-input txs cannot mint (BUG #1) -------
    #[test]
    fn non_coinbase_empty_input_tx_is_rejected() {
        let ledger = InMemoryLedger::new();
        let addr = Address([1u8; 32]);

        let cb = coinbase_tx(0, GENESIS_REWARD_ZEK, addr);
        // A second tx with no inputs would previously mint value silently.
        let sneaky = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![],
            outputs: vec![TxOut {
                value: Amount::from_zek(100),
                owner: Address([7u8; 32]),
            }],
            fee: Amount::from_zek(0),
            valid_until: 1_000,
        };
        let block = wrap_block(0, vec![cb, sneaky]);
        let err = ledger.apply_block(&block).unwrap_err();
        assert!(
            matches!(err, LedgerError::NonCoinbaseEmptyInputs { index: 1 }),
            "wrong error: {err:?}"
        );
    }

    // --- Regression: preview_block matches apply_block (BUG #4) --------------
    #[test]
    fn preview_block_matches_apply_block_root() {
        let ledger = InMemoryLedger::new();
        let addr = Address([1u8; 32]);
        let block = coinbase_block(0, GENESIS_REWARD_ZEK, addr);

        let previewed = ledger.preview_block(&block).unwrap();
        assert_eq!(ledger.state_root(), Hash::ZERO, "preview must be pure");
        assert_eq!(ledger.height(), 0);
        assert_eq!(ledger.total_issued(), 0);
        assert_eq!(
            ledger.tip_hash(),
            Hash::ZERO,
            "preview must not set tip hash"
        );

        let applied = ledger.apply_block(&block).unwrap();
        assert_eq!(previewed, applied, "preview root must equal apply root");
        assert_eq!(ledger.tip_hash(), block.hash());
    }

    // --- Regression: legit same-block spend from the coinbase ----------------
    #[test]
    fn same_block_spend_of_coinbase_output_is_valid_and_preserves_money() {
        let ledger = InMemoryLedger::new();
        let miner = Address([1u8; 32]);
        let alice = Address([2u8; 32]);
        let bob = Address([3u8; 32]);

        let cb = coinbase_tx(0, GENESIS_REWARD_ZEK, miner);
        let cb_id = cb.id();

        // Spend the coinbase output in the same block: split across Alice/Bob.
        let split = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![TxIn {
                prev_tx: cb_id,
                prev_idx: 0,
                signature: vec![],
            }],
            outputs: vec![
                TxOut {
                    value: Amount::from_zek(GENESIS_REWARD_ZEK / 2),
                    owner: alice,
                },
                TxOut {
                    value: Amount::from_zek(GENESIS_REWARD_ZEK - GENESIS_REWARD_ZEK / 2),
                    owner: bob,
                },
            ],
            fee: Amount::from_zek(0),
            valid_until: 1_000,
        };
        let block = wrap_block(0, vec![cb, split]);

        ledger.apply_block(&block).unwrap();

        // Money invariant: sum of live UTXO values == total issued (fee = 0).
        let live_sum: u128 = ledger.utxos.iter().map(|e| e.value().value.0).sum();
        assert_eq!(live_sum, ledger.total_issued());
        assert_eq!(ledger.total_issued(), GENESIS_REWARD_ZEK);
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

#[cfg(feature = "persistent")]
pub mod persistent;
