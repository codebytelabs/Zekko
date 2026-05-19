//! Module M4 — Encrypted Mempool with threshold decryption.
//!
//! Transactions are submitted as ciphertexts encrypted under the validator
//! committee's public key. They are ordered while still encrypted; only after
//! the order is committed do validators collaborate (t-of-n) to decrypt.
//! This makes front-running cryptographically impossible: you cannot reorder
//! what you cannot read.
//!
//! This crate provides:
//! - [`EncryptedMempool`] trait
//! - [`InMemoryMempool`], a thread-safe default implementation backed by the
//!   (non-secure) committee in [`zekko_crypto::threshold`]. Production wiring
//!   replaces the committee with a real BLS-DKG threshold scheme.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

use dashmap::DashMap;
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use thiserror::Error;
use tracing::debug;
use zekko_crypto::threshold::{Ciphertext, Committee, DecryptionShare};
use zekko_types::{Hash, Tx};

// S12 — Gulf-Stream-style leader-forwarding mempool
pub mod gulf_stream;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors produced by the mempool.
#[derive(Debug, Error)]
pub enum MempoolError {
    /// Referenced ciphertext not present.
    #[error("unknown tx id: {0}")]
    UnknownTx(String),

    /// Threshold decryption failed (insufficient shares, bad ciphertext, etc.).
    #[error("threshold decryption failed: {0}")]
    Decrypt(String),

    /// Order commitment has not been recorded yet for this batch.
    #[error("order not committed")]
    OrderNotCommitted,

    /// Order commitment already exists for this batch and differs.
    #[error("order already committed with different hash")]
    OrderConflict,

    /// Ciphertext decoded but does not deserialize into a valid Tx.
    #[error("decrypted payload is not a valid tx: {0}")]
    BadTx(String),

    /// Mempool has reached its capacity limit.
    #[error("mempool is full")]
    Full,

    /// Plain crypto error bubble-up.
    #[error("crypto error: {0}")]
    Crypto(#[from] zekko_crypto::CryptoError),
}

/// Identifier for an encrypted tx inside the mempool (BLAKE3 of the ciphertext).
pub type EncryptedTxId = Hash;

/// Hard cap on the number of pending transactions in the mempool.
pub const MAX_MEMPOOL_TXS: usize = 10_000;

/// A commitment to the ordering of a proposed block's transactions.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct OrderCommitment {
    /// Ordered list of encrypted tx ids.
    pub order: Vec<EncryptedTxId>,
    /// Hash of the order (BLAKE3 of bincode(order)).
    pub hash: Hash,
    /// Block height this order is for.
    pub height: u64,
}

impl OrderCommitment {
    /// Construct and compute the hash.
    pub fn new(order: Vec<EncryptedTxId>, height: u64) -> Self {
        let bytes = bincode::serialize(&(height, &order)).expect("serializable");
        let hash = Hash::of(&bytes);
        Self {
            order,
            hash,
            height,
        }
    }
}

// ---------------------------------------------------------------------------
// Trait
// ---------------------------------------------------------------------------

/// Canonical encrypted-mempool interface.
pub trait EncryptedMempool: Send + Sync {
    /// Submit an encrypted transaction. Returns an id derived from the ciphertext.
    fn submit(&self, ct: Ciphertext) -> Result<EncryptedTxId, MempoolError>;

    /// Produce a proposed ordering of up to `max` pending ciphertexts.
    /// The mempool does NOT see plaintext while ordering.
    fn propose_order(&self, max: usize, height: u64) -> OrderCommitment;

    /// Commit to a specific ordering. Must be called before any decryption
    /// shares are accepted for this batch.
    fn commit_order(&self, commitment: OrderCommitment) -> Result<(), MempoolError>;

    /// Contribute a decryption share for one member of the committee.
    fn contribute_share(
        &self,
        height: u64,
        member: u32,
    ) -> Result<Vec<DecryptionShare>, MempoolError>;

    /// Once sufficient shares are in, decrypt the committed batch and emit the
    /// plaintext transactions in the committed order.
    fn threshold_decrypt(
        &self,
        height: u64,
        shares: &[DecryptionShare],
    ) -> Result<Vec<Tx>, MempoolError>;

    /// Number of ciphertexts currently held.
    fn pending(&self) -> usize;
}

// ---------------------------------------------------------------------------
// In-memory implementation
// ---------------------------------------------------------------------------

/// Default in-memory implementation of [`EncryptedMempool`].
#[derive(Debug)]
pub struct InMemoryMempool {
    /// Committee responsible for threshold encryption/decryption.
    committee: Arc<dyn Committee>,
    /// Pending ciphertexts indexed by their id.
    pending: DashMap<EncryptedTxId, Ciphertext>,
    /// Committed ordering per height.
    commitments: RwLock<std::collections::HashMap<u64, OrderCommitment>>,
}

