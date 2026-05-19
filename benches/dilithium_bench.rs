//! Benchmark: Dilithium-3 batch verification + aggregation.

use criterion::{criterion_group, criterion_main, Criterion, BenchmarkId};
use zekko_crypto::dilithium::{DilithiumKeyPair, DilithiumSignature, sign};
use zekko_crypto::dilithium_agg::{batch_verify, aggregate_signatures};
use zekko_crypto::hash::blake3_hash;

fn bench_batch_verify_1000(c: &mut Criterion) {
    let mut group = c.benchmark_group("batch_verify");
    
    // Generate 1000 Dilithium keypairs
    let keypairs: Vec<DilithiumKeyPair> = (0..1000)
        .map(|_| DilithiumKeyPair::generate())
        .collect();
    
    // Sign 1000 random messages
    let messages: Vec<[u8; 32]> = (0..1000)
        .map(|i| blake3_hash(&i.to_be_bytes()))
        .collect();
    
    let signatures: Vec<DilithiumSignature> = keypairs.iter()
        .zip(&messages)
        .map(|(kp, msg)| sign(kp, msg))
        .collect();
    
    let public_keys: Vec<_> = keypairs.iter().map(|kp| kp.public_key).collect();
    
    group.bench_function("verify_1000_sigs", |b| {
        b.iter(|| {
            let result = batch_verify(&public_keys, &messages, &signatures);
            assert!(result.is_ok(), "batch verification should succeed");
        });
    });
    
    group.finish();
}

fn bench_aggregate_100_sigs(c: &mut Criterion) {
    let mut group = c.benchmark_group("aggregate");
    
    // Generate 100 validator keypairs
    let keypairs: Vec<DilithiumKeyPair> = (0..100)
        .map(|_| DilithiumKeyPair::generate())
        .collect();
    
    // Sign same block hash
    let block_hash = blake3_hash(b"test_block_hash");
    
    let signatures: Vec<DilithiumSignature> = keypairs.iter()
        .map(|kp| sign(kp, &block_hash))
        .collect();
    
    let public_keys: Vec<_> = keypairs.iter().map(|kp| kp.public_key).collect();
    
    group.bench_function("aggregate_100_sigs", |b| {
        b.iter(|| {
            let result = aggregate_signatures(&public_keys, &signatures, &block_hash);
            assert!(result.is_ok(), "aggregation should succeed");
            let agg = result.unwrap();
            // Target: aggregate proof < 50KB
            assert!(agg.len() < 50_000, "aggregate proof should be < 50KB, got {}", agg.len());
        });
    });
    
    group.bench_with_input(BenchmarkId::from_parameter(10), &10, |b, &n| {
        let keypairs: Vec<DilithiumKeyPair> = (0..n).map(|_| DilithiumKeyPair::generate()).collect();
        let signatures: Vec<DilithiumSignature> = keypairs.iter().map(|kp| sign(kp, &block_hash)).collect();
        let public_keys: Vec<_> = keypairs.iter().map(|kp| kp.public_key).collect();
        
        b.iter(|| {
            let result = aggregate_signatures(&public_keys, &signatures, &block_hash);
            assert!(result.is_ok());
        });
    });
    
    group.finish();
}

criterion_group!(benches, bench_batch_verify_1000, bench_aggregate_100_sigs);
criterion_main!(benches);
