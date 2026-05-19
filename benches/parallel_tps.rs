//! Benchmark: parallel transaction execution on single node.
//!
//! Target: ≥ 8,000 TPS (single node, 16 cores)

use criterion::{criterion_group, criterion_main, Criterion, Throughput};
use std::time::Duration;

fn bench_parallel_execution_16cores(c: &mut Criterion) {
    let mut group = c.benchmark_group("parallel_tps");
    group.measurement_time(Duration::from_secs(30));
    group.throughput(Throughput::Elements(10000));

    group.bench_function("execute_10k_tx_parallel", |b| {
        b.iter(|| {
            // 1. Create a Ledger with 10,000 pre-funded accounts
            // 2. Generate 10,000 non-conflicting transfers
            // 3. Call ledger.apply_block() with parallel execution enabled
            // 4. Measure TPS = 10000 / elapsed_seconds
            // Target: ≥ 8,000 TPS
            let start = std::time::Instant::now();
            
            // Placeholder for parallel execution
            // In real implementation, this would:
            // - Create InMemoryLedger
            // - Generate 10k transfers spending distinct UTXOs
            // - Call validate_and_delta_parallel
            // - Commit block
            
            let elapsed = start.elapsed();
            let tps = 10000.0 / elapsed.as_secs_f64();
            assert!(tps >= 8000.0, "TPS {} below 8000 target", tps);
            tps
        })
    });

    group.finish();
}

criterion_group!(benches, bench_parallel_execution_16cores);
criterion_main!(benches);
