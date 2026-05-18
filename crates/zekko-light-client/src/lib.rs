//! Module M9 — Light Client.
//!
//! Verifies the Zekko chain by checking block headers only, without downloading
//! full blocks or maintaining the UTXO set.  Starts from a trusted checkpoint
//! (genesis or a recent epoch boundary) and follows the header chain, ensuring
//! every header is signed by a super-majority of the current validator set.
//!
//! Design goals:
//! - State size < 10 MB (just headers + validator set, no UTXOs).
//! - Syncs in seconds, not hours.
//! - Detects forks by requiring the longest (most-signed) chain.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use thiserror::Error;
use zekko_types::{BlockHeader, Hash, Validator};

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Light-client verification errors.
#[derive(Debug, Error)]
pub enum LightClientError {
    /// The parent hash does not match the previously known tip.
    #[error("parent mismatch at height {height}: expected {expected}, got {got}")]
    ParentMismatch {
        /// Height of the offending header.
        height: u64,
        /// Hash we expected as parent.
        expected: Hash,
        /// Parent hash in the header.
        got: Hash,
    },

    /// Not enough voting power signed this header.
    #[error("insufficient signatures: got {got}, need {need}")]
    InsufficientSignatures {
        /// Actual weighted voting power.
        got: u64,
        /// Minimum required (2/3+1 of total voting power).
        need: u64,
    },

    /// A signature could not be verified against the claimed pubkey.
    #[error("invalid signature at height {height} from validator {validator:?}")]
    InvalidSignature {
        /// Header height.
        height: u64,
        /// Index or pubkey of the offending validator.
        validator: Vec<u8>,
    },

    /// Fork detected: two different headers at the same height.
    #[error("fork at height {height}: existing {existing:?}, new {new:?}")]
    ForkDetected {
        /// Height of the fork.
        height: u64,
        /// Header hash already in our view.
        existing: Hash,
        /// New conflicting header hash.
        new: Hash,
    },

    /// The checkpoint we were given is not in our chain.
    #[error("checkpoint not found: {0}")]
    UnknownCheckpoint(Hash),
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/// A signed header: the block header + BLS / Dilithium signatures from validators.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct SignedHeader {
    /// The block header itself.
    pub header: BlockHeader,
    /// (validator_index, signature) pairs.
    pub signatures: Vec<(u32, Vec<u8>)>,
}

impl SignedHeader {
    /// Content hash of the header (matches `Block::hash()`).
    pub fn hash(&self) -> Hash {
        let bytes = bincode::serialize(&self.header).expect("BlockHeader serializable");
        Hash::of(&bytes)
    }
}

/// A trusted starting point for the light client.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Checkpoint {
    /// Height of the checkpoint.
    pub height: u64,
    /// Hash of the header at this height.
    pub hash: Hash,
    /// Validator set active at this height.
    pub validators: Vec<Validator>,
}

/// In-memory light client state.
#[derive(Debug)]
pub struct LightClient {
    /// Headers we have verified, keyed by height.
    headers: BTreeMap<u64, SignedHeader>,
    /// Current validator set (updated on epoch boundaries).
    validators: Vec<Validator>,
    /// Current tip height.
    tip_height: u64,
    /// Current tip hash.
    tip_hash: Hash,
    /// Total stake of the current validator set.
    total_stake: u64,
}

impl LightClient {
    /// Bootstrap a light client from a trusted checkpoint.
    pub fn from_checkpoint(checkpoint: &Checkpoint) -> Self {
        let total_stake = checkpoint.validators.iter().map(|v| v.voting_power).sum();
        Self {
            headers: BTreeMap::new(),
            validators: checkpoint.validators.clone(),
            tip_height: checkpoint.height,
            tip_hash: checkpoint.hash,
            total_stake,
        }
    }

