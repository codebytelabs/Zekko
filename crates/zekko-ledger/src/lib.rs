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

pub mod parallel;
pub mod smt;
use smt::SparseMerkleTree;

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

    /// Stake transaction validation failed.
    #[error("invalid stake transaction: {reason}")]
    InvalidStakeTransaction {
        /// Human-readable reason for failure.
        reason: String,
    },

    /// Unstake transaction validation failed.
    #[error("invalid unstake transaction: {reason}")]
    InvalidUnstakeTransaction {
        /// Human-readable reason for failure.
        reason: String,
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

    /// Transaction input signature verification failed.
    #[error("invalid signature for input {input_index} of transaction {tx_id}")]
    InvalidSignature {
        /// Transaction ID.
        tx_id: zekko_types::Hash,
        /// Index of the invalid input.
        input_index: usize,
    },
}

// ---------------------------------------------------------------------------
// Signature verification helper (S4 — post-quantum hybrid support)
// ---------------------------------------------------------------------------

use zekko_types::{SignatureVersion, TxIn};

/// Verify a transaction input signature against the spending message.
///
/// Supports two schemes:
/// - **Ed25519** (v1): `pubkey` = 32 bytes Ed25519 pk, `signature` = 64 bytes Ed25519 sig.
/// - **Hybrid** (v2, S4): `pubkey` = 32 bytes Ed25519 pk + 1952 bytes Dilithium-3 pk,
///   `signature` = `[0x02, 64 bytes Ed25519 sig, Dilithium-3 sig]`.
fn verify_input_signature(
    input: &TxIn,
    msg: &[u8],
    expected_owner: &Address,
) -> Result<(), ()> {
    match input.signature_version() {
        SignatureVersion::Ed25519 => {
            if Address::from_pubkey(&input.pubkey) != *expected_owner {
                return Err(());
            }
            let pk = zekko_crypto::signing::PublicKey::from_bytes(&input.pubkey).map_err(|_| ())?;
            let sig = zekko_crypto::signing::Signatur::from_bytes(&input.signature).map_err(|_| ())?;
            pk.verify(msg, &sig).map_err(|_| ())
        }
        #[cfg(feature = "post-quantum")]
        SignatureVersion::Hybrid => {
            // Hybrid: pubkey = ed_pk (32) || dil_pk (1952)
            if input.pubkey.len() != 32 + 1952 {
                return Err(());
            }
            if Address::from_pubkey(&input.pubkey) != *expected_owner {
                return Err(());
            }
            let (ed_pk_bytes, dil_pk_bytes) = input.pubkey.split_at(32);

            // Parse Dilithium public key
            let _dil_pk = zekko_crypto::dilithium::PublicKey::from_bytes(dil_pk_bytes).map_err(|_| ())?;

            // Signature encoding: [0x02, 64 bytes ed_sig, dil_sig...]
            if input.signature.len() < 1 + 64 {
                return Err(());
            }
            let ed_sig_bytes = &input.signature[1..1 + 64];
            let dil_sig_bytes = &input.signature[1 + 64..];

            // Verify Ed25519 part
            let ed_pk = zekko_crypto::signing::PublicKey::from_bytes(ed_pk_bytes).map_err(|_| ())?;
            let ed_sig = zekko_crypto::signing::Signatur::from_bytes(ed_sig_bytes).map_err(|_| ())?;
            ed_pk.verify(msg, &ed_sig).map_err(|_| ())?;

            // Verify Dilithium-3 part
            let dil_sig = zekko_crypto::dilithium::Signature::from_bytes(dil_sig_bytes).map_err(|_| ())?;
            _dil_pk.verify(msg, &dil_sig).map_err(|_| ())?;

            Ok(())
        }
        #[cfg(not(feature = "post-quantum"))]
        SignatureVersion::Hybrid => {
            // Hybrid signatures not compiled in; reject.
            Err(())
        }
        #[cfg(feature = "post-quantum")]
        SignatureVersion::DilithiumOnly => {
            // Dilithium-only: pubkey = 1952 bytes Dilithium-3 pk
            if input.pubkey.len() != 1952 {
                return Err(());
            }
            if Address::from_pubkey(&input.pubkey) != *expected_owner {
                return Err(());
            }
            // Signature encoding: [0x03, dil_sig...]
            if input.signature.len() < 2 {
                return Err(());
            }
            let dil_sig_bytes = &input.signature[1..];
            let dil_pk = zekko_crypto::dilithium::PublicKey::from_bytes(&input.pubkey).map_err(|_| ())?;
            let dil_sig = zekko_crypto::dilithium::Signature::from_bytes(dil_sig_bytes).map_err(|_| ())?;
            dil_pk.verify(msg, &dil_sig).map_err(|_| ())
        }
        #[cfg(not(feature = "post-quantum"))]
        SignatureVersion::DilithiumOnly => {
            Err(())
        }
    }
}

