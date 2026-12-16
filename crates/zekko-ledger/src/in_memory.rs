// SPDX-License-Identifier: MIT OR Apache-2.0

use dashmap::DashMap;
use parking_lot::RwLock;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use tracing::debug;
use zekko_types::{Address, Amount, Block, Hash, Utxo};

#[cfg(test)]
use crate::monetary::{block_reward, within_cap};
use crate::smt::{InclusionProof, SparseMerkleTree};
use crate::utxo::UtxoEntry;
use crate::validation::{validate_and_delta, BlockDelta, Head, LedgerError};
use crate::Ledger;
#[cfg(test)]
use zekko_types::{TxKind, MAX_SUPPLY_ZEK};

/// Number of blocks a validator's stake remains locked after an `Unstake` tx
/// before the funds become spendable. Must be ≥ 2 × `EPOCH_LENGTH` so that
/// slashing windows fully cover a malicious unstake.
///
/// Set to 2 × 1000 = 2000 blocks to match `zekko-consensus::EPOCH_LENGTH = 1000`.
pub const UNBONDING_PERIOD_BLOCKS: u64 = 2000;

/// Derive a deterministic, collision-free `Utxo` key for a matured unbonding entry.
pub fn matured_unbonding_utxo(height: u64, validator_pubkey: &[u8], entry_index: usize) -> Utxo {
    let mut hasher = blake3::Hasher::new();
    hasher.update(b"ZEKKO_UNBOND_UTXO_v1");
    hasher.update(&height.to_le_bytes());
    hasher.update(validator_pubkey);
    hasher.update(&(entry_index as u64).to_le_bytes());
    Utxo {
        tx: Hash(hasher.finalize().into()),
        idx: entry_index as u32,
    }
}

/// A pending unbonding withdrawal. Recorded when an `Unstake` tx is applied and
/// drained when `mature_at_height ≤ block.height` is reached.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
pub struct UnbondingEntry {
    /// Public key of the validator whose stake is unbonding.
    pub validator_pubkey: Vec<u8>,
    /// Amount being withdrawn.
    pub amount: Amount,
    /// Block height at which the funds become spendable.
    pub mature_at_height: u64,
    /// Address that will receive the matured UTXO.
    pub destination: Address,
}

/// Registry tracking validator stakes for epoch-boundary rotation.
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
pub struct ValidatorRegistry {
    /// Validators keyed by BLS public key (as `Vec<u8>`).
    validators: HashMap<Vec<u8>, ValidatorInfo>,
}

/// Per-validator stake metadata tracked by the registry.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct ValidatorInfo {
    /// Total staked amount.
    stake: Amount,
    /// Voting power (derived from stake, 1 ZKO = 1 voting power).
    voting_power: u64,
    /// Block height when this validator was last updated.
    last_updated: u64,
}

impl ValidatorRegistry {
    /// Create a new empty registry.
    pub fn new() -> Self {
        Self::default()
    }

    /// Register or overwrite a validator's stake to an exact amount.
    pub fn update_stake(&mut self, pubkey: Vec<u8>, stake: Amount, height: u64) {
        let voting_power = u64::try_from(stake.0).unwrap_or(u64::MAX);
        self.validators.insert(
            pubkey,
            ValidatorInfo {
                stake,
                voting_power,
                last_updated: height,
            },
        );
    }

    /// Increment a validator's stake by `added`, returning the new total stake.
    /// Returns `None` on arithmetic overflow.
    pub fn add_stake(&mut self, pubkey: Vec<u8>, added: Amount, height: u64) -> Option<Amount> {
        let current = self.get_stake(&pubkey);
        let new_stake = current.checked_add(added)?;
        self.update_stake(pubkey, new_stake, height);
        Some(new_stake)
    }

    /// Get a validator's current stake. Returns zero if validator not in registry.
    pub fn get_stake(&self, pubkey: &[u8]) -> Amount {
        self.validators
            .get(pubkey)
            .map(|info| info.stake)
            .unwrap_or(Amount::from_zek(0))
    }

    /// Remove a validator (e.g., on unstake).
    pub fn remove_validator(&mut self, pubkey: &[u8]) {
        self.validators.remove(pubkey);
    }

    /// Get all validators as raw data (pubkey, stake, voting_power).
    /// Sorted by voting power descending, then pubkey for determinism.
    pub fn validators(&self) -> Vec<(Vec<u8>, Amount, u64)> {
        let mut validators: Vec<(Vec<u8>, Amount, u64)> = self
            .validators
            .iter()
            .map(|(pubkey, info)| (pubkey.clone(), info.stake, info.voting_power))
            .collect();

        // Sort by voting power descending, then by pubkey for tie-breaking
        validators.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| a.0.cmp(&b.0)));

        validators
    }

    /// Get the total voting power in the registry.
    pub fn total_power(&self) -> u64 {
        self.validators.values().map(|v| v.voting_power).sum()
    }
}

/// Validate and compute the post-block [`ValidatorRegistry`] from additive
/// `stake_updates` and subtractive `stake_decrements` without mutating `registry`.
pub(crate) fn compute_next_registry(
    registry: &ValidatorRegistry,
    stake_updates: &[(Vec<u8>, Amount)],
    stake_decrements: &[(Vec<u8>, Amount)],
    height: u64,
) -> Result<ValidatorRegistry, LedgerError> {
    let mut next = registry.clone();
    for (pubkey, added) in stake_updates {
        next.add_stake(pubkey.clone(), *added, height)
            .ok_or(LedgerError::Overflow)?;
    }
    for (pubkey, decrement) in stake_decrements {
        let current = next.get_stake(pubkey);
        let new_stake = current.checked_sub(*decrement).ok_or_else(|| {
            LedgerError::InvalidUnstakeTransaction {
                reason: format!(
                    "stake decrement {} exceeds current stake {}",
                    decrement.0, current.0
                ),
            }
        })?;
        next.update_stake(pubkey.clone(), new_stake, height);
    }
    Ok(next)
}

/// Default in‑memory ledger. Suitable for devnet, tests, and the foundation
/// sprint. A `redb`-backed ledger with the same trait surface lands later.
#[derive(Debug)]
pub struct InMemoryLedger {
    /// Live UTXO set.
    utxos: DashMap<Utxo, UtxoEntry>,
    /// Sparse Merkle Tree for O(log n) state root computation and inclusion proofs.
    smt: RwLock<SparseMerkleTree>,
    /// Chain metadata (head height + cumulative issuance + current state root).
    head: RwLock<Head>,
    /// Validator registry tracking staked validators.
    validator_registry: RwLock<ValidatorRegistry>,
    /// Queue of pending unbonding withdrawals. Drained when entries mature.
    unbonding_queue: RwLock<Vec<UnbondingEntry>>,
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
    /// average across the entire chain.
    verify_ms_history: DashMap<u64, u64>,
    /// Spent nullifiers to prevent double spends (Phase 2).
    #[allow(dead_code)]
    spent_nullifiers: dashmap::DashSet<[u8; 32]>,
}

