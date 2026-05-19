use crate::commitment::{pedersen_commit, Commitment};
use crate::nullifier::derive_nullifier;
use serde::{Deserialize, Serialize};
use zekko_types::{Address, Amount};

/// Secret data held by the owner of a note.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct NoteSecret {
    /// Random blinding factor for the commitment.
    pub blinding: [u8; 32],
    /// The value committed to.
    pub value: Amount,
    /// Unique seed for nullifier derivation.
    pub nullifier_seed: [u8; 32],
}

/// A shielded note — hidden amount + owner, provably spendable via
/// [`NoteSecret`] and a Merkle inclusion proof.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Note {
    /// Commitment to (value, blinding, owner).
    pub commitment: Commitment,
    /// Public owner address — the only thing visible on-chain.
    /// (In v2 this may also be hidden via stealth addresses.)
    pub owner: Address,
    /// Position in the global note Merkle tree (set at insertion time).
    pub tree_position: u64,
}

impl Note {
    /// Create a new note from secret data.
    pub fn from_secret(secret: &NoteSecret, owner: Address, tree_position: u64) -> Self {
        let commitment = pedersen_commit(secret.value.0, &secret.blinding, &owner.0);
        Self {
            commitment,
            owner,
            tree_position,
        }
    }

    /// Derive the nullifier for this note given its secret.
    pub fn nullifier(&self, secret: &NoteSecret) -> crate::nullifier::Nullifier {
        derive_nullifier(&secret.nullifier_seed, self.tree_position)
    }
}
