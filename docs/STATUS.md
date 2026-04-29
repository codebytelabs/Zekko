# Zekko — Developer Status Report

> **Last updated:** 2026-04-30  
> **Repo:** `github.com/codebytelabs/Zekko`  
> **Current tag:** v0.4.0 (UI refresh)  
> **Build state:** `cargo check --workspace --features persistent` — green; `cargo fmt · clippy -D warnings · test` — green for v0.3 baseline  
> **CI:** `cargo audit`, `cargo deny`, `gitleaks` — all required gates  
> **v0.4 highlights:** Explorer / Wallet UI / Faucet / MetaMask Snap companion site rebranded around official `zekko-logo.png` + `zekko-favicon.png`, dark/neon theme, Inter / JetBrains Mono. Persistent-ledger fixes restored `cargo check --features persistent`. See [`docs/reports/v0.4-ui-refresh-validation.md`](./reports/v0.4-ui-refresh-validation.md).

---

## 1. What Exists Today (v0.3.0)

### 1.1 Core Protocol (13 Rust crates)

| Crate | Module | State | What it does |
|-------|--------|-------|--------------|
| `zekko-types` | Primitives | ✅ Production | Amount, Hash, Tx, Address (canonical `zk1` bech32m), Block, BlockHeader |
| `zekko-crypto` | Cryptography | ✅ Production | BLAKE3 hashing, Ed25519 signatures, BLS12-381 primitives, BIP39/SLIP-10 key derivation |
| `zekko-ledger` | Ledger + monetary policy | ✅ Production | UTXO ledger, Sparse Merkle Tree (256-depth, **O(log n) cached internal nodes** via BTreeMap), inclusion proofs, 21T ZKO supply cap, halving schedule, fee accounting, `TxKind::Stake` validation, `ValidatorRegistry` for on-chain validator tracking (persisted via redb in PersistentLedger), property-tested invariants |
| `zekko-consensus` | BFT consensus | ✅ Devnet-ready | Tendermint-lite BFT, `>2/3` voting power quorum, round-robin proposer, slashing detection, BLS signature aggregation, epoch-boundary validator rotation (`EPOCH_LENGTH=1000`) |
| `zekko-mempool` | Mempool | ✅ Devnet-ready | Plaintext in-memory mempool, tx gossip injection, 100 tx/block drain |
| `zekko-p2p` | Networking | ✅ Production | Two backends: `InProcessNetwork` (single-process tests) and `LibP2pNetwork` (real TCP, Noise, GossipSub, mDNS) |
| `zekko-rpc` | JSON-RPC server | ✅ Production | `health`, `info`, `tip`, `stats`, `mempool_pending`, `recent_blocks`, `block_by_height`, `get_tx`, `balance`, `devnet_faucet`, `devnet_transfer`, `devnet_derive` |
| `zekko-node` | Node binary | ✅ Production | `devnet` (one-shot N blocks), `run` (long-lived with block timer), `--p2p inprocess|libp2p`, `--produce-blocks`, `--initial-delay-ms`, `--data-dir` (persistent optional) |
| `zekko-sdk` | Client SDK | ✅ Production | TypeScript + Rust bindings, tx building, signing, balance polling |
| `zekko-cli` | Command-line tool | ✅ Production | `send`, `balance`, key generation |
| `zekko-stark` | Proof system | 🚧 Feature-gated | Mock prover by default. SP1 backend (`sp1-backend` feature) with BLAKE3 stub verifier; `sp1-real` enables full `sp1_sdk::ProverClient`. Wired into `BftConsensus` via `sp1-backend` feature. Winterfell placeholder. |
| `zekko-zkvm` | Execution layer | 🚧 Scaffold | WASM VM abstraction, mock executor. No live smart-contract deployment path |
| `zekko-prover-market` | Prover marketplace | 🚧 Scaffold | `InMemoryMarket` (register, post job, submit proof, slash) + `PersistentMarket` (redb-backed). Not a production market (lacks P2P integration and on-chain settlement). |

**Legend:** ✅ Production = trait-defined, tested, CI-gated, used in devnet daily.  
🚧 Scaffold = trait boundary exists, default impl compiles, not exposed to end users.