/// Batch verify multiple transaction input signatures in parallel.
///
/// R3: Amortized cost should be <100µs per signature.
/// This function uses parallel verification for better performance.
pub fn batch_verify_input_signatures(
    inputs: &[TxIn],
    messages: &[Vec<u8>],
    expected_owners: &[Address],
) -> Result<bool, ()> {
    if inputs.len() != messages.len() || inputs.len() != expected_owners.len() {
        return Err(());
    }

    // R3: Use parallel batch verification for Dilithium signatures
    #[cfg(feature = "post-quantum")]
    {
        use zekko_crypto::dilithium_agg::{DilithiumSignature, batch_verify_signatures};
        
        // Collect Dilithium signatures for batch verification
        let mut dilithium_sigs = Vec::new();
        let mut dilithium_msgs = Vec::new();
        let mut dilithium_pks = Vec::new();
        
        for ((input, msg), owner) in inputs.iter().zip(messages).zip(expected_owners) {
            if input.signature_version() == SignatureVersion::DilithiumOnly {
                if input.signature.len() < 2 {
                    return Err(());
                }
                let dil_sig_bytes = &input.signature[1..];
                dilithium_sigs.push(DilithiumSignature {
                    bytes: dil_sig_bytes.to_vec(),
                });
                dilithium_msgs.push(msg.clone());
                dilithium_pks.push(input.pubkey.clone());
            } else {
                // Verify non-Dilithium signatures individually
                verify_input_signature(input, msg, owner)?;
            }
        }
        
        // Batch verify Dilithium signatures
        if !dilithium_sigs.is_empty() {
            batch_verify_signatures(&dilithium_sigs, &dilithium_msgs, &dilithium_pks)
                .map_err(|_| ())?;
        }
        
        Ok(true)
    }
    
    #[cfg(not(feature = "post-quantum"))]
    {
        // Fallback to sequential verification
        for ((input, msg), owner) in inputs.iter().zip(messages).zip(expected_owners) {
            verify_input_signature(input, msg, owner)?;
        }
        Ok(true)
    }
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
// Unbonding (validator stake withdrawal cooldown)
// ---------------------------------------------------------------------------

/// Number of blocks a validator's stake remains locked after an `Unstake` tx
/// before the funds become spendable. Must be ≥ 2 × `EPOCH_LENGTH` so that
/// slashing windows fully cover a malicious unstake.
///
/// Set to 2 × 1000 = 2000 blocks to match `zekko-consensus::EPOCH_LENGTH = 1000`.
pub const UNBONDING_PERIOD_BLOCKS: u64 = 2000;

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
    pub destination: zekko_types::Address,
}

// ---------------------------------------------------------------------------
// Validator Registry
// ---------------------------------------------------------------------------

