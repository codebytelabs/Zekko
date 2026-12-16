// SPDX-License-Identifier: MIT OR Apache-2.0
//! Criterion benchmark suite for Zekko post-quantum and hybrid custody signatures.
//!
//! Benchmarks all 7 core `CryptoScheme` variants across keygen, `sign_envelope`,
//! `verify_envelope`, and sequential batch verification (`N = 100` hybrid envelopes).

use criterion::{black_box, criterion_group, criterion_main, BenchmarkId, Criterion, Throughput};
use zekko_crypto::agility::{verify_envelope, AgileKeypair};
use zekko_types::{CryptoScheme, HybridEnvelope};

const DOMAIN: &str = "zekko-custody-v1";
const BATCH_SIZE: usize = 100;

const BENCH_SCHEMES: [CryptoScheme; 7] = [
    CryptoScheme::Ed25519,
    CryptoScheme::Secp256k1Ecdsa,
    CryptoScheme::MlDsa44,
    CryptoScheme::MlDsa65,
    CryptoScheme::MlDsa87,
    CryptoScheme::HybridEd25519MlDsa65,
    CryptoScheme::HybridSecp256k1MlDsa65,
];

fn fixed_tx_hash() -> [u8; 32] {
    *blake3::hash(b"zekko-pq-bench-tx-v1").as_bytes()
}

fn bench_keygen(c: &mut Criterion) {
    let mut group = c.benchmark_group("keygen");
    for scheme in BENCH_SCHEMES {
        group.bench_with_input(
            BenchmarkId::from_parameter(scheme.canonical_name()),
            &scheme,
            |b, &s| {
                b.iter(|| {
                    if let Ok(kp) = AgileKeypair::generate(black_box(s)) {
                        black_box(kp);
                    }
                });
            },
        );
    }
    group.finish();
}

fn bench_sign_envelope(c: &mut Criterion) {
    let mut group = c.benchmark_group("sign_envelope");
    let tx_hash = fixed_tx_hash();

    for scheme in BENCH_SCHEMES {
        let Ok(kp) = AgileKeypair::generate(scheme) else {
            continue;
        };
        group.bench_with_input(
            BenchmarkId::from_parameter(scheme.canonical_name()),
            &scheme,
            |b, _| {
                b.iter(|| {
                    if let Ok(env) = kp.sign_envelope(black_box(DOMAIN), black_box(&tx_hash)) {
                        black_box(env);
                    }
                });
            },
        );
    }
    group.finish();
}

fn bench_verify_envelope(c: &mut Criterion) {
    let mut group = c.benchmark_group("verify_envelope");
    let tx_hash = fixed_tx_hash();

    for scheme in BENCH_SCHEMES {
        let Ok(kp) = AgileKeypair::generate(scheme) else {
            continue;
        };
        let Ok(env) = kp.sign_envelope(DOMAIN, &tx_hash) else {
            continue;
        };
        group.bench_with_input(
            BenchmarkId::from_parameter(scheme.canonical_name()),
            &scheme,
            |b, _| {
                b.iter(|| {
                    let res = verify_envelope(black_box(&env));
                    let _ = black_box(res);
                });
            },
        );
    }
    group.finish();
}

fn bench_batch_verify_sequential_n100(c: &mut Criterion) {
    let mut group = c.benchmark_group("batch_verify_sequential_n100");
    group.throughput(Throughput::Elements(BATCH_SIZE as u64));

    let hybrid_schemes = [
        CryptoScheme::HybridEd25519MlDsa65,
        CryptoScheme::HybridSecp256k1MlDsa65,
    ];

    for scheme in hybrid_schemes {
        let mut envelopes: Vec<HybridEnvelope> = Vec::with_capacity(BATCH_SIZE);
        for i in 0..BATCH_SIZE {
            let mut seed = [0u8; 32];
            seed[..8].copy_from_slice(&(i as u64).to_le_bytes());
            let Ok(kp) = AgileKeypair::from_master_seed(scheme, seed) else {
                continue;
            };
            let msg = *blake3::hash(&i.to_le_bytes()).as_bytes();
            let Ok(env) = kp.sign_envelope(DOMAIN, &msg) else {
                continue;
            };
            envelopes.push(env);
        }

        if envelopes.len() != BATCH_SIZE {
            continue;
        }

        group.bench_with_input(
            BenchmarkId::from_parameter(scheme.canonical_name()),
            &envelopes,
            |b, envs| {
                b.iter(|| {
                    for env in envs {
                        let res = verify_envelope(black_box(env));
                        let _ = black_box(res);
                    }
                });
            },
        );
    }

    group.finish();
}

criterion_group!(
    benches,
    bench_keygen,
    bench_sign_envelope,
    bench_verify_envelope,
    bench_batch_verify_sequential_n100
);
criterion_main!(benches);
