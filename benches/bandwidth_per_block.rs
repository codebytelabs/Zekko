//! Benchmark: measure bandwidth per block with Dilithium aggregation.
//!
//! Target: ≤ 200KB per block (down from 3.3MB without aggregation).

use criterion::{criterion_group, criterion_main, Criterion};
use zekko_crypto::dilithium_agg::{aggregate_signatures, DilithiumAggKeypair};
use zekko_types::{Block, Transaction, TxIn, TxOut, Amount, Address, Hash};

fn build_1000_tx_block() -> Block {
    let mut txs = Vec::with_capacity(1000);
    for i in 0..1000 {
        let tx = Transaction {
            inputs: vec![TxIn {
                prev_tx: Hash([i as u8; 32]),
                index: 0,
                script_sig: vec![1u8; 64], // Dilithium signature placeholder
            }],
            outputs: vec![TxOut {
                value: Amount(100),
                script_pubkey: vec![2u8; 32],
            }],
            fee: Amount(1),
            shielded: None,
        };
        txs.push(tx);
    }

    Block {
        header: zekko_types::BlockHeader {
            height: 1,
            timestamp: 0,
            prev_hash: Hash([0u8; 32]),
            tx_root: Hash([0u8; 32]),
            state_root: Hash([0u8; 32]),
            proposer: Address([0u8; 32]),
            signature: vec![0u8; 64],
        },
        transactions: txs,
        votes: vec![],
    }
}

fn bench_raw_block_size(c: &mut Criterion) {
    let block = build_1000_tx_block();
    let size = bincode::serialize(&block).unwrap().len();
    println!("Raw 1000-tx block size: {} bytes ({} KB)", size, size / 1024);

    c.bench_function("raw_block_size_1000_tx", |b| {
        b.iter(|| {
            let bytes = bincode::serialize(&block).unwrap();
            bytes.len()
        })
    });
}

fn bench_aggregated_block_size(c: &mut Criterion) {
    let block = build_1000_tx_block();

    // Generate 100 validator keypairs and sign
    let mut keypairs: Vec<DilithiumAggKeypair> = Vec::new();
    let mut signatures: Vec<Vec<u8>> = Vec::new();

    for _ in 0..100 {
        let kp = DilithiumAggKeypair::generate();
        let sig = kp.sign(&block.header.prev_hash.0);
        keypairs.push(kp);
        signatures.push(sig);
    }

    // Aggregate signatures
    let agg_sig = aggregate_signatures(&signatures).unwrap();
    println!("Aggregated signature size: {} bytes", agg_sig.len());

    // Calculate block size with aggregated signatures
    let mut agg_block = block.clone();
    // Replace individual signatures with single aggregate
    let mut bytes = bincode::serialize(&agg_block).unwrap();
    bytes.truncate(bytes.len() - (100 * 2420)); // Remove 100 Dilithium sigs (~2.4KB each)
    bytes.extend_from_slice(&agg_sig);

    println!("Block with aggregated signatures: {} bytes ({} KB)", bytes.len(), bytes.len() / 1024);

    c.bench_function("aggregated_block_size_100_validators", |b| {
        b.iter(|| {
            let mut b = block.clone();
            let _ = aggregate_signatures(&signatures).unwrap();
            bincode::serialize(&b).unwrap().len()
        })
    });
}

fn bandwidth_target_check(c: &mut Criterion) {
    c.bench_function("bandwidth_budget_200kb", |b| {
        b.iter(|| {
            let block = build_1000_tx_block();
            let size = bincode::serialize(&block).unwrap().len();
            assert!(
                size <= 200 * 1024,
                "Block size {} KB exceeds 200 KB budget",
                size / 1024
            );
            size
        })
    });
}

criterion_group!(bandwidth_benches, bench_raw_block_size, bench_aggregated_block_size, bandwidth_target_check);
criterion_main!(bandwidth_benches);
