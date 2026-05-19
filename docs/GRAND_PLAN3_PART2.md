# GRAND_PLAN3 — Part 2: Sprints R9–R17 (Execution Playbook)

> **Purpose:** Zero-ambiguity execution doc. No reasoning required. Follow line-by-line.  
> **Continues from:** `docs/GRAND_PLAN3_PART1.md` (R2–R8)  
> **Date:** 2026-05-18  

---

## R9 — Anonymous Staking (60% remaining)

### What's Done
- `crates/zekko-consensus/src/anon_stake.rs` (328 LoC): `StakeCredential`, `AnonymousVote` types
- `crates/zekko-shielded/src/air/stake_air.rs`: `StakeAir` constraint system
- `docs/ANON_STAKING.md`: spec doc

### Task 9.1: Wire `AnonymousVote` into `BftConsensus::register_prevote`

**File:** `crates/zekko-consensus/src/lib.rs` [MODIFY]

```rust
// Add new method alongside existing register_prevote:
pub fn register_anonymous_prevote(&self, vote: AnonymousVote) -> Result<bool, ConsensusError> {
    // 1. Verify vote.credential.proof using StakeAir verifier
    // 2. Verify vote.credential.stake_commitment is in the active validator set
    // 3. Decrypt vote.credential.encrypted_amount using threshold key
    // 4. Add stake weight to quorum tally
    // 5. If quorum reached (2f+1 stake weight), trigger precommit
    // 6. Return Ok(true) if this vote triggered quorum
}
```

### Task 9.2: Create `crates/zekko-consensus/src/anon_quorum.rs`

**File:** `crates/zekko-consensus/src/anon_quorum.rs` [NEW]

```rust
//! Anonymous quorum calculator.
//! Aggregates anonymous votes without revealing per-validator stakes.

pub struct AnonQuorum {
    total_committed_stake: u64,  // sum of all stake commitments
    votes: Vec<AnonymousVote>,
    threshold: u64,              // 2f+1
}

impl AnonQuorum {
    pub fn add_vote(&mut self, vote: AnonymousVote) -> bool {
        // Verify ZK proof that vote.stake >= 0
        // Add to commitment accumulator
        // Check if accumulated >= threshold
    }
    pub fn is_reached(&self) -> bool { ... }
}
```

### Task 9.3: Create slashing-with-commitment test

**File:** `crates/zekko-consensus/tests/anon_staking_e2e.rs` [NEW]

```rust
#[test]
fn anon_stake_and_slash() {
    // 1. Validator stakes from shielded note → StakeCredential
    // 2. Validator votes anonymously → quorum works
    // 3. Validator double-votes → SlashingEvidence created
    // 4. Slash proof reveals commitment (not balance)
    // 5. Stake confiscated; validator removed
}
```

**Acceptance:** `cargo test -p zekko-consensus anon_staking_e2e` passes.

---

## R10 — Byzantine + Partition Harness (55% remaining)

### What's Done
- `byzantine_harness.rs` (266 LoC): `ByzantineConfig` struct
- `partition_harness.rs` (365 LoC): `PartitionConfig` struct
- `slashing.rs` (345 LoC): `SlashingEvidence` enum

### Task 10.1: Complete `byzantine_harness.rs` test scenarios

**File:** `crates/zekko-consensus/tests/byzantine_harness.rs` [MODIFY]

Add these test functions (they use the existing `ByzantineConfig`):

```rust
#[tokio::test]
async fn byzantine_33_of_100_no_fork() {
    let config = ByzantineConfig::new(100, 33);
    // 1. Create 100 BftConsensus instances with shared genesis
    // 2. 33 "byzantine" nodes send conflicting votes (different block hashes for same height)
    // 3. 67 honest nodes vote normally
    // 4. Run 100 rounds
    // 5. Assert: NO fork — all honest nodes agree on same chain tip
    // 6. Assert: all 33 byzantine validators are slashed
}

#[tokio::test]
async fn byzantine_equivocation_detected() {
    // 1. Create 10 validators
    // 2. Validator #5 signs two different blocks at height 10, round 0
    // 3. Submit both votes to consensus
    // 4. Assert: SlashingEvidence::DoubleVote emitted
    // 5. Assert: Validator #5's stake confiscated via slash_unbonding
}
```

