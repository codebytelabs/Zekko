use serde::{Deserialize, Serialize};
use std::collections::HashSet;

/// A nullifier — unique value derived from a note secret and its tree position.
/// Publishing a nullifier proves "this note was spent" without revealing which note.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub struct Nullifier(pub [u8; 32]);

impl Nullifier {
    /// Convert to a fixed-size byte array.
    pub fn to_bytes(&self) -> [u8; 32] {
        self.0
    }
}

/// Derive a nullifier from the note's secret seed and its position in the tree.
pub fn derive_nullifier(nullifier_seed: &[u8; 32], tree_position: u64) -> Nullifier {
    let mut h = blake3::Hasher::new();
    h.update(b"ZEKKO_NULLIFIER_v1");
    h.update(nullifier_seed);
    h.update(&tree_position.to_le_bytes());
    let mut out = [0u8; 32];
    out.copy_from_slice(h.finalize().as_bytes());
    Nullifier(out)
}

/// A simple in-memory nullifier set for tracking spent notes.
#[derive(Clone, Debug, Default)]
pub struct NullifierSet {
    spent: HashSet<Nullifier>,
}

impl NullifierSet {
    /// Create an empty set.
    pub fn new() -> Self {
        Self {
            spent: HashSet::new(),
        }
    }

    /// Mark a nullifier as spent. Returns false if already spent (double spend).
    pub fn insert(&mut self, nf: Nullifier) -> bool {
        self.spent.insert(nf)
    }

    /// Check whether a nullifier has already been spent.
    pub fn contains(&self, nf: &Nullifier) -> bool {
        self.spent.contains(nf)
    }

    /// Number of spent nullifiers tracked.
    pub fn len(&self) -> usize {
        self.spent.len()
    }

    /// Is the set empty?
    pub fn is_empty(&self) -> bool {
        self.spent.is_empty()
    }
}

/// A binary Merkle tree of note commitments (simplified accumulator).
/// Used to prove that a note existed at a given position.
#[derive(Clone, Debug)]
pub struct NullifierTree {
    /// Leaves are note commitments.
    leaves: Vec<[u8; 32]>,
}

impl NullifierTree {
    /// Create an empty tree.
    pub fn new() -> Self {
        Self { leaves: Vec::new() }
    }

    /// Append a leaf (note commitment) and return its position.
    pub fn append(&mut self, commitment: [u8; 32]) -> u64 {
        let pos = self.leaves.len() as u64;
        self.leaves.push(commitment);
        pos
    }

    /// Current number of leaves.
    pub fn len(&self) -> usize {
        self.leaves.len()
    }

    /// Compute the Merkle root of the current leaves.
    pub fn root(&self) -> [u8; 32] {
        if self.leaves.is_empty() {
            return [0u8; 32];
        }
        let mut level: Vec<[u8; 32]> = self.leaves.clone();
        while level.len() > 1 {
            let mut next = Vec::with_capacity((level.len() + 1) / 2);
            for chunk in level.chunks(2) {
                let mut h = blake3::Hasher::new();
                h.update(b"ZEKKO_MERKLE_v1");
                h.update(&chunk[0]);
                if chunk.len() == 2 {
                    h.update(&chunk[1]);
                } else {
                    h.update(&chunk[0]); // duplicate last leaf
                }
                let mut out = [0u8; 32];
                out.copy_from_slice(h.finalize().as_bytes());
                next.push(out);
            }
            level = next;
        }
        level[0]
    }

    /// Generate a Merkle path (siblings) for the leaf at `position`.
    pub fn path(&self, position: u64) -> Vec<([u8; 32], bool)> {
        // (sibling_hash, is_right) — is_right means the sibling is on the right.
        let mut path = Vec::new();
        let mut idx = position as usize;
        let mut level: Vec<[u8; 32]> = self.leaves.clone();
        while level.len() > 1 {
            let sibling_idx = if idx % 2 == 0 { idx + 1 } else { idx - 1 };
            let sibling = if sibling_idx < level.len() {
                level[sibling_idx]
            } else {
                level[idx] // duplicate
            };
            path.push((sibling, idx % 2 == 0));
            idx /= 2;
            let mut next = Vec::with_capacity((level.len() + 1) / 2);
            for chunk in level.chunks(2) {
                let mut h = blake3::Hasher::new();
                h.update(b"ZEKKO_MERKLE_v1");
                h.update(&chunk[0]);
                if chunk.len() == 2 {
                    h.update(&chunk[1]);
                } else {
                    h.update(&chunk[0]);
                }
                let mut out = [0u8; 32];
                out.copy_from_slice(h.finalize().as_bytes());
                next.push(out);
            }
            level = next;
        }
        path
    }

    /// Verify a Merkle path against the current root.
    pub fn verify_path(
        &self,
        leaf: &[u8; 32],
        _position: u64,
        path: &[([u8; 32], bool)],
    ) -> bool {
        let mut current = *leaf;
        for (sibling, is_right) in path {
            let mut h = blake3::Hasher::new();
            h.update(b"ZEKKO_MERKLE_v1");
            if *is_right {
                h.update(&current);
                h.update(sibling);
            } else {
                h.update(sibling);
                h.update(&current);
            }
            let mut out = [0u8; 32];
            out.copy_from_slice(h.finalize().as_bytes());
            current = out;
        }
        current == self.root()
    }
}
