//! Sparse Merkle Tree (SMT) for contract storage.
//!
//! Implements a binary SMT with 256-bit keys for efficient state storage
//! and Merkle proof generation for zkVM contract state.

use zekko_types::Hash;
use blake3::hash;

/// Sparse Merkle Tree node.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SmtNode {
    /// Empty leaf.
    Empty,
    /// Leaf node with key-value hash.
    Leaf { key_hash: Hash, value_hash: Hash },
    /// Internal node with left and right children.
    Internal { left: Box<SmtNode>, right: Box<SmtNode> },
}

/// Sparse Merkle Tree for contract storage.
#[derive(Clone, Debug)]
pub struct StorageSmt {
    root: SmtNode,
    depth: usize,
}

impl StorageSmt {
    /// Create a new empty SMT with given depth (default 256).
    pub fn new(depth: usize) -> Self {
        Self {
            root: SmtNode::Empty,
            depth,
        }
    }

    /// Insert a key-value pair into the SMT.
    pub fn insert(&mut self, key: Hash, value: Hash) {
        let key_bits = self.hash_to_bits(&key);
        self.root = self.insert_recursive(self.root.clone(), &key_bits, 0, &key, &value);
    }

    /// Get a value by key from the SMT.
    pub fn get(&self, key: Hash) -> Option<Hash> {
        let key_bits = self.hash_to_bits(&key);
        self.get_recursive(&self.root, &key_bits, 0, &key)
    }

    /// Generate a Merkle proof for a key.
    pub fn prove(&self, key: Hash) -> Vec<Hash> {
        let key_bits = self.hash_to_bits(&key);
        self.prove_recursive(&self.root, &key_bits, 0)
    }

    /// Verify a Merkle proof for a key-value pair.
    pub fn verify(root: Hash, key: Hash, value: Option<Hash>, proof: &[Hash]) -> bool {
        let key_bits = Self::hash_to_bits_static(&key);
        let mut computed_hash = match value {
            Some(v) => Self::hash_leaf(&key, &v),
            None => Self::hash_empty(),
        };
        
        for (i, sibling_hash) in proof.iter().enumerate().rev() {
            if key_bits[i] {
                computed_hash = Self::hash_internal(sibling_hash, &computed_hash);
            } else {
                computed_hash = Self::hash_internal(&computed_hash, sibling_hash);
            }
        }
        
        computed_hash == root
    }

    /// Get the root hash of the SMT.
    pub fn root(&self) -> Hash {
        self.hash_node(&self.root)
    }

    // Private helper methods

    fn hash_to_bits(&self, key: &Hash) -> Vec<bool> {
        Self::hash_to_bits_static(key)
    }

    fn hash_to_bits_static(key: &Hash) -> Vec<bool> {
        // Convert hash to bit array for tree traversal
        let mut bits = Vec::with_capacity(256);
        for byte in &key.0 {
            for i in 0..8 {
                bits.push((byte >> (7 - i)) & 1 == 1);
            }
        }
        bits.truncate(256);
        bits
    }

    fn insert_recursive(&self, node: SmtNode, key_bits: &[bool], depth: usize, key: &Hash, value: &Hash) -> SmtNode {
        if depth >= self.depth {
            return SmtNode::Leaf {
                key_hash: *key,
                value_hash: *value,
            };
        }

        match node {
            SmtNode::Empty => {
                if depth + 1 == self.depth {
                    SmtNode::Leaf {
                        key_hash: *key,
                        value_hash: *value,
                    }
                } else {
                    let next_bit = key_bits.get(depth).copied().unwrap_or(false);
                    let child = self.insert_recursive(SmtNode::Empty, key_bits, depth + 1, key, value);
                    if next_bit {
                        SmtNode::Internal {
                            left: Box::new(SmtNode::Empty),
                            right: Box::new(child),
                        }
                    } else {
                        SmtNode::Internal {
                            left: Box::new(child),
                            right: Box::new(SmtNode::Empty),
                        }
                    }
                }
            }
            SmtNode::Leaf { .. } => {
                // Replace leaf
                SmtNode::Leaf {
                    key_hash: *key,
                    value_hash: *value,
                }
            }
            SmtNode::Internal { left, right } => {
                let next_bit = key_bits.get(depth).copied().unwrap_or(false);
                if next_bit {
                    SmtNode::Internal {
                        left,
                        right: Box::new(self.insert_recursive(*right, key_bits, depth + 1, key, value)),
                    }
                } else {
                    SmtNode::Internal {
                        left: Box::new(self.insert_recursive(*left, key_bits, depth + 1, key, value)),
                        right,
                    }
                }
            }
        }
    }

