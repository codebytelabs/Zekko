// SPDX-License-Identifier: MIT OR Apache-2.0
//! Sparse Merkle Tree (SMT) for UTXO state root with inclusion proofs.
//!
//! This module implements a depth-256 binary Sparse Merkle Tree where:
//! - Leaf keys are derived from `Utxo` (BLAKE3 of tx hash || output index).
//! - Leaf values are hashes of `UtxoEntry` (BLAKE3 of owner || amount || height).
//! - Internal nodes are `Hash(domain || left_child || right_child)`.
//! - Empty subtrees use precomputed zero hashes at each depth.
//!
//! The SMT provides:
//! - Deterministic state root computation from the UTXO set.
//! - Cryptographic inclusion proofs for light-client verification.
//! - Incremental updates: only the path from leaf to root is recomputed on
//!   insert/remove, giving O(log n) = O(256) ≈ O(1) amortised per update.

use blake3::Hasher;
use serde::{Deserialize, Serialize};
use zekko_types::{Hash, Utxo};

use crate::UtxoEntry;

/// Tree depth: 256 bits = 32 bytes, matching the BLAKE3 output width.
pub const SMT_DEPTH: usize = 256;

/// Domain separator for an empty SMT leaf.
const EMPTY_LEAF_DOMAIN: &[u8] = b"zekko_smt_empty_leaf_v1";

/// Domain separator for an SMT internal node.
const INTERNAL_DOMAIN: &[u8] = b"zekko_smt_internal_v1";

/// Hash of an internal node: `Hash(domain || left || right)`.
fn hash_internal(left: &Hash, right: &Hash) -> Hash {
    let mut hasher = Hasher::new();
    hasher.update(INTERNAL_DOMAIN);
    hasher.update(&left.0);
    hasher.update(&right.0);
    let digest = hasher.finalize();
    let mut hash = [0u8; 32];
    hash.copy_from_slice(digest.as_bytes());
    Hash(hash)
}

/// Hash of a leaf node: `Hash(domain || key || value)`.
fn hash_leaf(key: &Hash, value: &Hash) -> Hash {
    let mut hasher = Hasher::new();
    hasher.update(EMPTY_LEAF_DOMAIN);
    hasher.update(&key.0);
    hasher.update(&value.0);
    let digest = hasher.finalize();
    let mut hash = [0u8; 32];
    hash.copy_from_slice(digest.as_bytes());
    Hash(hash)
}

/// Precompute the hash of a perfect empty subtree at every depth.
/// `empty_hashes[d]` = hash of a completely empty subtree rooted at depth `d`.
fn precompute_empty_hashes() -> Vec<Hash> {
    let mut hashes = Vec::with_capacity(SMT_DEPTH + 1);
    // Empty leaf (depth == SMT_DEPTH)
    let mut hasher = Hasher::new();
    hasher.update(EMPTY_LEAF_DOMAIN);
    let digest = hasher.finalize();
    let mut h = [0u8; 32];
    h.copy_from_slice(digest.as_bytes());
    hashes.push(Hash(h));

    // Build empty internal nodes bottom-up: parent = hash(empty_child, empty_child)
    for _ in (0..SMT_DEPTH).rev() {
        if let Some(child) = hashes.last().copied() {
            hashes.push(hash_internal(&child, &child));
        }
    }
    hashes.reverse(); // now hashes[d] corresponds to depth d
    hashes
}

/// Inclusion / exclusion proof for a single UTXO in the SMT.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct InclusionProof {
    /// Sibling hashes along the path from leaf to root, one per depth.
    /// `siblings[i]` is the sibling at depth `i` (0 = root level).
    pub siblings: Vec<Hash>,
    /// The hashed UTXO key at the leaf.
    pub key: Hash,
    /// The hashed UtxoEntry value at the leaf.
    pub value: Hash,
}

