// SPDX-License-Identifier: MIT OR Apache-2.0
//! Ledger: UTXO state + **21 trillion ZKO monetary policy** enforcement.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

/// In-memory ledger implementation.
pub mod in_memory;
/// Monetary policy module (block rewards, halving schedule, within cap check).
pub mod monetary;
/// Parallel transaction processing and verification.
pub mod parallel;
/// Sparse Merkle Tree (SMT) state storage.
pub mod smt;
/// UTXO and coin selection logic.
pub mod utxo;
/// Block validation and signature verification.
pub mod validation;

/// Persistent ledger implementation using redb.
#[cfg(feature = "persistent")]
pub mod persistent;

#[cfg(kani)]
#[path = "../kani/supply_cap_kani.rs"]
mod supply_cap_kani;

#[cfg(kani)]
#[path = "../kani/monetary_policy_kani.rs"]
mod monetary_policy_kani;

// Re-export public API surface so external imports remain unbroken.
pub use in_memory::{InMemoryLedger, UnbondingEntry, ValidatorRegistry, UNBONDING_PERIOD_BLOCKS};
pub use monetary::{block_reward, within_cap};
pub use utxo::UtxoEntry;
pub use validation::{
    batch_verify_input_signatures, block_coinbase_reward, validate_and_delta, validate_tx,
    verify_input_signature, BlockDelta, Head, LedgerError,
};

use std::sync::Arc;
use zekko_types::{Address, Amount, Block, Hash, Utxo, MAX_SUPPLY_ZEK};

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

    /// R1: Generate witness trace for STARK prover.
    /// Returns serialized witness bytes for the given block.
    fn generate_witness(&self, block: &Block) -> Result<Vec<u8>, LedgerError>;

    /// Slash all unbonding entries for a validator. This is called when a
    /// validator is slashed for double-voting during their unbonding period.
    /// Returns the number of unbonding entries that were slashed.
    fn slash_unbonding(&self, validator_pubkey: &[u8]) -> Result<usize, LedgerError>;

    /// Get a block by height for historical sync. Returns None if the block is not available.
    fn get_block(&self, height: u64) -> Option<Block>;

    /// Lookup a live UTXO.
    fn get_utxo(&self, utxo: &Utxo) -> Option<UtxoEntry>;

    /// Snapshot the live UTXO set.
    fn live_utxos(&self) -> Result<Vec<(Utxo, UtxoEntry)>, LedgerError>;

    /// Generate an inclusion proof for a UTXO against the current state root.
    /// Returns None if the UTXO does not exist.
    fn inclusion_proof(&self, utxo: &Utxo) -> Option<smt::InclusionProof>;

    /// Verify an inclusion proof against the current state root.
    fn verify_inclusion_proof(&self, proof: &smt::InclusionProof) -> bool;

    /// Get current validators as (pubkey, stake, voting_power) for epoch rotation.
    /// Returns empty vector by default (implementations that support staking override this).
    fn get_validators(&self) -> Vec<(Vec<u8>, Amount, u64)> {
        vec![]
    }

    /// Check if a nullifier has been spent.
    fn is_nullifier_spent(&self, _nullifier: &[u8; 32]) -> bool {
        false
    }

    /// Mark a list of nullifiers as spent.
    fn mark_nullifiers_spent(&self, _nullifiers: &[[u8; 32]]) -> Result<(), LedgerError> {
        Ok(())
    }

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
