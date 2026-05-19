//! End-to-end test: shielded transaction generation + verification.

use zekko_shielded::{
    ShieldedProver, ShieldedVerifier, SpendDescription, OutputDescription,
    NoteSecret, pedersen_commit, derive_nullifier,
};
use zekko_types::Address;

#[test]
fn shielded_spend_prove_and_verify() {
    let secret = NoteSecret {
        blinding: [7u8; 32],
        value: zekko_types::Amount(1000),
        nullifier_seed: [42u8; 32],
    };

    let owner = Address([1u8; 32]);
    let anchor = [0u8; 32];
    let nullifier = derive_nullifier(&secret.nullifier_seed, 0);

    let spend = SpendDescription {
        nullifier: nullifier.clone(),
        anchor,
        proof: vec![],
    };

    // value_commitment is derived from the note for verification purposes
    let value_commitment = pedersen_commit(secret.value.0, &secret.blinding, &owner.0);

    // Prove spend
    let proof = ShieldedProver::prove_spend(
        &spend,
        1000,
        0,
        vec![1000],
        vec![0],
        0,
        0,
    )
    .expect("spend prove should succeed");
    ShieldedVerifier::verify_spend(
        &proof,
        &nullifier.0,
        &anchor,
        &value_commitment.0,
    )
    .expect("spend verify should succeed");
}

#[test]
fn shielded_output_prove_and_verify() {
    let owner = Address([3u8; 32]);
    let blinding = [8u8; 32];
    let value = 500u128;

    let commitment = pedersen_commit(value, &blinding, &owner.0);

    let output = OutputDescription {
        commitment: commitment.clone(),
        range_proof: vec![],
        epk: [9u8; 32],
    };

    // Prove output
    let proof = ShieldedProver::prove_output(&output, value as u64, 0)
        .expect("output prove should succeed");

    // Verify output — verifier takes (proof, value_commitment_bytes)
    ShieldedVerifier::verify_output(&proof, &commitment.0)
        .expect("output verify should succeed");
}

#[test]
fn shielded_tx_well_formed_requires_at_least_one_io() {
    use zekko_shielded::ShieldedTx;
    use zekko_types::Amount;

    let tx = ShieldedTx {
        version: 1,
        spends: vec![],
        outputs: vec![],
        value_balance: 0,
        fee: Amount(0),
        valid_until: 1000,
    };

    assert!(tx.well_formed().is_err());
}