impl Default for InMemoryLedger {
    fn default() -> Self {
        Self {
            utxos: DashMap::new(),
            smt: RwLock::new(SparseMerkleTree::new()),
            head: RwLock::new(Head::default()),
            validator_registry: RwLock::new(ValidatorRegistry::new()),
            unbonding_queue: RwLock::new(Vec::new()),
            blocks_by_height: DashMap::new(),
            blocks_by_hash: DashMap::new(),
            tx_index: DashMap::new(),
            address_tx_index: DashMap::new(),
            verified_blocks: DashMap::new(),
            verify_ms_history: DashMap::new(),
            spent_nullifiers: dashmap::DashSet::new(),
        }
    }
}

impl InMemoryLedger {
    /// Fresh ledger at genesis.
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    /// Compute a deterministic state root from the current UTXO set and counters.
    #[allow(dead_code)]
    fn recompute_root(&self, head: &Head) -> Hash {
        let vec: Vec<_> = self
            .utxos
            .iter()
            .map(|r| (*r.key(), r.value().clone()))
            .collect();
        recompute_root_from_entries(&vec, head)
    }

    fn validate_and_delta_in_memory(
        &self,
        block: &Block,
        head: &Head,
        utxos: &DashMap<Utxo, UtxoEntry>,
    ) -> Result<BlockDelta, LedgerError> {
        let registry = self.validator_registry.read();
        validate_and_delta(
            block,
            head,
            |u| utxos.get(u).map(|e| e.value().clone()),
            |pk| registry.get_stake(pk),
            |nf| self.is_nullifier_spent(nf),
        )
    }

    /// Parallel block validation using `rayon`. Semantically identical to
    /// the serial path; use this when the block contains many user txs.
    pub(crate) fn validate_and_delta_parallel(
        &self,
        block: &Block,
        head: &Head,
        utxos: &DashMap<Utxo, UtxoEntry>,
    ) -> Result<BlockDelta, LedgerError> {
        let registry = self.validator_registry.read();
        crate::parallel::validate_and_delta_parallel(
            block,
            head,
            |u| utxos.get(u).map(|e| e.value().clone()),
            |pk| registry.get_stake(pk),
            |nf| self.is_nullifier_spent(nf),
        )
    }

    /// Apply a block using parallel validation. Produces the same state root
    /// as `apply_block`; intended for benchmarking and high-throughput paths.
    pub fn apply_block_parallel(&self, block: &Block) -> Result<Hash, LedgerError> {
        let head = self.head.read().clone();
        let delta = self.validate_and_delta_parallel(block, &head, &self.utxos)?;
        self.commit_delta(block, delta)
    }

    /// Commit a validated [`BlockDelta`] atomically with respect to stake
    /// registry errors: all additive stake updates and stake decrements are
    /// validated BEFORE any mutation to UTXOs, SMT, unbonding queue, or indexes.
    fn commit_delta(&self, block: &Block, delta: BlockDelta) -> Result<Hash, LedgerError> {
        let BlockDelta {
            mut post_head,
            consumed,
            created,
            stake_updates,
            unbonding_additions,
            stake_decrements,
            spent_nullifiers,
        } = delta;

        let height = block.header.height;

        // Validate stake additions and decrements BEFORE mutating any ledger state.
        let mut registry = self.validator_registry.write();
        let next_registry =
            compute_next_registry(&registry, &stake_updates, &stake_decrements, height)?;

        // ---- Process matured unbondings + enqueue new unbondings ----
        let mut unbonding_queue = self.unbonding_queue.write();
        let mut matured = Vec::new();
        unbonding_queue.retain(|entry| {
            if entry.mature_at_height <= height {
                matured.push(entry.clone());
                false
            } else {
                true
            }
        });

        // Credit matured unbondings as fresh UTXOs.
        for (entry_index, entry) in matured.into_iter().enumerate() {
            let utxo = matured_unbonding_utxo(height, &entry.validator_pubkey, entry_index);
            let utxo_entry = UtxoEntry {
                owner: entry.destination,
                value: entry.amount,
                height,
            };
            self.utxos.insert(utxo, utxo_entry.clone());
            let mut smt = self.smt.write();
            smt.insert(&utxo, &utxo_entry);
            drop(smt);
        }

        // ---- Explorer indexes (snapshot BEFORE mutating UTXO set) ----
        let block_arc = Arc::new(block.clone());
        let mut consumed_owners = HashMap::<Utxo, UtxoEntry>::new();
        for u in &consumed {
            if let Some(entry) = self.utxos.get(u).map(|e| e.value().clone()) {
                consumed_owners.insert(*u, entry);
            }
        }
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

        // ---- Apply UTXO + SMT mutations ----
        let mut smt = self.smt.write();
        for u in consumed {
            self.utxos.remove(&u);
            smt.remove(&u);
        }
        for (u, entry) in created {
            self.utxos.insert(u, entry.clone());
            smt.insert(&u, &entry);
        }
        post_head.state_root = smt.root();
        drop(smt);

        post_head.tip_hash = block.hash();
        let root = post_head.state_root;

        // Commit validated validator registry and new unbonding entries.
        unbonding_queue.extend(unbonding_additions);
        drop(unbonding_queue);
        *registry = next_registry;
        drop(registry);

        self.mark_nullifiers_spent(&spent_nullifiers)?;

        *self.head.write() = post_head;
        Ok(root)
    }
}

impl Ledger for InMemoryLedger {
    fn apply_block(&self, block: &Block) -> Result<Hash, LedgerError> {
        let head = self.head.read().clone();
        let delta = self.validate_and_delta_in_memory(block, &head, &self.utxos)?;
        let root = self.commit_delta(block, delta)?;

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
            stake_updates: _,
            unbonding_additions: _,
            stake_decrements: _,
            spent_nullifiers: _,
        } = self.validate_and_delta_in_memory(block, &head, &self.utxos)?;

        let smt = self.smt.read();
        let mut smt_clone = (*smt).clone();
        drop(smt);
        let height = block.header.height;
        let unbonding_queue = self.unbonding_queue.read();
        let mut entry_index = 0usize;
        for entry in unbonding_queue.iter() {
            if entry.mature_at_height <= height {
                let utxo = matured_unbonding_utxo(height, &entry.validator_pubkey, entry_index);
                let utxo_entry = UtxoEntry {
                    owner: entry.destination,
                    value: entry.amount,
                    height,
                };
                smt_clone.insert(&utxo, &utxo_entry);
                entry_index += 1;
            }
        }
        drop(unbonding_queue);
        for u in consumed {
            smt_clone.remove(&u);
        }
        for (u, entry) in created {
            smt_clone.insert(&u, &entry);
        }
        post_head.state_root = smt_clone.root();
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

    fn get_block(&self, height: u64) -> Option<Block> {
        self.blocks_by_height
            .get(&height)
            .map(|b| b.as_ref().clone())
    }

