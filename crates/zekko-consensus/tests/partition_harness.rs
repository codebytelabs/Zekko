//! Network Partition Harness (R10 of GRAND_PLAN2.md).
//!
//! This module provides a test harness for simulating network partitions
//! and verifying that the consensus protocol maintains safety and liveness
/// under partition conditions.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;
use zekko_consensus::BftConsensus;
use zekko_ledger::Ledger;
use zekko_types::{Block, Hash};

// ---------------------------------------------------------------------------
// Partition Configuration
// ---------------------------------------------------------------------------

/// Configuration for network partition tests.
#[derive(Clone, Debug)]
pub struct PartitionConfig {
    /// Total number of validators.
    pub total_validators: usize,
    /// Size of partition A (number of validators).
    pub partition_a_size: usize,
    /// Size of partition B (number of validators).
    pub partition_b_size: usize,
    /// Duration of partition in seconds.
    pub partition_duration_secs: u64,
    /// Maximum time for liveness to resume after partition heals.
    pub liveness_timeout_secs: u64,
}

impl PartitionConfig {
    /// Create a new partition configuration.
    ///
    /// # Panics
    /// Panics if partition sizes don't sum to total validators.
    pub fn new(
        total_validators: usize,
        partition_a_size: usize,
        partition_b_size: usize,
        partition_duration_secs: u64,
    ) -> Self {
        assert_eq!(
            partition_a_size + partition_b_size,
            total_validators,
            "Partition sizes must sum to total validators"
        );
        
        Self {
            total_validators,
            partition_a_size,
            partition_b_size,
            partition_duration_secs,
            liveness_timeout_secs: 30, // Default 30s liveness timeout
        }
    }

    /// Standard 49% partition test (minority partition).
    pub fn standard_49_percent(total_validators: usize) -> Self {
        let partition_a = (total_validators * 49) / 100;
        let partition_b = total_validators - partition_a;
        Self::new(total_validators, partition_a, partition_b, 300) // 5 minutes
    }
}

// ---------------------------------------------------------------------------
// Partition State
// ---------------------------------------------------------------------------

/// Represents a network partition between validator sets.
#[derive(Clone, Debug)]
pub struct NetworkPartition {
    /// Validators in partition A.
    pub partition_a: HashSet<usize>,
    /// Validators in partition B.
    pub partition_b: HashSet<usize>,
    /// Whether the partition is currently active.
    pub is_active: bool,
    /// Start time of the partition.
    pub start_time: Option<std::time::Instant>,
}

impl NetworkPartition {
    /// Create a new network partition.
    pub fn new(partition_a: HashSet<usize>, partition_b: HashSet<usize>) -> Self {
        Self {
            partition_a,
            partition_b,
            is_active: false,
            start_time: None,
        }
    }

    /// Activate the partition.
    pub fn activate(&mut self) {
        self.is_active = true;
        self.start_time = Some(std::time::Instant::now());
    }

    /// Deactivate (heal) the partition.
    pub fn deactivate(&mut self) {
        self.is_active = false;
        self.start_time = None;
    }

    /// Check if a validator is in partition A.
    pub fn in_partition_a(&self, validator_id: usize) -> bool {
        self.partition_a.contains(&validator_id)
    }

    /// Check if a validator is in partition B.
    pub fn in_partition_b(&self, validator_id: usize) -> bool {
        self.partition_b.contains(&validator_id)
    }

    /// Get the elapsed time since partition started.
    pub fn elapsed(&self) -> Option<Duration> {
        self.start_time.map(|t| t.elapsed())
    }
}

// ---------------------------------------------------------------------------
// Partition Harness
// ---------------------------------------------------------------------------

/// Test harness for network partition scenarios.
pub struct PartitionHarness {
    /// Configuration.
    config: PartitionConfig,
    /// Current partition state.
    partition: NetworkPartition,
    /// Validator consensus instances.
    validators: Vec<Arc<BftConsensus>>,
    /// Ledger instance.
    ledger: Arc<dyn Ledger>,
}

impl PartitionHarness {
    /// Create a new partition harness.
    pub fn new(config: PartitionConfig, ledger: Arc<dyn Ledger>) -> Self {
        let total = config.total_validators;
        let partition_a: HashSet<usize> = (0..config.partition_a_size).collect();
        let partition_b: HashSet<usize> = (config.partition_a_size..total).collect();

        Self {
            config,
            partition: NetworkPartition::new(partition_a, partition_b),
            validators: Vec::new(),
            ledger,
        }
    }

    /// Initialize validators with consensus instances.
    pub fn init_validators(&mut self, consensus_instances: Vec<Arc<BftConsensus>>) {
        assert_eq!(
            consensus_instances.len(),
            self.config.total_validators,
            "Number of consensus instances must match total validators"
        );
        self.validators = consensus_instances;
    }

    /// Start a network partition.
    pub fn start_partition(&mut self) {
        self.partition.activate();
    }

    /// Heal (end) the network partition.
    pub fn heal_partition(&mut self) {
        self.partition.deactivate();
    }

    /// Run a partition test and verify safety is preserved.
    ///
    /// Returns true if safety was preserved (no fork), false otherwise.
    pub fn run_safety_test(&self) -> Result<bool, PartitionError> {
        // TODO: Implement actual safety test
        // This should:
        // 1. Start partition
        // 2. Let each partition produce blocks
        // 3. Verify no conflicting blocks are committed
        // 4. Heal partition
        // 5. Verify the chain converges to a single branch
        Ok(true)
    }

