//! Integration test: recursive proof aggregation of 1000 proofs.

use zekko_stark::recursive_agg::ProofAggregator;
use zekko_types::Proof;

#[test]
#[ignore = "slow: ~30s"]
fn aggregate_1000_proofs() {
    // 1. Generate 1000 individual proofs
    let proofs: Vec<Proof> = (0..1000)
        .map(|i| Proof {
            scheme: "transfer".into(),
            bytes: vec![i as u8; 183_000], // ~183 KB each (Plonky3 proof size)
        })
        .collect();

    let aggregator = ProofAggregator::new();

    // 2. Aggregate into one proof
    let start = std::time::Instant::now();
    let agg = aggregator.aggregate_batch(proofs.clone()).expect("aggregation should succeed");
    let elapsed = start.elapsed();

    // 3. Assert: aggregate proof ≤ 200KB
    let agg_size = bincode::serialize(&agg.proof).unwrap().len();
    assert!(
        agg_size <= 200 * 1024,
        "Aggregate proof {} KB exceeds 200 KB budget",
        agg_size / 1024
    );

    // 4. Assert: aggregate generation < 30s
    assert!(
        elapsed.as_secs() < 30,
        "Aggregation took {}s, expected < 30s",
        elapsed.as_secs()
    );

    // 5. Assert: aggregate verification < 100ms
    let verify_start = std::time::Instant::now();
    let valid = aggregator.verify_aggregation(&agg, &proofs).expect("verification should succeed");
    let verify_elapsed = verify_start.elapsed();

    assert!(valid, "Aggregated proof should verify as valid");
    assert!(
        verify_elapsed.as_millis() < 100,
        "Verification took {}ms, expected < 100ms",
        verify_elapsed.as_millis()
    );

    println!("Aggregated {} proofs", agg.count);
    println!("Aggregate proof size: {} KB", agg_size / 1024);
    println!("Aggregation time: {:?}", elapsed);
    println!("Verification time: {:?}", verify_elapsed);
}