impl InclusionProof {
    /// Recompute the root from this proof and compare against `expected_root`.
    pub fn verify(&self, expected_root: &Hash) -> bool {
        if self.siblings.len() != SMT_DEPTH {
            return false;
        }
        let mut current = hash_leaf(&self.key, &self.value);
        // Iterate from leaf (depth SMT_DEPTH-1) up to root (depth 0)
        for depth in (0..SMT_DEPTH).rev() {
            let byte_idx = depth / 8;
            let bit_idx = 7 - (depth % 8);
            let bit = (self.key.0[byte_idx] >> bit_idx) & 1;
            let sibling = &self.siblings[depth];
            // If bit is 0, item is in left branch, sibling is right
            // If bit is 1, item is in right branch, sibling is left
            let (left, right) = if bit == 0 {
                (&current, sibling)
            } else {
                (sibling, &current)
            };
            current = hash_internal(left, right);
        }
        &current == expected_root
    }
}

/// Sparse Merkle Tree backed by a `HashMap` of leaves with cached internal nodes.
///
/// Internal node hashes are cached in a `BTreeMap` keyed by (depth, key_prefix),
/// enabling O(log n) = O(256) root computation instead of O(n) full recompute.
/// For incremental O(log n) updates the tree stores only leaves and cached
/// internal nodes; only the path from leaf to root is recomputed on insert/remove.
#[derive(Debug, Clone)]
pub struct SparseMerkleTree {
    /// All non-empty leaves: hashed UTXO key → hashed UtxoEntry value.
    pub leaves: std::collections::HashMap<Hash, Hash>,
    /// Cached non-empty internal node hashes. Key = (depth, key_prefix).
    /// Empty subtrees are NOT cached — we use precomputed `empty_hashes[depth]`.
    internal: std::collections::BTreeMap<(u8, Hash), Hash>,
    /// Precomputed hashes of completely empty subtrees at each depth (0..=SMT_DEPTH).
    empty_hashes: Vec<Hash>,
}

impl SparseMerkleTree {
    /// Create a new empty SMT.
    pub fn new() -> Self {
        Self {
            leaves: std::collections::HashMap::new(),
            internal: std::collections::BTreeMap::new(),
            empty_hashes: precompute_empty_hashes(),
        }
    }

    /// Insert a `(Utxo, UtxoEntry)` pair into the tree.
    pub fn insert(&mut self, utxo: &Utxo, entry: &UtxoEntry) {
        let key = Self::hash_utxo_key(utxo);
        let value = Self::hash_utxo_entry(entry);
        let leaf_hash = hash_leaf(&key, &value);
        self.leaves.insert(key, value);
        self.update_path(key, Some(leaf_hash));
    }

    /// Remove a `Utxo` from the tree (e.g. when it is spent).
    pub fn remove(&mut self, utxo: &Utxo) {
        let key = Self::hash_utxo_key(utxo);
        if self.leaves.remove(&key).is_some() {
            self.update_path(key, None);
        }
    }

    /// Compute the Merkle root of the current UTXO set using the cache.
    pub fn root(&self) -> Hash {
        self.internal
            .get(&(0, Hash::ZERO))
            .copied()
            .unwrap_or(self.empty_hashes[0])
    }

    /// Walk from leaf to root, recomputing exactly 256 internal nodes.
    /// `new_leaf_hash = None` means the leaf is now absent (use empty_hashes[256]).
    fn update_path(&mut self, key: Hash, new_leaf_hash: Option<Hash>) {
        // Start from leaf level (depth 255) and walk up to root (depth 0)
        let mut current_hash = new_leaf_hash.unwrap_or(self.empty_hashes[SMT_DEPTH]);
        let mut current_key = key;

        for depth in (0..SMT_DEPTH).rev() {
            let byte_idx = depth / 8;
            let bit_idx = 7 - (depth % 8);
            let bit = (current_key.0[byte_idx] >> bit_idx) & 1;

            // Compute sibling prefix: flip bit at depth d, then zero bits at positions d+1..255
            // (keep the first d+1 bits, including the flipped bit at position d)
            let mut sibling_prefix = current_key;
            sibling_prefix.0[byte_idx] ^= 1 << bit_idx;
            Self::zero_lower_bits(&mut sibling_prefix, depth + 1);

            // Look up sibling hash. Sibling is at depth d+1.
            let sibling_hash = if depth + 1 == SMT_DEPTH {
                // Sibling is a leaf (depth 256), look up by full key
                self.leaves
                    .get(&sibling_prefix)
                    .copied()
                    .unwrap_or(self.empty_hashes[SMT_DEPTH])
            } else {
                // Sibling is an internal node at depth d+1
                self.internal
                    .get(&((depth + 1) as u8, sibling_prefix))
                    .copied()
                    .unwrap_or(self.empty_hashes[depth + 1])
            };

            // Compute parent hash
            let (left, right) = if bit == 0 {
                (&current_hash, &sibling_hash)
            } else {
                (&sibling_hash, &current_hash)
            };
            let parent_hash = hash_internal(left, right);

            // Zero out lower bits of current key to get prefix for this depth
            Self::zero_lower_bits(&mut current_key, depth);

            // Cache or prune the internal node at this depth
            if parent_hash == self.empty_hashes[depth] {
                // Remove from cache if it matches empty hash (prune)
                self.internal.remove(&(depth as u8, current_key));
            } else {
                // Insert into cache
                self.internal
                    .insert((depth as u8, current_key), parent_hash);
            }

            current_hash = parent_hash;
        }

        // Root cache update is handled inside the loop at depth=0,
        // where current_key is zeroed to Hash::ZERO and parent_hash is the root.
    }