### Task 10.2: Complete `partition_harness.rs` test scenarios

**File:** `crates/zekko-consensus/tests/partition_harness.rs` [MODIFY]

```rust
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
}
```

### Task 10.3: Wire harnesses to CI

**File:** `.github/workflows/ci.yml` [MODIFY]

Add job:
```yaml
  byzantine-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable
      - run: cargo test -p zekko-consensus byzantine_33 partition_49 -- --test-threads=1
```

### Task 10.4: Create `docs/CONSENSUS_SAFETY.md` update

Add sections: "Byzantine Fault Tolerance Proof", "Partition Tolerance Proof", "Slashing Mechanism", with references to test names.

---

## R11 — Formal Verification (70% remaining)

### What's Done
- `ledger/kani/monetary_policy_kani.rs` (211 LoC)
- `consensus/kani/bft_safety_kani.rs` (297 LoC)
- `shielded/kani/privacy_kani.rs` (Pedersen + nullifier invariants)

### Task 11.1: Add Kani to CI

**File:** `.github/workflows/kani.yml` [NEW]

```yaml
name: Kani Formal Verification
on: [push, pull_request]
jobs:
  kani:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: model-checking/kani-verifier-action@v1
      - run: cargo kani --manifest-path crates/zekko-ledger/Cargo.toml
      - run: cargo kani --manifest-path crates/zekko-consensus/Cargo.toml
      - run: cargo kani --manifest-path crates/zekko-shielded/Cargo.toml
```

### Task 11.2: Fix any Kani failures

Run `cargo kani` locally on each of the 3 proof files. Fix any proof failures. Kani may require:
- Removing `use` of types that Kani can't handle (replace with simplified versions)
- Adding `#[kani::unwind(N)]` annotations for bounded loops
- Adjusting `FIELD_ORDER` for Kani's bounded arithmetic

### Task 11.3: Create `docs/FORMAL_VERIFICATION.md`

**File:** `docs/FORMAL_VERIFICATION.md` [NEW]

Contents:
1. Which invariants are formally verified (list all 12)
2. Which are NOT verified (list honestly)
3. Kani run instructions
4. Any bugs found and fixed during verification

**Acceptance:** `cargo kani` passes for all 3 crates in CI.

---

## R12 — DeFi Reference Bundle (70% remaining)

### What's Done
- `crates/zekko-defi/src/amm.rs` (211 LoC): `AmmPool` with constant-product math
- `crates/zekko-defi/src/lending.rs` (358 LoC): `LendingMarket` with borrow/repay/liquidate
- `crates/zekko-defi/src/stablecoin.rs` (181 LoC): `Stablecoin` with mint/burn

### Task 12.1: Create `apps/` directory structure

```
apps/
├── explorer/          # Block explorer web app
│   ├── package.json
│   ├── src/
│   │   ├── app/page.tsx
│   │   └── components/
│   └── next.config.js
├── faucet/            # Testnet faucet
│   ├── package.json
│   └── src/app/page.tsx
└── defi-demo/         # Combined AMM + lending + stablecoin UI
    ├── package.json
    └── src/app/page.tsx
```

### Task 12.2: Build `apps/explorer/`

Next.js app that connects to `zekko-rpc` and shows:
- Block list (height, hash, tx count, timestamp)
- Block detail (transactions, proof status)
- Transaction detail (inputs, outputs, fee)
- Validator list (stake, uptime)
- Search by block hash / tx hash / address

### Task 12.3: Build `apps/faucet/`

Single-page app:
- Input: address
- Button: "Get 100 test-ZKO"
- Calls `devnet_faucet` RPC
- Shows tx hash + confirmation

### Task 12.4: Build `apps/defi-demo/`

Single-page app with tabs: Swap | Lend | Stable
- Swap tab: token pair selector, amount input, slippage, execute swap
- Lend tab: deposit collateral, borrow, repay, liquidation status
- Stable tab: mint stablecoin, burn, check peg