    fn generate_witness(&self, block: &Block) -> Result<Vec<u8>, LedgerError> {
        let head = self.head.read();
        let prev_state_root = head.state_root;
        let height = block.header.height;
        let block_hash = block.hash();

        let tx_bytes: Vec<Vec<u8>> = block
            .txs
            .iter()
            .map(|tx| bincode::serialize(tx).map_err(|e| LedgerError::Internal(e.to_string())))
            .collect::<Result<Vec<_>, _>>()?;

        let mut buf = Vec::new();
        buf.extend_from_slice(&height.to_le_bytes());
        buf.extend_from_slice(&prev_state_root.0);
        buf.extend_from_slice(&head.state_root.0);
        buf.extend_from_slice(&block_hash.0);
        buf.extend_from_slice(&(tx_bytes.len() as u32).to_le_bytes());
        for tx in &tx_bytes {
            buf.extend_from_slice(&(tx.len() as u32).to_le_bytes());
            buf.extend_from_slice(tx);
        }

        Ok(buf)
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

    fn inclusion_proof(&self, utxo: &Utxo) -> Option<InclusionProof> {
        let entry = self.utxos.get(utxo)?.value().clone();
        self.smt.read().inclusion_proof(utxo, &entry)
    }

    fn verify_inclusion_proof(&self, proof: &InclusionProof) -> bool {
        let root = self.state_root();
        proof.verify(&root)
    }

    fn get_validators(&self) -> Vec<(Vec<u8>, Amount, u64)> {
        self.validator_registry.read().validators()
    }

    fn is_nullifier_spent(&self, nullifier: &[u8; 32]) -> bool {
        self.spent_nullifiers.contains(nullifier)
    }

    fn mark_nullifiers_spent(&self, nullifiers: &[[u8; 32]]) -> Result<(), LedgerError> {
        for nf in nullifiers {
            self.spent_nullifiers.insert(*nf);
        }
        Ok(())
    }

    fn slash_unbonding(&self, validator_pubkey: &[u8]) -> Result<usize, LedgerError> {
        let mut queue = self.unbonding_queue.write();
        let initial_len = queue.len();
        queue.retain(|entry| entry.validator_pubkey != validator_pubkey);
        Ok(initial_len - queue.len())
    }

    fn index_block(&self, _block: &Block) -> Result<(), LedgerError> {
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

pub(crate) fn recompute_root_from_entries(entries: &[(Utxo, UtxoEntry)], _head: &Head) -> Hash {
    let mut smt = SparseMerkleTree::new();
    for (utxo, entry) in entries {
        smt.insert(utxo, entry);
    }
    smt.root()
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use proptest::prelude::*;
    use zekko_types::{Address, BlockHeader, Proof, Tx, TxIn, TxOut};
    use zekko_types::{GENESIS_REWARD_ZEK, HALVING_INTERVAL, MAX_HALVINGS};

    fn wrap_block(height: u64, txs: Vec<Tx>) -> Block {
        Block {
            header: BlockHeader {
                version: 1,
                height,
                timestamp: 0,
                parent: Hash::ZERO,
                state_root: Hash::ZERO,
                txs_root: Hash::ZERO,
                validators_root: Hash::ZERO,
                proof_hash: Hash::ZERO,
                bls_aggregate_sig: vec![],
            },
            txs,
            proof: Proof {
                scheme: "mock".to_string(),
                bytes: vec![],
            },
        }
    }

    fn coinbase_tx(_height: u64, reward: u128, to: Address) -> Tx {
        Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![],
            outputs: vec![TxOut {
                value: Amount::from_zek(reward),
                owner: to,
            }],
            fee: Amount::from_zek(0),
            valid_until: 0,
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
        let sum: u128 = (0..MAX_HALVINGS as u64)
            .map(|h| block_reward(h * HALVING_INTERVAL) * HALVING_INTERVAL as u128)
            .sum();
        assert!(sum <= MAX_SUPPLY_ZEK);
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
        assert_eq!(ledger.supply_cap(), MAX_SUPPLY_ZEK);
        assert_eq!(
            MAX_SUPPLY_ZEK,
            21_000_000_000_000 * zekko_types::ZEK_PER_ZKO
        );
    }

    #[test]
    fn non_coinbase_empty_input_tx_is_rejected() {
        let ledger = InMemoryLedger::new();
        let addr = Address([1u8; 32]);

        let cb = coinbase_tx(0, GENESIS_REWARD_ZEK, addr);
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

    #[test]
    fn same_block_spend_of_coinbase_output_is_valid_and_preserves_money() {
        let ledger = InMemoryLedger::new();
        let miner_kp = zekko_crypto::signing::Keypair::from_seed([1u8; 32]);
        let miner_pubkey = miner_kp.verifying().to_bytes();
        let miner = Address::from_pubkey(&miner_pubkey);
        let alice = Address([2u8; 32]);
        let bob = Address([3u8; 32]);

        let cb = coinbase_tx(0, GENESIS_REWARD_ZEK, miner);
        let cb_id = cb.id();

        let mut split = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![TxIn {
                prev_tx: cb_id,
                prev_idx: 0,
                pubkey: vec![],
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
        split.inputs[0].pubkey = miner_pubkey.to_vec();
        let hash = split.signing_hash();
        let sig = miner_kp.sign(&hash.0);
        split.inputs[0].signature = sig.to_bytes().to_vec();

        let block = wrap_block(0, vec![cb, split]);

        ledger.apply_block(&block).unwrap();

        let live_sum: u128 = ledger.utxos.iter().map(|e| e.value().value.0).sum();
        assert_eq!(live_sum, ledger.total_issued());
        assert_eq!(ledger.total_issued(), GENESIS_REWARD_ZEK);
    }

    #[test]
    fn invalid_signature_is_rejected() {
        let ledger = InMemoryLedger::new();
        let miner_kp = zekko_crypto::signing::Keypair::from_seed([1u8; 32]);
        let miner = miner_kp.address();
        let alice = Address([2u8; 32]);

        let cb = coinbase_tx(0, GENESIS_REWARD_ZEK, miner);
        let cb_id = cb.id();

        let split = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![TxIn {
                prev_tx: cb_id,
                prev_idx: 0,
                pubkey: miner_kp.verifying().to_bytes().to_vec(),
                signature: vec![0u8; 64],
            }],
            outputs: vec![TxOut {
                value: Amount::from_zek(GENESIS_REWARD_ZEK / 2),
                owner: alice,
            }],
            fee: Amount::from_zek(0),
            valid_until: 1_000,
        };
        let block = wrap_block(0, vec![cb, split]);
        let err = ledger.apply_block(&block).unwrap_err();
        assert!(
            matches!(err, LedgerError::InvalidSignature { .. }),
            "expected InvalidSignature, got {err:?}"
        );
    }

    #[test]
    fn test_apply_block_rejects_wrong_pubkey() {
        let ledger = InMemoryLedger::new();
        let miner_kp = zekko_crypto::signing::Keypair::from_seed([1u8; 32]);
        let other_kp = zekko_crypto::signing::Keypair::from_seed([99u8; 32]);
        let miner = miner_kp.address();
        let alice = Address([2u8; 32]);

        let cb = coinbase_tx(0, GENESIS_REWARD_ZEK, miner);
        let cb_id = cb.id();

        let mut split = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![TxIn {
                prev_tx: cb_id,
                prev_idx: 0,
                pubkey: vec![],
                signature: vec![],
            }],
            outputs: vec![TxOut {
                value: Amount::from_zek(GENESIS_REWARD_ZEK),
                owner: alice,
            }],
            fee: Amount::from_zek(0),
            valid_until: 1_000,
        };
        let miner_pubkey = miner_kp.verifying().to_bytes();
        split.inputs[0].pubkey = miner_pubkey.to_vec();
        let hash = split.signing_hash();
        let sig = miner_kp.sign(&hash.0);
        split.inputs[0].signature = sig.to_bytes().to_vec();
        split.inputs[0].pubkey = other_kp.verifying().to_bytes().to_vec();

        let block = wrap_block(0, vec![cb, split]);
        let err = ledger.apply_block(&block).unwrap_err();
        assert!(matches!(err, LedgerError::InvalidSignature { .. }));
    }

    #[test]
    fn test_apply_block_rejects_tampered_signature() {
        let ledger = InMemoryLedger::new();
        let miner_kp = zekko_crypto::signing::Keypair::from_seed([1u8; 32]);
        let miner = miner_kp.address();
        let alice = Address([2u8; 32]);

        let cb = coinbase_tx(0, GENESIS_REWARD_ZEK, miner);
        let cb_id = cb.id();

        let mut split = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![TxIn {
                prev_tx: cb_id,
                prev_idx: 0,
                pubkey: vec![],
                signature: vec![],
            }],
            outputs: vec![TxOut {
                value: Amount::from_zek(GENESIS_REWARD_ZEK),
                owner: alice,
            }],
            fee: Amount::from_zek(0),
            valid_until: 1_000,
        };
        let miner_pubkey = miner_kp.verifying().to_bytes();
        split.inputs[0].pubkey = miner_pubkey.to_vec();
        let hash = split.signing_hash();
        let sig = miner_kp.sign(&hash.0);
        let mut sig_bytes = sig.to_bytes().to_vec();
        sig_bytes[0] ^= 0xFF;
        split.inputs[0].signature = sig_bytes;

        let block = wrap_block(0, vec![cb, split]);
        let err = ledger.apply_block(&block).unwrap_err();
        assert!(matches!(err, LedgerError::InvalidSignature { .. }));
    }

    #[test]
    fn test_apply_block_rejects_wrong_address_for_pubkey() {
        let ledger = InMemoryLedger::new();
        let miner_kp = zekko_crypto::signing::Keypair::from_seed([1u8; 32]);
        let other_kp = zekko_crypto::signing::Keypair::from_seed([99u8; 32]);
        let miner = miner_kp.address();
        let alice = Address([2u8; 32]);

        let cb = coinbase_tx(0, GENESIS_REWARD_ZEK, miner);
        let cb_id = cb.id();

        let mut split = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![TxIn {
                prev_tx: cb_id,
                prev_idx: 0,
                pubkey: vec![],
                signature: vec![],
            }],
            outputs: vec![TxOut {
                value: Amount::from_zek(GENESIS_REWARD_ZEK),
                owner: alice,
            }],
            fee: Amount::from_zek(0),
            valid_until: 1_000,
        };
        let other_pubkey = other_kp.verifying().to_bytes();
        split.inputs[0].pubkey = other_pubkey.to_vec();
        let hash = split.signing_hash();
        let sig = other_kp.sign(&hash.0);
        split.inputs[0].signature = sig.to_bytes().to_vec();

        let block = wrap_block(0, vec![cb, split]);
        let err = ledger.apply_block(&block).unwrap_err();
        assert!(matches!(err, LedgerError::InvalidSignature { .. }));
    }

    #[test]
    fn test_signing_hash_excludes_signatures() {
        let miner_kp = zekko_crypto::signing::Keypair::from_seed([1u8; 32]);
        let alice = Address([2u8; 32]);

        let mut tx = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![TxIn {
                prev_tx: Hash([1u8; 32]),
                prev_idx: 0,
                pubkey: vec![],
                signature: vec![],
            }],
            outputs: vec![TxOut {
                value: Amount::from_zek(100),
                owner: alice,
            }],
            fee: Amount::from_zek(0),
            valid_until: 1_000,
        };

        let miner_pubkey = miner_kp.verifying().to_bytes();
        tx.inputs[0].pubkey = miner_pubkey.to_vec();
        let hash_before_sig = tx.signing_hash();
        let sig = miner_kp.sign(&hash_before_sig.0);
        tx.inputs[0].signature = sig.to_bytes().to_vec();
        let hash_after_sig = tx.signing_hash();

        assert_eq!(
            hash_before_sig, hash_after_sig,
            "signing_hash must exclude signature field"
        );
    }

    fn signed_stake_tx(
        validator_kp: &zekko_crypto::signing::Keypair,
        prev_tx: Hash,
        prev_idx: u32,
        stake_amount: u128,
        change_amount: u128,
    ) -> Tx {
        let validator_addr = validator_kp.address();
        let validator_pubkey = validator_kp.verifying().to_bytes().to_vec();
        let mut outputs = vec![TxOut {
            value: Amount::from_zek(stake_amount),
            owner: validator_addr,
        }];
        if change_amount > 0 {
            outputs.push(TxOut {
                value: Amount::from_zek(change_amount),
                owner: validator_addr,
            });
        }
        let mut tx = Tx {
            version: 1,
            kind: TxKind::Stake {
                validator_pubkey: validator_pubkey.clone(),
            },
            inputs: vec![TxIn {
                prev_tx,
                prev_idx,
                pubkey: validator_pubkey,
                signature: vec![],
            }],
            outputs,
            fee: Amount::from_zek(0),
            valid_until: 1_000,
        };
        let hash = tx.signing_hash();
        tx.inputs[0].signature = validator_kp.sign(&hash.0).to_bytes().to_vec();
        tx
    }

    fn signed_unstake_tx(
        validator_kp: &zekko_crypto::signing::Keypair,
        prev_tx: Hash,
        prev_idx: u32,
        input_value: u128,
        unstake_amount: u128,
        destination: Address,
    ) -> Tx {
        let validator_addr = validator_kp.address();
        let validator_pubkey = validator_kp.verifying().to_bytes().to_vec();
        let mut tx = Tx {
            version: 1,
            kind: TxKind::Unstake {
                validator_pubkey: validator_pubkey.clone(),
                amount: Amount::from_zek(unstake_amount),
                destination,
            },
            inputs: vec![TxIn {
                prev_tx,
                prev_idx,
                pubkey: validator_pubkey,
                signature: vec![],
            }],
            outputs: vec![TxOut {
                value: Amount::from_zek(input_value),
                owner: validator_addr,
            }],
            fee: Amount::from_zek(0),
            valid_until: 1_000,
        };
        let hash = tx.signing_hash();
        tx.inputs[0].signature = validator_kp.sign(&hash.0).to_bytes().to_vec();
        tx
    }

    #[test]
    fn unstake_signals_unbonding_entry() {
        let ledger = InMemoryLedger::new();
        let validator_kp = zekko_crypto::signing::Keypair::from_seed([1u8; 32]);
        let validator_addr = validator_kp.address();
        let validator_pubkey = validator_kp.verifying().to_bytes().to_vec();
        let destination = Address([2u8; 32]);

        let reward0 = block_reward(0);
        let cb0 = coinbase_tx(0, reward0, validator_addr);
        let stake_tx = signed_stake_tx(&validator_kp, cb0.id(), 0, 1000, reward0 - 1000);
        let stake_tx_id = stake_tx.id();
        let stake_block = wrap_block(0, vec![cb0, stake_tx]);
        ledger.apply_block(&stake_block).unwrap();

        let unstake_tx = signed_unstake_tx(
            &validator_kp,
            stake_tx_id,
            1,
            reward0 - 1000,
            500,
            destination,
        );
        let unstake_block = wrap_block(
            1,
            vec![coinbase_tx(1, block_reward(1), validator_addr), unstake_tx],
        );
        ledger.apply_block(&unstake_block).unwrap();

        let queue = ledger.unbonding_queue.read();
        assert_eq!(queue.len(), 1);
        let entry = &queue[0];
        assert_eq!(entry.validator_pubkey, validator_pubkey);
        assert_eq!(entry.amount, Amount::from_zek(500));
        assert_eq!(entry.destination, destination);
        assert_eq!(entry.mature_at_height, 1 + UNBONDING_PERIOD_BLOCKS);
    }

    #[test]
    fn unbonding_matures_correctly() {
        let ledger = InMemoryLedger::new();
        let validator_kp = zekko_crypto::signing::Keypair::from_seed([1u8; 32]);
        let validator_addr = validator_kp.address();
        let validator_pubkey = validator_kp.verifying().to_bytes().to_vec();
        let destination = Address([2u8; 32]);

        let reward0 = block_reward(0);
        let cb0 = coinbase_tx(0, reward0, validator_addr);
        let stake_tx = signed_stake_tx(&validator_kp, cb0.id(), 0, 1000, reward0 - 1000);
        let stake_tx_id = stake_tx.id();
        let stake_block = wrap_block(0, vec![cb0, stake_tx]);
        ledger.apply_block(&stake_block).unwrap();

        let unstake_tx = signed_unstake_tx(
            &validator_kp,
            stake_tx_id,
            1,
            reward0 - 1000,
            500,
            destination,
        );
        let unstake_block = wrap_block(
            1,
            vec![coinbase_tx(1, block_reward(1), validator_addr), unstake_tx],
        );
        ledger.apply_block(&unstake_block).unwrap();

        for height in 2..=(1 + UNBONDING_PERIOD_BLOCKS) {
            let block = coinbase_block(height, block_reward(height), validator_addr);
            ledger.apply_block(&block).unwrap();
        }

        let queue = ledger.unbonding_queue.read();
        assert_eq!(queue.len(), 0);

        let matured_utxo =
            matured_unbonding_utxo(1 + UNBONDING_PERIOD_BLOCKS, &validator_pubkey, 0);
        assert!(ledger.utxos.contains_key(&matured_utxo));
    }

    #[test]
    fn two_validators_maturing_at_same_height_produce_distinct_utxos() {
        let ledger = InMemoryLedger::new();
        let val1_kp = zekko_crypto::signing::Keypair::from_seed([11u8; 32]);
        let val2_kp = zekko_crypto::signing::Keypair::from_seed([12u8; 32]);
        let val1_addr = val1_kp.address();
        let val2_addr = val2_kp.address();
        let val1_pk = val1_kp.verifying().to_bytes().to_vec();
        let val2_pk = val2_kp.verifying().to_bytes().to_vec();
        let dest1 = Address([21u8; 32]);
        let dest2 = Address([22u8; 32]);

        let half = GENESIS_REWARD_ZEK / 2;
        let other_half = GENESIS_REWARD_ZEK - half;
        let cb0 = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![],
            outputs: vec![
                TxOut {
                    value: Amount::from_zek(half),
                    owner: val1_addr,
                },
                TxOut {
                    value: Amount::from_zek(other_half),
                    owner: val2_addr,
                },
            ],
            fee: Amount::from_zek(0),
            valid_until: 100,
        };
        let cb0_id = cb0.id();

        let stake1_tx = signed_stake_tx(&val1_kp, cb0_id, 0, 500, half - 500);
        let stake2_tx = signed_stake_tx(&val2_kp, cb0_id, 1, 700, other_half - 700);
        let stake1_id = stake1_tx.id();
        let stake2_id = stake2_tx.id();

        let genesis = wrap_block(0, vec![cb0, stake1_tx, stake2_tx]);
        ledger.apply_block(&genesis).unwrap();

        let u1_tx = signed_unstake_tx(&val1_kp, stake1_id, 1, half - 500, 300, dest1);
        let u2_tx = signed_unstake_tx(&val2_kp, stake2_id, 1, other_half - 700, 400, dest2);

        let unstake_block = wrap_block(
            1,
            vec![coinbase_tx(1, block_reward(1), val1_addr), u1_tx, u2_tx],
        );
        ledger.apply_block(&unstake_block).unwrap();

        let mature_height = 1 + UNBONDING_PERIOD_BLOCKS;
        for height in 2..mature_height {
            let block = coinbase_block(height, block_reward(height), val1_addr);
            ledger.apply_block(&block).unwrap();
        }

        let mature_block = coinbase_block(mature_height, block_reward(mature_height), val1_addr);
        let preview_root = ledger.preview_block(&mature_block).unwrap();
        let applied_root = ledger.apply_block(&mature_block).unwrap();
        assert_eq!(preview_root, applied_root);

        let utxo1 = matured_unbonding_utxo(mature_height, &val1_pk, 0);
        let utxo2 = matured_unbonding_utxo(mature_height, &val2_pk, 1);
        assert_ne!(utxo1, utxo2);

        let e1 = ledger.get_utxo(&utxo1).expect("first matured UTXO exists");
        let e2 = ledger.get_utxo(&utxo2).expect("second matured UTXO exists");
        assert_eq!(e1.owner, dest1);
        assert_eq!(e1.value, Amount::from_zek(300));
        assert_eq!(e2.owner, dest2);
        assert_eq!(e2.value, Amount::from_zek(400));
        assert_eq!(e1.value.0 + e2.value.0, 700);
    }