### 1.2 Devnet Infrastructure

| Component | Stack | Port | Status |
|-----------|-------|------|--------|
| `zekko-node` | Rust, libp2p | `:26657` RPC | Live — block production, gossip, RPC |
| Explorer | Flask + Jinja2 | `:8080` | Live — blocks, txs, addresses, search, faucet links |
| Browser wallet | Vanilla JS | `:8081` | Live — create/import, BIP39 backup, send, fee selector, activity |
| MetaMask Snap | `@metamask/snaps` | `:9000` | Live — `transferZko` via companion site, in-Snap key derivation |
| Enkrypt provider | Forked `enkryptcom/enKrypt` | Browser extension | Live — Zekko network entry, send + verify + activity |
| Prometheus + Grafana | Docker | `:9090` / `:3000` | Live — node metrics, block height, mempool depth |
| Docker Compose | `docker-compose.devnet.yml` | — | One command: `docker compose up -d --build` |

### 1.3 Multinode libp2p (v0.3 highlight)

- **7-node Docker stack:** 1 producer + 6 followers, cross-container GossipSub mesh
- **Block propagation:** producer → followers via `Topic("blocks")`, followers apply and converge
- **Chaos testing:** `scripts/devnet-chaos.sh` — baseline convergence, kill follower, network partition (documented limitations on historical sync)
- **Validation report:** `docs/reports/v0.3-multinode-validation.md`

---

## 2. Completed Phases