    fn get_recursive(&self, node: &SmtNode, key_bits: &[bool], depth: usize, key: &Hash) -> Option<Hash> {
        match node {
            SmtNode::Empty => None,
            SmtNode::Leaf { key_hash, value_hash } => {
                if key_hash == key {
                    Some(*value_hash)
                } else {
                    None
                }
            }
            SmtNode::Internal { left, right } => {
                if depth >= self.depth {
                    return None;
                }
                let next_bit = key_bits.get(depth).copied().unwrap_or(false);
                if next_bit {
                    self.get_recursive(right, key_bits, depth + 1, key)
                } else {
                    self.get_recursive(left, key_bits, depth + 1, key)
                }
            }
        }
    }

    fn prove_recursive(&self, node: &SmtNode, key_bits: &[bool], depth: usize) -> Vec<Hash> {
        if depth >= self.depth {
            return vec![];
        }

        match node {
            SmtNode::Empty => vec![],
            SmtNode::Leaf { .. } => vec![],
            SmtNode::Internal { left, right } => {
                let next_bit = key_bits.get(depth).copied().unwrap_or(false);
                let mut proof = vec![self.hash_node(if next_bit { left } else { right })];
                let child_proof = if next_bit {
                    self.prove_recursive(right, key_bits, depth + 1)
                } else {
                    self.prove_recursive(left, key_bits, depth + 1)
                };
                proof.extend(child_proof);
                proof
            }
        }
    }

    fn hash_node(&self, node: &SmtNode) -> Hash {
        match node {
            SmtNode::Empty => Self::hash_empty(),
            SmtNode::Leaf { key_hash, value_hash } => Self::hash_leaf(key_hash, value_hash),
            SmtNode::Internal { left, right } => {
                Self::hash_internal(&self.hash_node(left), &self.hash_node(right))
            }
        }
    }

    fn hash_empty() -> Hash {
        Hash(hash(&[0u8; 32]).into())
    }

    fn hash_leaf(key: &Hash, value: &Hash) -> Hash {
        let mut hasher = blake3::Hasher::new();
        hasher.update(b"leaf");
        hasher.update(&key.0);
        hasher.update(&value.0);
        Hash(hasher.finalize().into())
    }

    fn hash_internal(left: &Hash, right: &Hash) -> Hash {
        let mut hasher = blake3::Hasher::new();
        hasher.update(b"internal");
        hasher.update(&left.0);
        hasher.update(&right.0);
        Hash(hasher.finalize().into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smt_insert_and_get() {
        let mut smt = StorageSmt::new(256);
        let key = Hash([1u8; 32]);
        let value = Hash([2u8; 32]);
        
        smt.insert(key, value);
        assert_eq!(smt.get(key), Some(value));
    }

    #[test]
    fn smt_proof_verification() {
        let mut smt = StorageSmt::new(256);
        let key = Hash([1u8; 32]);
        let value = Hash([2u8; 32]);
        
        smt.insert(key, value);
        let root = smt.root();
        let proof = smt.prove(key);
        
        assert!(StorageSmt::verify(root, key, Some(value), &proof));
    }
}