    #[test]
    fn unstake_more_than_staked_rejected() {
        let ledger = InMemoryLedger::new();
        let validator_kp = zekko_crypto::signing::Keypair::from_seed([1u8; 32]);
        let validator_addr = validator_kp.address();
        let destination = Address([2u8; 32]);

        let reward0 = block_reward(0);
        let cb0 = coinbase_tx(0, reward0, validator_addr);
        let stake_tx = signed_stake_tx(&validator_kp, cb0.id(), 0, 100, reward0 - 100);
        let stake_tx_id = stake_tx.id();
        let stake_block = wrap_block(0, vec![cb0, stake_tx]);
        ledger.apply_block(&stake_block).unwrap();

        let unstake_tx = signed_unstake_tx(
            &validator_kp,
            stake_tx_id,
            1,
            reward0 - 100,
            200,
            destination,
        );
        let unstake_block = wrap_block(
            1,
            vec![coinbase_tx(1, block_reward(1), validator_addr), unstake_tx],
        );
        let err = ledger.apply_block(&unstake_block).unwrap_err();
        assert!(matches!(err, LedgerError::InvalidUnstakeTransaction { .. }));
    }

    #[test]
    fn unstake_zero_amount_rejected() {
        let ledger = InMemoryLedger::new();
        let validator_kp = zekko_crypto::signing::Keypair::from_seed([1u8; 32]);
        let validator_addr = validator_kp.address();
        let destination = Address([2u8; 32]);

        let reward0 = block_reward(0);
        let cb0 = coinbase_tx(0, reward0, validator_addr);
        let stake_tx = signed_stake_tx(&validator_kp, cb0.id(), 0, 1000, reward0 - 1000);
        let stake_tx_id = stake_tx.id();
        let stake_block = wrap_block(0, vec![cb0, stake_tx]);
        ledger.apply_block(&stake_block).unwrap();

        let unstake_tx = signed_unstake_tx(
            &validator_kp,
            stake_tx_id,
            1,
            reward0 - 1000,
            0,
            destination,
        );
        let unstake_block = wrap_block(
            1,
            vec![coinbase_tx(1, block_reward(1), validator_addr), unstake_tx],
        );
        let err = ledger.apply_block(&unstake_block).unwrap_err();
        assert!(matches!(err, LedgerError::InvalidUnstakeTransaction { .. }));
    }