| Sprint | What was delivered | Date | Evidence |
|--------|-------------------|------|----------|
| **S0 — Foundation** | Workspace, UTXO ledger, single-node devnet, monetary policy property tests | 2026 Q1 | `BENCHMARKS.md` |
| **S1 — Persistence, RPC, brand** | Persistent ledger (`redb`), JSON-RPC v2.0, logo, brand docs, CI | 2026 Q1 | `docker-compose.devnet.yml` |
| **S2 — Plaintext mempool** | `submit_tx` RPC, CLI `send`, block production draining mempool, tx gossip | 2026 Q1 | Integration tests in `zekko-node/tests/` |
| **S3 — libp2p networking** | `LibP2pNetwork` backend, Noise encryption, GossipSub, mDNS peer discovery | 2026 Q2 | `crates/zekko-p2p/src/libp2p_backend.rs` |
| **S4 — Devnet UX + fee model** | Explorer, wallet UI, MetaMask Snap, Enkrypt, fee-aware transfers (`subsidy + fees` to proposer), rate-limited faucet | 2026 Q2 | Live at `:8080`–`:9000` |
| **Phase 1 (repo cleanup)** | Moved docs, tightened `.gitignore`, removed private files | 2026-04-29 | Git history |
| **Phase 4 (pre-OSS hardening)** | `SECURITY.md`, `CODE_OF_CONDUCT.md`, issue/PR templates, `CODEOWNERS`, `cargo-deny`, `cargo-audit`, `gitleaks` CI | 2026-04-29 | `.github/workflows/ci.yml` |
| **Tier 1 Hardening** | Ledger signature rejection tests, expanded RPC test coverage, GossipSub peer scoring, peer-to-validator identity binding, historical block sync (T1-3 superseded by T1-2 Sparse Merkle Tree) | 2026-04-29 | `crates/zekko-ledger/src/lib.rs`, `crates/zekko-rpc/src/lib.rs`, `crates/zekko-p2p/src/libp2p_backend.rs`, `crates/zekko-crypto/src/lib.rs` |
| **P3 — BLS aggregation** | Wired BLS signature aggregation into `BftConsensus::commit()`: `BlockHeader::bls_aggregate_sig`, `EngineState::bls_signatures`, feature-gated via `bls` | 2026-04-29 | `crates/zekko-consensus/src/lib.rs`, `crates/zekko-types/src/lib.rs` |
| **P4 — Stake tx + ValidatorRegistry** | `TxKind::Stake` ledger validation, `ValidatorRegistry` in `InMemoryLedger`, `get_validators` Ledger trait, epoch-boundary rotation at `EPOCH_LENGTH=1000` | 2026-04-29 | `crates/zekko-ledger/src/lib.rs`, `crates/zekko-consensus/src/lib.rs` |
| **P5 — SP1 STARK wiring** | `sp1-backend` feature in `zekko-consensus`; `BftConsensus` defaults to `Sp1Verifier` when enabled, backward-compatible with `MockProver` | 2026-04-29 | `crates/zekko-consensus/src/lib.rs`, `crates/zekko-consensus/Cargo.toml` |
| **T1-3 — Unstake + unbonding cooldown** | `TxKind::Unstake` validation, `UnbondingEntry` struct, `UNBONDING_PERIOD_BLOCKS=2000`, `BlockDelta` with `unbonding_additions` and `stake_decrements`, unbonding queue processing in `InMemoryLedger` and `PersistentLedger`, unbonding queue persistence via `UNBONDING_TABLE` (redb), tests for unbonding entry creation, maturity, stake decrement validation, and zero-amount rejection | 2026-04-29 | `crates/zekko-types/src/lib.rs`, `crates/zekko-ledger/src/lib.rs`, `crates/zekko-ledger/src/persistent.rs` |
| **T1-4 — Weighted stake-proportional proposer rotation** | Updated `ValidatorSet::proposer()` to use voting_power-weighted deterministic selection based on height, replacing round-robin. Higher-stake validators are selected more frequently. Added test `proposer_weighted_by_stake` to verify unequal stake distribution. | 2026-04-30 | `crates/zekko-consensus/src/lib.rs` |
| **T1-3-slash — Slashing during unbonding** | Added `Ledger::slash_unbonding()` trait method to remove all unbonding entries for a slashed validator. Implemented in `InMemoryLedger` (removes from `unbonding_queue`) and `PersistentLedger` (deletes from `UNBONDING_TABLE`). Updated `BftConsensus::register_prevote()` and `register_precommit()` to call `slash_unbonding()` when a validator is slashed for double-voting. Added test `slash_unbonding_removes_entries`. | 2026-04-30 | `crates/zekko-ledger/src/lib.rs`, `crates/zekko-ledger/src/persistent.rs`, `crates/zekko-consensus/src/lib.rs` |
| **SP1 backend enabled by default** | Enabled `sp1-backend` feature by default in `zekko-consensus` Cargo.toml, so `Sp1Verifier` (BLAKE3 stub) is used instead of `MockProver` in default builds. Full production switch with real `sp1_sdk::ProverClient` still requires `--features sp1-real`. | 2026-04-30 | `crates/zekko-consensus/Cargo.toml` |
| **Block sync batching documentation** | Documented that historical block sync already uses batched requests (batch_size = 10) in `startup_sync()`. Dedicated request_response protocol is still future work. | 2026-04-30 | `docs/STATUS.md` |
| **Persistent prover market implementation** | Added `PersistentMarket` struct with redb backing to `zekko-prover-market`. Implemented `Market` trait with persistent storage for stakes (STAKES_TABLE), jobs (JOBS_TABLE), and job counter (NEXT_JOB_TABLE). Added `Persistence` error variant. Implementation available for production use but lacks P2P integration and on-chain settlement. | 2026-04-30 | `crates/zekko-prover-market/src/lib.rs`, `crates/zekko-prover-market/Cargo.toml` |

---

## 3. Tier 1 Hardening (A+ Upgrade Plan)

**Completed:** 2026-04-29  
**Goal:** Elevate Zekko from A- to A+ grade through security, performance, and testing improvements

