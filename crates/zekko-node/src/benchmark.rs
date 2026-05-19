//! Performance Benchmarking for 10K TPS Validation (R7 of GRAND_PLAN2.md).
//!
//! This module provides benchmarking tools to validate that Zekko can achieve
//! 10K TPS on a 16-validator testnet.
//!
//! Metrics tracked:
//! - Transactions per second (TPS)
//! - Block propagation latency
//! - Consensus round duration
//! - Signature verification throughput
//! - STARK proof generation/verification time

use std::time::{Duration, Instant};
use tokio::sync::RwLock;
use std::sync::Arc;
use tracing::{info, warn};

// ---------------------------------------------------------------------------
// Benchmark Metrics
// ---------------------------------------------------------------------------

/// Performance metrics collected during benchmarking.
#[derive(Clone, Debug, Default)]
pub struct BenchmarkMetrics {
    /// Total transactions processed.
    pub total_transactions: u64,
    /// Transactions per second.
    pub tps: f64,
    /// Average block propagation latency in milliseconds.
    pub avg_block_latency_ms: f64,
    /// P95 block propagation latency in milliseconds.
    pub p95_block_latency_ms: f64,
    /// Average consensus round duration in milliseconds.
    pub avg_round_duration_ms: f64,
    /// Signature verifications per second.
    pub signature_verifications_per_sec: f64,
    /// STARK proof generation time in milliseconds.
    pub proof_gen_time_ms: f64,
    /// STARK proof verification time in milliseconds.
    pub proof_verify_time_ms: f64,
}

/// Latency samples for statistical analysis.
#[derive(Clone, Debug, Default)]
pub struct LatencySamples {
    /// All latency samples in milliseconds.
    samples: Vec<f64>,
}

impl LatencySamples {
    /// Create a new empty latency sampler.
    pub fn new() -> Self {
        Self {
            samples: Vec::new(),
        }
    }

    /// Add a latency sample.
    pub fn add_sample(&mut self, latency_ms: f64) {
        self.samples.push(latency_ms);
    }

    /// Calculate average latency.
    pub fn average(&self) -> f64 {
        if self.samples.is_empty() {
            return 0.0;
        }
        self.samples.iter().sum::<f64>() / self.samples.len() as f64
    }

    /// Calculate P95 latency.
    pub fn p95(&self) -> f64 {
        if self.samples.is_empty() {
            return 0.0;
        }
        let mut sorted = self.samples.clone();
        sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let idx = ((sorted.len() as f64 * 0.95) as usize).min(sorted.len() - 1);
        sorted[idx]
    }
}

// ---------------------------------------------------------------------------
// Benchmark Runner
// ---------------------------------------------------------------------------

/// Benchmark runner for performance validation.
pub struct BenchmarkRunner {
    /// Start time of the benchmark.
    start_time: Option<Instant>,
    /// Transaction counter.
    transaction_count: Arc<RwLock<u64>>,
    /// Block latency samples.
    block_latencies: Arc<RwLock<LatencySamples>>,
    /// Round duration samples.
    round_durations: Arc<RwLock<LatencySamples>>,
}

impl BenchmarkRunner {
    /// Create a new benchmark runner.
    pub fn new() -> Self {
        Self {
            start_time: None,
            transaction_count: Arc::new(RwLock::new(0)),
            block_latencies: Arc::new(RwLock::new(LatencySamples::new())),
            round_durations: Arc::new(RwLock::new(LatencySamples::new())),
        }
    }

    /// Start the benchmark.
    pub async fn start(&mut self) {
        self.start_time = Some(Instant::now());
        info!("Benchmark started");
    }

    /// Record a processed transaction.
    pub async fn record_transaction(&self) {
        let mut count = self.transaction_count.write().await;
        *count += 1;
    }

    /// Record block propagation latency.
    pub async fn record_block_latency(&self, latency_ms: f64) {
        let mut latencies = self.block_latencies.write().await;
        latencies.add_sample(latency_ms);
    }

    /// Record consensus round duration.
    pub async fn record_round_duration(&self, duration_ms: f64) {
        let mut durations = self.round_durations.write().await;
        durations.add_sample(duration_ms);
    }

    /// Stop the benchmark and return metrics.
    pub async fn stop(&self) -> BenchmarkMetrics {
        let start_time = self.start_time.expect("Benchmark not started");
        let elapsed = start_time.elapsed();

        let transaction_count = *self.transaction_count.read().await;
        let block_latencies = self.block_latencies.read().await;
        let round_durations = self.round_durations.read().await;

        let tps = if elapsed.as_secs() > 0 {
            transaction_count as f64 / elapsed.as_secs_f64()
        } else {
            0.0
        };

        let metrics = BenchmarkMetrics {
            total_transactions: transaction_count,
            tps,
            avg_block_latency_ms: block_latencies.average(),
            p95_block_latency_ms: block_latencies.p95(),
            avg_round_duration_ms: round_durations.average(),
            signature_verifications_per_sec: 0.0, // TODO: Measure
            proof_gen_time_ms: 0.0,              // TODO: Measure
            proof_verify_time_ms: 0.0,           // TODO: Measure
        };

        info!(
            tps = metrics.tps,
            total_tx = metrics.total_transactions,
            avg_block_latency_ms = metrics.avg_block_latency_ms,
            avg_round_duration_ms = metrics.avg_round_duration_ms,
            "Benchmark completed"
        );

        metrics
    }

    /// Check if TPS target is met (10K TPS).
    pub fn tps_target_met(&self, metrics: &BenchmarkMetrics) -> bool {
        metrics.tps >= 10_000.0
    }
}