    #[test]
    fn slash_unbonding_removes_entries() {
        let ledger = InMemoryLedger::new();
        let validator_kp = zekko_crypto::signing::Keypair::from_seed([1u8; 32]);
        let validator_addr = validator_kp.address();
        let validator_pubkey = validator_kp.verifying().to_bytes().to_vec();
        let destination = Address([2u8; 32]);

        let reward0 = block_reward(0);
        let cb0 = coinbase_tx(0, reward0, validator_addr);
        let stake_tx = signed_stake_tx(&validator_kp, cb0.id(), 0, 1000, reward0 - 1000);
        let stake_tx_id = stake_tx.id();
        let stake_block = wrap_block(0, vec![cb0, stake_tx]);
        ledger.apply_block(&stake_block).unwrap();

        let unstake_tx = signed_unstake_tx(
            &validator_kp,
            stake_tx_id,
            1,
            reward0 - 1000,
            500,
            destination,
        );
        let unstake_block = wrap_block(
            1,
            vec![coinbase_tx(1, block_reward(1), validator_addr), unstake_tx],
        );
        ledger.apply_block(&unstake_block).unwrap();

        let queue = ledger.unbonding_queue.read();
        assert_eq!(queue.len(), 1);
        drop(queue);

        let slashed_count = ledger.slash_unbonding(&validator_pubkey).unwrap();
        assert_eq!(slashed_count, 1);

        let queue = ledger.unbonding_queue.read();
        assert_eq!(queue.len(), 0);
    }