### Task 12.5: Create `docs/DEFI_PRIMER.md`

For grant reviewers: explain how AMM/lending/stablecoin work on Zekko's UTXO model.

**Acceptance:** `npm run dev` works for all 3 apps. Explorer shows live devnet blocks.

---

## R13 — Wallet (60% remaining)

### What's Done
- `crates/zekko-sdk/src/lib.rs`: `Wallet` struct with keypair + tx building

### Task 13.1: Create Wasm bindings

**File:** `crates/zekko-sdk/wasm/` [NEW]

```
wasm/
├── Cargo.toml         # wasm-pack compatible
├── src/lib.rs         # #[wasm_bindgen] exports for: create_wallet, sign_tx, get_address
└── pkg/               # built by `wasm-pack build`
```

### Task 13.2: Create `apps/wallet-extension/`

Chrome/Firefox extension (TypeScript + Svelte):
```
apps/wallet-extension/
├── manifest.json      # MV3 extension manifest
├── popup.html         # Main UI
├── src/
│   ├── popup.svelte   # Balance, send, receive
│   ├── background.ts  # Service worker
│   └── content.ts     # Page injection for dApp connection
├── package.json
└── tsconfig.json
```

Features:
- Create wallet (24-word mnemonic via BIP39)
- Show balance (transparent + shielded)
- Send/receive ZKO
- Connect to dApps (inject provider)

### Task 13.3: Create `docs/WALLET_GUIDE.md`

Setup, usage, recovery, security model.

**Acceptance:** Extension loads in Chrome, creates wallet, sends test-ZKO on devnet.

---

## R14 — Grants/VC (30% remaining)

### What's Done
- `docs/funding/pitch-deck.md` (15 slides) ✅
- `docs/funding/one-pager.md` ✅
- `docs/funding/financial-model.md` (193 lines) ✅
- `docs/funding/investor-target-list.md` ✅
- `docs/funding/grant-applications/EF-ZK-2026.md` ($250K) ✅
- `docs/funding/grant-applications/NIST-PQC-2026.md` ($500K) ✅

### Task 14.1: Create DARPA-SIEVE application

**File:** `docs/funding/grant-applications/DARPA-SIEVE-2026.md` [NEW]

Focus: Plonky3 STARK proofs for verifiable computation, PQ-secure L1 infrastructure. Ask: $750K.

### Task 14.2: Create Web3 Foundation application

**File:** `docs/funding/grant-applications/W3F-Privacy-2026.md` [NEW]

Focus: Privacy infrastructure, encrypted mempool, shielded UTXO. Ask: $150K.

### Task 14.3: Convert pitch-deck.md to PDF

Use a tool (marp, reveal.js, or manual) to generate `docs/funding/pitch-deck.pdf`.

**Acceptance:** 4 grant applications exist; pitch-deck.pdf generated.

---

## R15 — Public Testnet (100% remaining)

### Task 15.1: Create `infra/terraform/public-testnet/`

```
infra/terraform/public-testnet/
├── main.tf              # 4 seed nodes (c6i.2xlarge), auto-scaling group for validators
├── variables.tf         # region, instance type, genesis hash
├── outputs.tf           # seed node IPs, explorer URL, faucet URL
├── user-data.sh         # Install zekko binary, configure, start
└── monitoring/
    ├── grafana/         # Dashboard JSON
    └── prometheus.yml   # Scrape config for node metrics
```

### Task 15.2: Create `docs/VALIDATOR_GUIDE.md`

Step-by-step: install binary → generate keys → register → start → monitor.

### Task 15.3: Create `docs/TESTNET_INCENTIVES.md`

Points/leaderboard system for community validators.

### Task 15.4: Deploy and soak

1. `terraform apply` → 4 seed nodes
2. Genesis-2 testnet live
3. Invite community validators (target: ≥30 by Month 12)
4. Monitor for 6 months

**Acceptance:** Testnet producing blocks, ≥30 validators, public Grafana dashboard.

---

## R16 — Security Audit (100% remaining)

### Task 16.1: RFP to audit firms (Month 11)