    /// Zero out lower bits of a hash to get the prefix for a given depth.
    /// Only the top `depth` bits are significant; lower bits are set to 0.
    /// Uses MSB-first bit ordering matching the rest of the SMT (bit 7 of byte 0 is depth 0).
    fn zero_lower_bits(hash: &mut Hash, depth: usize) {
        if depth >= 256 {
            return; // All bits are significant
        }
        let byte_idx = depth / 8;
        let bit_offset = depth % 8; // how many bits into this byte

        // Zero out all bytes after the current byte
        hash.0[(byte_idx + 1)..32].fill(0);

        // Mask the current byte: keep top bit_offset bits
        // bit_offset=0 means keep 0 bits in this byte (zero it)
        // bit_offset=1 means keep 1 bit (MSB only, mask=0x80)
        // bit_offset=7 means keep 7 bits (mask=0xFE)
        // bit_offset=8 would mean keep all bits, but that's the next byte
        if bit_offset == 0 {
            hash.0[byte_idx] = 0;
        } else {
            let mask = 0xFFu8 << (8 - bit_offset);
            hash.0[byte_idx] &= mask;
        }
    }

    /// Generate an inclusion proof for an existing UTXO using the cache.
    /// Returns `None` if the UTXO is not in the tree.
    pub fn inclusion_proof(&self, utxo: &Utxo, _entry: &UtxoEntry) -> Option<InclusionProof> {
        let key = Self::hash_utxo_key(utxo);
        let value = self.leaves.get(&key).copied()?;

        let mut siblings = Vec::with_capacity(SMT_DEPTH);
        let mut current_key = key;

        // Walk from leaf (depth 255) up to root (depth 0)
        for depth in (0..SMT_DEPTH).rev() {
            let byte_idx = depth / 8;
            let bit_idx = 7 - (depth % 8);

            // Compute sibling prefix: flip bit at depth d, then zero bits at positions d+1..255
            let mut sibling_prefix = current_key;
            sibling_prefix.0[byte_idx] ^= 1 << bit_idx;
            Self::zero_lower_bits(&mut sibling_prefix, depth + 1);

            // Look up sibling hash. Sibling is at depth d+1.
            let sibling_hash = if depth + 1 == SMT_DEPTH {
                // Sibling is a leaf at depth 256
                self.leaves
                    .get(&sibling_prefix)
                    .copied()
                    .unwrap_or(self.empty_hashes[SMT_DEPTH])
            } else {
                // Sibling is an internal node at depth d+1
                self.internal
                    .get(&((depth + 1) as u8, sibling_prefix))
                    .copied()
                    .unwrap_or(self.empty_hashes[depth + 1])
            };

            siblings.push(sibling_hash);

            // Zero out lower bits to get prefix for next level (going up)
            Self::zero_lower_bits(&mut current_key, depth);
        }

        // Siblings are collected from leaf to root, but the proof expects root to leaf order
        siblings.reverse();

        Some(InclusionProof {
            siblings,
            key,
            value,
        })
    }

    // ------------------------------------------------------------------
    // Private helpers
    // ------------------------------------------------------------------