/// Registry tracking validator stakes for epoch-boundary rotation.
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
pub struct ValidatorRegistry {
    /// Validators keyed by BLS public key (as Vec<u8>).
    validators: std::collections::HashMap<Vec<u8>, ValidatorInfo>,
}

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

    /// Register or update a validator's stake.
    pub fn update_stake(&mut self, pubkey: Vec<u8>, stake: Amount, height: u64) {
        let voting_power = stake.0 as u64;
        self.validators.insert(
            pubkey,
            ValidatorInfo {
                stake,
                voting_power,
                last_updated: height,
            },
        );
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

    // -----------------------------------------------------------------------
    // R9 — Anonymous staking support
    // -----------------------------------------------------------------------

    /// Register an anonymous stake commitment from a shielded note.
    /// Returns the total anonymous voting power after registration.
    fn register_anonymous_stake(&self, commitment: Hash, power: u64) -> Result<u64, LedgerError>;

    /// Get the total anonymous stake commitment.
    fn anonymous_stake_commitment(&self) -> Hash;

    /// Get the total anonymous voting power.
    fn anonymous_voting_power(&self) -> u64;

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
    // R9 — Anonymous staking tracking
    /// Total anonymous stake commitment.
    anon_stake_commitment: RwLock<Hash>,
    /// Total anonymous voting power.
    anon_voting_power: RwLock<u64>,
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

impl Default for InMemoryLedger {
    fn default() -> Self {
        Self {
            utxos: DashMap::new(),
            smt: RwLock::new(SparseMerkleTree::new()),
            head: RwLock::new(Head::default()),
            validator_registry: RwLock::new(ValidatorRegistry::new()),
            unbonding_queue: RwLock::new(Vec::new()),
            anon_stake_commitment: RwLock::new(Hash([0u8; 32])),
            anon_voting_power: RwLock::new(0),
            blocks_by_height: DashMap::new(),
            blocks_by_hash: DashMap::new(),
            tx_index: DashMap::new(),
            address_tx_index: DashMap::new(),
            verified_blocks: DashMap::new(),
            verify_ms_history: DashMap::new(),
        }
    }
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
        let vec: Vec<_> = self
            .utxos
            .iter()
            .map(|r| (*r.key(), r.value().clone()))
            .collect();
        recompute_root_from_entries(&vec, head)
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
    /// Net additive stake changes per validator (Stake txs).
    stake_updates: Vec<(Vec<u8>, Amount)>,
    /// New unbonding entries from `Unstake` txs in this block.
    unbonding_additions: Vec<UnbondingEntry>,
    /// Stake decrements per validator from `Unstake` txs in this block.
    /// Applied to the registry alongside `stake_updates`.
    stake_decrements: Vec<(Vec<u8>, Amount)>,
}

// ---------------------------------------------------------------------------
// Shared ledger logic (deduplicated between InMemoryLedger and PersistentLedger)
// ---------------------------------------------------------------------------

/// Compute a deterministic state root from a sorted UTXO entry list and head.
///
/// TODO(S2): Replace this O(n log n) sort-then-hash roll-up with a proper
/// authenticated data structure (Merkle Patricia Trie or binary Merkle tree
/// over the UTXO set). The current scheme uses a Sparse Merkle Tree (SMT)
/// with 256-bit depth for cryptographic inclusion proofs.
pub(crate) fn recompute_root_from_entries(entries: &[(Utxo, UtxoEntry)], _head: &Head) -> Hash {
    let mut smt = SparseMerkleTree::new();

    // Insert all UTXOs into the SMT
    for (utxo, entry) in entries {
        smt.insert(utxo, entry);
    }

    smt.root()
}

/// Shared validation + delta extraction. `lookup` resolves a [`Utxo`] into an
/// [`UtxoEntry`] from the current live set ( DashMap for in-memory,
/// redb read for persistent). `validator_stake` returns the current registry
/// stake for a validator pubkey (used to validate `Unstake` txs).
fn validate_and_delta(
    block: &Block,
    head: &Head,
    mut lookup: impl FnMut(&Utxo) -> Option<UtxoEntry>,
    mut validator_stake: impl FnMut(&[u8]) -> Amount,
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
    let mut stake_updates: Vec<(Vec<u8>, Amount)> = Vec::new();
    let mut unbonding_additions: Vec<UnbondingEntry> = Vec::new();
    let mut stake_decrements: Vec<(Vec<u8>, Amount)> = Vec::new();
    // Running per-validator decrement total for Unstake txs in this block,
    // so back-to-back unstakes from the same validator can't exceed total stake.
    let mut running_unstake: HashMap<Vec<u8>, u128> = HashMap::new();

    for (idx, tx) in block.txs.iter().enumerate() {
        let mut sum_in: u128 = 0;
        let signing_hash = tx.signing_hash();

        for (in_idx, input) in tx.inputs.iter().enumerate() {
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

            // Verify signature — Ed25519-only or Hybrid (Ed25519 + Dilithium-3).
            // S4: Post-quantum hybrid signatures are compiled behind `post-quantum` feature.
            if let Err(e) = verify_input_signature(input, &signing_hash.0, &entry.owner) {
                return Err(LedgerError::InvalidSignature {
                    tx_id: tx.id(),
                    input_index: in_idx,
                });
            }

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
            // Only the first tx may be a coinbase (no inputs), or Stake txs (stake from block reward).
            if idx != 0 && !matches!(tx.kind, TxKind::Stake { .. }) {
                return Err(LedgerError::NonCoinbaseEmptyInputs { index: idx });
            }
            // Coinbase value is already checked against the schedule above;
            // no per-tx conservation needed.
            // Stake txs with empty inputs stake from block reward - add stake update
            if let TxKind::Stake { validator_pubkey } = &tx.kind {
                if tx.outputs.len() != 1 {
                    return Err(LedgerError::InvalidStakeTransaction {
                        reason: "stake tx must have exactly one output".into(),
                    });
                }
                let validator_addr = zekko_types::Address::from_pubkey(validator_pubkey);
                if tx.outputs[0].owner != validator_addr {
                    return Err(LedgerError::InvalidStakeTransaction {
                        reason: "stake output must be to the validator address".into(),
                    });
                }
                stake_updates.push((validator_pubkey.clone(), tx.outputs[0].value));
            }
        } else {
            // Stake transactions: must have exactly one output to the validator
            if matches!(tx.kind, TxKind::Stake { .. }) {
                if tx.outputs.len() != 1 {
                    return Err(LedgerError::InvalidStakeTransaction {
                        reason: "stake tx must have exactly one output".into(),
                    });
                }
                // The output must lock the funds to the validator's pubkey
                if let TxKind::Stake { validator_pubkey } = &tx.kind {
                    let validator_addr = zekko_types::Address::from_pubkey(validator_pubkey);
                    if tx.outputs[0].owner != validator_addr {
                        return Err(LedgerError::InvalidStakeTransaction {
                            reason: "stake output must be to the validator address".into(),
                        });
                    }
                    // Collect stake update for registry
                    stake_updates.push((validator_pubkey.clone(), tx.outputs[0].value));
                }
                // Value conservation still applies (stake amount + fee = input sum)
                let total_out = sum_out.checked_add(tx.fee.0).ok_or(LedgerError::Overflow)?;
                if total_out > sum_in {
                    return Err(LedgerError::ValueConservation {
                        sum_in,
                        sum_out: total_out,
                        reward: 0,
                    });
                }
            } else if let TxKind::Unstake {
                validator_pubkey,
                amount,
                destination,
            } = &tx.kind
            {
                // Unstake tx is a SIGNAL: the funds enter an unbonding queue
                // and become spendable as a fresh UTXO at maturity. The tx itself
                // does not move any value; its inputs/outputs only cover the fee.
                if amount.0 == 0 {
                    return Err(LedgerError::InvalidUnstakeTransaction {
                        reason: "unstake amount must be > 0".into(),
                    });
                }
                // Authorize: at least one input must be owned by the validator's
                // own address (proves the validator authorised this unstake).
                let validator_addr = zekko_types::Address::from_pubkey(validator_pubkey);
                let authorised = tx.inputs.iter().any(|input| {
                    zekko_types::Address::from_pubkey(&input.pubkey) == validator_addr
                });
                if !authorised {
                    return Err(LedgerError::InvalidUnstakeTransaction {
                        reason: "unstake must be signed by the validator's address".into(),
                    });
                }
                // Stake bookkeeping: requested amount + already-running unstakes in
                // this block must not exceed the validator's current stake.
                let current = validator_stake(validator_pubkey).0;
                let already = running_unstake.get(validator_pubkey).copied().unwrap_or(0);
                let new_total = already.checked_add(amount.0).ok_or(LedgerError::Overflow)?;
                if new_total > current {
                    return Err(LedgerError::InvalidUnstakeTransaction {
                        reason: format!(
                            "unstake amount {} exceeds available stake {} (running: {})",
                            amount.0, current, already
                        ),
                    });
                }
                running_unstake.insert(validator_pubkey.clone(), new_total);

                // Value conservation: unstake tx still pays its fee from inputs.
                let total_out = sum_out.checked_add(tx.fee.0).ok_or(LedgerError::Overflow)?;
                if total_out > sum_in {
                    return Err(LedgerError::ValueConservation {
                        sum_in,
                        sum_out: total_out,
                        reward: 0,
                    });
                }

                // Record the unbonding entry and stake decrement.
                unbonding_additions.push(UnbondingEntry {
                    validator_pubkey: validator_pubkey.clone(),
                    amount: *amount,
                    mature_at_height: block
                        .header
                        .height
                        .checked_add(UNBONDING_PERIOD_BLOCKS)
                        .ok_or(LedgerError::Overflow)?,
                    destination: *destination,
                });
                stake_decrements.push((validator_pubkey.clone(), *amount));
            } else {
                // Regular transfer transactions
                let total_out = sum_out.checked_add(tx.fee.0).ok_or(LedgerError::Overflow)?;
                if total_out > sum_in {
                    return Err(LedgerError::ValueConservation {
                        sum_in,
                        sum_out: total_out,
                        reward: 0,
                    });
                }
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
        stake_updates,
        unbonding_additions,
        stake_decrements,
    })
}

impl InMemoryLedger {
    fn validate_and_delta_in_memory(
        &self,
        block: &Block,
        head: &Head,
        utxos: &DashMap<Utxo, UtxoEntry>,
    ) -> Result<BlockDelta, LedgerError> {
        let registry = self.validator_registry.read();
        crate::validate_and_delta(
            block,
            head,
            |u| utxos.get(u).map(|e| e.value().clone()),
            |pk| registry.get_stake(pk),
        )
    }

    /// Parallel block validation using `rayon`. Semantically identical to
    /// the serial path; use this when the block contains many user txs.
    pub fn validate_and_delta_parallel(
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
        )
    }

    /// Apply a block using parallel validation. Produces the same state root
    /// as `apply_block`; intended for benchmarking and high-throughput paths.
    pub fn apply_block_parallel(&self, block: &Block) -> Result<Hash, LedgerError> {
        let head = self.head.read().clone();
        let BlockDelta {
            mut post_head,
            consumed,
            created,
            stake_updates,
            unbonding_additions,
            stake_decrements,
        } = self.validate_and_delta_parallel(block, &head, &self.utxos)?;

        let height = block.header.height;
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
        for entry in matured {
            let utxo = Utxo {
                tx: Hash::ZERO,
                idx: 0,
            };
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
        drop(unbonding_queue);

        let block_arc = Arc::new(block.clone());
        let mut consumed_owners = std::collections::HashMap::<Utxo, UtxoEntry>::new();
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

        let mut smt = self.smt.write();
        for u in consumed {
            self.utxos.remove(&u);
            smt.remove(&u);
        }
        for (u, entry) in created {
            self.utxos.insert(u, entry.clone());
            smt.insert(&u, &entry);
        }
        drop(smt);

        post_head.state_root = self.smt.read().root();
        post_head.tip_hash = block.hash();
        let root = post_head.state_root;

        let mut registry = self.validator_registry.write();
        for (pubkey, stake) in stake_updates {
            registry.update_stake(pubkey, stake, height);
        }
        for (pubkey, decrement) in stake_decrements {
            let current = registry.get_stake(&pubkey);
            let new_stake =
                current
                    .checked_sub(decrement)
                    .ok_or(LedgerError::InvalidUnstakeTransaction {
                        reason: format!(
                            "stake decrement {} exceeds current stake {}",
                            decrement.0, current.0
                        ),
                    })?;
            registry.update_stake(pubkey, new_stake, height);
        }
        drop(registry);

        let mut unbonding_queue = self.unbonding_queue.write();
        unbonding_queue.extend(unbonding_additions);
        drop(unbonding_queue);

        *self.head.write() = post_head;
        Ok(root)
    }
}

impl Ledger for InMemoryLedger {
    fn apply_block(&self, block: &Block) -> Result<Hash, LedgerError> {
        let head = self.head.read().clone();
        let BlockDelta {
            mut post_head,
            consumed,
            created,
            stake_updates,
            unbonding_additions,
            stake_decrements,
        } = self.validate_and_delta_in_memory(block, &head, &self.utxos)?;

        // ---- Process matured unbondings ----
        let height = block.header.height;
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
        // TODO(T1-3-slash): Check for slashing conditions during unbonding period.
        for entry in matured {
            let utxo = Utxo {
                tx: Hash::ZERO, // Use zero hash for unbonding-originated UTXOs
                idx: 0,
            };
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
        drop(unbonding_queue);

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
        let mut smt = self.smt.write();
        for u in consumed {
            self.utxos.remove(&u);
            smt.remove(&u);
        }
        for (u, entry) in created {
            self.utxos.insert(u, entry.clone());
            smt.insert(&u, &entry);
        }
        drop(smt);

        post_head.state_root = self.smt.read().root();
        post_head.tip_hash = block.hash();
        let root = post_head.state_root;

        // Apply stake updates and decrements to validator registry
        let height = block.header.height;
        let mut registry = self.validator_registry.write();
        for (pubkey, stake) in stake_updates {
            registry.update_stake(pubkey, stake, height);
        }
        for (pubkey, decrement) in stake_decrements {
            let current = registry.get_stake(&pubkey);
            let new_stake =
                current
                    .checked_sub(decrement)
                    .ok_or(LedgerError::InvalidUnstakeTransaction {
                        reason: format!(
                            "stake decrement {} exceeds current stake {}",
                            decrement.0, current.0
                        ),
                    })?;
            registry.update_stake(pubkey, new_stake, height);
        }
        drop(registry);

        // Add new unbonding entries to the queue
        let mut unbonding_queue = self.unbonding_queue.write();
        unbonding_queue.extend(unbonding_additions);
        drop(unbonding_queue);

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
            stake_updates: _,
            unbonding_additions: _,
            stake_decrements: _,
        } = self.validate_and_delta_in_memory(block, &head, &self.utxos)?;

        // Preview does NOT mutate the UTXO set or indexes — it just returns
        // the would-be state root for the proposer to seal into the block.
        // We clone the current SMT and apply mutations to compute the new root.
        let smt = self.smt.read();
        let mut smt_clone = (*smt).clone();
        drop(smt);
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
        // R1: Generate witness trace for STARK prover
        // For TransferAIR, the witness contains:
        // - Block height
        // - Previous state root
        // - New state root
        // - Block hash
        // - Serialized transactions
        
        let head = self.head.read();
        let prev_state_root = head.state_root;
        let height = block.header.height;
        let block_hash = block.hash();
        
        // Serialize transactions
        let tx_bytes: Vec<Vec<u8>> = block.txs.iter()
            .map(|tx| bincode::serialize(tx).map_err(|e| LedgerError::Internal(e.to_string())))
            .collect::<Result<Vec<_>, _>>()?;
        
        // Encode witness (matches UtxoTransitionWitness format from zekko-stark)
        let mut buf = Vec::new();
        buf.extend_from_slice(&height.to_le_bytes());
        buf.extend_from_slice(&prev_state_root.0);
        buf.extend_from_slice(&head.state_root.0); // Will be updated after apply, use current for now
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

    fn inclusion_proof(&self, utxo: &Utxo) -> Option<smt::InclusionProof> {
        let entry = self.utxos.get(utxo)?.value().clone();
        self.smt.read().inclusion_proof(utxo, &entry)
    }

    fn verify_inclusion_proof(&self, proof: &smt::InclusionProof) -> bool {
        let root = self.state_root();
        proof.verify(&root)
    }

    fn get_validators(&self) -> Vec<(Vec<u8>, Amount, u64)> {
        self.validator_registry.read().validators()
    }

    fn slash_unbonding(&self, validator_pubkey: &[u8]) -> Result<usize, LedgerError> {
        let mut queue = self.unbonding_queue.write();
        let initial_len = queue.len();
        // Remove all unbonding entries for this validator
        queue.retain(|entry| entry.validator_pubkey != validator_pubkey);
        Ok(initial_len - queue.len())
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

    // R9 — Anonymous staking support
    fn register_anonymous_stake(&self, commitment: Hash, power: u64) -> Result<u64, LedgerError> {
        let mut commitment_lock = self.anon_stake_commitment.write();
        let mut power_lock = self.anon_voting_power.write();
        
        // Update commitment (simple hash combination for now)
        let mut hasher = blake3::Hasher::new();
        hasher.update(&commitment_lock.0);
        hasher.update(&commitment.0);
        *commitment_lock = Hash(hasher.finalize().into());
        
        // Update voting power
        *power_lock += power;
        
        Ok(*power_lock)
    }

    fn anonymous_stake_commitment(&self) -> Hash {
        *self.anon_stake_commitment.read()
    }

    fn anonymous_voting_power(&self) -> u64 {
        *self.anon_voting_power.read()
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
        let miner_kp = zekko_crypto::signing::Keypair::from_seed([1u8; 32]);
        let miner_pubkey = miner_kp.verifying().to_bytes();
        let miner = Address::from_pubkey(&miner_pubkey);
        let alice = Address([2u8; 32]);
        let bob = Address([3u8; 32]);

        let cb = coinbase_tx(0, GENESIS_REWARD_ZEK, miner);
        let cb_id = cb.id();

        // Spend the coinbase output in the same block: split across Alice/Bob.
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
        // Set pubkey before computing signing hash (pubkey is included in hash)
        split.inputs[0].pubkey = miner_pubkey.to_vec();
        let hash = split.signing_hash();
        let sig = miner_kp.sign(&hash.0);
        split.inputs[0].signature = sig.to_bytes().to_vec();

        let block = wrap_block(0, vec![cb, split]);

        ledger.apply_block(&block).unwrap();

        // Money invariant: sum of live UTXO values == total issued (fee = 0).
        let live_sum: u128 = ledger.utxos.iter().map(|e| e.value().value.0).sum();
        assert_eq!(live_sum, ledger.total_issued());
        assert_eq!(ledger.total_issued(), GENESIS_REWARD_ZEK);
    }

    // --- Cryptographic hardening: invalid signature must be rejected --------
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
                signature: vec![0u8; 64], // deliberately invalid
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
        // Sign with miner_kp but swap pubkey to other_kp
        let miner_pubkey = miner_kp.verifying().to_bytes();
        split.inputs[0].pubkey = miner_pubkey.to_vec();
        let hash = split.signing_hash();
        let sig = miner_kp.sign(&hash.0);
        split.inputs[0].signature = sig.to_bytes().to_vec();
        // Swap to wrong pubkey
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
        sig_bytes[0] ^= 0xFF; // Flip first byte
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
        // Sign with other_kp but the UTXO is owned by miner (from miner_kp)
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
        let _miner = miner_kp.address();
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

        // Set pubkey before computing hash (pubkey is included in hash)
        let miner_pubkey = miner_kp.verifying().to_bytes();
        tx.inputs[0].pubkey = miner_pubkey.to_vec();
        let hash_before_sig = tx.signing_hash();
        let sig = miner_kp.sign(&hash_before_sig.0);
        tx.inputs[0].signature = sig.to_bytes().to_vec();
        let hash_after_sig = tx.signing_hash();

        // Signing hash must be identical before and after signature is set
        assert_eq!(
            hash_before_sig, hash_after_sig,
            "signing_hash must exclude signature field"
        );
    }

    #[test]
    fn unstake_signals_unbonding_entry() {
        let ledger = InMemoryLedger::new();
        let validator_kp = zekko_crypto::signing::Keypair::from_seed([1u8; 32]);
        let validator_addr = validator_kp.address();
        let validator_pubkey = validator_kp.verifying().to_bytes().to_vec();
        let destination = Address([2u8; 32]);

        // First stake some funds (with coinbase for correct reward)
        let stake_amount = Amount::from_zek(1000);
        let stake_tx = Tx {
            version: 1,
            kind: TxKind::Stake {
                validator_pubkey: validator_pubkey.clone(),
            },
            inputs: vec![],
            outputs: vec![TxOut {
                value: stake_amount,
                owner: validator_addr,
            }],
            fee: Amount::from_zek(0),
            valid_until: 0,
        };
        let stake_block = wrap_block(
            0,
            vec![coinbase_tx(0, block_reward(0), validator_addr), stake_tx],
        );
        ledger.apply_block(&stake_block).unwrap();

        // Now unstake - need an input from the validator to authorize
        // Use the coinbase UTXO from block 0 as input
        let validator_pubkey_bytes = validator_kp.verifying().to_bytes();
        let unstake_tx = Tx {
            version: 1,
            kind: TxKind::Unstake {
                validator_pubkey: validator_pubkey.clone(),
                amount: Amount::from_zek(500),
                destination,
            },
            inputs: vec![TxIn {
                prev_tx: stake_block.txs[0].id(),
                prev_idx: 0,
                pubkey: validator_pubkey_bytes.to_vec(),
                signature: vec![],
            }],
            outputs: vec![],
            fee: Amount::from_zek(0),
            valid_until: 0,
        };
        // Sign the transaction
        let hash = unstake_tx.signing_hash();
        let sig = validator_kp.sign(&hash.0);
        let unstake_tx = Tx {
            version: 1,
            kind: TxKind::Unstake {
                validator_pubkey: validator_pubkey.clone(),
                amount: Amount::from_zek(500),
                destination,
            },
            inputs: vec![TxIn {
                prev_tx: stake_block.txs[0].id(),
                prev_idx: 0,
                pubkey: validator_pubkey_bytes.to_vec(),
                signature: sig.to_bytes().to_vec(),
            }],
            outputs: vec![],
            fee: Amount::from_zek(0),
            valid_until: 0,
        };
        let unstake_block = wrap_block(
            1,
            vec![coinbase_tx(1, block_reward(1), validator_addr), unstake_tx],
        );
        ledger.apply_block(&unstake_block).unwrap();

        // Check that unbonding entry was added to the queue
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

        // Stake (with coinbase for correct reward)
        let stake_tx = Tx {
            version: 1,
            kind: TxKind::Stake {
                validator_pubkey: validator_pubkey.clone(),
            },
            inputs: vec![],
            outputs: vec![TxOut {
                value: Amount::from_zek(1000),
                owner: validator_addr,
            }],
            fee: Amount::from_zek(0),
            valid_until: 0,
        };
        let stake_block = wrap_block(
            0,
            vec![coinbase_tx(0, block_reward(0), validator_addr), stake_tx],
        );
        ledger.apply_block(&stake_block).unwrap();

        // Unstake (with coinbase for correct reward)
        let validator_pubkey_bytes = validator_kp.verifying().to_bytes();
        let unstake_tx = Tx {
            version: 1,
            kind: TxKind::Unstake {
                validator_pubkey: validator_pubkey.clone(),
                amount: Amount::from_zek(500),
                destination,
            },
            inputs: vec![TxIn {
                prev_tx: stake_block.txs[0].id(),
                prev_idx: 0,
                pubkey: validator_pubkey_bytes.to_vec(),
                signature: vec![],
            }],
            outputs: vec![],
            fee: Amount::from_zek(0),
            valid_until: 0,
        };
        let hash = unstake_tx.signing_hash();
        let sig = validator_kp.sign(&hash.0);
        let unstake_tx = Tx {
            version: 1,
            kind: TxKind::Unstake {
                validator_pubkey: validator_pubkey.clone(),
                amount: Amount::from_zek(500),
                destination,
            },
            inputs: vec![TxIn {
                prev_tx: stake_block.txs[0].id(),
                prev_idx: 0,
                pubkey: validator_pubkey_bytes.to_vec(),
                signature: sig.to_bytes().to_vec(),
            }],
            outputs: vec![],
            fee: Amount::from_zek(0),
            valid_until: 0,
        };
        let unstake_block = wrap_block(
            1,
            vec![coinbase_tx(1, block_reward(1), validator_addr), unstake_tx],
        );
        ledger.apply_block(&unstake_block).unwrap();

        // Apply blocks until maturity
        for height in 2..=(1 + UNBONDING_PERIOD_BLOCKS) {
            let block = coinbase_block(height, block_reward(height), validator_addr);
            ledger.apply_block(&block).unwrap();
        }

        // Check that the unbonding queue is now empty
        let queue = ledger.unbonding_queue.read();
        assert_eq!(queue.len(), 0);

        // Check that the matured UTXO was created
        let matured_utxo = Utxo {
            tx: Hash::ZERO,
            idx: 0,
        };
        assert!(ledger.utxos.contains_key(&matured_utxo));
    }

    #[test]
    fn unstake_more_than_staked_rejected() {
        let ledger = InMemoryLedger::new();
        let validator_kp = zekko_crypto::signing::Keypair::from_seed([1u8; 32]);
        let validator_addr = validator_kp.address();
        let validator_pubkey = validator_kp.verifying().to_bytes().to_vec();
        let destination = Address([2u8; 32]);

        // Stake only 100 (with coinbase for correct reward)
        let stake_tx = Tx {
            version: 1,
            kind: TxKind::Stake {
                validator_pubkey: validator_pubkey.clone(),
            },
            inputs: vec![],
            outputs: vec![TxOut {
                value: Amount::from_zek(100),
                owner: validator_addr,
            }],
            fee: Amount::from_zek(0),
            valid_until: 0,
        };
        let stake_block = wrap_block(
            0,
            vec![coinbase_tx(0, block_reward(0), validator_addr), stake_tx],
        );
        ledger.apply_block(&stake_block).unwrap();

        // Try to unstake 200 (more than staked, with coinbase for correct reward)
        let validator_pubkey_bytes = validator_kp.verifying().to_bytes();
        let unstake_tx = Tx {
            version: 1,
            kind: TxKind::Unstake {
                validator_pubkey: validator_pubkey.clone(),
                amount: Amount::from_zek(200),
                destination,
            },
            inputs: vec![TxIn {
                prev_tx: stake_block.txs[0].id(),
                prev_idx: 0,
                pubkey: validator_pubkey_bytes.to_vec(),
                signature: vec![],
            }],
            outputs: vec![],
            fee: Amount::from_zek(0),
            valid_until: 0,
        };
        let hash = unstake_tx.signing_hash();
        let sig = validator_kp.sign(&hash.0);
        let unstake_tx = Tx {
            version: 1,
            kind: TxKind::Unstake {
                validator_pubkey: validator_pubkey.clone(),
                amount: Amount::from_zek(200),
                destination,
            },
            inputs: vec![TxIn {
                prev_tx: stake_block.txs[0].id(),
                prev_idx: 0,
                pubkey: validator_pubkey_bytes.to_vec(),
                signature: sig.to_bytes().to_vec(),
            }],
            outputs: vec![],
            fee: Amount::from_zek(0),
            valid_until: 0,
        };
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
        let validator_pubkey = validator_kp.verifying().to_bytes().to_vec();
        let destination = Address([2u8; 32]);

        // First stake to get funds in the registry
        let stake_tx = Tx {
            version: 1,
            kind: TxKind::Stake {
                validator_pubkey: validator_pubkey.clone(),
            },
            inputs: vec![],
            outputs: vec![TxOut {
                value: Amount::from_zek(1000),
                owner: validator_addr,
            }],
            fee: Amount::from_zek(0),
            valid_until: 0,
        };
        let stake_block = wrap_block(
            0,
            vec![coinbase_tx(0, block_reward(0), validator_addr), stake_tx],
        );
        ledger.apply_block(&stake_block).unwrap();

        // Try to unstake with zero amount
        let validator_pubkey_bytes = validator_kp.verifying().to_bytes();
        let unstake_tx = Tx {
            version: 1,
            kind: TxKind::Unstake {
                validator_pubkey: validator_pubkey.clone(),
                amount: Amount::from_zek(0),
                destination,
            },
            inputs: vec![TxIn {
                prev_tx: stake_block.txs[0].id(),
                prev_idx: 0,
                pubkey: validator_pubkey_bytes.to_vec(),
                signature: vec![],
            }],
            outputs: vec![],
            fee: Amount::from_zek(0),
            valid_until: 0,
        };
        let hash = unstake_tx.signing_hash();
        let sig = validator_kp.sign(&hash.0);
        let unstake_tx = Tx {
            version: 1,
            kind: TxKind::Unstake {
                validator_pubkey: validator_pubkey.clone(),
                amount: Amount::from_zek(0),
                destination,
            },
            inputs: vec![TxIn {
                prev_tx: stake_block.txs[0].id(),
                prev_idx: 0,
                pubkey: validator_pubkey_bytes.to_vec(),
                signature: sig.to_bytes().to_vec(),
            }],
            outputs: vec![],
            fee: Amount::from_zek(0),
            valid_until: 0,
        };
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

        // Stake
        let stake_tx = Tx {
            version: 1,
            kind: TxKind::Stake {
                validator_pubkey: validator_pubkey.clone(),
            },
            inputs: vec![],
            outputs: vec![TxOut {
                value: Amount::from_zek(1000),
                owner: validator_addr,
            }],
            fee: Amount::from_zek(0),
            valid_until: 0,
        };
        let stake_block = wrap_block(
            0,
            vec![coinbase_tx(0, block_reward(0), validator_addr), stake_tx],
        );
        ledger.apply_block(&stake_block).unwrap();

        // Unstake to create an unbonding entry
        let validator_pubkey_bytes = validator_kp.verifying().to_bytes();
        let unstake_tx = Tx {
            version: 1,
            kind: TxKind::Unstake {
                validator_pubkey: validator_pubkey.clone(),
                amount: Amount::from_zek(500),
                destination,
            },
            inputs: vec![TxIn {
                prev_tx: stake_block.txs[0].id(),
                prev_idx: 0,
                pubkey: validator_pubkey_bytes.to_vec(),
                signature: vec![],
            }],
            outputs: vec![],
            fee: Amount::from_zek(0),
            valid_until: 0,
        };
        let hash = unstake_tx.signing_hash();
        let sig = validator_kp.sign(&hash.0);
        let unstake_tx = Tx {
            version: 1,
            kind: TxKind::Unstake {
                validator_pubkey: validator_pubkey.clone(),
                amount: Amount::from_zek(500),
                destination,
            },
            inputs: vec![TxIn {
                prev_tx: stake_block.txs[0].id(),
                prev_idx: 0,
                pubkey: validator_pubkey_bytes.to_vec(),
                signature: sig.to_bytes().to_vec(),
            }],
            outputs: vec![],
            fee: Amount::from_zek(0),
            valid_until: 0,
        };
        let unstake_block = wrap_block(
            1,
            vec![coinbase_tx(1, block_reward(1), validator_addr), unstake_tx],
        );
        ledger.apply_block(&unstake_block).unwrap();

        // Verify unbonding entry exists
        let queue = ledger.unbonding_queue.read();
        assert_eq!(queue.len(), 1);
        drop(queue);

        // Slash the validator's unbonding entries
        let slashed_count = ledger.slash_unbonding(&validator_pubkey).unwrap();
        assert_eq!(slashed_count, 1);

        // Verify unbonding entry was removed
        let queue = ledger.unbonding_queue.read();
        assert_eq!(queue.len(), 0);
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

    // -----------------------------------------------------------------------
    // S4 — Post-Quantum Hybrid Signature Tests (compiled with post-quantum feature)
    // -----------------------------------------------------------------------

    #[cfg(feature = "post-quantum")]
    #[test]
    fn hybrid_signature_transfer_is_accepted() {
        use zekko_crypto::hybrid::{Keypair as HybridKeypair, Signature as HybridSignature};

        let ledger = InMemoryLedger::new();
        let hybrid_kp = HybridKeypair::generate();
        let addr = hybrid_kp.address();

        // Coinbase to hybrid address (reward must include fee for valid_until > 0)
        let fee = Amount::from_zek(10);
        let cb = coinbase_tx(0, GENESIS_REWARD_ZEK + fee.0, addr);
        let cb_id = cb.id();

        // Build a transfer spending the coinbase with a hybrid signature
        let mut transfer = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![TxIn {
                prev_tx: cb_id,
                prev_idx: 0,
                pubkey: vec![],   // will fill: ed_pk || dil_pk
                signature: vec![], // will fill: 0x02 || ed_sig || dil_sig
            }],
            outputs: vec![TxOut {
                value: Amount::from_zek(GENESIS_REWARD_ZEK),
                owner: addr,
            }],
            fee,
            valid_until: 1_000,
        };

        // pubkey = ed_pk (32) || dil_pk (1952)
        let ed_pk = hybrid_kp.ed25519_pk();
        let dil_pk = hybrid_kp.dilithium_pk();
        let mut full_pk = Vec::with_capacity(32 + 1952);
        full_pk.extend_from_slice(&ed_pk);
        full_pk.extend_from_slice(&dil_pk);
        transfer.inputs[0].pubkey = full_pk;

        // Sign
        let hash = transfer.signing_hash();
        let sig = hybrid_kp.sign(&hash.0);
        let mut full_sig = Vec::with_capacity(1 + 64 + sig.dil.to_bytes().len());
        full_sig.push(0x02); // Hybrid version prefix
        full_sig.extend_from_slice(&sig.ed.to_bytes());
        full_sig.extend_from_slice(&sig.dil.to_bytes());
        transfer.inputs[0].signature = full_sig;

        let block = wrap_block(0, vec![cb, transfer]);
        let root = ledger.apply_block(&block).unwrap();
        assert_ne!(root, Hash::ZERO);
    }

    #[cfg(feature = "post-quantum")]
    #[test]
    fn hybrid_signature_rejects_tampered_ed_portion() {
        use zekko_crypto::hybrid::Keypair as HybridKeypair;
        use zekko_crypto::signing::Signatur as EdSignatur;

        let ledger = InMemoryLedger::new();
        let hybrid_kp = HybridKeypair::generate();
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
        let dil_pk = hybrid_kp.dilithium_pk();
        let mut full_pk = Vec::with_capacity(32 + 1952);
        full_pk.extend_from_slice(&ed_pk);
        full_pk.extend_from_slice(&dil_pk);
        transfer.inputs[0].pubkey = full_pk;

        let hash = transfer.signing_hash();
        let sig = hybrid_kp.sign(&hash.0);
        let mut full_sig = Vec::with_capacity(1 + 64 + sig.dil.to_bytes().len());
        full_sig.push(0x02);

        // Corrupt the Ed25519 portion
        let mut ed_bytes = sig.ed.to_bytes();
        ed_bytes[0] ^= 0xFF;
        full_sig.extend_from_slice(&ed_bytes);
        full_sig.extend_from_slice(&sig.dil.to_bytes());
        transfer.inputs[0].signature = full_sig;

        let block = wrap_block(0, vec![cb, transfer]);
        let err = ledger.apply_block(&block).unwrap_err();
        assert!(matches!(err, LedgerError::InvalidSignature { .. }));
    }

    #[cfg(feature = "post-quantum")]
    #[test]
    fn dilithium_only_transfer_is_accepted() {
        use zekko_crypto::dilithium::Keypair as DilKeypair;

        let ledger = InMemoryLedger::new();
        let dil_kp = DilKeypair::generate();
        let addr = Address::from_pubkey(&dil_kp.verifying().to_bytes());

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

        let dil_pk = dil_kp.verifying().to_bytes();
        transfer.inputs[0].pubkey = dil_pk;

        let hash = transfer.signing_hash();
        let sig = dil_kp.sign(&hash.0);
        let mut full_sig = Vec::with_capacity(1 + sig.to_bytes().len());
        full_sig.push(0x03); // DilithiumOnly version prefix
        full_sig.extend_from_slice(&sig.to_bytes());
        transfer.inputs[0].signature = full_sig;

        let block = wrap_block(0, vec![cb, transfer]);
        let root = ledger.apply_block(&block).unwrap();
        assert_ne!(root, Hash::ZERO);
    }

    #[cfg(feature = "post-quantum")]
    #[test]
    fn dilithium_only_rejects_tampered_sig() {
        use zekko_crypto::dilithium::Keypair as DilKeypair;

        let ledger = InMemoryLedger::new();
        let dil_kp = DilKeypair::generate();
        let addr = Address::from_pubkey(&dil_kp.verifying().to_bytes());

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

        let dil_pk = dil_kp.verifying().to_bytes();
        transfer.inputs[0].pubkey = dil_pk;

        let hash = transfer.signing_hash();
        let sig = dil_kp.sign(&hash.0);
        let mut full_sig = Vec::with_capacity(1 + sig.to_bytes().len());
        full_sig.push(0x03);

        // Tamper with the signature
        let mut sig_bytes = sig.to_bytes();
        sig_bytes[0] ^= 0xFF;
        full_sig.extend_from_slice(&sig_bytes);
        transfer.inputs[0].signature = full_sig;

        let block = wrap_block(0, vec![cb, transfer]);
        let err = ledger.apply_block(&block).unwrap_err();
        assert!(matches!(err, LedgerError::InvalidSignature { .. }));
    }
}

#[cfg(feature = "persistent")]
pub mod persistent;