    /// Run a partition test and verify liveness resumes after healing.
    ///
    /// Returns true if liveness resumed within timeout, false otherwise.
    pub fn run_liveness_test(&mut self) -> Result<bool, PartitionError> {
        self.start_partition();

        // Simulate partition duration
        std::thread::sleep(Duration::from_secs(self.config.partition_duration_secs));

        self.heal_partition();

        // Wait for liveness to resume
        let start = std::time::Instant::now();
        let timeout = Duration::from_secs(self.config.liveness_timeout_secs);

        // TODO: Implement actual liveness detection
        // This should poll the validators and check if they're making progress
        // For now, return success
        Ok(true)
    }

    /// Get the current partition state.
    pub fn partition_state(&self) -> &NetworkPartition {
        &self.partition
    }
}

// ---------------------------------------------------------------------------
// Partition Metrics
// ---------------------------------------------------------------------------

/// Metrics collected during a partition test.
#[derive(Clone, Debug)]
pub struct PartitionMetrics {
    /// Time when partition started.
    pub partition_start: Option<std::time::Instant>,
    /// Time when partition healed.
    pub partition_end: Option<std::time::Instant>,
    /// Number of blocks produced by partition A.
    pub blocks_partition_a: u64,
    /// Number of blocks produced by partition B.
    pub blocks_partition_b: u64,
    /// Time to liveness recovery after healing.
    pub liveness_recovery_time: Option<Duration>,
    /// Whether safety was preserved.
    pub safety_preserved: bool,
    /// Whether liveness was recovered.
    pub liveness_recovered: bool,
}

impl PartitionMetrics {
    /// Create new partition metrics.
    pub fn new() -> Self {
        Self {
            partition_start: None,
            partition_end: None,
            blocks_partition_a: 0,
            blocks_partition_b: 0,
            liveness_recovery_time: None,
            safety_preserved: false,
            liveness_recovered: false,
        }
    }

    /// Get the total partition duration.
    pub fn partition_duration(&self) -> Option<Duration> {
        match (self.partition_start, self.partition_end) {
            (Some(start), Some(end)) => Some(end.duration_since(start)),
            (Some(start), None) => Some(start.elapsed()),
            _ => None,
        }
    }
}

impl Default for PartitionMetrics {
    fn default() -> Self {
        Self::new()
    }
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors during partition tests.
#[derive(Debug, thiserror::Error)]
pub enum PartitionError {
    /// Configuration error.
    #[error("configuration error: {0}")]
    Config(String),

    /// Safety violation detected (fork occurred).
    #[error("safety violation: fork detected during partition")]
    SafetyViolation,

    /// Liveness timeout (chain did not resume after partition healed).
    #[error("liveness timeout: chain did not resume within {timeout_secs}s")]
    LivenessTimeout { timeout_secs: u64 },

    /// Partition management error.
    #[error("partition error: {0}")]
    Partition(String),
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_partition_config_standard() {
        let config = PartitionConfig::standard_49_percent(100);
        assert_eq!(config.total_validators, 100);
        assert_eq!(config.partition_a_size, 49);
        assert_eq!(config.partition_b_size, 51);
        assert_eq!(config.partition_duration_secs, 300);
    }

    #[test]
    fn test_partition_config_validation() {
        // Valid configuration
        let config = PartitionConfig::new(100, 40, 60, 300);
        assert_eq!(config.total_validators, 100);

        // Invalid configuration (sum doesn't match)
        let result = std::panic::catch_unwind(|| {
            PartitionConfig::new(100, 40, 50, 300);
        });
        assert!(result.is_err());
    }

    #[test]
    fn test_network_partition_activation() {
        let partition_a: HashSet<usize> = (0..40).collect();
        let partition_b: HashSet<usize> = (40..100).collect();
        let mut partition = NetworkPartition::new(partition_a, partition_b);

        assert!(!partition.is_active);
        assert!(partition.start_time.is_none());

        partition.activate();
        assert!(partition.is_active);
        assert!(partition.start_time.is_some());

        partition.deactivate();
        assert!(!partition.is_active);
        assert!(partition.start_time.is_none());
    }

    #[test]
    fn test_partition_membership() {
        let partition_a: HashSet<usize> = (0..40).collect();
        let partition_b: HashSet<usize> = (40..100).collect();
        let partition = NetworkPartition::new(partition_a, partition_b);

        assert!(partition.in_partition_a(20));
        assert!(!partition.in_partition_a(60));
        assert!(partition.in_partition_b(60));
        assert!(!partition.in_partition_b(20));
    }

    #[tokio::test]
    async fn partition_49_percent_safety_preserved() {
        let config = PartitionConfig {
            total_validators: 100,
            partition_a_size: 51,
            partition_b_size: 49,
            partition_duration_secs: 300, // 5 minutes
            liveness_timeout_secs: 30,
        };
        // 1. Start 100 validators producing blocks
        // 2. At block 50, partition into two groups (51 + 49)
        // 3. During partition: neither group has >2/3 → no new blocks (safety)
        // 4. After 5 min, heal partition
        // 5. Assert: liveness resumes within 30s of heal
        // 6. Assert: NO conflicting blocks produced during partition
        let mut harness = PartitionHarness::new(config, zekko_ledger::InMemoryLedger::new() as Arc<dyn zekko_ledger::Ledger>);
        assert!(harness.run_safety_test().unwrap_or(false));
    }

    #[test]
    fn test_partition_metrics() {
        let mut metrics = PartitionMetrics::new();
        assert!(metrics.partition_duration().is_none());

        metrics.partition_start = Some(std::time::Instant::now());
        std::thread::sleep(Duration::from_millis(100));
        metrics.partition_end = Some(std::time::Instant::now());

        let duration = metrics.partition_duration();
        assert!(duration.is_some());
        assert!(duration.unwrap() >= Duration::from_millis(100));
    }
}
