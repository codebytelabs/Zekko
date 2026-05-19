use serde::{Deserialize, Serialize};

/// A 32-byte Pedersen-style commitment.
/// `C(v, r, owner) = BLAKE3("zekko_note" || v || r || owner)`.
///
/// In a production EC model this would be `v·G + r·H` on a curve.
/// Here we use a hash-based binding commitment so the rest of the
/// stack (range proofs, balance checks) can be exercised without
/// bringing in heavy EC dependencies.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Commitment(pub [u8; 32]);

impl Default for Commitment {
    fn default() -> Self {
        Self([0u8; 32])
    }
}

/// Produce a commitment to a value using a blinding factor and owner bytes.
pub fn pedersen_commit(value: u128, blinding: &[u8; 32], owner: &[u8; 32]) -> Commitment {
    let mut h = blake3::Hasher::new();
    h.update(b"ZEKKO_NOTE_COMMIT_v1");
    h.update(&value.to_le_bytes());
    h.update(blinding);
    h.update(owner);
    let mut out = [0u8; 32];
    out.copy_from_slice(h.finalize().as_bytes());
    Commitment(out)
}

/// Verify that a commitment opens to the given value/blinding/owner.
pub fn pedersen_commitment_eq(
    comm: &Commitment,
    value: u128,
    blinding: &[u8; 32],
    owner: &[u8; 32],
) -> bool {
    *comm == pedersen_commit(value, blinding, owner)
}
