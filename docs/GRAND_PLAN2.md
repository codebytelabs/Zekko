# Zekko Grand Plan v2 — From "PhD Thesis with a Devnet" to "L1 That Turns Heads"

> **Status:** Authoritative roadmap, supersedes `GRAND_PLAN.md` (v1).
> **Version:** v2.0 (2026-05-18)
> **Audience:** Core devs, dev-agents, grant reviewers, prospective hires, VCs.
> **Mandate:** Every sprint below is **mechanically executable**. A competent engineer (or a coding agent) can pick up any sprint, follow the file list, satisfy the binary acceptance criteria, and ship — without needing to reason about architecture.

---

## 0. Why This Document Exists

`GRAND_PLAN.md` (v1) was a *vision* document. The 2026-05-18 deep-dive review (see `docs/reports/Zekko_DeepDive_Review.md`) was an honest, brutal audit that scored Zekko **3.5/5 — "promising but precarious."**

The reviewer's punchlines that we **must** invalidate:

| # | Punchline | Sprint That Kills It |
|---|-----------|----------------------|
| 1 | *"Zekko is a PhD thesis with a devnet."* | **R1, R2** — Ship the vertical slice |
| 2 | *"The moat is currently a drawing on a whiteboard."* | **R1, R3, R4** — Real Plonky3 + EC Pedersen + real range proofs |
| 3 | *"They've built the envelope. The letter says 'STARK proof goes here.'"* | **R4** — Real shielded proofs end-to-end |
| 4 | *"Building a Ferrari with a diesel engine."* | **R6** — UTXO + zkVM composability proof |
| 5 | *"Cardano's struggle is a warning."* | **R6** — AMM, lending, stablecoin reference apps |
| 6 | *"Best-coded ghost chain in crypto history."* | **R12, R13, R14** — Adoption sprints |
| 7 | *"The light client is so light it floats away."* | **R8** — Real recursive proof verification |
| 8 | *"They built a beautiful cannon but haven't aimed it."* | **R5** — Wire Turbine + DKG + QUIC over libp2p |

> **This document's success criterion:** A neutral observer reading both reviews (the v1 plan + this v2 plan + the deep-dive) concludes: *"They read the critique, they didn't flinch, they have a credible answer for every gap."* That is what turns heads.

---

## 1. The Brutal Self-Audit

### 1.1 Where the Reviewer Is Right (We Agree)

| Critique | Verdict | Action |
|----------|---------|--------|
| STARK proofs are mocks (BLAKE3) | ✅ Correct. Default is `MockProver`. | **R1** ships real proofs |
| Shielded tx proofs are empty `Vec<u8>` | ✅ Correct. S7 is scaffolding. | **R4** ships Plonky3 AIR for range + nullifier proofs |
| zkVM is a Rust trait, not a VM | ✅ Correct. S9 is a trait + Counter test. | **R6** ships RISC-V zkVM execution |
| Turbine + DKG not wired to libp2p | ✅ Correct. Modules exist, gossip doesn't carry them. | **R5** wires everything over QUIC |
| 146 TPS measured, 10K claimed | ✅ Correct. Parallel path not benchmarked. | **R7** measures the parallel path |
| No funding → 30+ months solo | ✅ Correct. No VC, no grant. | **R14** is the grant + VC sprint |
| Dilithium aggregation unsolved | ✅ Correct. 3.3KB sigs × 1000 tx = 3.3MB/block. | **R3** ships hash-tree or SNARK aggregation |
| Consensus untested at scale | ✅ Correct. No 100-validator harness. | **R10** ships Byzantine + partition harness |
| UTXO + smart contracts is risky | ✅ Acknowledged. eUTXO has scars. | **R6** publishes the composability spec |

### 1.2 Where the Reviewer Is Wrong (We Disagree, Politely)

| Reviewer Claim | Our Counter |
|----------------|-------------|
| *"PQ is a narrative moat, not a usage moat."* | **Partially true.** NIST FIPS 203/204/205 standardized 2024; CNSA 2.0 mandates PQ by 2030 for US government; NSM-10 directs federal agencies to migrate. Enterprise/government RFPs already require PQ roadmaps. The "10–15 year" framing ignores procurement timelines. |
| *"UTXO + zkVM = Cardano's eUTXO disaster."* | **Different architecture.** Cardano's eUTXO has no zkVM and uses Plutus (Haskell). Zekko's design proves contract execution in zk, so contract state can live in a per-contract SMT *inside* the UTXO model — closer to "Aleo on UTXO" than "Cardano on UTXO". We commit to a working AMM in **R6**. |
| *"Native-STARK L1 is a whiteboard drawing."* | **Correct today, false in 90 days.** R1 ships a real Plonky3 verifier in consensus before any other R-sprint. |
| *"Best-coded ghost chain in crypto history."* | **Only true if we stop.** R14 (grants + VC) and R12 (DeFi bootstrap) explicitly target this. |

### 1.3 What the Reviewer Missed