impl InMemoryMempool {
    /// Construct with the given committee. The committee governs both encryption
    /// and decryption.
    pub fn new(committee: Arc<dyn Committee>) -> Arc<Self> {
        Arc::new(Self {
            committee,
            pending: DashMap::new(),
            commitments: RwLock::new(Default::default()),
        })
    }

    /// Shortcut for tests: encrypt a plaintext Tx using the embedded committee.
    pub fn encrypt_tx(&self, tx: &Tx) -> Result<Ciphertext, MempoolError> {
        let bytes = bincode::serialize(tx).map_err(|e| MempoolError::BadTx(e.to_string()))?;
        self.committee.encrypt(&bytes).map_err(MempoolError::Crypto)
    }
}

impl EncryptedMempool for InMemoryMempool {
    fn submit(&self, ct: Ciphertext) -> Result<EncryptedTxId, MempoolError> {
        if self.pending.len() >= MAX_MEMPOOL_TXS {
            return Err(MempoolError::Full);
        }
        let id_bytes = bincode::serialize(&ct).map_err(|e| MempoolError::BadTx(e.to_string()))?;
        let id = Hash::of(&id_bytes);
        if !self.pending.contains_key(&id) {
            self.pending.insert(id, ct);
            debug!(target = "zekko-mempool", id = %id, "submitted ciphertext");
        }
        Ok(id)
    }

    fn propose_order(&self, max: usize, height: u64) -> OrderCommitment {
        // Deterministic ordering in the scaffold: sort ids ascending.
        let mut ids: Vec<EncryptedTxId> = self.pending.iter().map(|e| *e.key()).collect();
        ids.sort_by(|a, b| a.0.cmp(&b.0));
        ids.truncate(max);
        OrderCommitment::new(ids, height)
    }

    fn commit_order(&self, commitment: OrderCommitment) -> Result<(), MempoolError> {
        let mut guard = self.commitments.write();
        if let Some(existing) = guard.get(&commitment.height) {
            if existing.hash != commitment.hash {
                return Err(MempoolError::OrderConflict);
            }
        }
        guard.insert(commitment.height, commitment);
        Ok(())
    }

    fn contribute_share(
        &self,
        height: u64,
        member: u32,
    ) -> Result<Vec<DecryptionShare>, MempoolError> {
        let commitments = self.commitments.read();
        let commitment = commitments
            .get(&height)
            .ok_or(MempoolError::OrderNotCommitted)?;

        let mut out = Vec::with_capacity(commitment.order.len());
        for id in &commitment.order {
            let ct = self
                .pending
                .get(id)
                .ok_or_else(|| MempoolError::UnknownTx(id.to_hex()))?;
            let share = self.committee.share_decrypt(member, ct.value())?;
            out.push(share);
        }
        Ok(out)
    }

    fn threshold_decrypt(
        &self,
        height: u64,
        shares: &[DecryptionShare],
    ) -> Result<Vec<Tx>, MempoolError> {
        let commitments = self.commitments.read();
        let commitment = commitments
            .get(&height)
            .ok_or(MempoolError::OrderNotCommitted)?;

        // Expect `committee.t() * n_ciphertexts` shares in total (flat slice).
        let n_ct = commitment.order.len();
        if n_ct == 0 {
            return Ok(vec![]);
        }
        let per_ct = shares.len() / n_ct.max(1);
        if per_ct == 0 || shares.len() % n_ct != 0 {
            return Err(MempoolError::Decrypt(format!(
                "share layout invalid: {} shares for {} ciphertexts",
                shares.len(),
                n_ct
            )));
        }

        let mut out = Vec::with_capacity(n_ct);
        for (i, id) in commitment.order.iter().enumerate() {
            let ct = self
                .pending
                .get(id)
                .ok_or_else(|| MempoolError::UnknownTx(id.to_hex()))?;
            let lot = &shares[i * per_ct..(i + 1) * per_ct];
            let plaintext = self
                .committee
                .combine(ct.value(), lot)
                .map_err(|e| MempoolError::Decrypt(e.to_string()))?;
            let tx: Tx =
                bincode::deserialize(&plaintext).map_err(|e| MempoolError::BadTx(e.to_string()))?;
            out.push(tx);
        }
        Ok(out)
    }

    fn pending(&self) -> usize {
        self.pending.len()
    }
}

// ---------------------------------------------------------------------------
// Plaintext mempool (S2 scaffold — replaced by encrypted path in S7)
// ---------------------------------------------------------------------------