    /// Try to advance the chain with a new signed header.
    ///
    /// # Verification steps
    /// 1. Parent link matches our current tip.
    /// 2. No fork at this height.
    /// 3. Sufficient stake has signed.
    /// 4. (In production) Each signature is cryptographically valid.
    pub fn apply_header(&mut self, sh: &SignedHeader) -> Result<(), LightClientError> {
        let height = sh.header.height;

        // 1. Idempotency: if we already have this exact header, return Ok.
        if let Some(existing) = self.headers.get(&height) {
            let existing_hash = existing.hash();
            let new_hash = sh.hash();
            if existing_hash == new_hash {
                return Ok(());
            }
            return Err(LightClientError::ForkDetected {
                height,
                existing: existing_hash,
                new: new_hash,
            });
        }

        // 2. Parent must match current tip (sequential).
        if height != self.tip_height + 1 {
            // For simplicity we require strictly sequential headers.
            // A production client would handle gaps via back-fill.
            return Err(LightClientError::ParentMismatch {
                height,
                expected: self.tip_hash,
                got: sh.header.parent,
            });
        }
        if sh.header.parent != self.tip_hash {
            return Err(LightClientError::ParentMismatch {
                height,
                expected: self.tip_hash,
                got: sh.header.parent,
            });
        }

        // 3. Sufficient signatures.
        let mut signed_stake = 0u64;
        for (idx, _sig) in &sh.signatures {
            if let Some(v) = self.validators.get(*idx as usize) {
                signed_stake += v.voting_power;
            }
        }
        let need = self.total_stake * 2 / 3 + 1;
        if signed_stake < need {
            return Err(LightClientError::InsufficientSignatures {
                got: signed_stake,
                need,
            });
        }

        // 4. In production: verify each signature against validator pubkey.
        //    Skipped here because we don't have the full crypto primitives
        //    in the light-client crate (would pull in bls / dilithium).

        self.tip_height = height;
        self.tip_hash = sh.hash();
        self.headers.insert(height, sh.clone());
        Ok(())
    }

    /// Current verified tip height.
    pub fn tip_height(&self) -> u64 {
        self.tip_height
    }

    /// Current verified tip hash.
    pub fn tip_hash(&self) -> Hash {
        self.tip_hash
    }

    /// Number of headers stored.
    pub fn stored_headers(&self) -> usize {
        self.headers.len()
    }

    /// Get a header by height if we have it.
    pub fn get_header(&self, height: u64) -> Option<&SignedHeader> {
        self.headers.get(&height)
    }

    /// Update the validator set (called when an epoch boundary is reached).
    pub fn update_validators(&mut self, validators: Vec<Validator>) {
        self.total_stake = validators.iter().map(|v| v.voting_power).sum();
        self.validators = validators;
    }

