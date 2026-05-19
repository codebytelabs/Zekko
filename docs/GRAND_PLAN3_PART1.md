# GRAND_PLAN3 — Part 1: Sprints R2–R8 (Execution Playbook)

> **Purpose:** Zero-ambiguity execution doc. No reasoning required. Follow line-by-line.  
> **Prerequisite:** R1 is ✅ COMPLETE (real p3-uni-stark in consensus).  
> **Date:** 2026-05-18  

---

## What's Done (Do NOT Redo)

| Item | File | Status |
|------|------|--------|
| Plonky3 Prover/Verifier | `crates/zekko-stark/src/plonky3_backend/{prover,verifier}.rs` | ✅ Real p3-uni-stark |
| TransferAir, DilithiumAir, ShieldedAir | `plonky3_backend/{plonky3,dilithium_air,shielded_air,transfer_air}.rs` | ✅ |
| Consensus wires Plonky3Verifier | `crates/zekko-consensus/src/lib.rs:486` | ✅ |
| DKG state machine | `crates/zekko-p2p/src/dkg_protocol.rs` (465 LoC) | ✅ |
| DKG orchestrator | `crates/zekko-node/src/dkg_runner.rs` (144 LoC) | ✅ |
| BlsThresholdCommittee default | `crates/zekko-mempool/src/lib.rs:370` | ✅ |
| Dilithium aggregation code | `crates/zekko-crypto/src/dilithium_agg.rs` | ✅ |
| EC Pedersen commitments | `crates/zekko-crypto/src/pedersen.rs` | ✅ |
| Shielded crate | `crates/zekko-shielded/src/{commitment,note,nullifier,tx,recursive}.rs` | ✅ |
| Turbine + FEC | `crates/zekko-p2p/src/{turbine,fec}.rs` (553 LoC) | ✅ |
| QUIC transport | `crates/zekko-p2p/src/quic_transport.rs` | ✅ |
| Pipeline consensus | `crates/zekko-consensus/src/pipeline.rs` (288 LoC) | ✅ |
| DeFi crate | `crates/zekko-defi/src/{amm,lending,stablecoin}.rs` (750 LoC) | ✅ |
| zkVM bridge | `crates/zekko-contracts/src/zkvm.rs` | ✅ |
| Anon stake types | `crates/zekko-consensus/src/anon_stake.rs` (328 LoC) | ✅ |
| Slashing evidence | `crates/zekko-consensus/src/slashing.rs` (345 LoC) | ✅ |
| Byzantine harness | `crates/zekko-consensus/tests/byzantine_harness.rs` (266 LoC) | ✅ |
| Partition harness | `crates/zekko-consensus/tests/partition_harness.rs` (365 LoC) | ✅ |
| Kani proofs (3 files) | `kani/{monetary_policy,bft_safety,privacy}_kani.rs` | ✅ |
| Funding (6 docs) | `docs/funding/{pitch-deck,one-pager,financial-model,investor-target-list}.md` + 2 grants | ✅ |

---

## R2 — Close DKG (20% remaining)

### Task 2.1: Write `tests/dkg_7val_testnet.rs`

**File:** `crates/zekko-consensus/tests/dkg_7val_testnet.rs` [NEW]

```rust
//! Integration test: 7 validators complete DKG ceremony < 5 seconds.

#[tokio::test]
async fn dkg_7_validators_complete_in_5s() {
    // 1. Create 7 DkgParticipant instances (from zekko_crypto::dkg)
    // 2. Create 7 DkgRunner instances (from zekko_p2p::dkg_protocol)
    //    - Use DkgConfig { deal_timeout: 2s, response_timeout: 1s, justification_timeout: 1s, min_honest: 5 }
    // 3. Wire them with in-memory channels (no real libp2p needed)
    // 4. Start all 7 concurrently with tokio::spawn
    // 5. Wait for all 7 to reach DkgState::Finalized
    // 6. Assert: all 7 derive the SAME group public key
    // 7. Assert: total wall-clock < 5 seconds
    // 8. Assert: each participant holds a unique secret share
}
```

**Acceptance:** `cargo test -p zekko-consensus dkg_7_validators_complete_in_5s` passes.

### Task 2.2: Write `tests/dkg_one_offline.rs`

**File:** `crates/zekko-consensus/tests/dkg_one_offline.rs` [NEW]

