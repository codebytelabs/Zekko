// SPDX-License-Identifier: MIT OR Apache-2.0
//! Smoke / verification integration test mirroring `benches/pq_bench.rs`.
//!
//! Exercises all 7 benchmarked [`CryptoScheme`] variants across keygen,
//! `sign_envelope`, `verify_envelope`, exact FIPS 204 byte lengths, and
//! sequential batch verification (`N = 100` hybrid envelopes) with timing sanity.

#![cfg(all(feature = "ml-dsa", feature = "secp256k1"))]

use std::time::{Duration, Instant};
use zekko_crypto::agility::{verify_envelope, AgileKeypair};
use zekko_types::{CryptoScheme, HybridEnvelope};

const DOMAIN: &str = "zekko-custody-v1";
const BATCH_SIZE: usize = 100;

/// Exact `(scheme, classical_pk, pq_pk, classical_sig, pq_sig)` expectations matching `benches/pq_bench.rs`.
const BENCH_SCHEMES: [(CryptoScheme, usize, usize, usize, usize); 7] = [
    (CryptoScheme::Ed25519, 32, 0, 64, 0),
    (CryptoScheme::Secp256k1Ecdsa, 33, 0, 64, 0),
    (CryptoScheme::MlDsa44, 0, 1312, 0, 2420),
    (CryptoScheme::MlDsa65, 0, 1952, 0, 3309),
    (CryptoScheme::MlDsa87, 0, 2592, 0, 4627),
    (CryptoScheme::HybridEd25519MlDsa65, 32, 1952, 64, 3309),
    (CryptoScheme::HybridSecp256k1MlDsa65, 33, 1952, 64, 3309),
];

#[test]
fn bench_all_seven_schemes_keygen_sign_verify_and_exact_sizes(
) -> Result<(), Box<dyn std::error::Error>> {
    let tx_hash = *blake3::hash(b"zekko-pq-bench-tx-v1").as_bytes();
    let suite_start = Instant::now();

    for (scheme, exp_c_pk, exp_pq_pk, exp_c_sig, exp_pq_sig) in BENCH_SCHEMES {
        let kp = AgileKeypair::generate(scheme)?;
        assert_eq!(kp.classical_pk_bytes().len(), exp_c_pk);
        assert_eq!(kp.pq_pk_bytes().len(), exp_pq_pk);
        assert_eq!(scheme.expected_pk_len(), exp_c_pk + exp_pq_pk);
        assert_eq!(scheme.expected_sig_len(), exp_c_sig + exp_pq_sig);

        let env = kp.sign_envelope(DOMAIN, &tx_hash)?;
        assert_eq!(env.classical_pk.len(), exp_c_pk);
        assert_eq!(env.pq_pk.len(), exp_pq_pk);
        assert_eq!(env.classical_sig.len(), exp_c_sig);
        assert_eq!(env.pq_sig.len(), exp_pq_sig);
        env.validate_structure()?;

        verify_envelope(&env)?;
    }

    assert!(suite_start.elapsed() > Duration::ZERO);
    Ok(())
}

#[test]
fn bench_sequential_hybrid_batch_verify_n100() -> Result<(), Box<dyn std::error::Error>> {
    let hybrid_schemes = [
        CryptoScheme::HybridEd25519MlDsa65,
        CryptoScheme::HybridSecp256k1MlDsa65,
    ];

    for scheme in hybrid_schemes {
        let mut envelopes: Vec<HybridEnvelope> = Vec::with_capacity(BATCH_SIZE);
        for i in 0..BATCH_SIZE {
            let mut seed = [0u8; 32];
            seed[..8].copy_from_slice(&(i as u64).to_le_bytes());
            let kp = AgileKeypair::from_master_seed(scheme, seed)?;
            let msg = *blake3::hash(&i.to_le_bytes()).as_bytes();
            let env = kp.sign_envelope(DOMAIN, &msg)?;
            envelopes.push(env);
        }

        assert_eq!(envelopes.len(), BATCH_SIZE);

        let verify_start = Instant::now();
        for env in &envelopes {
            verify_envelope(env)?;
        }
        assert!(verify_start.elapsed() > Duration::ZERO);
    }

    Ok(())
}