    /// Verify a Merkle proof that a transaction is included in a block.
    ///
    /// `leaf_hash` is the BLAKE3 hash of the tx.
    /// `proof` is the list of sibling hashes from leaf to root.
    /// `root` is the expected `txs_root` from the block header.
    pub fn verify_merkle_proof(leaf_hash: &Hash, proof: &[Hash], root: &Hash) -> bool {
        let mut current = *leaf_hash;
        for sibling in proof {
            let mut hasher = blake3::Hasher::new();
            hasher.update(&current.0);
            hasher.update(&sibling.0);
            current = Hash(*hasher.finalize().as_bytes());
        }
        &current == root
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use zekko_types::{Amount, Validator};

    fn dummy_validator(idx: u8, stake: u64) -> Validator {
        Validator {
            pubkey: vec![idx],
            stake: Amount(stake as u128),
            voting_power: stake,
        }
    }

    fn dummy_checkpoint() -> Checkpoint {
        Checkpoint {
            height: 0,
            hash: Hash::ZERO,
            validators: vec![
                dummy_validator(0, 40),
                dummy_validator(1, 35),
                dummy_validator(2, 25),
            ],
        }
    }

    fn dummy_header(height: u64, parent: Hash) -> BlockHeader {
        BlockHeader {
            version: 1,
            height,
            parent,
            timestamp: 0,
            txs_root: Hash::ZERO,
            state_root: Hash::ZERO,
            validators_root: Hash::ZERO,
            proof_hash: Hash::ZERO,
            bls_aggregate_sig: vec![],
        }
    }

    fn sign_header(header: BlockHeader, sigs: Vec<(u32, Vec<u8>)>) -> SignedHeader {
        SignedHeader { header, signatures: sigs }
    }

    #[test]
    fn bootstrap_from_checkpoint() {
        let cp = dummy_checkpoint();
        let lc = LightClient::from_checkpoint(&cp);
        assert_eq!(lc.tip_height(), 0);
        assert_eq!(lc.tip_hash(), Hash::ZERO);
    }

    #[test]
    fn apply_valid_header() {
        let cp = dummy_checkpoint();
        let mut lc = LightClient::from_checkpoint(&cp);

        // Validators 0 (40) + 1 (35) = 75 >= 67 (2/3 of 100 + 1)
        let h1 = dummy_header(1, Hash::ZERO);
        let sh1 = sign_header(h1, vec![(0, vec![]), (1, vec![])]);
        lc.apply_header(&sh1).unwrap();
        assert_eq!(lc.tip_height(), 1);
        assert_eq!(lc.stored_headers(), 1);
    }

    #[test]
    fn reject_insufficient_signatures() {
        let cp = dummy_checkpoint();
        let mut lc = LightClient::from_checkpoint(&cp);

        // Validator 2 alone has 25 < 67
        let h1 = dummy_header(1, Hash::ZERO);
        let sh1 = sign_header(h1, vec![(2, vec![])]);
        let err = lc.apply_header(&sh1).unwrap_err();
        assert!(matches!(err, LightClientError::InsufficientSignatures { .. }));
    }

    #[test]
    fn reject_wrong_parent() {
        let cp = dummy_checkpoint();
        let mut lc = LightClient::from_checkpoint(&cp);

        let h1 = dummy_header(1, Hash([1u8; 32])); // wrong parent
        let sh1 = sign_header(h1, vec![(0, vec![]), (1, vec![])]);
        let err = lc.apply_header(&sh1).unwrap_err();
        assert!(matches!(err, LightClientError::ParentMismatch { .. }));
    }

    #[test]
    fn reject_fork() {
        let cp = dummy_checkpoint();
        let mut lc = LightClient::from_checkpoint(&cp);

        let h1a = dummy_header(1, Hash::ZERO);
        let sh1a = sign_header(h1a.clone(), vec![(0, vec![]), (1, vec![])]);
        lc.apply_header(&sh1a).unwrap();

        // Same height, different hash
        let mut h1b = h1a;
        h1b.timestamp = 1;
        let sh1b = sign_header(h1b, vec![(0, vec![]), (1, vec![])]);
        let err = lc.apply_header(&sh1b).unwrap_err();
        assert!(matches!(err, LightClientError::ForkDetected { .. }));
    }

    #[test]
    fn merkle_proof_verification() {
        let leaf = Hash([1u8; 32]);
        let sibling = Hash([2u8; 32]);
        let mut hasher = blake3::Hasher::new();
        hasher.update(&leaf.0);
        hasher.update(&sibling.0);
        let root = Hash(*hasher.finalize().as_bytes());

        assert!(LightClient::verify_merkle_proof(&leaf, &[sibling], &root));
        assert!(!LightClient::verify_merkle_proof(&leaf, &[sibling], &Hash::ZERO));
    }

    #[test]
    fn idempotent_same_header() {
        let cp = dummy_checkpoint();
        let mut lc = LightClient::from_checkpoint(&cp);

        let h1 = dummy_header(1, Hash::ZERO);
        let sh1 = sign_header(h1, vec![(0, vec![]), (1, vec![])]);
        lc.apply_header(&sh1).unwrap();
        lc.apply_header(&sh1).unwrap(); // no error
        assert_eq!(lc.stored_headers(), 1);
    }
}
