//! Shielded transaction primitives (S7).
//!
//! Implements a STARK-based shielded UTXO system with:
//! - Pedersen-style commitments for amounts
//! - Nullifiers for double-spend prevention
//! - Merkle-tree membership checks
//! - Range proofs for valid amounts
//!
//! No trusted setup required — all proofs are STARKs.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

mod commitment;
mod note;
mod nullifier;
mod recursive;
mod tx;

// R4 — Shielded prover/verifier
pub mod prover;
pub mod verifier;

// R9 — Anonymous staking AIR
pub mod air;

pub use commitment::{pedersen_commit, pedersen_commitment_eq, Commitment};
pub use note::{Note, NoteSecret};
pub use nullifier::{derive_nullifier, Nullifier, NullifierSet, NullifierTree};
pub use prover::ShieldedProver;
pub use verifier::ShieldedVerifier;
pub use tx::{OutputDescription, ShieldedTx, SpendDescription};

/// Errors from the shielded transaction layer.
#[derive(Debug, thiserror::Error)]
pub enum ShieldedError {
    /// Amount overflow or underflow.
    #[error("amount error: {0}")]
    Amount(String),
    /// Nullifier already spent.
    #[error("double spend: nullifier {0:?}")]
    DoubleSpend(Nullifier),
    /// Merkle path verification failed.
    #[error("merkle path invalid for note")]
    InvalidMerklePath,
    /// Range proof failed.
    #[error("range proof invalid: value outside 0..2^64")]
    InvalidRange,
    /// Balance equation does not hold.
    #[error("value balance mismatch")]
    Unbalanced,
    /// Serialization error.
    #[error("serialization error: {0}")]
    Serialization(String),
    /// Proving error.
    #[error("proving error: {0}")]
    Prove(String),
    /// Verification error.
    #[error("verification error: {0}")]
    Verify(String),
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use zekko_types::{Address, Amount};

    fn sample_secret(value: u128) -> NoteSecret {
        NoteSecret {
            blinding: [7u8; 32],
            value: Amount(value),
            nullifier_seed: [42u8; 32],
        }
    }

    #[test]
    fn commitment_is_binding() {
        let s = sample_secret(100);
        let owner = Address([1u8; 32]);
        let c1 = pedersen_commit(s.value.0, &s.blinding, &owner.0);
        let c2 = pedersen_commit(s.value.0, &s.blinding, &owner.0);
        assert_eq!(c1, c2, "commitment must be deterministic");

        let mut diff_blinding = s.blinding;
        diff_blinding[0] = 8;
        let c3 = pedersen_commit(s.value.0, &diff_blinding, &owner.0);
        assert_ne!(c1, c3, "different blinding must produce different commitment");

        let c4 = pedersen_commit(99, &s.blinding, &owner.0);
        assert_ne!(c1, c4, "different value must produce different commitment");
    }

    #[test]
    fn nullifier_uniqueness() {
        let nf1 = derive_nullifier(&[1u8; 32], 0);
        let nf2 = derive_nullifier(&[1u8; 32], 1);
        let nf3 = derive_nullifier(&[2u8; 32], 0);
        assert_ne!(nf1.0, nf2.0, "different position must yield different nullifier");
        assert_ne!(nf1.0, nf3.0, "different seed must yield different nullifier");
    }

    #[test]
    fn nullifier_set_prevents_double_spend() {
        let mut set = NullifierSet::new();
        let nf = derive_nullifier(&[5u8; 32], 0);
        assert!(set.insert(nf), "first insert succeeds");
        assert!(!set.insert(nf), "second insert fails (double spend)");
        assert!(set.contains(&nf));
    }

    #[test]
    fn merkle_path_verifies() {
        let mut tree = NullifierTree::new();
        let leaf1 = [1u8; 32];
        let leaf2 = [2u8; 32];
        let leaf3 = [3u8; 32];
        tree.append(leaf1);
        tree.append(leaf2);
        tree.append(leaf3);

        let path = tree.path(1);
        assert!(tree.verify_path(&leaf2, 1, &path));
        assert!(!tree.verify_path(&leaf1, 1, &path), "wrong leaf fails");
    }

    #[test]
    fn note_creation_and_nullifier() {
        let secret = sample_secret(500);
        let owner = Address([2u8; 32]);
        let note = Note::from_secret(&secret, owner, 0);
        let nf = note.nullifier(&secret);
        let expected_nf = derive_nullifier(&secret.nullifier_seed, 0);
        assert_eq!(nf.0, expected_nf.0);
    }

    #[test]
    fn shielded_tx_well_formed() {
        let tx = ShieldedTx {
            version: 1,
            spends: vec![],
            outputs: vec![],
            value_balance: 0,
            fee: Amount(1000),
            valid_until: 100,
        };
        assert!(tx.well_formed().is_err(), "empty tx is invalid");

        let tx2 = ShieldedTx {
            version: 1,
            spends: vec![SpendDescription {
                nullifier: derive_nullifier(&[1u8; 32], 0),
                anchor: [0u8; 32],
                proof: vec![],
            }],
            outputs: vec![],
            value_balance: 0,
            fee: Amount(1000),
            valid_until: 100,
        };
        assert!(tx2.well_formed().is_ok());
    }

    #[test]
    fn value_balance_checks() {
        let tx = ShieldedTx {
            version: 1,
            spends: vec![],
            outputs: vec![],
            value_balance: 50,
            fee: Amount(0),
            valid_until: 100,
        };
        assert!(tx.check_value_balance(100, 50).is_ok());
        assert!(tx.check_value_balance(100, 60).is_err());
    }

    #[test]
    fn shielded_send_receive_roundtrip() {
        // Alice creates a note.
        let alice_secret = sample_secret(1000);
        let alice_addr = Address([1u8; 32]);
        let mut tree = NullifierTree::new();
        let note = Note::from_secret(&alice_secret, alice_addr, 0);
        let pos = tree.append(note.commitment.0);
        assert_eq!(pos, 0);

        // Alice spends the note to Bob.
        let bob_addr = Address([2u8; 32]);
        let nf = note.nullifier(&alice_secret);
        let spend = SpendDescription {
            nullifier: nf,
            anchor: tree.root(),
            proof: vec![], // STARK proof would go here
        };

        let bob_secret = NoteSecret {
            blinding: [9u8; 32],
            value: Amount(900), // 1000 - 100 fee
            nullifier_seed: [99u8; 32],
        };
        let output_note = Note::from_secret(&bob_secret, bob_addr, 1);
        let output = OutputDescription {
            commitment: output_note.commitment,
            range_proof: vec![], // STARK range proof would go here
            epk: [0u8; 32],
        };

        let tx = ShieldedTx {
            version: 1,
            spends: vec![spend],
            outputs: vec![output],
            value_balance: 100, // fee
            fee: Amount(100),
            valid_until: 100,
        };

        assert!(tx.well_formed().is_ok());
        assert!(tx.check_value_balance(1000, 900).is_ok());

        // Verify the note is in the tree.
        let path = tree.path(0);
        assert!(tree.verify_path(&note.commitment.0, 0, &path));

        // Nullifier set prevents double spend.
        let mut nf_set = NullifierSet::new();
        assert!(nf_set.insert(nf));
        assert!(!nf_set.insert(nf));
    }
}