```rust
//! Integration test: 6 of 7 online; ceremony completes excluding offline node.

#[tokio::test]
async fn dkg_6_of_7_completes_excluding_offline() {
    // 1. Create 7 participants, but DON'T start participant #6
    // 2. Start 6 with DkgConfig { deal_timeout: 2s, ... }
    // 3. Wait for 6 to reach Finalized
    // 4. Assert: 6 nodes agree on group PK (same value)
    // 5. Assert: total wall-clock < 8 seconds
    // 6. Assert: node #6 is NOT in the qualified set
}
```

### Task 2.3: Write `tests/dkg_one_malicious.rs`

**File:** `crates/zekko-consensus/tests/dkg_one_malicious.rs` [NEW]

```rust
//! Integration test: malicious dealer sends bad deal → complaint → excluded.

#[tokio::test]
async fn dkg_malicious_dealer_excluded() {
    // 1. Create 7 participants
    // 2. Participant #3 sends an invalid deal (wrong polynomial evaluation)
    // 3. Other participants detect and file complaint
    // 4. Justification phase: participant #3 cannot justify
    // 5. Assert: participant #3 excluded from qualified set
    // 6. Assert: remaining 6 finalize with matching group PK
}
```

### Task 2.4: Add `--insecure-plaintext-mempool` CLI flag

**File:** `crates/zekko-node/src/main.rs` [MODIFY]

```rust
// In the CLI arg parser, add:
#[arg(long, help = "Disable encrypted mempool (INSECURE, testing only)")]
insecure_plaintext_mempool: bool,

// In the mempool construction, change:
// BEFORE: always use BlsThresholdCommittee
// AFTER:  if args.insecure_plaintext_mempool { InMemoryCommittee } else { BlsThresholdCommittee }
```

---

## R3 — Dilithium Aggregation Benchmarks (55% remaining)

### Task 3.1: Create `benches/dilithium_bench.rs`

**File:** `benches/dilithium_bench.rs` [NEW]

Add `criterion` to workspace `[dev-dependencies]` in root `Cargo.toml`:
```toml
[workspace.dev-dependencies]
criterion = { version = "0.5", features = ["html_reports"] }
```

Add `[[bench]]` to `crates/zekko-crypto/Cargo.toml`:
```toml
[[bench]]
name = "dilithium_bench"
harness = false
```

```rust
//! Benchmark: Dilithium-3 batch verification + aggregation.

use criterion::{criterion_group, criterion_main, Criterion};
use zekko_crypto::dilithium_agg::{batch_verify, aggregate_signatures};

fn bench_batch_verify_1000(c: &mut Criterion) {
    // 1. Generate 1000 Dilithium keypairs
    // 2. Sign 1000 random messages
    // 3. Benchmark batch_verify(1000 sigs)
    // Target: < 100ms total (< 100µs/sig amortized)
}

fn bench_aggregate_100_sigs(c: &mut Criterion) {
    // 1. Generate 100 validator keypairs
    // 2. Sign same block hash
    // 3. Benchmark aggregate_signatures(100 sigs)
    // Target: aggregate proof < 50KB, generate < 30s, verify < 100ms
}

criterion_group!(benches, bench_batch_verify_1000, bench_aggregate_100_sigs);
criterion_main!(benches);
```

**Acceptance:**
- `cargo bench -p zekko-crypto --bench dilithium_bench` runs to completion
- Results recorded in `BENCHMARKS.md` under new `## Dilithium Aggregation` section

### Task 3.2: Measure bandwidth per block

Create a test that constructs a 1000-tx block and measures total signature bytes:
```
// Target: ≤ 200KB/block (down from 3.3MB without aggregation)
```

---

## R4 — Shielded ZK Proofs E2E (50% remaining)

### Task 4.1: Create `crates/zekko-shielded/src/prover.rs`

**File:** `crates/zekko-shielded/src/prover.rs` [NEW]

```rust
//! Shielded transaction prover — wraps Plonky3 for spend and output proofs.

use zekko_stark::plonky3_backend::{Plonky3Prover, ShieldedAir};
use crate::{SpendDescription, OutputDescription, ShieldedError};

pub struct ShieldedProver;

impl ShieldedProver {
    /// Prove a spend: membership ∧ nullifier-derivation ∧ value-balance.
    pub fn prove_spend(spend: &SpendDescription) -> Result<Vec<u8>, ShieldedError> {
        // 1. Build witness from spend.note, spend.merkle_path, spend.secret_key
        // 2. Build Statement with public inputs: nullifier, anchor, value_commitment
        // 3. Call Plonky3Prover::prove(&stmt, &witness)
        // 4. Return proof bytes
        todo!("Wire to Plonky3Prover with ShieldedAir")
    }

    /// Prove an output: range proof over [0, 2^64).
    pub fn prove_output(output: &OutputDescription) -> Result<Vec<u8>, ShieldedError> {
        // 1. Build witness from output.value, output.blinding
        // 2. Build Statement with public inputs: value_commitment
        // 3. Call Plonky3Prover::prove(&stmt, &witness)
        // 4. Return proof bytes
        todo!("Wire to Plonky3Prover with range-check AIR")
    }
}
```