| Item | Description | Files Changed | Impact |
|------|-------------|---------------|--------|
| **T1-3: Incremental state root accumulator** | ❌ Obsoleted - XOR accumulator is commutative and incompatible with the existing sorted-sequential-hash root (would require a hard fork). The performance goal (incremental state root updates) is now achieved by **T2-1 Sparse Merkle Tree**, which also provides cryptographic inclusion proofs that XOR cannot. | — | Superseded by T2-1 |
| **T1-4: Ledger signature rejection tests** | Added tests for wrong pubkey, tampered signature, wrong owner, and signing_hash proptest | `crates/zekko-ledger/src/lib.rs` | Security A- → A |
| **T1-5: RPC test coverage expansion** | Added 6 new RPC tests: faucet disabled/enabled, invalid signature rejection, health endpoint, unknown method, malformed JSON | `crates/zekko-rpc/src/lib.rs` | Testing A- → A |
| **T1-6: GossipSub peer scoring** | Configured peer scoring parameters in libp2p backend with decay intervals, behavior penalties, and thresholds for 3-second block time | `crates/zekko-p2p/src/libp2p_backend.rs` | Security A- → A |
| **T1-1: Peer-to-validator identity binding** | ✅ Fully wired — `SignedGossip` structural wrap + verify on incoming block/vote gossip handlers | `crates/zekko-crypto/src/lib.rs`, `crates/zekko-node/src/main.rs` | Security A- → A+ |
| **T1-2: Historical block sync** | ✅ Implemented - `BlockSyncRequest`/`BlockSyncResponse` types, `Ledger::get_block` trait method, gossip-based sync handler and startup sync in `zekko-node` | `crates/zekko-p2p/src/lib.rs`, `crates/zekko-ledger/src/{lib,persistent}.rs`, `crates/zekko-node/src/main.rs`, `crates/zekko-node/tests/block_sync_smoke.rs` | Scalability C+ → B |

**Superseded:** T1-3 (Incremental state root accumulator) is obsoleted by **T2-1 Sparse Merkle Tree** — the SMT delivers the same incremental-update performance benefit and additionally enables cryptographic inclusion proofs.

---

## 5. In Progress

### S5 — BLS Aggregation + Persistent Validator Set  
**Status:** ✅ Core implementation complete; proposer weighting remains future work  
**Target:** Q2–Q3 2026

| Sub-task | Status | Blocker / Notes |
|----------|--------|-----------------|
| BLS signature aggregation (`aggregate` + `fast_aggregate_verify`) | ✅ Implemented | Implemented in `zekko-crypto/src/bls.rs` with `BlsSignature::aggregate()` and `BlsSignature::aggregate_verify()`. Helpers in consensus: `aggregate_vote_signatures()` and `verify_aggregated_votes()`. Feature-gated behind `bls`. |
| Aggregate votes into compact 96-byte proofs per block | ✅ Implemented | `BftConsensus::commit()` aggregates precommit BLS signatures into `BlockHeader::bls_aggregate_sig`. Signatures collected in `EngineState::bls_signatures`, cleared after commit. |
| On-chain validator set (staking transactions mutate roster) | ✅ Implemented | `TxKind::Stake` validation in ledger (`InvalidStakeTransaction` rules), `ValidatorRegistry` in `InMemoryLedger` tracks per-pubkey stake, epoch-boundary rotation in `BftConsensus::commit()` at `EPOCH_LENGTH=1000`. |
| Permissionless validator onboarding | ✅ Implemented | Stake tx with `validator_pubkey` output locks funds to validator address; registry auto-updates on block application. No slashing for stake yet (unbonding is future work). |
| Proposer rotation beyond round-robin | Not started | Can reuse existing `proposer()` once set is dynamic; currently still round-robin over the active set |

**Why this matters:** Without S5, the validator set is hardcoded in `genesis.toml` and votes are stored one-by-one. This works for 3–7 validators in a devnet but does not scale to a public network. S5 is the **gateway to incentivized testnet**.

---

## 6. Planned

| Phase | Target | Key deliverables |
|-------|--------|----------------|
| **S6 — Encrypted mempool** | 2026 Q3 | Real threshold DKG for tx encryption before block inclusion |
| **Phase 2 — Public testnet** | 2026 Q4 | Rate-limited RPC, faucet, validator onboarding playbook, bug bounty, external security audit |
| **Phase 3 — Mainnet** | 2027 Q2 | Token generation (no premine), genesis validators, DApp grants, Ethereum bridge |

---

## 7. Architecture at a Glance