    #[test]
    fn empty_input_stake_rejected() {
        let validator_kp = zekko_crypto::signing::Keypair::from_seed([33u8; 32]);
        let validator_addr = validator_kp.address();
        let validator_pubkey = validator_kp.verifying().to_bytes().to_vec();

        let empty_stake = Tx {
            version: 1,
            kind: TxKind::Stake {
                validator_pubkey: validator_pubkey.clone(),
            },
            inputs: vec![],
            outputs: vec![TxOut {
                value: Amount::from_zek(1_000_000),
                owner: validator_addr,
            }],
            fee: Amount::from_zek(0),
            valid_until: 100,
        };

        // Single-tx mempool pre-filter must reject empty-input Stake.
        let tx_err = crate::validate_tx(&empty_stake, |_| None, |_| false).unwrap_err();
        assert!(matches!(
            tx_err,
            LedgerError::NonCoinbaseEmptyInputs { index: 0 }
        ));

        let block = wrap_block(
            0,
            vec![
                coinbase_tx(0, GENESIS_REWARD_ZEK, validator_addr),
                empty_stake,
            ],
        );

        let serial_ledger = InMemoryLedger::new();
        let serial_err = serial_ledger.apply_block(&block).unwrap_err();
        assert!(
            matches!(serial_err, LedgerError::NonCoinbaseEmptyInputs { index: 1 }),
            "serial path must reject empty-input Stake, got {serial_err:?}"
        );

        let parallel_ledger = InMemoryLedger::new();
        let parallel_err = parallel_ledger.apply_block_parallel(&block).unwrap_err();
        assert!(
            matches!(
                parallel_err,
                LedgerError::NonCoinbaseEmptyInputs { index: 1 }
            ),
            "parallel path must reject empty-input Stake, got {parallel_err:?}"
        );
    }

    #[test]
    fn unauthenticated_stake_for_other_validator_rejected() {
        let attacker_kp = zekko_crypto::signing::Keypair::from_seed([41u8; 32]);
        let victim_kp = zekko_crypto::signing::Keypair::from_seed([42u8; 32]);
        let attacker_addr = attacker_kp.address();
        let victim_addr = victim_kp.address();
        let victim_pubkey = victim_kp.verifying().to_bytes().to_vec();

        let reward0 = block_reward(0);
        let cb0 = coinbase_tx(0, reward0, attacker_addr);
        let cb0_id = cb0.id();

        // Attacker funds and signs input 0, but sets TxKind::Stake for victim_pubkey.
        let mut forged_stake = Tx {
            version: 1,
            kind: TxKind::Stake {
                validator_pubkey: victim_pubkey,
            },
            inputs: vec![TxIn {
                prev_tx: cb0_id,
                prev_idx: 0,
                pubkey: attacker_kp.verifying().to_bytes().to_vec(),
                signature: vec![],
            }],
            outputs: vec![
                TxOut {
                    value: Amount::from_zek(1),
                    owner: victim_addr,
                },
                TxOut {
                    value: Amount::from_zek(reward0 - 1),
                    owner: attacker_addr,
                },
            ],
            fee: Amount::from_zek(0),
            valid_until: 100,
        };
        let hash = forged_stake.signing_hash();
        forged_stake.inputs[0].signature = attacker_kp.sign(&hash.0).to_bytes().to_vec();

        let block = wrap_block(0, vec![cb0, forged_stake]);

        let serial_ledger = InMemoryLedger::new();
        let serial_err = serial_ledger.apply_block(&block).unwrap_err();
        assert!(
            matches!(serial_err, LedgerError::InvalidStakeTransaction { .. }),
            "serial path must reject unauthenticated stake for another validator, got {serial_err:?}"
        );

        let parallel_ledger = InMemoryLedger::new();
        let parallel_err = parallel_ledger.apply_block_parallel(&block).unwrap_err();
        assert!(
            matches!(parallel_err, LedgerError::InvalidStakeTransaction { .. }),
            "parallel path must reject unauthenticated stake for another validator, got {parallel_err:?}"
        );
    }