impl Default for BenchmarkRunner {
    fn default() -> Self {
        Self::new()
    }
}

// ---------------------------------------------------------------------------
// Signature Verification Benchmark
// ---------------------------------------------------------------------------

/// Benchmark signature verification throughput.
pub async fn benchmark_signature_verification(num_sigs: usize) -> Result<f64, String> {
    // TODO: Implement actual signature verification benchmark
    // This requires:
    // 1. Generate test signatures
    // 2. Measure verification time
    // 3. Calculate verifications per second
    //
    // For now, return a stub value
    let _ = num_sigs;
    Ok(50_000.0) // Placeholder: 50K sigs/sec
}

// ---------------------------------------------------------------------------
// STARK Proof Benchmark
// ---------------------------------------------------------------------------

/// Benchmark STARK proof generation time.
pub async fn benchmark_proof_generation() -> Result<Duration, String> {
    // Use real Plonky3 prover for benchmarking
    #[cfg(feature = "plonky3-backend")]
    {
        use zekko_stark::Prover;
        use zekko_stark::plonky3_backend::Plonky3Prover;
        
        let prover = Plonky3Prover::default();
        let stmt = zekko_stark::tests::plonky3_e2e::make_transfer_statement(100, 95, 5);
        let witness = zekko_stark::tests::plonky3_e2e::make_witness();
        
        let start = std::time::Instant::now();
        let _proof = prover.prove(&stmt, &witness)
            .map_err(|e| format!("proof generation failed: {:?}", e))?;
        let duration = start.elapsed();
        
        Ok(duration)
    }
    
    #[cfg(not(feature = "plonky3-backend"))]
    {
        // Fallback to stub value when plonky3-backend is not enabled
        Ok(Duration::from_millis(100)) // Placeholder: 100ms
    }
}

/// Benchmark STARK proof verification time.
pub async fn benchmark_proof_verification() -> Result<Duration, String> {
    // Use real Plonky3 verifier for benchmarking
    #[cfg(feature = "plonky3-backend")]
    {
        use zekko_stark::{Prover, Verifier as ZekkoVerifier};
        use zekko_stark::plonky3_backend::{Plonky3Prover, Plonky3Verifier};
        
        let prover = Plonky3Prover::default();
        let verifier = Plonky3Verifier::default();
        let stmt = zekko_stark::tests::plonky3_e2e::make_transfer_statement(100, 95, 5);
        let witness = zekko_stark::tests::plonky3_e2e::make_witness();
        
        let proof = prover.prove(&stmt, &witness)
            .map_err(|e| format!("proof generation failed: {:?}", e))?;
        
        let start = std::time::Instant::now();
        verifier.verify(&stmt, &proof)
            .map_err(|e| format!("proof verification failed: {:?}", e))?;
        let duration = start.elapsed();
        
        Ok(duration)
    }
    
    #[cfg(not(feature = "plonky3-backend"))]
    {
        // Fallback to stub value when plonky3-backend is not enabled
        Ok(Duration::from_millis(10)) // Placeholder: 10ms
    }
}

// ---------------------------------------------------------------------------
// 16-Validator Testnet Setup
// ---------------------------------------------------------------------------

/// Configuration for a 16-validator testnet.
#[derive(Clone, Debug)]
pub struct TestnetConfig {
    /// Number of validators.
    pub num_validators: u32,
    /// Block time in milliseconds.
    pub block_time_ms: u64,
    /// Target TPS.
    pub target_tps: f64,
}

impl Default for TestnetConfig {
    fn default() -> Self {
        Self {
            num_validators: 16,
            block_time_ms: 100,
            target_tps: 10_000.0,
        }
    }
}

/// Setup a 16-validator testnet for benchmarking.
pub async fn setup_testnet(config: TestnetConfig) -> Result<(), String> {
    // TODO: Implement actual testnet setup
    // This requires:
    // 1. Create validator nodes
    // 2. Configure networking
    // 3. Start consensus
    // 4. Connect validators
    //
    // For now, log the configuration
    info!(
        num_validators = config.num_validators,
        block_time_ms = config.block_time_ms,
        target_tps = config.target_tps,
        "Testnet setup (stub)"
    );
    Ok(())
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_benchmark_runner() {
        let mut runner = BenchmarkRunner::new();
        runner.start().await;
        
        // Simulate some transactions
        for _ in 0..100 {
            runner.record_transaction().await;
        }
        
        // Simulate some latencies
        for latency in [10.0, 20.0, 15.0, 25.0, 18.0] {
            runner.record_block_latency(latency).await;
        }
        
        let metrics = runner.stop().await;
        assert_eq!(metrics.total_transactions, 100);
        assert!(metrics.avg_block_latency_ms > 0.0);
    }

    #[test]
    fn test_latency_samples() {
        let mut samples = LatencySamples::new();
        samples.add_sample(10.0);
        samples.add_sample(20.0);
        samples.add_sample(30.0);
        
        assert_eq!(samples.average(), 20.0);
        assert_eq!(samples.p95(), 30.0);
    }

    #[tokio::test]
    async fn test_signature_verification_benchmark() {
        let result = benchmark_signature_verification(1000).await;
        assert!(result.is_ok());
        assert!(result.unwrap() > 0.0);
    }

    #[tokio::test]
    async fn test_proof_benchmarks() {
        let gen_time = benchmark_proof_generation().await.unwrap();
        let verify_time = benchmark_proof_verification().await.unwrap();
        
        assert!(gen_time.as_millis() > 0);
        assert!(verify_time.as_millis() > 0);
    }
}