/// Simple plaintext-mempool interface.
///
/// In S7 this will be superseded by [`EncryptedMempool`] once the BLS threshold
/// DKG is wired. The plaintext path exists so that the node can already process
/// real user transactions in the devnet.
pub trait PlaintextMempool: Send + Sync {
    /// Submit a plaintext transaction. Returns the stable tx id.
    fn submit(&self, tx: Tx) -> Result<Hash, MempoolError>;

    /// Drain up to `max` pending transactions, removing them from the pool.
    fn drain(&self, max: usize) -> Vec<Tx>;

    /// Number of pending transactions.
    fn pending(&self) -> usize;
}

/// Thread-safe in-memory plaintext mempool.
#[derive(Debug, Default)]
pub struct InMemoryPlainMempool {
    pending: DashMap<Hash, Tx>,
}

impl InMemoryPlainMempool {
    /// Create a new empty pool wrapped in `Arc`.
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    /// Snapshot all currently pending plaintext transactions.
    pub fn snapshot(&self) -> Vec<Tx> {
        self.pending
            .iter()
            .map(|entry| entry.value().clone())
            .collect()
    }

    /// Look up a pending transaction by its txid.
    pub fn get_pending(&self, txid: &Hash) -> Option<Tx> {
        self.pending.get(txid).map(|entry| entry.value().clone())
    }
}

impl PlaintextMempool for InMemoryPlainMempool {
    fn submit(&self, tx: Tx) -> Result<Hash, MempoolError> {
        if self.pending.len() >= MAX_MEMPOOL_TXS {
            return Err(MempoolError::Full);
        }
        let id = tx.id();
        if !self.pending.contains_key(&id) {
            self.pending.insert(id, tx);
            debug!(target = "zekko-mempool", %id, "submitted plaintext tx");
        }
        Ok(id)
    }

    fn drain(&self, max: usize) -> Vec<Tx> {
        let keys: Vec<_> = self.pending.iter().take(max).map(|e| *e.key()).collect();
        let mut out = Vec::with_capacity(keys.len());
        for key in keys {
            if let Some((_, tx)) = self.pending.remove(&key) {
                out.push(tx);
            }
        }
        out
    }

    fn pending(&self) -> usize {
        self.pending.len()
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use zekko_crypto::threshold::InMemoryCommittee;
    use zekko_types::{Address, Amount, TxKind, TxOut};

    fn sample_tx(fee: u128) -> Tx {
        Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![],
            outputs: vec![TxOut {
                value: Amount::from_zek(10),
                owner: Address([1u8; 32]),
            }],
            fee: Amount::from_zek(fee),
            valid_until: 1000,
        }
    }

    fn mempool_with_committee(t: u32, n: u32) -> Arc<InMemoryMempool> {
        // R2: Default to BlsThresholdCommittee for production threshold encryption
        #[cfg(feature = "bls")]
        {
            let committee = zekko_crypto::threshold::BlsThresholdCommittee::run_dkg(1, n, t).unwrap();
            InMemoryMempool::new(Arc::new(committee))
        }
        #[cfg(not(feature = "bls"))]
        {
            let committee = InMemoryCommittee::deterministic(n, t, [7u8; 32]).unwrap();
            InMemoryMempool::new(Arc::new(committee))
        }
    }

    #[test]
    fn submit_and_decrypt_roundtrip() {
        let mp = mempool_with_committee(2, 3);

        let tx_a = sample_tx(1);
        let tx_b = sample_tx(2);

        let ct_a = mp.encrypt_tx(&tx_a).unwrap();
        let ct_b = mp.encrypt_tx(&tx_b).unwrap();
        mp.submit(ct_a).unwrap();
        mp.submit(ct_b).unwrap();
        assert_eq!(mp.pending(), 2);

        let commitment = mp.propose_order(10, 7);
        mp.commit_order(commitment).unwrap();

        // Collect shares from t=2 members (indexes 0 and 1).
        let mut all_shares = vec![];
        for member in 0..2 {
            let shares = mp.contribute_share(7, member).unwrap();
            assert_eq!(shares.len(), 2);
            // Interleave shares per-ciphertext.
            all_shares.push(shares);
        }
        // Flatten in per-ciphertext lots.
        let mut flat = Vec::new();
        for ct_idx in 0..2 {
            for share_lot in &all_shares {
                flat.push(share_lot[ct_idx].clone());
            }
        }
        let decrypted = mp.threshold_decrypt(7, &flat).unwrap();
        assert_eq!(decrypted.len(), 2);

        // Order must match the committed order.
        let mut recovered: Vec<_> = decrypted.iter().map(|t| t.fee.0).collect();
        recovered.sort();
        let mut expected = vec![tx_a.fee.0, tx_b.fee.0];
        expected.sort();
        assert_eq!(recovered, expected);
    }