    /// Recursively compute the hash of a subtree that contains `entries`,
    /// all of which share the same prefix up to `depth`.
    ///
    /// This is the original O(n) implementation, kept for verification tests
    /// against the new cached implementation.
    #[cfg(test)]
    fn hash_subtree(&self, entries: &[(Hash, Hash)], depth: usize) -> Hash {
        if depth == SMT_DEPTH {
            // Leaf level — exactly one entry (BLAKE3 collision resistance).
            let (key, value) = entries.iter().next().unwrap();
            return hash_leaf(key, value);
        }

        let byte_idx = depth / 8;
        let bit_idx = 7 - (depth % 8);

        let (left, right): (Vec<_>, Vec<_>) = entries
            .iter()
            .copied()
            .partition(|(key, _)| (key.0[byte_idx] >> bit_idx) & 1 == 0);

        let left_hash = if left.is_empty() {
            self.empty_hashes[depth + 1]
        } else {
            self.hash_subtree(&left, depth + 1)
        };

        let right_hash = if right.is_empty() {
            self.empty_hashes[depth + 1]
        } else {
            self.hash_subtree(&right, depth + 1)
        };

        hash_internal(&left_hash, &right_hash)
    }

    /// Deterministic 32-byte key for a `Utxo`.
    fn hash_utxo_key(utxo: &Utxo) -> Hash {
        let mut hasher = Hasher::new();
        hasher.update(&utxo.tx.0);
        hasher.update(&utxo.idx.to_le_bytes());
        let digest = hasher.finalize();
        let mut hash = [0u8; 32];
        hash.copy_from_slice(digest.as_bytes());
        Hash(hash)
    }

    /// Deterministic 32-byte value for a `UtxoEntry`.
    fn hash_utxo_entry(entry: &UtxoEntry) -> Hash {
        let mut hasher = Hasher::new();
        hasher.update(&entry.owner.0);
        hasher.update(&entry.value.0.to_le_bytes());
        hasher.update(&entry.height.to_le_bytes());
        let digest = hasher.finalize();
        let mut hash = [0u8; 32];
        hash.copy_from_slice(digest.as_bytes());
        Hash(hash)
    }
}

impl Default for SparseMerkleTree {
    fn default() -> Self {
        Self::new()
    }
}