### Task 4.2: Create `crates/zekko-shielded/src/verifier.rs`

**File:** `crates/zekko-shielded/src/verifier.rs` [NEW]

Mirror of prover — calls `Plonky3Verifier::verify()`.

### Task 4.3: Wire into `crates/zekko-shielded/src/lib.rs`

Add `pub mod prover;` and `pub mod verifier;` to the module tree.

### Task 4.4: Create `crates/zekko-shielded/tests/shielded_e2e.rs`

**File:** `crates/zekko-shielded/tests/shielded_e2e.rs` [NEW]

```rust
#[test]
fn shielded_spend_prove_verify_roundtrip() {
    // 1. Create a note with value=100, random blinding
    // 2. Create SpendDescription with valid merkle path
    // 3. ShieldedProver::prove_spend() -> proof bytes
    // 4. ShieldedVerifier::verify_spend(proof, public_inputs) -> Ok(())
    // 5. Mutate nullifier -> verify fails
}

#[test]
fn shielded_output_range_proof() {
    // 1. Create OutputDescription with value=42
    // 2. prove_output() succeeds
    // 3. Create OutputDescription with value=2^65 (overflow)
    // 4. prove_output() fails
}

#[test]
fn ec_pedersen_balance_without_opening() {
    // 1. Create commitments C_in = v_in*G + r_in*H, C_out = v_out*G + r_out*H
    // 2. Verify C_in - C_out - fee*G == 0 (value conservation)
    // 3. Verify this works WITHOUT revealing v_in, v_out
}
```

### Task 4.5: Create `docs/PRIVACY.md`

**File:** `docs/PRIVACY.md` [NEW]

Contents: threat model, comparison vs Zcash Orchard / Aleo / Tornado Cash, privacy guarantees, what IS and IS NOT private.

**Acceptance:** `cargo test -p zekko-shielded shielded_e2e` passes.

---

## R5 — QUIC + Turbine Wire-Up (30% remaining)

### Task 5.1: Wire `turbine.rs` fanout to `quic_transport.rs`

**File:** `crates/zekko-p2p/src/turbine.rs` [MODIFY]

Add method:
```rust
impl TurbineTree {
    /// Propagate shreds to children using QUIC streams.
    pub async fn propagate_quic(
        &self,
        shreds: &[Shred],
        quic: &QuicTransport,
    ) -> Result<(), NetError> {
        for child in &self.children {
            for shred in shreds {
                quic.send_shred(child.addr, shred).await?;
            }
        }
        Ok(())
    }
}
```

**File:** `crates/zekko-p2p/src/quic_transport.rs` [MODIFY]

Add:
```rust
impl QuicTransport {
    pub async fn send_shred(&self, addr: SocketAddr, shred: &Shred) -> Result<(), NetError> { ... }
    pub async fn recv_shred(&self) -> Result<Shred, NetError> { ... }
}
```

### Task 5.2: Create `tests/turbine_quic_propagation.rs`

**File:** `crates/zekko-p2p/tests/turbine_quic_propagation.rs` [NEW]

```rust
#[tokio::test]
async fn turbine_32_node_reconstruct() {
    // 1. Create a 1MB block
    // 2. Encode into 64 shreds (32 data + 32 parity) via fec::encode_block
    // 3. Create 32 "nodes" with in-memory QUIC channels
    // 4. Leader sends shreds to layer-1 (4 nodes)
    // 5. Layer-1 forwards to layer-2, etc.
    // 6. Each node collects 32-of-64 shreds and calls fec::decode_block
    // 7. Assert: all 32 reconstruct the original block
    // 8. Assert: total wall-clock < 200ms
}
```

### Task 5.3: Create `docs/NETWORKING.md`

**File:** `docs/NETWORKING.md` [NEW]

Contents: QUIC handshake, ALPN negotiation, retry logic, congestion control, bandwidth budget.

---

## R6 — zkVM Smart Contracts (65% remaining)

### Task 6.1: Create `crates/zekko-contracts/src/storage_smt.rs`

**File:** `crates/zekko-contracts/src/storage_smt.rs` [NEW]