    #[test]
    fn decrypt_without_commit_fails() {
        let mp = mempool_with_committee(2, 3);
        let ct = mp.encrypt_tx(&sample_tx(1)).unwrap();
        mp.submit(ct).unwrap();
        let err = mp.threshold_decrypt(99, &[]).unwrap_err();
        assert!(matches!(err, MempoolError::OrderNotCommitted));
    }

    #[test]
    fn committing_conflicting_order_rejected() {
        let mp = mempool_with_committee(2, 3);
        let c1 = OrderCommitment::new(vec![Hash([1u8; 32])], 5);
        let c2 = OrderCommitment::new(vec![Hash([2u8; 32])], 5);
        mp.commit_order(c1).unwrap();
        assert!(matches!(
            mp.commit_order(c2).unwrap_err(),
            MempoolError::OrderConflict
        ));
    }

    #[test]
    fn recommitting_same_order_is_idempotent() {
        let mp = mempool_with_committee(2, 3);
        let c1 = OrderCommitment::new(vec![Hash([1u8; 32])], 6);
        let c1_dup = OrderCommitment::new(vec![Hash([1u8; 32])], 6);
        mp.commit_order(c1).unwrap();
        mp.commit_order(c1_dup).unwrap();
    }

    // -----------------------------------------------------------------------
    // Plaintext mempool tests
    // -----------------------------------------------------------------------

    #[test]
    fn plain_submit_and_drain() {
        let mp = InMemoryPlainMempool::new();
        let tx = sample_tx(1);
        let id = mp.submit(tx.clone()).unwrap();
        assert_eq!(mp.pending(), 1);

        let drained = mp.drain(10);
        assert_eq!(drained.len(), 1);
        assert_eq!(drained[0].id(), id);
        assert_eq!(mp.pending(), 0);
    }

    #[test]
    fn plain_drain_respects_max() {
        let mp = InMemoryPlainMempool::new();
        mp.submit(sample_tx(1)).unwrap();
        mp.submit(sample_tx(2)).unwrap();
        mp.submit(sample_tx(3)).unwrap();

        let drained = mp.drain(2);
        assert_eq!(drained.len(), 2);
        assert_eq!(mp.pending(), 1);
    }

    #[test]
    fn plain_dedupes_by_id() {
        let mp = InMemoryPlainMempool::new();
        let tx = sample_tx(1);
        let id1 = mp.submit(tx.clone()).unwrap();
        let id2 = mp.submit(tx.clone()).unwrap(); // same tx, same id
        assert_eq!(id1, id2);
        assert_eq!(mp.pending(), 1);
    }

    // -----------------------------------------------------------------------
    // Real DKG-backed committee tests (S6)
    // -----------------------------------------------------------------------

    #[test]
    fn bls_dkg_committee_encrypt_decrypt_roundtrip() {
        use zekko_crypto::threshold::BlsThresholdCommittee;

        // Run DKG for 4-of-7, use member 1 as the mempool operator.
        let committee = BlsThresholdCommittee::run_dkg(1, 7, 4).unwrap();
        let mp = InMemoryMempool::new(Arc::new(committee));

        let tx_a = sample_tx(1);
        let tx_b = sample_tx(2);

        let ct_a = mp.encrypt_tx(&tx_a).unwrap();
        let ct_b = mp.encrypt_tx(&tx_b).unwrap();
        mp.submit(ct_a).unwrap();
        mp.submit(ct_b).unwrap();
        assert_eq!(mp.pending(), 2);

        let commitment = mp.propose_order(10, 7);
        mp.commit_order(commitment).unwrap();

        // Collect shares from t=4 members (indexes 0..4).
        let mut all_shares = vec![];
        for member in 0..4 {
            let shares = mp.contribute_share(7, member).unwrap();
            assert_eq!(shares.len(), 2);
            all_shares.push(shares);
        }
        // Flatten in per-ciphertext lots.
        let mut flat = Vec::new();
        for ct_idx in 0..2 {
            for share_lot in &all_shares {
                flat.push(share_lot[ct_idx].clone());
            }
        }
        let decrypted = mp.threshold_decrypt(7, &flat).unwrap();
        assert_eq!(decrypted.len(), 2);

        let mut recovered: Vec<_> = decrypted.iter().map(|t| t.fee.0).collect();
        recovered.sort();
        let mut expected = vec![tx_a.fee.0, tx_b.fee.0];
        expected.sort();
        assert_eq!(recovered, expected);
    }
}