// ==========================================================================
// Tests
// ==========================================================================

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use zekko_types::{Address, Amount};

    fn make_utxo(tx_seed: u8, idx: u32) -> Utxo {
        Utxo {
            tx: Hash([tx_seed; 32]),
            idx,
        }
    }

    fn make_entry(owner_seed: u8, value_zek: u64, height: u64) -> UtxoEntry {
        UtxoEntry {
            owner: Address([owner_seed; 32]),
            value: Amount::from_zek(value_zek as u128),
            height,
        }
    }

    #[test]
    fn empty_tree_root_is_stable() {
        let smt = SparseMerkleTree::new();
        let root1 = smt.root();
        let root2 = SparseMerkleTree::new().root();
        assert_eq!(root1, root2);
        assert_ne!(root1, Hash::ZERO);
    }

    #[test]
    fn insert_changes_root() {
        let mut smt = SparseMerkleTree::new();
        let root_before = smt.root();
        smt.insert(&make_utxo(1, 0), &make_entry(2, 100, 10));
        let root_after = smt.root();
        assert_ne!(root_before, root_after);
    }

    #[test]
    fn remove_restores_empty_root() {
        let mut smt = SparseMerkleTree::new();
        let utxo = make_utxo(1, 0);
        smt.insert(&utxo, &make_entry(2, 100, 10));
        let root_with = smt.root();
        smt.remove(&utxo);
        let root_without = smt.root();
        assert_eq!(root_without, SparseMerkleTree::new().root());
        assert_ne!(root_with, root_without);
    }

    #[test]
    fn inclusion_proof_verifies() {
        let mut smt = SparseMerkleTree::new();
        let utxo = make_utxo(1, 0);
        let entry = make_entry(2, 100, 10);
        smt.insert(&utxo, &entry);

        let root = smt.root();
        let proof = smt.inclusion_proof(&utxo, &entry).expect("proof exists");
        assert!(
            proof.verify(&root),
            "proof must verify against computed root"
        );
    }

    #[test]
    fn inclusion_proof_for_nonexistent_is_none() {
        let smt = SparseMerkleTree::new();
        let proof = smt.inclusion_proof(&make_utxo(99, 99), &make_entry(0, 0, 0));
        assert!(proof.is_none());
    }

    #[test]
    fn many_leaves_all_proofs_verify() {
        let mut smt = SparseMerkleTree::new();
        let mut items = Vec::new();
        for i in 0..20u8 {
            let utxo = make_utxo(i, i as u32);
            let entry = make_entry(i, (i as u64) * 10, i as u64);
            smt.insert(&utxo, &entry);
            items.push((utxo, entry));
        }

        let root = smt.root();
        for (utxo, entry) in &items {
            let proof = smt
                .inclusion_proof(utxo, entry)
                .expect("proof should exist for every inserted item");
            assert!(
                proof.verify(&root),
                "proof for utxo {:02x} must verify",
                utxo.tx.0[0]
            );
        }
    }

    #[test]
    fn tampered_proof_fails() {
        let mut smt = SparseMerkleTree::new();
        let utxo = make_utxo(1, 0);
        let entry = make_entry(2, 100, 10);
        smt.insert(&utxo, &entry);

        let root = smt.root();
        let mut proof = smt.inclusion_proof(&utxo, &entry).unwrap();
        // Tamper with first sibling
        proof.siblings[0].0[0] ^= 0xFF;
        assert!(!proof.verify(&root), "tampered proof must fail");
    }

    #[test]
    fn deterministic_root_same_ops_any_order() {
        // The SMT root must be the same regardless of insertion order.
        let mut smt_a = SparseMerkleTree::new();
        let mut smt_b = SparseMerkleTree::new();

        let items: Vec<_> = (0..10u8)
            .map(|i| {
                (
                    make_utxo(i, i as u32),
                    make_entry(i, (i as u64) * 10, i as u64),
                )
            })
            .collect();

        for (utxo, entry) in &items {
            smt_a.insert(utxo, entry);
        }
        for (utxo, entry) in items.iter().rev() {
            smt_b.insert(utxo, entry);
        }

        assert_eq!(
            smt_a.root(),
            smt_b.root(),
            "root must be independent of insertion order"
        );
    }

    #[test]
    fn remove_then_reinsert_same_root() {
        let mut smt = SparseMerkleTree::new();
        let utxo = make_utxo(1, 0);
        let entry = make_entry(2, 100, 10);

        smt.insert(&utxo, &entry);
        let root1 = smt.root();
        smt.remove(&utxo);
        smt.insert(&utxo, &entry);
        let root2 = smt.root();
        assert_eq!(root1, root2);
    }

    #[test]
    fn cached_root_equals_recomputed_root() {
        // Test that the cached implementation produces the same root as the original
        let mut smt = SparseMerkleTree::new();
        let items: Vec<_> = (0..10u8)
            .map(|i| {
                (
                    make_utxo(i, i as u32),
                    make_entry(i, (i as u64) * 10, i as u64),
                )
            })
            .collect();

        for (utxo, entry) in &items {
            smt.insert(utxo, entry);
        }

        // Compute root using cache
        let cached_root = smt.root();

        // Compute root using original method (hash_subtree)
        let entries: Vec<(Hash, Hash)> = smt.leaves.iter().map(|(k, v)| (*k, *v)).collect();
        let recomputed_root = smt.hash_subtree(&entries, 0);

        assert_eq!(
            cached_root, recomputed_root,
            "cached root should equal recomputed root"
        );
    }

    #[test]
    fn cached_single_insert_matches_original() {
        // Debug test with single insert
        let mut smt = SparseMerkleTree::new();
        let utxo = make_utxo(1, 0);
        let entry = make_entry(2, 100, 10);

        smt.insert(&utxo, &entry);

        // Compute root using cache
        let cached_root = smt.root();

        // Compute root using original method
        let entries: Vec<(Hash, Hash)> = smt.leaves.iter().map(|(k, v)| (*k, *v)).collect();
        let recomputed_root = smt.hash_subtree(&entries, 0);

        assert_eq!(
            cached_root, recomputed_root,
            "single insert: cached root should equal recomputed root"
        );
    }

    #[test]
    fn internal_cache_shrinks_on_remove() {
        // After inserting then removing the same leaf, the internal cache should be empty.
        let mut smt = SparseMerkleTree::new();
        let utxo = make_utxo(1, 0);
        let entry = make_entry(2, 100, 10);

        // Initially empty
        assert_eq!(smt.internal.len(), 0, "internal cache starts empty");

        smt.insert(&utxo, &entry);
        assert!(!smt.internal.is_empty(), "insert should populate the cache");

        smt.remove(&utxo);
        assert_eq!(
            smt.internal.len(),
            0,
            "removing the only leaf must shrink the cache to 0 (no leaks)"
        );

        // And the root should equal the empty root.
        assert_eq!(smt.root(), smt.empty_hashes[0]);
    }

    #[test]
    fn cached_root_matches_recomputed_after_many_random_ops() {
        // Apply a sequence of inserts and removes; assert cached root matches the
        // O(n) recompute at every step.
        let mut smt = SparseMerkleTree::new();
        let mut inserted: Vec<(Utxo, UtxoEntry)> = Vec::new();

        // 64 inserts
        for i in 0..64u8 {
            let utxo = make_utxo(i, i as u32);
            let entry = make_entry(i ^ 0xA5, (i as u64) * 7 + 1, i as u64);
            smt.insert(&utxo, &entry);
            inserted.push((utxo, entry));

            let entries: Vec<(Hash, Hash)> = smt.leaves.iter().map(|(k, v)| (*k, *v)).collect();
            let recomputed = smt.hash_subtree(&entries, 0);
            assert_eq!(smt.root(), recomputed, "root mismatch after insert #{}", i);
        }

        // Remove every other inserted leaf
        for (idx, (utxo, _)) in inserted.iter().enumerate() {
            if idx % 2 == 0 {
                smt.remove(utxo);
                let entries: Vec<(Hash, Hash)> = smt.leaves.iter().map(|(k, v)| (*k, *v)).collect();
                let recomputed = if entries.is_empty() {
                    smt.empty_hashes[0]
                } else {
                    smt.hash_subtree(&entries, 0)
                };
                assert_eq!(
                    smt.root(),
                    recomputed,
                    "root mismatch after remove of utxo[{}]",
                    idx
                );
            }
        }
    }

    #[test]
    #[ignore = "performance benchmark — run with `cargo test --release -- --ignored bench`"]
    fn bench_root_at_10k_leaves_is_fast() {
        // After 10K inserts, root() should be O(1) (just a BTreeMap lookup).
        // The original recompute would scan all 10K leaves at every depth — seconds.
        // With caching, root() is a single map lookup — microseconds.
        let mut smt = SparseMerkleTree::new();
        let n = 10_000u32;
        for i in 0..n {
            let utxo = Utxo {
                tx: Hash([(i & 0xFF) as u8; 32]),
                idx: i,
            };
            let entry = UtxoEntry {
                owner: Address([(i & 0xFF) as u8; 32]),
                value: Amount::from_zek((i as u128) + 1),
                height: i as u64,
            };
            smt.insert(&utxo, &entry);
        }

        let start = std::time::Instant::now();
        for _ in 0..1000 {
            std::hint::black_box(smt.root());
        }
        let elapsed = start.elapsed();
        // 1000 root() calls should easily complete in well under a second.
        // (We assert <100ms = 100µs per call as a generous upper bound.)
        assert!(
            elapsed.as_millis() < 100,
            "1000 root() calls at 10k leaves took {:?}, expected <100ms",
            elapsed
        );
    }

    #[test]
    fn cache_size_bounded_by_path_length_per_leaf() {
        // After N inserts, the internal cache size is at most ~256*N (bounded by path length)
        // and typically much smaller because of shared prefixes.
        let mut smt = SparseMerkleTree::new();
        for i in 0..32u8 {
            let utxo = make_utxo(i, i as u32);
            let entry = make_entry(i, (i as u64) * 10, i as u64);
            smt.insert(&utxo, &entry);
        }
        // Loose upper bound: 256 internal nodes per leaf maximum
        assert!(
            smt.internal.len() <= 256 * 32,
            "internal cache should be bounded; got {}",
            smt.internal.len()
        );
        // The cache must contain at least the root
        assert!(smt.internal.contains_key(&(0, Hash::ZERO)));
    }
}