    #[test]
    fn stake_is_additive_and_locked() {
        let validator_kp = zekko_crypto::signing::Keypair::from_seed([55u8; 32]);
        let validator_addr = validator_kp.address();
        let validator_pubkey = validator_kp.verifying().to_bytes().to_vec();

        let reward0 = block_reward(0);
        let cb0 = coinbase_tx(0, reward0, validator_addr);
        let stake1 = signed_stake_tx(&validator_kp, cb0.id(), 0, 1_000, reward0 - 1_000);
        let stake1_id = stake1.id();
        let block0 = wrap_block(0, vec![cb0, stake1]);

        let reward1 = block_reward(1);
        let cb1 = coinbase_tx(1, reward1, validator_addr);
        // Second stake spends change output (idx 1) from first stake tx.
        let stake2 = signed_stake_tx(&validator_kp, stake1_id, 1, 2_500, reward0 - 1_000 - 2_500);
        let stake2_id = stake2.id();
        let block1 = wrap_block(1, vec![cb1, stake2]);

        let serial_ledger = InMemoryLedger::new();
        let root0_s = serial_ledger.apply_block(&block0).unwrap();
        let root1_s = serial_ledger.apply_block(&block1).unwrap();

        let parallel_ledger = InMemoryLedger::new();
        let root0_p = parallel_ledger.apply_block_parallel(&block0).unwrap();
        let root1_p = parallel_ledger.apply_block_parallel(&block1).unwrap();

        assert_eq!(root0_s, root0_p);
        assert_eq!(root1_s, root1_p);

        // Stake must be additive: 1_000 + 2_500 = 3_500.
        assert_eq!(
            serial_ledger
                .validator_registry
                .read()
                .get_stake(&validator_pubkey),
            Amount::from_zek(3_500)
        );
        assert_eq!(
            parallel_ledger
                .validator_registry
                .read()
                .get_stake(&validator_pubkey),
            Amount::from_zek(3_500)
        );

        // Locked stake outputs (idx 0) must NOT exist in the spendable UTXO set.
        let locked_utxo_1 = Utxo {
            tx: stake1_id,
            idx: 0,
        };
        let locked_utxo_2 = Utxo {
            tx: stake2_id,
            idx: 0,
        };
        assert!(serial_ledger.get_utxo(&locked_utxo_1).is_none());
        assert!(serial_ledger.get_utxo(&locked_utxo_2).is_none());

        // Change output (idx 1) from stake2 MUST exist in the spendable UTXO set.
        let change_utxo_2 = Utxo {
            tx: stake2_id,
            idx: 1,
        };
        assert_eq!(
            serial_ledger.get_utxo(&change_utxo_2).map(|e| e.value),
            Some(Amount::from_zek(reward0 - 3_500))
        );

        // Attempting to spend a locked stake output must fail with UnknownUtxo.
        let mut spend_locked = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![TxIn {
                prev_tx: stake1_id,
                prev_idx: 0,
                pubkey: validator_pubkey.clone(),
                signature: vec![],
            }],
            outputs: vec![TxOut {
                value: Amount::from_zek(1_000),
                owner: validator_addr,
            }],
            fee: Amount::from_zek(0),
            valid_until: 1_000,
        };
        let h = spend_locked.signing_hash();
        spend_locked.inputs[0].signature = validator_kp.sign(&h.0).to_bytes().to_vec();
        let bad_block = wrap_block(
            2,
            vec![
                coinbase_tx(2, block_reward(2), validator_addr),
                spend_locked,
            ],
        );
        assert!(matches!(
            serial_ledger.apply_block(&bad_block).unwrap_err(),
            LedgerError::UnknownUtxo(u) if u == locked_utxo_1
        ));