```rust
//! Per-contract Sparse Merkle Tree for state storage.
//! Replaces the in-memory HashMap in Context::storage.

use zekko_ledger::smt::SparseMerkleTree;
use zekko_types::Hash;

pub struct ContractSmt {
    tree: SparseMerkleTree,
    contract_address: Hash,
}

impl ContractSmt {
    pub fn new(contract_address: Hash) -> Self { ... }
    pub fn get(&self, key: &[u8]) -> Option<Vec<u8>> { ... }
    pub fn set(&mut self, key: &[u8], value: Vec<u8>) { ... }
    pub fn root(&self) -> Hash { ... }
    pub fn prove_inclusion(&self, key: &[u8]) -> MerkleProof { ... }
}
```

### Task 6.2: Create `crates/zekko-contracts/src/proof_glue.rs`

**File:** `crates/zekko-contracts/src/proof_glue.rs` [NEW]

```rust
//! Bridges contract execution to Plonky3 proof generation.
//! Replaces MockProver usage in zkvm.rs.

use zekko_stark::plonky3_backend::Plonky3Prover;
use zekko_stark::{Prover, Statement, Witness};
use crate::StateDelta;

pub struct ContractProofGlue;

impl ContractProofGlue {
    /// Generate a STARK proof that a contract execution is valid.
    pub fn prove_execution(
        pre_root: Hash,
        post_root: Hash,
        delta: &StateDelta,
        consumed_utxos: &[TxIn],
        produced_utxos: &[TxOut],
    ) -> Result<Proof, ProofError> {
        let stmt = Statement {
            kind: "contract.v1".into(),
            public_inputs: serialize_contract_inputs(pre_root, post_root, consumed_utxos, produced_utxos),
        };
        let witness = Witness {
            bytes: serialize_delta(delta),
        };
        let prover = Plonky3Prover::default();
        prover.prove(&stmt, &witness)
    }
}
```

### Task 6.3: Update `crates/zekko-contracts/src/zkvm.rs`

Replace `MockProver` import with `proof_glue::ContractProofGlue`. Call `ContractProofGlue::prove_execution()` instead of `MockProver::prove()`.

### Task 6.4: Create `crates/zekko-cli/src/contract.rs`

**File:** `crates/zekko-cli/src/contract.rs` [NEW]

```rust
//! `zekko contract deploy|call` CLI subcommands.

pub async fn deploy(rpc_url: &str, wasm_path: &str, constructor_args: &[u8]) -> Result<Hash> { ... }
pub async fn call(rpc_url: &str, contract_addr: &str, method: &str, args: &[u8]) -> Result<Vec<u8>> { ... }
```

Wire into `crates/zekko-cli/src/main.rs` as subcommands.

### Task 6.5: Create `docs/UTXO_CONTRACTS_MODEL.md`

**File:** `docs/UTXO_CONTRACTS_MODEL.md` [NEW]

Must answer: *"How does Zekko build Uniswap on UTXO?"* with a worked AMM example showing:
1. User sends UTXOs as "deposit" inputs
2. Contract AMM executes swap in per-contract SMT
3. Output UTXOs created as "withdrawal"
4. Proof commits to both UTXO deltas AND SMT root delta
5. Why this is NOT Cardano's eUTXO (has zkVM + per-contract state)

### Task 6.6: Create `crates/zekko-contracts/tests/amm_e2e.rs`

**File:** `crates/zekko-contracts/tests/amm_e2e.rs` [NEW]

```rust
#[test]
fn amm_deploy_liquidity_swap_withdraw() {
    // 1. Deploy AMM contract
    // 2. Add liquidity: 1000 token_a + 1000 token_b
    // 3. Swap: 100 token_a -> get token_b (constant product)
    // 4. Verify reserves updated correctly
    // 5. Remove liquidity
    // 6. Verify all balances correct
}
```

---

## R7 — Performance: 10K TPS (80% remaining)

### Task 7.1: Create `benches/parallel_tps.rs`

**File:** `benches/parallel_tps.rs` [NEW]

```rust
//! Benchmark: parallel tx execution on single node.
//!
//! Target: ≥ 8,000 TPS (single node, 16 cores)

use criterion::{criterion_group, criterion_main, Criterion};

fn bench_parallel_execution_16cores(c: &mut Criterion) {
    // 1. Create a Ledger with 10,000 pre-funded accounts
    // 2. Generate 10,000 non-conflicting transfers
    // 3. Call ledger.apply_block() with parallel execution enabled
    // 4. Measure TPS = 10000 / elapsed_seconds
    // Target: ≥ 8,000 TPS
}

criterion_group!(benches, bench_parallel_execution_16cores);
criterion_main!(benches);
```

