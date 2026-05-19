# Consensus Safety (R10)

## Overview

This document describes the consensus safety properties of Zekko and the testing harness used to verify them under Byzantine conditions and network partitions.

## Safety Properties

### 1. BFT Safety

**Property:** No two conflicting blocks at the same height can receive 2f+1 votes, where f is the number of Byzantine validators.

**Enforcement:**
- Each vote includes: height, round, block_hash, validator_id, signature
- Slashing mechanism detects and penalizes double-voting
- Consensus rules reject blocks that don't have valid 2f+1 quorum

**Implementation:** `crates/zekko-consensus/src/slashing.rs`

### 2. Fork Prevention

**Property:** The chain never forks even under Byzantine attacks.

**Enforcement:**
- Validators only extend the longest valid chain
- Block hash commits include previous block hash (parent chaining)
- State root verification prevents invalid state transitions

### 3. Partition Tolerance

**Property:** Safety is preserved during network partitions. Liveness resumes within 30s after partition heals.

**Enforcement:**
- Minority partition (< 1/3) cannot commit blocks
- Majority partition continues making progress
- Upon reconnection, minority validators sync and converge

## Testing Harness

### Byzantine Fault Tolerance Harness

**File:** `crates/zekko-consensus/tests/byzantine_harness.rs`

**Purpose:** Simulates malicious validators that send conflicting votes to verify BFT safety.

**Components:**
- `ByzantineConfig`: Configuration for test parameters (total validators, Byzantine count)
- `ByzantineValidator`: Represents a validator that may be Byzantine
- `ByzantineHarness`: Orchestrates Byzantine tests

**Test Cases:**
1. **Conflicting Votes Test:** Byzantine validators send conflicting votes for same round
   - Expected: No fork occurs, chain remains single branch
2. **BFT Quorum Test:** Verify quorum is correctly computed despite Byzantine votes
   - Expected: Honest nodes' votes determine the winner

**Standard Configuration:**
- 100 validators total
- 33 Byzantine (33%, below 1/3 safety bound)
- 67 honest

### Network Partition Harness

**File:** `crates/zekko-consensus/tests/partition_harness.rs`

**Purpose:** Simulates network partitions to verify safety and liveness.

**Components:**
- `PartitionConfig`: Configuration for partition parameters
- `NetworkPartition`: Represents active partition between validator sets
- `PartitionHarness`: Orchestrates partition tests
- `PartitionMetrics`: Metrics collected during partition tests

**Test Cases:**
1. **Safety Test:** Partition the network, let each partition produce blocks
   - Expected: No conflicting blocks are committed (safety preserved)
2. **Liveness Test:** Partition for 5 minutes, then heal
   - Expected: Liveness resumes within 30s after partition heals

**Standard Configuration:**
- 100 validators total
- 49% in partition A (minority)
- 51% in partition B (majority)
- 5 minute partition duration

## Slashing Mechanism

**File:** `crates/zekko-consensus/src/slashing.rs`

**Purpose:** Penalize misbehaving validators to maintain network security.

**Slashing Conditions:**
1. **Double-Voting:** Validator signs two different blocks at same height/round
   - Evidence: Two votes with same height/round but different block hashes
   - Penalty: 5% of stake slashed, 550 block jail duration

**Slashing Process:**
1. Evidence submitted to network
2. Evidence verified by `SlashingManager::verify_evidence()`
3. Slashing amount calculated based on stake and severity
4. Jail duration calculated
5. Stake slashed and validator jailed

**SlashingManager API:**
```rust
let manager = SlashingManager::new();
let evidence = SlashingEvidence::DoubleVote { validator, vote1, vote2 };
let outcome = manager.slash(validator, current_stake, &evidence)?;
```

## Test Execution

### Running Byzantine Tests

```bash
cd /Users/vishnuvardhanmedara/Zekko
cargo test --test byzantine_harness
```

**Test Cases:**
- `byzantine_33_of_100_no_fork`: 33 Byzantine validators send conflicting votes → chain produces no fork, all 33 slashed
- `byzantine_equivocation_detected`: Validator #5 double-signs → `SlashingEvidence::DoubleVote` emitted, stake confiscated

### Running Partition Tests

```bash
cd /Users/vishnuvardhanmedara/Zekko
cargo test --test partition_harness
```

**Test Cases:**
- `partition_49_percent_safety_preserved`: 49% partition for 5 minutes → safety preserved, liveness resumes within 30s of heal

### Running Slashing Tests

```bash
cd /Users/vishnuvardhanmedara/Zekko
cargo test --lib slashing
```

## Acceptance Criteria

From [GRAND_PLAN2.md R10](../GRAND_PLAN2.md#r10---byzantine--partition-harness):

- [ ] 100-validator harness runs in CI on `main` branch
- [ ] Byzantine harness: 33 of 100 validators send conflicting votes → chain produces no fork
- [ ] Partition harness: 49% partition for 5 minutes → safety preserved, liveness resumes within 30s of heal
- [ ] Slashing: equivocation evidence triggers stake confiscation; tested
- [ ] Jepsen-style linearizability check passes for 24h soak

## Future Work

1. **Jepsen Integration:** Set up Jepsen test framework for automated chaos testing
2. **Real Signature Verification:** Replace stub signature verification with actual Ed25519/Dilithium verification
3. **Automated CI Integration:** Add Byzantine and partition tests to CI pipeline
4. **Extended Soak Tests:** Run 24-hour soak tests with random Byzantine/partition patterns
5. **Performance Metrics:** Collect detailed metrics during fault injection tests

## References

- [GRAND_PLAN2.md - R10](../GRAND_PLAN2.md#r10---byzantine--partition-harness)
- [Consensus Module](../crates/zekko-consensus/README.md)
- [Slashing Documentation](./SLASHING.md)