1. **The reviewer underweights "honesty as a moat."** In a post-FTX, post-Terra world, government RFPs increasingly *require* audited transparency. The `ANTI_CLAIMS.md` policy and `BENCHMARKS.md` discipline are differentiators that procurement officers actually score.
2. **The reviewer treats "no token" as a weakness.** For grant funding (NIST, DARPA, NSF, EF, Polygon Ventures' grant arm) and for enterprise/government pilots, **not having a token is a feature**, not a bug.
3. **The reviewer underweights the dev-agent multiplier.** This repo is *designed* to be executable by coding agents. With a sufficiently strict spec (this doc), one human + one agent can outpace a 5-engineer team.

---

## 2. Strategic Pivots from v1

| # | v1 Approach | v2 Pivot | Rationale |
|---|-------------|----------|-----------|
| P1 | Breadth-first (18 parallel sprints) | **Vertical-slice-first** | Ship one end-to-end proven transaction before touching anything else. |
| P2 | Treat S2/S3 (STARKs) as independent | **STARKs are R1 — block everything else** | The reviewer is right: no real STARK = no Zekko. |
| P3 | "Stub now, prove later" for shielded txs | **R4 ships real Plonky3 AIRs** | Empty proof vectors are the single biggest credibility leak. |
| P4 | S15 (testnet) at month 18 | **R15 testnet at month 9** | Continuous testnet from R5 onward. Public soak starts as soon as networking + consensus are real. |
| P5 | Funding deferred / implicit | **R14 is a real sprint** | Grant applications + VC pitch deck are tracked artifacts. |
| P6 | Mobile/wallets at the end (S14) | **R13 (wallet) early** | Wallets unblock end-user testing and grant demos. |
| P7 | Smart contracts at S9 (trait-only) | **R6 is a 6-week zkVM sprint with a working AMM** | The composability question must be answered with code. |
| P8 | "Stress test later" for consensus | **R10 ships Byzantine harness + 100-validator test** | Existential safety risk. |

---

## 3. The Three Pillars (Marketing-Friendly Framing)

```
                ┌────────────────────────────────────┐
                │           ZEKKO L1                  │
                │  "Honest, Quantum-Safe, Private"    │
                └───────────────┬────────────────────┘
                                │
        ┌───────────────────────┼───────────────────────┐
        │                       │                       │
    ┌───▼───┐               ┌───▼───┐               ┌───▼───┐
    │ TRUST │               │ SPEED │               │PRIVACY│
    └───┬───┘               └───┬───┘               └───┬───┘
        │                       │                       │
   PQ Sigs (S4,S5)         Parallel exec (S1)     Encrypted mempool (S6)
   STARK proofs (R1)       Turbine (S10)          Shielded UTXO (R4)
   Audited honesty (S0)    QUIC (R5)              Recursive proofs (R8)
   Formal verif. (R11)     10K TPS (R7)           Anonymous staking (R9)
```

**Tag-line:** *Zekko is the only L1 you can trust when quantum computers exist, regulators are watching, and you still want sub-second finality.*

---

## 4. Sprint Plan v2 — Reprioritized & Renumbered

> **Naming convention:** v2 sprints are prefixed `R` ("Reality") to distinguish from v1's `S` sprints. Each R-sprint either **replaces**, **extends**, or **completes the wiring of** the corresponding S-sprint.

### 4.1 Sprint Dependency Graph

```
R1 (Real STARK) ──┬──> R4 (Real Shielded ZK) ──> R8 (Recursive)
                  │
                  └──> R6 (zkVM contracts) ─────> R12 (DeFi apps)
                  │
R2 (Wire DKG) ────┼──> R5 (QUIC + Turbine wire) ─> R7 (10K TPS bench)
                  │                                  │
R3 (Dilithium agg)┤                                  └─> R10 (Byzantine harness)
                  │                                              │
R9 (Anon staking) ┘                                  R11 (Formal verif.)
                                                              │
R13 (Wallet) ──> R12 (DeFi) ──> R15 (Public testnet) ─> R16 (Audit) ─> R17 (Mainnet)
                                       │
R14 (Grants/VC, parallel from Day 1) ──┘
```

### 4.2 Sprint Cadence

```
Month 1-2 :  R1 + R2  (foundation reality)
Month 3-4 :  R3 + R4  (crypto reality)
Month 5-6 :  R5 + R6  (network + zkVM)
Month 7   :  R7 + R8  (performance + recursion)
Month 8   :  R9 + R10 (anon staking + harness)
Month 9   :  R11 + R13 (formal verif. + wallet)
Month 10-12: R12 + R15 (DeFi + testnet)
Month 13-15: R16      (audit, parallel R15)
Month 16  :  R17      (mainnet)
Continuous: R14       (grants/VC from Day 1)
```

**Total horizon:** 16 months to mainnet with 3 engineers + 1 part-time researcher + 1 dev-agent.

---

## 5. Detailed Sprint Specifications

> **Definition-of-Done Template** — every sprint's "DoD" is **binary, measurable, and automatable**. If a metric can be argued, it's not a DoD.

---

### **R1 — Real STARK Vertical Slice**

**Why it matters:** Until one real transaction has a real Plonky3 STARK proof verified by consensus, every other sprint is theater. This is the single sprint that converts the entire reviewer narrative from "PhD thesis" to "working blockchain."

**Goal:** A single `Tx::Transfer` produces a real Plonky3 STARK proof at block-production time, the proof is gossiped, and every validator verifies it before voting `PreCommit`.

**Duration:** 4 weeks. **Owner:** STARK lead.

**Files to touch:**

```
crates/zekko-stark/Cargo.toml                    # add p3-* deps
crates/zekko-stark/src/plonky3_backend.rs        # NEW
crates/zekko-stark/src/air/transfer_air.rs       # NEW — Plonky3 AIR
crates/zekko-stark/src/lib.rs                    # expose Plonky3Prover/Verifier
crates/zekko-stark/tests/plonky3_e2e.rs          # NEW — end-to-end test
crates/zekko-consensus/src/lib.rs                # call real verifier on PreVote
crates/zekko-ledger/src/lib.rs                   # emit witness trace for prover
docs/STARK_SPEC.md                               # NEW — AIR algebra spec
```

**Code skeleton:**

```rust
// crates/zekko-stark/src/air/transfer_air.rs
use p3_air::{Air, AirBuilder, BaseAir};
use p3_field::AbstractField;
use p3_matrix::Matrix;

pub struct TransferAir;

impl<F: AbstractField> BaseAir<F> for TransferAir {
    fn width(&self) -> usize { 6 }
}

impl<AB: AirBuilder> Air<AB> for TransferAir {
    fn eval(&self, builder: &mut AB) {
        let main = builder.main();
        let (local, next) = (main.row_slice(0), main.row_slice(1));
        // Constraints:
        //   1) sum(inputs) == sum(outputs) + fee
        //   2) all outputs >= 0 (range proof column)
        //   3) tx hash binds to (inputs, outputs, fee)
        // (Algebraic encoding in docs/STARK_SPEC.md)
        builder.assert_zero(local[0] - next[0] - local[5]); // value balance
        builder.assert_bool(local[4]);                       // range bit
    }
}
```

**Acceptance criteria (binary):**

- [ ] `cargo test -p zekko-stark plonky3_e2e -- --ignored` passes (real proof, not mock)
- [ ] `Plonky3Prover::prove(witness)` produces a proof in **<2s** on M3 Pro for a single transfer
- [ ] `Plonky3Verifier::verify(proof, public_inputs)` returns `true` in **<50ms**
- [ ] Consensus integration test: `cargo test -p zekko-consensus stark_proven_block` passes
- [ ] When a maliciously-mutated proof is fed, verifier returns `false` (negative test)
- [ ] `cargo bench --bench plonky3_proof` reports prove/verify times in CI
- [ ] `docs/STARK_SPEC.md` published; AIR has 0 hand-waved constraints

**Risks:**
- *Plonky3 API churn:* Pin to a specific commit; vendor critical traits.
- *Proof too large:* Budget 30KB per tx; if larger, batch in R8 immediately.

---

### **R2 — Wire DKG Over libp2p (Production Ceremony)**

**Why it matters:** S6 implemented the DKG math. The actual *ceremony* (deals + responses + justifications over gossip with retries, timeouts, complaints) is the production-grade part.

**Goal:** A 7-validator testnet runs DKG to completion over real libp2p gossip in **<5 seconds**, derives the same group public key, and the threshold-encrypted mempool becomes the default.

**Duration:** 3 weeks. **Owner:** Networking lead.

**Files to touch:**

```
crates/zekko-p2p/src/dkg_protocol.rs             # NEW — async state machine
crates/zekko-p2p/src/lib.rs                      # register handlers
crates/zekko-node/src/dkg_runner.rs              # NEW — orchestrates per-epoch DKG
crates/zekko-node/src/main.rs                    # spawn dkg_runner on boot
crates/zekko-mempool/src/lib.rs                  # default to BlsThresholdCommittee
crates/zekko-consensus/src/lib.rs                # on_validator_change → trigger DKG
docs/DKG_PROTOCOL.md                             # NEW — message flow + timeouts
```

**State machine:**

```
   ┌──────┐   recv all deals     ┌──────────┐
   │ INIT │ ──────────────────→ │ DEALING  │
   └──────┘                      └────┬─────┘
                                      │ recv responses (t+1 within T1)
                                      ▼
                                 ┌──────────┐
                                 │ AWAITING │
                                 └────┬─────┘
                                      │ no justifications needed
                                      ▼
                                 ┌──────────┐
                                 │FINALIZED │
                                 └──────────┘
   timeouts → COMPLAINING → JUSTIFYING → FINALIZED (excluding bad dealer)
```

**Acceptance criteria:**

- [ ] `tests/dkg_7val_testnet.rs` (new integration test): all 7 nodes finalize, group PKs match, **<5s**
- [ ] `tests/dkg_one_offline.rs`: 6 of 7 online; ceremony completes excluding the offline node, **<8s**
- [ ] `tests/dkg_one_malicious.rs`: malicious deal triggers complaint + justification; dealer excluded
- [ ] Encrypted mempool is now the default in `zekko-node`; `--insecure-plaintext-mempool` flag required to opt out
- [ ] Re-DKG on validator set change works (test rotates one validator and verifies a fresh PK)

---

### **R3 — Dilithium Aggregation (Solve the 3.3KB Problem)**

**Why it matters:** Per-tx Dilithium-3 signatures are 3.3KB. At 10K TPS, sig data alone = 33MB/s. Without aggregation, S5 makes the chain unshippable.

**Goal:** Validator block signatures aggregate to a single ~3.5KB blob regardless of validator count. User transaction signatures stay individual but batch-verify amortizes verification cost to <100µs/sig.

**Duration:** 4 weeks. **Owner:** Crypto lead.

**Approach decision matrix (write up + commit to one in Week 1):**

| Option | Aggregated size | Verification cost | Risk |
|--------|-----------------|-------------------|------|
| **A. SNARK-of-N-sigs** (Plonky3 circuit verifies N Dilithium sigs) | ~30KB constant | ~50ms | High eng. effort, reuses R1 |
| **B. Hash-tree of sigs + Merkle inclusion** | ~64 bytes/sig | log N hashes | Low risk, doesn't actually compress |
| **C. Threshold Dilithium (research)** | ~3.5KB | <1ms | Bleeding edge, research paper |

**Recommendation:** Pursue **A** (SNARK aggregation) as primary; **B** as fallback for validator sigs. User tx sigs use **batch verify** (no aggregation; just amortized cost via parallel verify).

**Files to touch:**

```
crates/zekko-crypto/src/dilithium_agg.rs         # NEW
crates/zekko-stark/src/air/dilithium_air.rs      # NEW — verifies N Dilithium-3 sigs in-circuit
crates/zekko-consensus/src/lib.rs                # aggregate validator sigs at PreCommit
crates/zekko-ledger/src/lib.rs                   # batch-verify user-tx sigs in parallel
docs/DILITHIUM_AGGREGATION.md                    # NEW — design doc + benchmarks
```

**Acceptance criteria:**

- [ ] `bench/dilithium_aggregate_100_sigs` — aggregate proof < 50KB, generate < 30s, verify < 100ms
- [ ] `bench/dilithium_batch_verify_1000` — total verify time < 100ms (i.e., <100µs/sig amortized)
- [ ] At 1000 tx/block, signature bandwidth ≤ 200KB/block (down from 3.3MB)

---

### **R4 — Real Shielded ZK Proofs (Replace Empty Vec<u8>)**

**Why it matters:** S7 is the loudest "envelope with no letter." The reviewer correctly calls this out. Without real proofs, shielded txs are no better than encrypted memos.

**Goal:** Every `SpendDescription` carries a real Plonky3 STARK proof of (membership ∧ nullifier-derivation ∧ value-balance); every `OutputDescription` carries a real range proof.

**Duration:** 6 weeks. **Owner:** ZK lead. **Depends on:** R1.

**Files to touch:**

```
crates/zekko-shielded/src/air/spend_air.rs       # NEW
crates/zekko-shielded/src/air/output_air.rs      # NEW — range proof
crates/zekko-shielded/src/prover.rs              # NEW — wraps Plonky3
crates/zekko-shielded/src/verifier.rs            # NEW
crates/zekko-shielded/src/commitment.rs          # MIGRATE hash → EC Pedersen
crates/zekko-shielded/src/tx.rs                  # proof: Vec<u8>  →  proof: SpendProof
crates/zekko-ledger/src/lib.rs                   # verify shielded txs before applying
docs/PRIVACY.md                                  # NEW — threat model + comparison
```

**Migration: Hash-Pedersen → EC-Pedersen on Ristretto255 (or BLS12-381 G1):**

```rust
// crates/zekko-shielded/src/commitment.rs
use curve25519_dalek::{ristretto::RistrettoPoint, scalar::Scalar};

/// EC Pedersen: C = v·G + r·H
pub fn pedersen_commit_ec(value: u128, blinding: &Scalar) -> RistrettoPoint {
    let v = Scalar::from(value);
    *G * v + *H * blinding
}

// Now C_in - C_out - fee·G == 0 is verifiable WITHOUT opening commitments.
```

**Acceptance criteria:**

- [ ] `tests/shielded_real_proof_e2e` passes: spend → prove → verify, with mutated proofs failing
- [ ] Prove time per spend: **<1s** on M3 Pro (matches Zcash Sapling target)
- [ ] Verify time per spend: **<10ms**
- [ ] EC Pedersen commitments enforce balance equation **without opening** (publicly verifiable)
- [ ] Range proof covers [0, 2⁶⁴); range-proof-of-2⁶⁵ fails
- [ ] Nullifier proof binds nullifier to a specific note position in a specific anchor tree
- [ ] `docs/PRIVACY.md` published with explicit comparison vs Zcash Orchard, Aleo, Tornado Cash

---

### **R5 — QUIC Transport + Turbine Wire-Up**

**Why it matters:** S10 built Turbine FEC; S11 only has a spec. Right now `libp2p_backend.rs` doesn't carry shreds. Until the shreds reach validators over QUIC, all the FEC math is unused.

**Goal:** Block propagation uses Turbine-shred fanout over QUIC streams; DKG messages and mempool ciphertexts ride the same transport.

**Duration:** 4 weeks. **Owner:** Networking lead. **Depends on:** R2.

**Files to touch:**

```
crates/zekko-p2p/src/quic_transport.rs           # NEW — quinn wrapper, certs from validator keys
crates/zekko-p2p/src/turbine_wire.rs             # NEW — encode/decode shred frames over QUIC streams
crates/zekko-p2p/src/libp2p_backend.rs           # plug QUIC as primary transport
crates/zekko-consensus/src/lib.rs                # producer fans out shreds via turbine_wire
crates/zekko-node/src/main.rs                    # generate/load TLS certs derived from validator pubkey
docs/NETWORKING.md                               # NEW — handshake, ALPN, retry, congestion
```

**Acceptance criteria:**

- [ ] `tests/turbine_quic_propagation` — 32-node testnet, 1 producer, all 32 reconstruct block from any 32-of-64 shreds, **<200ms**
- [ ] 50% packet loss test: reconstruction succeeds, **<400ms**
- [ ] Encrypted mempool ciphertexts ride QUIC unicast (no broadcast leak)
- [ ] `wireshark` capture in CI confirms QUIC (0x6, 0x7 frames) not raw TCP/UDP gossip
- [ ] Bandwidth budget: ≤ 100MB/s per validator at 10K TPS

---

### **R6 — zkVM Smart Contracts (Solve UTXO+Contracts)**

**Why it matters:** Reviewer's hardest punch: *"How do you build Uniswap on UTXO?"* If we can't answer with code, the entire smart-contract narrative collapses.

**Goal:** Ship a working RISC-V zkVM (using SP1 or RISC Zero r0vm as back-end), wired into Plonky3 for aggregation, with **three reference contracts**: AMM (constant product), lending (simple aave-fork), and a stablecoin (over-collateralized).

**Duration:** 6 weeks. **Owner:** zkVM lead. **Depends on:** R1.

**Architectural decision (commit to one, Week 1):**

> **Hybrid State Model:**
> - **Value layer = UTXO** (preserves privacy + parallelism)
> - **Contract layer = Per-contract Sparse Merkle Tree** (account-style state, keyed by contract address)
> - **Bridging:** A `ZkVmCall` consumes UTXOs as input "deposits" and produces output UTXOs as "withdrawals"; intermediate state lives in the contract's SMT.

This isn't Cardano's eUTXO. It's "Aleo-on-UTXO": ZK execution proves a contract step, and the proof commits to both the consumed/produced UTXOs *and* the contract SMT root delta.

**Files to touch:**

```
crates/zekko-contracts/src/zkvm.rs               # NEW — wraps SP1 host
crates/zekko-contracts/src/storage_smt.rs        # NEW — replaces in-memory HashMap with SMT
crates/zekko-contracts/src/proof_glue.rs         # NEW — call → Plonky3 AIR → on-chain verifier
crates/zekko-contracts/contracts/amm/            # NEW — reference AMM contract (Rust)
crates/zekko-contracts/contracts/lending/        # NEW — reference lending contract
crates/zekko-contracts/contracts/stable/         # NEW — reference stablecoin
crates/zekko-cli/src/contract.rs                 # `zekko contract deploy|call`
docs/SMART_CONTRACTS.md                          # NEW
docs/UTXO_CONTRACTS_MODEL.md                     # NEW — answer the Uniswap-on-UTXO question
```

**AMM skeleton (Rust contract):**

```rust
// crates/zekko-contracts/contracts/amm/src/lib.rs
#[zekko::contract]
mod amm {
    use zekko_contract_std::{Context, StorageMap, Address, Amount};

    #[state]
    struct Amm {
        reserve_a: StorageMap<(), Amount>,
        reserve_b: StorageMap<(), Amount>,
        lp_supply: StorageMap<(), Amount>,
    }

    #[zekko::call]
    fn swap(ctx: &mut Context, amount_in: Amount, min_out: Amount) -> Amount {
        let ra = ctx.storage.get(&self.reserve_a).unwrap_or_default();
        let rb = ctx.storage.get(&self.reserve_b).unwrap_or_default();
        let amount_out = constant_product_quote(amount_in, ra, rb);
        require!(amount_out >= min_out, "slippage");
        // ... update reserves, emit event
        amount_out
    }
}
```

**Acceptance criteria:**

- [ ] `tests/amm_swap_e2e` — deploy AMM, add liquidity, swap, withdraw, balances correct
- [ ] `tests/lending_borrow_repay_e2e` — deposit, borrow, repay, liquidation path
- [ ] `tests/stablecoin_mint_burn_e2e` — mint against collateral, burn, redeem
- [ ] zkVM proof of a contract call: **<10s** prove, **<100ms** verify on M3 Pro
- [ ] Gas metering matches RISC-V cycle counts within ±1%
- [ ] `docs/UTXO_CONTRACTS_MODEL.md` answers: *"How does this differ from eUTXO?"* with a worked AMM example

---

### **R7 — Performance Pass: Validate 10K TPS Claim**

**Why it matters:** The 146 TPS number is the *only* measured TPS. The 2,000 ceiling is theoretical; the 10K target is hand-waved. The reviewer is right that this is a credibility hole.

**Goal:** Measured ≥10,000 TPS on a 16-validator testnet running on commodity hardware (4×c6i.4xlarge each), sustained for 1 hour.

**Duration:** 3 weeks. **Owner:** Performance lead. **Depends on:** R1, R5.

**Files to touch:**

```
benches/parallel_tps.rs                          # NEW
benches/end_to_end_tps.rs                        # NEW
crates/zekko-consensus/src/pipelining.rs         # NEW — overlap consensus rounds
crates/zekko-ledger/src/parallel.rs              # tune rayon thread pool
crates/zekko-mempool/src/lib.rs                  # gulf-stream forward-to-leader
infra/terraform/perf-testnet/                    # NEW — IaC for 16-validator testnet
docs/BENCHMARKS.md                               # UPDATE with real R7 numbers
```

**Acceptance criteria:**

- [ ] `bench/parallel_tps_16cores` ≥ 8,000 TPS (single node)
- [ ] `bench/end_to_end_tps_16validators` ≥ 10,000 TPS sustained 1h (full network)
- [ ] p99 finality < 3s under load
- [ ] No consensus stalls in 1h soak
- [ ] `BENCHMARKS.md` updated with reproducible command + commit hash + Grafana snapshots

---

### **R8 — Recursive Proof Aggregation**

**Why it matters:** Without recursion, the chain stores N individual proofs per block. Recursion compresses N → 1, enabling truly lightweight light clients and cheaper bridges.

**Goal:** N=1000 individual STARK proofs aggregate into a single recursive proof (≤200KB) verifiable in <100ms.

**Duration:** 6 weeks. **Owner:** ZK lead. **Depends on:** R1, R4.

**Files to touch:**

```
crates/zekko-stark/src/recursive.rs              # REWRITE — real Plonky3 recursion
crates/zekko-stark/src/air/aggregator_air.rs     # NEW — proves N inner proofs valid
crates/zekko-shielded/src/recursive.rs           # REWRITE — use real aggregator
crates/zekko-light-client/src/lib.rs             # verify aggregate proof
docs/RECURSION.md                                # NEW — math + benchmarks
```

**Acceptance criteria:**

- [ ] Aggregate 1000 inner proofs in **<30s** on M3 Pro
- [ ] Aggregate proof size ≤ 200KB
- [ ] Verify aggregate in **<100ms**
- [ ] Light client verifies a chain of 1M blocks using ≤10MB of historical proofs

---

### **R9 — Anonymous Staking**

**Why it matters:** Currently stake-weight is public. Validators reveal their stake size. For institutional validators (banks, funds), this is a non-starter.

**Goal:** Validators can stake from shielded balance, vote with stake-weight in zero-knowledge, and the chain still computes BFT quorum correctly.

**Duration:** 5 weeks. **Owner:** Consensus + ZK leads. **Depends on:** R4, R8.

**Files to touch:**

```
crates/zekko-consensus/src/anon_stake.rs         # NEW
crates/zekko-shielded/src/air/stake_air.rs       # NEW — proves "I own ≥X shielded ZKO"
crates/zekko-consensus/src/lib.rs                # accept anonymous vote certificates
crates/zekko-ledger/src/lib.rs                   # track total anonymous stake commitment
docs/ANON_STAKING.md                             # NEW
```

**Acceptance criteria:**

- [ ] Validator can stake from a shielded note; produces an anonymous credential
- [ ] BFT quorum certificate aggregates anonymous votes without revealing per-validator stake
- [ ] Slashing still works (slash proof reveals the validator's commitment, not their balance)

---

### **R10 — Byzantine + Partition Harness**

**Why it matters:** "Consensus untested at scale" is reviewer's R7 risk. A consensus bug at mainnet = chain death.

**Goal:** A reproducible test harness that runs 100-validator testnets under: f<n/3 Byzantine, network partitions, asymmetric latency, validator churn.

**Duration:** 4 weeks. **Owner:** QA lead.

**Files to touch:**

```
crates/zekko-consensus/tests/byzantine_harness.rs  # NEW
crates/zekko-consensus/tests/partition_harness.rs  # NEW
crates/zekko-consensus/src/slashing.rs             # NEW — real slashing
infra/jepsen/                                       # NEW — Jepsen tests
docs/CONSENSUS_SAFETY.md                            # NEW
```

**Acceptance criteria:**

- [ ] 100-validator harness runs in CI on `main` branch
- [ ] Byzantine harness: 33 of 100 validators send conflicting votes → chain produces no fork
- [ ] Partition harness: 49% partition for 5 minutes → safety preserved, liveness resumes within 30s of heal
- [ ] Slashing: equivocation evidence triggers stake confiscation; tested
- [ ] Jepsen-style linearizability check passes for 24h soak

---

### **R11 — Formal Verification of Critical Invariants**

**Why it matters:** Grant reviewers and procurement officers love formal verification. It also catches consensus bugs that fuzzing misses.

**Goal:** Three critical invariants formally verified using `kani` (model checker) and/or `creusot` (deductive verifier):

1. **Money conservation:** `sum(utxos_after) == sum(utxos_before) - fees - slashed`
2. **No double spend:** A nullifier can be inserted at most once
3. **BFT safety:** No two conflicting blocks at the same height get 2f+1 votes

**Duration:** 6 weeks. **Owner:** Formal-methods researcher (part-time).

**Files to touch:**

```
crates/zekko-ledger/proofs/money_conservation.rs # NEW — kani proof
crates/zekko-shielded/proofs/nullifier_once.rs   # NEW
crates/zekko-consensus/proofs/bft_safety.rs      # NEW
docs/FORMAL_VERIFICATION.md                       # NEW
```

**Acceptance criteria:**

- [ ] `cargo kani` passes for all three invariants
- [ ] Findings documented; any bugs caught are fixed
- [ ] Public report of "what is and isn't formally verified"

---

### **R12 — DeFi Reference Bundle**

**Why it matters:** Reviewer: *"DeFi composability is a question mark."* We answer with three working contracts on the contracts crate + a UI.

**Goal:** A user can, on testnet, do all of: swap tokens (AMM), borrow against collateral (lending), and mint a stablecoin — all from one browser wallet.

**Duration:** 6 weeks. **Owner:** Apps lead. **Depends on:** R6, R13.

**Files to touch:**

```
apps/amm-ui/                                     # NEW — React/Next.js
apps/lending-ui/                                 # NEW
apps/stablecoin-ui/                              # NEW
crates/zekko-contracts/contracts/amm/            # finalize from R6 skeleton
crates/zekko-contracts/contracts/lending/        # finalize
crates/zekko-contracts/contracts/stable/         # finalize
docs/DEFI_PRIMER.md                              # NEW — for grant reviewers
```

**Acceptance criteria:**

- [ ] Live demo at `demo.zekko.org` (or testnet faucet flow)
- [ ] AMM TVL ≥ 1M test-ZKO on public testnet
- [ ] Lending: 100+ active borrows on testnet
- [ ] Stablecoin: minted, traded, redeemed — peg stable within ±2% in 1-week stress test

---

### **R13 — Wallet (Browser + Mobile)**

**Why it matters:** No wallet = no users = no grant demos = no VC traction.

**Goal:** A browser extension wallet (Chrome/Brave/Firefox) and a React Native mobile wallet (iOS + Android), both supporting transparent + shielded transactions.

**Duration:** 8 weeks. **Owner:** Wallet lead (hired contractor OK).

**Files to touch:**

```
apps/wallet-extension/                            # NEW (TypeScript/Svelte)
apps/wallet-mobile/                               # NEW (React Native)
crates/zekko-sdk/src/wallet.rs                    # expose tx-building API
crates/zekko-sdk/wasm/                            # NEW — Wasm bindings
docs/WALLET_GUIDE.md                              # NEW
```

**Acceptance criteria:**

- [ ] Extension on Chrome Web Store + Firefox Add-ons (review-pass)
- [ ] Mobile in TestFlight (iOS) + Play Store internal track (Android)
- [ ] Shielded send + receive works
- [ ] Hardware wallet (Ledger) integration via WebHID
- [ ] Recovery: 24-word mnemonic + optional shielded-only sub-account

---

### **R14 — Funding: Grants + VC + Foundations (PARALLEL FROM DAY 1)**

**Why it matters:** Reviewer's #1 business risk: *"No funding for 10 more sprints."* This sprint runs **continuously alongside R1–R13**, not after.

**Goal:** Secure ≥$2M of non-dilutive grant funding + close a $5–10M seed round by end of month 12.

**Owner:** Founder. **Duration:** Continuous (Months 1–12).

**Targets — Grants:**

| Source | Amount | Focus | Application month |
|--------|--------|-------|-------------------|
| NIST PQC + DARPA SIEVE | $250K–$1M | Post-quantum L1 | Month 1 |
| Ethereum Foundation ZK Grants | $50K–$300K | STARK research | Month 2 |
| Web3 Foundation / Polygon Ventures Grant | $50K–$200K | Privacy infra | Month 3 |
| Aleo / Aztec / Mina ecosystem grants | $50K–$150K | ZK tooling | Month 4 |
| Open Source Tech Improvement Fund | $100K–$500K | Public-goods chain | Month 5 |
| NSF SBIR (US R&D credit) | $250K–$1.7M | Cryptographic infrastructure | Month 6 |
| EU Horizon ZK Privacy Call | €500K–€2M | EU GDPR-compatible privacy chain | Month 4 |

**Targets — VC seed:**

| Type | Fit | Approach |
|------|-----|----------|
| Privacy-focused (Multicoin, Variant) | Strong | Pitch as "post-quantum private L1" |
| ZK-focused (Bain Capital Crypto, Polychain) | Strong | Pitch as "Plonky3 in production" |
| Generalist (a16z crypto, Paradigm) | Medium | Pitch as "moat = honesty + tech depth" |
| Government/defense (In-Q-Tel) | Strong | Pitch as "NIST-compliant L1" |

**Deliverables (mechanical checklist):**

- [ ] `docs/pitch-deck.pdf` (≤15 slides) — done by Week 2
- [ ] `docs/one-pager.pdf` — done by Week 2
- [ ] `docs/financial-model.xlsx` — done by Month 1
- [ ] `docs/grant-applications/NIST-PQC-2026.pdf` — submitted by Month 2
- [ ] `docs/grant-applications/EF-ZK-2026.pdf` — submitted by Month 2
- [ ] `docs/grant-applications/DARPA-SIEVE-2026.pdf` — submitted by Month 3
- [ ] First grant won: Month 4
- [ ] Seed term sheet signed: Month 9
- [ ] Total raised ≥ $2M (grants) + ≥$5M (equity/SAFE) by Month 12

---

### **R15 — Public Testnet (6-month Soak, Starts EARLY)**

**Goal:** A continuously-running public testnet from Month 9, with ≥30 community validators by Month 12.

**Files / artifacts:**

```
infra/terraform/public-testnet/                  # NEW
docs/VALIDATOR_GUIDE.md                          # NEW
docs/TESTNET_INCENTIVES.md                       # NEW — points/leaderboard
apps/explorer/                                   # NEW
apps/faucet/                                     # NEW
```

**Acceptance criteria:**

- [ ] Genesis-2 testnet live by Month 9
- [ ] ≥30 community-run validators by Month 12
- [ ] Zero consensus safety failures across 6 months
- [ ] ≥1M blocks produced
- [ ] Average block time within ±10% of target
- [ ] Public Grafana dashboard

---

### **R16 — Security Audit (Parallel to R15)**

**Goal:** Two independent audits (Trail of Bits + Zellic *or* Sigma Prime + Halborn) completing with no Critical/High findings remaining unfixed.

**Duration:** Months 13–15.

**Acceptance criteria:**

- [ ] Audit firms engaged by Month 11
- [ ] Reports published by Month 15
- [ ] All Critical/High findings closed
- [ ] Public `docs/AUDIT_REPORTS/` directory

---

### **R17 — Mainnet Genesis**

**Goal:** Mainnet launch with ≥67 validators at T+0, genesis hash published 72h in advance.

**Duration:** Month 16.

**Acceptance criteria:**

- [ ] `genesis.json` published with hash on Twitter, EF blog, GitHub release
- [ ] ≥67 validators online at T+0
- [ ] Block 1 produced within 30s
- [ ] No emergency pause in first 24h
- [ ] Post-mortem published within 1 week

---

## 6. Continuous Disciplines (Apply to Every Sprint)

| Discipline | Rule |
|------------|------|
| **No mocks in main** | Mocks live behind `cfg(test)` or feature flags. Never default. |
| **Anti-claims list** | `docs/ANTI_CLAIMS.md` updated whenever a feature ships. |
| **Benchmark on merge** | Any sprint touching perf must update `BENCHMARKS.md` with measured numbers + repro command. |
| **One-PR-one-sprint** | A sprint merges as a chain of PRs; the last PR closes the sprint with a `Sx-completion.md`. |
| **Acceptance is binary** | If a DoD checkbox can be argued, rewrite it until it can't. |
| **Reviewer sign-off** | Each sprint requires sign-off from at least one engineer not on that sprint. |
| **Public progress** | Weekly `WEEKLY_UPDATE.md` to `docs/updates/YYYY-Www.md`. |

---

## 7. Risk Register & Mitigations

| ID | Risk | From | Probability | Impact | Mitigation Sprint |
|----|------|------|-------------|--------|--------------------|
| R-T1 | Plonky3 proving too slow | Reviewer R1 | M | Existential | R1 + escalate to SP1 fallback |
| R-T2 | UTXO+contracts dead-end | Reviewer R2 | M-H | Existential | R6 ships AMM in 6 weeks; if fails, pivot to hybrid account model |
| R-T3 | Dilithium aggregation fails | Reviewer R3 | M | High | R3 commits in Week 1 to option A or B |
| R-B1 | No funding → stall | Reviewer R4 | H | Existential | R14 starts Day 1, runs continuously |
| R-T4 | Encrypted mempool latency >500ms | Reviewer R5 | M | Medium | R2 measures; if >500ms, profile and optimize |
| R-S1 | Dependency vuln (libp2p, blst) | Reviewer R6 | M | High | `cargo audit` in CI; pinned versions |
| R-C1 | Consensus bug at scale | Reviewer R7 | M | Existential | R10 + R11 |

---

## 8. Team & Org Plan

**Minimum viable team (raise to fund this):**

| Role | FTE | Annual cost (US) | Priority |
|------|-----|------------------|----------|
| Founding engineer (you) | 1.0 | $0 (founder) | Locked |
| STARK/ZK engineer | 1.0 | $250K | Hire after first grant |
| Networking engineer | 1.0 | $220K | Hire after seed |
| Apps/wallet engineer | 0.5 | $130K | Contractor OK |
| Formal-methods researcher | 0.5 | $150K | Part-time academic OK |
| **Dev-agent (Cascade/Claude/etc.)** | n/a | $10K/mo | Always-on |
| Total cash burn | ~$60K/mo | $720K/yr | Bridges 18 months on $2M |

---

## 9. Marketing & Narrative Strategy

### 9.1 The Headline (Use Everywhere)

> **Zekko is the only L1 you can trust when quantum computers exist, regulators are watching, and you still want sub-second finality.**

### 9.2 The Three-Sentence Pitch

> Today's L1s break the moment a quantum computer arrives, leak your transactions to every MEV bot, and depend on toxic trusted setups for privacy. Zekko is a Rust-native, STARK-proven, post-quantum, MEV-resistant L1 — every block carries a real Plonky3 proof, every signature is Dilithium-3, and every shielded transaction settles without a trusted ceremony. We publish the code, the benchmarks, the AIRs, and the audit reports — because in a market full of $200M whitepapers, the only moat that matters is *being right*.

### 9.3 Owned Distribution

| Channel | Cadence | Owner |
|---------|---------|-------|
| Engineering blog | Weekly | Founder |
| Twitter/X | Daily | Founder + agent |
| Long-form (Mirror, Substack) | Monthly | Founder |
| ZK research mailing list | Per sprint | ZK lead |
| Grant-progress thread | Monthly | Founder |
| Conference talks (Zk Summit, EthCC, Sui Basecamp, Stanford BPase) | 6/year | Rotating |

### 9.4 Press / Announcement Triggers

- R1 ships → "Zekko produces first real Plonky3 STARK proof in production"
- R4 ships → "Zekko ships first STARK shielded transaction without trusted setup"
- R6 ships → "Zekko ships first AMM on a UTXO+zkVM chain"
- R15 launches → "Zekko public testnet live, 30 validators"
- R17 launches → "Zekko mainnet"

---

## 10. Definition of "Done" for the Whole Plan

Zekko has executed this plan successfully when **all of the following are true**:

- [ ] Every sprint R1–R17 has a `Rx-completion.md` with binary checkboxes all ticked
- [ ] `BENCHMARKS.md` shows ≥10K TPS measured on testnet
- [ ] `ANTI_CLAIMS.md` has been *shrunk* — claims previously prohibited now allowed because they're proven
- [ ] Two independent security audits published, all Critical/High closed
- [ ] Mainnet has run 90 days with zero consensus safety failures
- [ ] Total funding raised ≥$7M
- [ ] At least three Fortune-500 / government pilot programs signed
- [ ] Hacker News front page reaction to mainnet announcement is *"how is this real?"* rather than *"another L1?"*

---

## 11. Appendix: How to Use This Document

**For a human engineer:**
1. Pick the next un-finished R-sprint.
2. Read its section completely.
3. Create branch `Rx-<short-name>`.
4. Implement file-by-file per "Files to touch."
5. Make every "Acceptance criteria" checkbox pass.
6. Write `docs/sprints/Rx-completion.md` from the template.
7. Open a PR; require sign-off; merge; ship `docs/updates/YYYY-Www.md`.

**For a dev-agent (Cascade / Claude / Codex):**
1. Read `docs/GRAND_PLAN2.md` and the relevant `Rx` section.
2. Read all files listed in "Files to touch."
3. Implement edits respecting the existing code style (`rg --type rust` for context).
4. Run `cargo test -p <crate>` after every edit.
5. Stop when every binary DoD passes.
6. Report deltas vs DoD; never claim success without green CI.

**For a grant reviewer / VC partner:**
- Section 1.1 shows the team's self-criticism standards.
- Section 4 (sprint plan) is the execution map.
- Section 7 (risk register) is the risk discipline.
- Section 8 (team plan) is the funding ask.

---

## 12. Sign-Offs

- **Founder:** Vishnuvardhan Medara (`@codebytelabs`)
- **Architecture review:** TBD (target — one cryptographer, one consensus expert)
- **Audit firms:** TBD (target — Trail of Bits + Zellic, RFP issued Month 11)
- **Living document version:** 2.0
- **Next revision:** After R1 ships (Month 2 — incorporate real benchmark numbers, refine R3 decision)

---

*Document prepared with brutal honesty in response to `docs/reports/Zekko_DeepDive_Review.md`. If anything here is hand-wavy, it's a bug. File an issue.*