### Task 7.2: Create `benches/end_to_end_tps.rs`

**File:** `benches/end_to_end_tps.rs` [NEW]

Full-stack: create block → prove → gossip → verify → commit. Measure end-to-end.

### Task 7.3: Create `infra/terraform/perf-testnet/`

**Directory:** `infra/terraform/perf-testnet/` [NEW]

```
main.tf          # 16 × c6i.4xlarge EC2 instances
variables.tf     # region, instance type, key pair
outputs.tf       # validator IPs, dashboard URL
user-data.sh     # install zekko binary, configure genesis, start node
```

### Task 7.4: Update `BENCHMARKS.md`

Add section `## R7: 10K TPS Validation` with:
- Single-node parallel TPS result
- 16-validator end-to-end TPS result
- p99 finality latency
- Reproducible command + commit hash

---

## R8 — Recursive Proof Aggregation (80% remaining)

### Task 8.1: Create `crates/zekko-stark/src/plonky3_backend/aggregator_air.rs`

**File:** `crates/zekko-stark/src/plonky3_backend/aggregator_air.rs` [NEW]

```rust
//! AIR that proves N inner STARK proofs are valid.
//! This enables recursive proof aggregation: 1000 proofs → 1 proof.

use p3_air::{Air, AirBuilder, BaseAir};
use p3_field::AbstractField;

pub struct AggregatorAir {
    pub num_inner_proofs: usize,
}

impl<F> BaseAir<F> for AggregatorAir {
    fn width(&self) -> usize { 8 } // inner_proof_hash, valid_bit, accumulator, ...
}

impl<AB: AirBuilder> Air<AB> for AggregatorAir {
    fn eval(&self, builder: &mut AB) {
        // Constraint: each inner proof's verification result == 1
        // Constraint: accumulator chains all inner proof hashes
        // Constraint: final row's accumulator == aggregate root
    }
}
```

### Task 8.2: Rewrite `crates/zekko-stark/src/recursive_agg.rs`

Replace scaffold with real implementation that:
1. Takes `Vec<Proof>` (N inner proofs)
2. Builds an aggregation trace using `AggregatorAir`
3. Calls `Plonky3Prover::prove()` on the aggregation trace
4. Returns single `Proof` (≤ 200KB)

### Task 8.3: Wire into light client

**File:** `crates/zekko-light-client/src/lib.rs` [MODIFY]

Add method:
```rust
pub fn verify_aggregate_proof(&self, proof: &Proof, block_range: Range<u64>) -> Result<bool> {
    // Verify one aggregate proof covers all blocks in range
}
```

### Task 8.4: Create `tests/recursive_1000_proofs.rs`

```rust
#[test]
#[ignore = "slow: ~30s"]
fn aggregate_1000_proofs() {
    // 1. Generate 1000 individual TransferAir proofs
    // 2. Aggregate into one proof
    // 3. Assert: aggregate proof ≤ 200KB
    // 4. Assert: aggregate generation < 30s
    // 5. Assert: aggregate verification < 100ms
}
```

### Task 8.5: Create `docs/RECURSION.md`

Math spec + benchmarks for recursive proof compression.

---

## Checklist Summary (Part 1)

| Sprint | Tasks | Files to Create | Files to Modify |
|--------|-------|-----------------|-----------------|
| R2 | 4 | 3 test files | `main.rs` (CLI flag) |
| R3 | 2 | `benches/dilithium_bench.rs` | `BENCHMARKS.md`, `Cargo.toml` |
| R4 | 5 | `prover.rs`, `verifier.rs`, `shielded_e2e.rs`, `PRIVACY.md` | `lib.rs` |
| R5 | 3 | `turbine_quic_propagation.rs`, `NETWORKING.md` | `turbine.rs`, `quic_transport.rs` |
| R6 | 6 | `storage_smt.rs`, `proof_glue.rs`, `contract.rs`, `amm_e2e.rs`, `UTXO_CONTRACTS_MODEL.md` | `zkvm.rs`, CLI `main.rs` |
| R7 | 4 | `benches/parallel_tps.rs`, `end_to_end_tps.rs`, `infra/terraform/` | `BENCHMARKS.md` |
| R8 | 5 | `aggregator_air.rs`, `recursive_1000_proofs.rs`, `RECURSION.md` | `recursive_agg.rs`, `lib.rs` |

**Continue to Part 2:** `docs/GRAND_PLAN3_PART2.md` for R9–R17.
