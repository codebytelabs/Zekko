use crate::commitment::Commitment;
use crate::nullifier::Nullifier;
use serde::{Deserialize, Serialize};
use zekko_types::{Amount, Hash};

/// A spend description — proves a note was spent without revealing which one.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct SpendDescription {
    /// Nullifier of the note being spent.
    pub nullifier: Nullifier,
    /// Merkle root that the note's inclusion proof verifies against.
    pub anchor: [u8; 32],
    /// STARK proof that the spender knows a valid note corresponding to
    /// this nullifier and that the note existed in the tree with this anchor.
    pub proof: Vec<u8>,
}

/// An output description — creates a new shielded note.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct OutputDescription {
    /// Commitment to the new note.
    pub commitment: Commitment,
    /// STARK range proof that the committed value is in [0, 2^64).
    pub range_proof: Vec<u8>,
    /// Ephemeral public key for the recipient to derive the note secret.
    pub epk: [u8; 32],
}

/// A shielded transaction — spends old notes and creates new ones.
///
/// The `value_balance` is public: positive means ZKO enters the shielded pool,
/// negative means ZKO exits (deshielding).
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct ShieldedTx {
    /// Transaction version.
    pub version: u32,
    /// Spends (old notes being consumed).
    pub spends: Vec<SpendDescription>,
    /// Outputs (new notes being created).
    pub outputs: Vec<OutputDescription>,
    /// Public value balance: sum(input values) - sum(output values).
    /// Positive = shielding in, negative = shielding out.
    pub value_balance: i128,
    /// Fee paid to block producer.
    pub fee: Amount,
    /// Expiration block height.
    pub valid_until: u64,
}

impl ShieldedTx {
    /// Unique transaction id ( BLAKE3 of canonical bytes ).
    pub fn id(&self) -> Hash {
        let bytes = bincode::serialize(self).expect("ShieldedTx serializable");
        Hash::of(&bytes)
    }

    /// Verify basic structural validity (non-negative fee, at least one spend or output).
    pub fn well_formed(&self) -> Result<(), crate::ShieldedError> {
        if self.spends.is_empty() && self.outputs.is_empty() {
            return Err(crate::ShieldedError::Amount(
                "shielded tx must have at least one spend or output".into(),
            ));
        }
        if self.fee.0 > u128::MAX / 2 {
            return Err(crate::ShieldedError::Amount("fee overflow".into()));
        }
        Ok(())
    }

    /// Check that value balance equation holds given known input/output values.
    ///
    /// `sum_inputs` and `sum_outputs` are the *actual* values (known only to
    /// the prover/verifier who can open the commitments).
    pub fn check_value_balance(
        &self,
        sum_inputs: u128,
        sum_outputs: u128,
    ) -> Result<(), crate::ShieldedError> {
        let balance = sum_inputs as i128 - sum_outputs as i128;
        if balance != self.value_balance {
            return Err(crate::ShieldedError::Unbalanced);
        }
        Ok(())
    }
}