```
┌─────────────────────────────────────────┐
│  Wallets / Explorer / Snap / Enkrypt    │  ← User-facing layer
│  (HTTP + WebSocket to zekko-node RPC)   │
└─────────────────────────────────────────┘
                   │
┌─────────────────────────────────────────┐
│  zekko-node (Rust binary)               │
│  ├── BftConsensus (Tendermint-lite)     │
│  ├── InMemoryPlainMempool               │
│  ├── Arc<dyn Ledger> (InMemory | Persistent)
│  └── Network (InProcess | LibP2p)       │
└─────────────────────────────────────────┘
                   │
┌─────────────────────────────────────────┐
│  zekko-p2p — GossipSub topics:          │
│  "blocks", "txs", "votes"               │
│  Noise + mDNS                          │
└─────────────────────────────────────────┘
```

**Trait boundaries** allow swapping mock → production backends without rewrites:
- `Prover` / `Verifier` in `zekko-stark` (mock today, SP1/Winterfell tomorrow)
- `Ledger` in `zekko-ledger` (in-memory today, `redb` persistent optional)
- `Network` in `zekko-p2p` (in-process for tests, libp2p for real net)

---

## 8. Metrics & Validation

| Metric | Value | Source |
|--------|-------|--------|
| Unit + integration + property tests | 147 green | `cargo test --workspace` |
| Confirmed TPS (single-node devnet) | ~17 TPS | `BENCHMARKS.md` v0.2.0 |
| JSON-RPC submit RPS (parallel) | ~310 RPS | `BENCHMARKS.md` |
| Block time (configurable) | 500 ms – 3 s | `docker-compose.devnet.yml` |
| libp2p mesh convergence | < 20 s | `v0.3-multinode-validation.md` |
| Supply cap | 21,000,000,000,000 ZKO | Hard-coded + property-tested |

---

## 9. Honest Gaps (What Zekko Does NOT Do Yet)

1. **No user-deployed smart contracts.** `zekko-zkvm` is a scaffold; no deploy path exists.
2. **No NFT or token standard.** UTXO model supports it, but no contract layer to define them.
3. **No privacy.** Transfers are plaintext on-chain. Encrypted mempool is S6.
4. **SP1 STARK proving is enabled by default.** `sp1-backend` is now enabled by default in `zekko-consensus`, so `Sp1Verifier` (BLAKE3 stub) is used instead of `MockProver`. Full production switch with real `sp1_sdk::ProverClient` still requires running `scripts/build-sp1-elf.sh` and enabling `--features sp1-real`.
5. **No real prover market.** `zekko-prover-market` has `InMemoryMarket` (in-memory reference) and `PersistentMarket` (redb-backed), but lacks P2P integration and on-chain settlement for production use.
6. **Historical block sync with batching.** Gossip-based BlockSyncRequest/Response over `block-sync` topic with batched requests (batch_size = 10). Serves blocks from `Ledger::get_block` (in-memory + redb). Dedicated request_response protocol is still future work.
7. **Slashing during unbonding is implemented.** When a validator is slashed for double-voting, all their unbonding entries are removed via `Ledger::slash_unbonding()`, preventing matured UTXOs from being created.
8. **Proposer rotation is now stake-weighted.** `BftConsensus::proposer()` uses voting_power-weighted deterministic selection based on height. Validators with higher stake are selected more frequently.

---

## 10. Quick Start for New Devs

```bash
# Clone
git clone https://github.com/codebytelabs/Zekko.git && cd Zekko

# One-command devnet (Docker)
docker compose -f docker-compose.devnet.yml up -d --build

# Or build from source
cargo test --workspace          # 120 tests
cargo run -p zekko-node -- devnet --validators 3 --blocks 10 --rpc 127.0.0.1:26657

# Explore
open http://localhost:8080      # block explorer
open http://localhost:8081      # browser wallet
```

**Docs:** `README.md` · `ARCHITECTURE.md` · `BENCHMARKS.md` · `CONTRIBUTING.md`  
**Reports:** `docs/reports/`  
**Validation:** `docs/reports/v0.3-multinode-validation.md`

---

*This document is a living snapshot. For the latest commit-level status, see the README status table and `CHANGELOG.md`.*
