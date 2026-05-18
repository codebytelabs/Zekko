//! Solana-style Turbine block propagation.
//!
//! A block is split into FEC shreds, then propagated down a shuffled
//! validator tree so bandwidth scales O(log N) per node.

use crate::fec::{decode_block, encode_block, FecConfig};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use zekko_types::Hash;

/// A single shred of a block.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Shred {
    /// Block hash this shred belongs to.
    pub block_hash: Hash,
    /// Index of this shred (0..total-1).
    pub index: u32,
    /// Total number of shreds.
    pub total: u32,
    /// FEC config used to create this shred.
    pub data_shards: u32,
    /// Payload bytes.
    pub data: Vec<u8>,
    /// Leader signature over (block_hash || index || data).
    pub signature: Vec<u8>,
}

impl Shred {
    /// Compute the signing message for this shred.
    pub fn signing_message(&self) -> Vec<u8> {
        let mut msg = Vec::with_capacity(32 + 4 + self.data.len());
        msg.extend_from_slice(&self.block_hash.0);
        msg.extend_from_slice(&self.index.to_le_bytes());
        msg.extend_from_slice(&self.data);
        msg
    }
}

/// Result of shredding a block.
#[derive(Clone, Debug)]
pub struct ShredSet {
    /// Block hash.
    pub block_hash: Hash,
    /// All shreds (data + parity).
    pub shreds: Vec<Shred>,
    /// FEC parameters.
    pub config: FecConfig,
}

/// Shred a serialized block into FEC-encoded shreds.
///
/// `sign_fn` should produce a signature over the shred's signing message.
pub fn shred_block<F>(
    block_hash: Hash,
    block_bytes: &[u8],
    config: &FecConfig,
    mut sign_fn: F,
) -> Result<ShredSet, crate::fec::FecError>
where
    F: FnMut(&[u8]) -> Vec<u8>,
{
    let shards = encode_block(block_bytes, config)?;
    let total = shards.len() as u32;
    let data_shards = config.data_shards as u32;

    let shreds: Vec<Shred> = shards
        .into_iter()
        .enumerate()
        .map(|(idx, data)| {
            let index = idx as u32;
            let shred = Shred {
                block_hash,
                index,
                total,
                data_shards,
                data,
                signature: vec![], // filled below
            };
            let sig = sign_fn(&shred.signing_message());
            Shred { signature: sig, ..shred }
        })
        .collect();

    Ok(ShredSet {
        block_hash,
        shreds,
        config: *config,
    })
}

/// Reassemble a block from a collection of received shreds.
///
/// Returns `Ok(block_bytes)` if enough shreds are present.
/// Returns `Err` if reconstruction fails.
pub fn reassemble_block(
    _block_hash: Hash,
    shreds: &mut [Option<Shred>],
    config: &FecConfig,
) -> Result<Vec<u8>, crate::fec::FecError> {
    let total = config.total_shards();
    let mut shard_vec: Vec<Option<Vec<u8>>> = vec![None; total];

    for shred_opt in shreds.iter_mut() {
        if let Some(shred) = shred_opt {
            let idx = shred.index as usize;
            if idx < total {
                shard_vec[idx] = Some(std::mem::take(&mut shred.data));
            }
        }
    }

    let bytes = decode_block(&mut shard_vec, config)?;

    // Trim trailing zeros that were padding in the last shard.
    // Since we don't store the exact original length in the Shred,
    // we keep the full decoded buffer and let the caller handle framing.
    // A real implementation would prepend a 4-byte length prefix.
    Ok(bytes)
}

/// A validator tree for deterministic fanout.
///
/// Given a sorted list of validator pubkeys and a slot seed, the tree
/// is shuffled so each slot gets a different topology (sybil resistance).
#[derive(Clone, Debug)]
pub struct ValidatorTree {
    /// Ordered list of validator pubkeys (after shuffle).
    pub validators: Vec<Vec<u8>>,
    /// Number of children per node (fanout).
    pub fanout: usize,
}

impl ValidatorTree {
    /// Build a tree from validators shuffled by slot seed.
    pub fn new(mut validators: Vec<Vec<u8>>, slot_seed: u64, fanout: usize) -> Self {
        // Fisher-Yates shuffle using the slot seed as a simple PRNG
        let mut seed = slot_seed;
        for i in (1..validators.len()).rev() {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
            let j = (seed % (i as u64 + 1)) as usize;
            validators.swap(i, j);
        }
        Self { validators, fanout }
    }

    /// Number of validators.
    pub fn len(&self) -> usize {
        self.validators.len()
    }

    /// True if no validators.
    pub fn is_empty(&self) -> bool {
        self.validators.is_empty()
    }

    /// Get the index of a validator by pubkey (after shuffle).
    pub fn index_of(&self, pubkey: &[u8]) -> Option<usize> {
        self.validators.iter().position(|v| v == pubkey)
    }

    /// Return the children indices of a given node index.
    pub fn children(&self, idx: usize) -> Vec<usize> {
        let start = idx * self.fanout + 1;
        let end = ((idx + 1) * self.fanout + 1).min(self.len());
        (start..end).collect()
    }

    /// Return the parent index of a given node index.
    pub fn parent(&self, idx: usize) -> Option<usize> {
        if idx == 0 {
            None
        } else {
            Some((idx - 1) / self.fanout)
        }
    }