Send RFP to: Trail of Bits, Zellic, Sigma Prime, Halborn. Include:
- Codebase size (15K+ LoC, 16 crates)
- Scope: consensus, cryptography, ledger, shielded, contracts
- Timeline: 8–12 weeks
- Budget: $200K–$500K

### Task 16.2: Pre-audit cleanup

- Run `cargo clippy -- -D warnings` on all crates
- Run `cargo audit` — fix all advisories
- Run `cargo deny check` — fix all license issues
- Run `gitleaks detect` — fix all secret leaks

### Task 16.3: Audit execution

Provide auditors with:
- Full repo access
- Architecture walkthrough doc
- `STARK_SPEC.md`, `DKG_PROTOCOL.md`, `PRIVACY.md`
- Test suite instructions

### Task 16.4: Fix and publish

- Fix all Critical/High findings
- Publish reports in `docs/AUDIT_REPORTS/`
- Write `docs/AUDIT_RESPONSE.md`

**Acceptance:** 2 audit reports published, all Critical/High closed.

---

## R17 — Mainnet Genesis (100% remaining)

### Task 17.1: Genesis ceremony

1. Publish `genesis.json` with hash on Twitter + GitHub Release 72h before launch
2. Coordinate ≥67 validators to be online at T+0
3. Block 1 produced within 30s

### Task 17.2: Launch monitoring

- 24h war room: monitor for consensus stalls, forks, crashes
- Emergency pause mechanism ready (but hopefully unused)

### Task 17.3: Post-mortem

Within 1 week: publish post-mortem covering:
- What went well
- What went wrong
- Latency/TPS during first 24h
- Lessons learned

**Acceptance:** Mainnet running, ≥67 validators, Block 1 in 30s, no emergency pause in 24h.

---

## Master Checklist (All Sprints)

| Sprint | % Done | # Tasks | Key Deliverable |
|--------|--------|---------|-----------------|
| ✅ R1 | 100% | 0 | Real STARK in consensus |
| R2 | 80% | 4 | DKG integration tests |
| R3 | 45% | 2 | Dilithium benchmarks |
| R4 | 50% | 5 | Shielded prover/verifier E2E |
| R5 | 70% | 3 | Turbine-over-QUIC test |
| R6 | 35% | 6 | storage_smt + proof_glue + CLI |
| R7 | 20% | 4 | 10K TPS bench harness |
| R8 | 20% | 5 | Recursive proof aggregation |
| R9 | 40% | 3 | Anonymous quorum in consensus |
| R10 | 45% | 4 | Byzantine + partition CI tests |
| R11 | 30% | 3 | Kani in CI, green |
| R12 | 30% | 5 | apps/ (explorer, faucet, DeFi) |
| R13 | 20% | 3 | Wallet extension + Wasm |
| R14 | 70% | 3 | 2 more grants + PDF deck |
| R15 | 0% | 4 | Public testnet infra |
| R16 | 0% | 4 | Security audit |
| R17 | 0% | 3 | Mainnet genesis |

**Total remaining tasks: 61**

---

## Execution Order (Optimal)

```
PARALLEL TRACK A (Crypto + Proof):
  R2 tests (1 week) → R4 shielded E2E (3 weeks) → R8 recursion (4 weeks) → R9 anon staking (2 weeks)

PARALLEL TRACK B (Contracts + Apps):
  R6 proof_glue + SMT (3 weeks) → R12 apps/ (4 weeks) → R13 wallet (4 weeks)

PARALLEL TRACK C (Performance + Safety):
  R3 benchmarks (1 week) → R5 turbine-quic test (2 weeks) → R7 10K TPS (3 weeks) → R10 CI harness (2 weeks) → R11 Kani CI (1 week)

PARALLEL TRACK D (Business, runs continuously):
  R14 grants (2 more apps, 1 week) → R15 testnet deploy (Month 9) → R16 audit (Month 13) → R17 mainnet (Month 16)
```

**Estimated time to 100%:** 4–5 months with 1 engineer + 1 dev-agent on Track A+B, 1 engineer on Track C, founder on Track D.

---

*End of GRAND_PLAN3. Every task is a file path + code skeleton + acceptance test. No reasoning required. Build it.*