        // Total money conservation: live UTXOs + total staked == total issued.
        let live_sum: u128 = serial_ledger.utxos.iter().map(|e| e.value().value.0).sum();
        assert_eq!(live_sum + 3_500, serial_ledger.total_issued());
    }

    #[test]
    fn failed_stake_decrement_leaves_in_memory_ledger_untouched() {
        let ledger = InMemoryLedger::new();
        let validator_kp = zekko_crypto::signing::Keypair::from_seed([66u8; 32]);
        let validator_addr = validator_kp.address();
        let validator_pubkey = validator_kp.verifying().to_bytes().to_vec();

        // Seed block 0 so we have non-empty UTXO, SMT, validator stake, and a maturing unbonding entry.
        let reward0 = block_reward(0);
        let cb0 = coinbase_tx(0, reward0, validator_addr);
        let stake0 = signed_stake_tx(&validator_kp, cb0.id(), 0, 500, reward0 - 500);
        let block0 = wrap_block(0, vec![cb0, stake0]);
        ledger.apply_block(&block0).unwrap();

        ledger.unbonding_queue.write().push(UnbondingEntry {
            validator_pubkey: validator_pubkey.clone(),
            amount: Amount::from_zek(100),
            mature_at_height: 1,
            destination: Address([9u8; 32]),
        });

        let root_before = ledger.state_root();
        let smt_root_before = ledger.smt.read().root();
        let utxo_count_before = ledger.utxos.len();
        let unbonding_before = ledger.unbonding_queue.read().clone();
        let height_before = ledger.height();

        // Construct a BlockDelta at height 1 whose stake_decrements exceeds current stake (500).
        let block1 = coinbase_block(1, block_reward(1), validator_addr);
        let mut created = HashMap::new();
        let new_utxo = Utxo {
            tx: block1.txs[0].id(),
            idx: 0,
        };
        created.insert(
            new_utxo,
            UtxoEntry {
                owner: validator_addr,
                value: Amount::from_zek(block_reward(1)),
                height: 1,
            },
        );
        let bad_delta = BlockDelta {
            post_head: Head {
                height: 1,
                total_issued: ledger.total_issued() + block_reward(1),
                state_root: Hash::ZERO,
                tip_hash: Hash::ZERO,
            },
            consumed: vec![],
            created,
            stake_updates: vec![],
            unbonding_additions: vec![],
            stake_decrements: vec![(validator_pubkey.clone(), Amount::from_zek(999))],
            spent_nullifiers: vec![],
        };

        let err = ledger.commit_delta(&block1, bad_delta).unwrap_err();
        assert!(matches!(err, LedgerError::InvalidUnstakeTransaction { .. }));

        // Verify ledger state is 100% untouched.
        assert_eq!(ledger.state_root(), root_before);
        assert_eq!(ledger.smt.read().root(), smt_root_before);
        assert_eq!(ledger.utxos.len(), utxo_count_before);
        assert!(ledger.get_utxo(&new_utxo).is_none());
        assert_eq!(*ledger.unbonding_queue.read(), unbonding_before);
        assert_eq!(ledger.height(), height_before);
        assert_eq!(
            ledger
                .validator_registry
                .read()
                .get_stake(&validator_pubkey),
            Amount::from_zek(500)
        );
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

    #[cfg(feature = "post-quantum")]
    #[test]
    fn hybrid_signature_transfer_is_accepted() {
        use zekko_crypto::hybrid::Keypair as HybridKeypair;

        let ledger = InMemoryLedger::new();
        let hybrid_kp = HybridKeypair::generate().unwrap();
        let addr = hybrid_kp.address();

        let fee = Amount::from_zek(10);
        let cb = coinbase_tx(0, GENESIS_REWARD_ZEK + fee.0, addr);
        let cb_id = cb.id();

        let mut transfer = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![TxIn {
                prev_tx: cb_id,
                prev_idx: 0,
                pubkey: vec![],
                signature: vec![],
            }],
            outputs: vec![TxOut {
                value: Amount::from_zek(GENESIS_REWARD_ZEK),
                owner: addr,
            }],
            fee,
            valid_until: 1_000,
        };

        let ed_pk = hybrid_kp.ed25519_pk();
        let mldsa_pk = hybrid_kp.mldsa_pk();
        let mut full_pk = Vec::with_capacity(32 + 1952);
        full_pk.extend_from_slice(&ed_pk);
        full_pk.extend_from_slice(&mldsa_pk);
        transfer.inputs[0].pubkey = full_pk;

        let hash = transfer.signing_hash();
        let sig = hybrid_kp.sign(&hash.0).unwrap();
        let mut full_sig = Vec::with_capacity(1 + 64 + sig.mldsa.to_bytes().len());
        full_sig.push(0x02);
        full_sig.extend_from_slice(&sig.ed.to_bytes());
        full_sig.extend_from_slice(&sig.mldsa.to_bytes());
        transfer.inputs[0].signature = full_sig;

        let block = wrap_block(0, vec![cb, transfer]);
        let root = ledger.apply_block(&block).unwrap();
        assert_ne!(root, Hash::ZERO);
    }

    #[cfg(feature = "post-quantum")]
    #[test]
    fn hybrid_signature_rejects_tampered_ed_portion() {
        use zekko_crypto::hybrid::Keypair as HybridKeypair;

        let ledger = InMemoryLedger::new();
        let hybrid_kp = HybridKeypair::generate().unwrap();
        let addr = hybrid_kp.address();

        let fee = Amount::from_zek(10);
        let cb = coinbase_tx(0, GENESIS_REWARD_ZEK + fee.0, addr);
        let cb_id = cb.id();

        let mut transfer = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![TxIn {
                prev_tx: cb_id,
                prev_idx: 0,
                pubkey: vec![],
                signature: vec![],
            }],
            outputs: vec![TxOut {
                value: Amount::from_zek(GENESIS_REWARD_ZEK),
                owner: addr,
            }],
            fee,
            valid_until: 1_000,
        };

        let ed_pk = hybrid_kp.ed25519_pk();
        let mldsa_pk = hybrid_kp.mldsa_pk();
        let mut full_pk = Vec::with_capacity(32 + 1952);
        full_pk.extend_from_slice(&ed_pk);
        full_pk.extend_from_slice(&mldsa_pk);
        transfer.inputs[0].pubkey = full_pk;

        let hash = transfer.signing_hash();
        let sig = hybrid_kp.sign(&hash.0).unwrap();
        let mut full_sig = Vec::with_capacity(1 + 64 + sig.mldsa.to_bytes().len());
        full_sig.push(0x02);

        let mut ed_bytes = sig.ed.to_bytes();
        ed_bytes[0] ^= 0xFF;
        full_sig.extend_from_slice(&ed_bytes);
        full_sig.extend_from_slice(&sig.mldsa.to_bytes());
        transfer.inputs[0].signature = full_sig;

        let block = wrap_block(0, vec![cb, transfer]);
        let err = ledger.apply_block(&block).unwrap_err();
        assert!(matches!(err, LedgerError::InvalidSignature { .. }));
    }

    #[cfg(feature = "post-quantum")]
    #[test]
    fn dilithium_only_transfer_is_accepted() {
        use zekko_crypto::mldsa::{MlDsaKeypair, MlDsaLevel};

        let ledger = InMemoryLedger::new();
        let mldsa_kp = MlDsaKeypair::generate(MlDsaLevel::MlDsa65).unwrap();
        let mldsa_pk = mldsa_kp.public_key().to_bytes();
        let addr = Address::from_pubkey(&mldsa_pk);

        let fee = Amount::from_zek(10);
        let cb = coinbase_tx(0, GENESIS_REWARD_ZEK + fee.0, addr);
        let cb_id = cb.id();

        let mut transfer = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![TxIn {
                prev_tx: cb_id,
                prev_idx: 0,
                pubkey: vec![],
                signature: vec![],
            }],
            outputs: vec![TxOut {
                value: Amount::from_zek(GENESIS_REWARD_ZEK),
                owner: addr,
            }],
            fee,
            valid_until: 1_000,
        };

        transfer.inputs[0].pubkey = mldsa_pk;

        let hash = transfer.signing_hash();
        let sig = mldsa_kp.sign(&hash.0, b"").unwrap();
        let sig_bytes = sig.to_bytes();
        assert_eq!(sig_bytes.len(), 3309);
        let mut full_sig = Vec::with_capacity(1 + sig_bytes.len());
        full_sig.push(0x03);
        full_sig.extend_from_slice(&sig_bytes);
        transfer.inputs[0].signature = full_sig;

        let block = wrap_block(0, vec![cb, transfer]);
        let root = ledger.apply_block(&block).unwrap();
        assert_ne!(root, Hash::ZERO);
    }

    #[cfg(feature = "post-quantum")]
    #[test]
    fn dilithium_only_rejects_tampered_sig() {
        use zekko_crypto::mldsa::{MlDsaKeypair, MlDsaLevel};

        let ledger = InMemoryLedger::new();
        let mldsa_kp = MlDsaKeypair::generate(MlDsaLevel::MlDsa65).unwrap();
        let mldsa_pk = mldsa_kp.public_key().to_bytes();
        let addr = Address::from_pubkey(&mldsa_pk);

        let fee = Amount::from_zek(10);
        let cb = coinbase_tx(0, GENESIS_REWARD_ZEK + fee.0, addr);
        let cb_id = cb.id();

        let mut transfer = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![TxIn {
                prev_tx: cb_id,
                prev_idx: 0,
                pubkey: vec![],
                signature: vec![],
            }],
            outputs: vec![TxOut {
                value: Amount::from_zek(GENESIS_REWARD_ZEK),
                owner: addr,
            }],
            fee,
            valid_until: 1_000,
        };

        transfer.inputs[0].pubkey = mldsa_pk;

        let hash = transfer.signing_hash();
        let sig = mldsa_kp.sign(&hash.0, b"").unwrap();
        let mut sig_bytes = sig.to_bytes();
        sig_bytes[0] ^= 0xFF;
        let mut full_sig = Vec::with_capacity(1 + sig_bytes.len());
        full_sig.push(0x03);
        full_sig.extend_from_slice(&sig_bytes);
        transfer.inputs[0].signature = full_sig;

        let block = wrap_block(0, vec![cb, transfer]);
        let err = ledger.apply_block(&block).unwrap_err();
        assert!(matches!(err, LedgerError::InvalidSignature { .. }));
    }
}