    /// Which shreds should this validator receive?
    ///
    /// Each validator is responsible for a contiguous slice of shreds,
    /// wrapping around if there are more shreds than validators.
    pub fn shred_indices_for(&self, idx: usize, total_shreds: usize) -> Vec<usize> {
        if self.is_empty() {
            return vec![];
        }
        let shreds_per_node = total_shreds / self.len();
        let remainder = total_shreds % self.len();
        let start = idx * shreds_per_node + idx.min(remainder);
        let extra = if idx < remainder { 1 } else { 0 };
        let end = start + shreds_per_node + extra;
        (start..end).collect()
    }
}

/// Map from block hash to received shreds (for reconstruction tracking).
#[derive(Clone, Debug, Default)]
pub struct ShredBuffer {
    /// block_hash -> index -> shred
    inner: HashMap<Hash, HashMap<u32, Shred>>,
}

impl ShredBuffer {
    /// Create a new empty buffer.
    pub fn new() -> Self {
        Self {
            inner: HashMap::new(),
        }
    }

    /// Insert a received shred.
    pub fn insert(&mut self, shred: Shred) {
        self.inner
            .entry(shred.block_hash)
            .or_default()
            .insert(shred.index, shred);
    }

    /// How many unique shreds do we have for this block?
    pub fn count(&self, block_hash: &Hash) -> usize {
        self.inner.get(block_hash).map(|m| m.len()).unwrap_or(0)
    }

    /// Try to reassemble the block if we have enough shreds.
    pub fn try_reassemble(
        &mut self,
        block_hash: &Hash,
        config: &FecConfig,
    ) -> Option<Vec<u8>> {
        let map = self.inner.get(block_hash)?;
        let total = config.total_shards();
        if map.len() < config.data_shards {
            return None;
        }

        let mut shreds: Vec<Option<Shred>> = vec![None; total];
        for (idx, shred) in map.iter() {
            shreds[*idx as usize] = Some(shred.clone());
        }

        reassemble_block(*block_hash, &mut shreds, config).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tree_children_and_parent() {
        let validators: Vec<Vec<u8>> = (0..10u8).map(|i| vec![i]).collect();
        let tree = ValidatorTree::new(validators, 42, 2);

        assert_eq!(tree.children(0), vec![1, 2]);
        assert_eq!(tree.children(1), vec![3, 4]);
        assert_eq!(tree.children(2), vec![5, 6]);
        assert_eq!(tree.parent(1), Some(0));
        assert_eq!(tree.parent(2), Some(0));
        assert_eq!(tree.parent(3), Some(1));
        assert_eq!(tree.parent(0), None);
    }

    #[test]
    fn tree_shuffles_deterministically() {
        let validators: Vec<Vec<u8>> = (0..10u8).map(|i| vec![i]).collect();
        let t1 = ValidatorTree::new(validators.clone(), 42, 4);
        let t2 = ValidatorTree::new(validators.clone(), 42, 4);
        let t3 = ValidatorTree::new(validators.clone(), 43, 4);

        assert_eq!(t1.validators, t2.validators);
        assert_ne!(t1.validators, t3.validators);
    }

    #[test]
    fn shred_indices_distribution() {
        let validators: Vec<Vec<u8>> = (0..4u8).map(|i| vec![i]).collect();
        let tree = ValidatorTree::new(validators, 0, 2);

        let total = 10usize;
        let indices_0 = tree.shred_indices_for(0, total);
        let indices_1 = tree.shred_indices_for(1, total);
        let indices_2 = tree.shred_indices_for(2, total);
        let indices_3 = tree.shred_indices_for(3, total);

        assert_eq!(indices_0.len() + indices_1.len() + indices_2.len() + indices_3.len(), total);
        assert!(!indices_0.is_empty());
    }

    #[test]
    fn shred_roundtrip() {
        let block_hash = Hash([1u8; 32]);
        let block_bytes = b"this is a block for turbine shredding";
        let config = FecConfig {
            data_shards: 4,
            parity_shards: 2,
        };

        let sign_fn = |msg: &[u8]| blake3::hash(msg).as_bytes().to_vec();
        let set = shred_block(block_hash, block_bytes, &config, sign_fn).unwrap();
        assert_eq!(set.shreds.len(), 6);

        // Verify each shred signature
        for shred in &set.shreds {
            let expected = blake3::hash(&shred.signing_message()).as_bytes().to_vec();
            assert_eq!(shred.signature, expected);
        }

        // Reassemble with all shreds
        let mut all: Vec<Option<Shred>> = set.shreds.into_iter().map(Some).collect();
        let decoded = reassemble_block(block_hash, &mut all, &config).unwrap();
        assert_eq!(&decoded[..block_bytes.len()], block_bytes.as_slice());
    }

    #[test]
    fn shred_buffer_reconstructs() {
        let block_hash = Hash([2u8; 32]);
        let block_bytes = b"buffer test data for partial reconstruction";
        let config = FecConfig {
            data_shards: 4,
            parity_shards: 4,
        };

        let sign_fn = |msg: &[u8]| blake3::hash(msg).as_bytes().to_vec();
        let set = shred_block(block_hash, block_bytes, &config, sign_fn).unwrap();

        let mut buf = ShredBuffer::new();

        // Insert only 4 shreds (exactly K)
        for shred in set.shreds.into_iter().take(4) {
            buf.insert(shred);
        }

        let decoded = buf.try_reassemble(&block_hash, &config).unwrap();
        assert_eq!(&decoded[..block_bytes.len()], block_bytes.as_slice());
    }
}
