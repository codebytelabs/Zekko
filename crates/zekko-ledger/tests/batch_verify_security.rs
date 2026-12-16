// SPDX-License-Identifier: MIT OR Apache-2.0
#![cfg(feature = "post-quantum")]
#![allow(clippy::unwrap_used)]
//! Regression tests for PQ-1: DilithiumOnly batch verify must check owners
//! and must not discard `Ok(false)` from the crypto batch path.

use zekko_crypto::mldsa::{MlDsaKeypair, MlDsaLevel};
use zekko_ledger::batch_verify_input_signatures;
use zekko_types::{Address, Hash, TxIn};

fn mldsa_tx_in(kp: &MlDsaKeypair, msg: &[u8]) -> TxIn {
    let sig = kp.sign(msg, b"").unwrap();
    let sig_bytes = sig.to_bytes();
    assert_eq!(sig_bytes.len(), 3309);
    let mut signature = vec![0x03];
    signature.extend_from_slice(&sig_bytes);
    TxIn {
        prev_tx: Hash::ZERO,
        prev_idx: 0,
        pubkey: kp.public_key().to_bytes(),
        signature,
    }
}

#[test]
fn rejects_wrong_owner_dilithium_only() {
    let kp = MlDsaKeypair::generate(MlDsaLevel::MlDsa65).unwrap();
    let msg = b"batch-verify-wrong-owner";
    let input = mldsa_tx_in(&kp, msg);
    let wrong_owner = Address::from_pubkey(&[0xAAu8; 32]);

    let result = batch_verify_input_signatures(&[input], &[msg.to_vec()], &[wrong_owner]);
    assert!(
        result.is_err(),
        "DilithiumOnly must reject when pubkey hash != expected_owner, got {result:?}"
    );
}

#[test]
fn rejects_invalid_batched_dilithium_sig() {
    let kp = MlDsaKeypair::generate(MlDsaLevel::MlDsa65).unwrap();
    let msg = b"batch-verify-bad-sig";
    let mut input = mldsa_tx_in(&kp, msg);
    // Flip a payload byte inside the Dilithium sig (keep 0x03 prefix + length).
    let flip_at = 10.min(input.signature.len() - 1);
    input.signature[flip_at] ^= 0xff;
    let owner = Address::from_pubkey(&input.pubkey);

    let result = batch_verify_input_signatures(&[input], &[msg.to_vec()], &[owner]);
    assert!(
        result.is_err(),
        "invalid Dilithium batch sig must be Err (not Ok(false)/Ok(true)), got {result:?}"
    );
}
