# Zekko — Sprint Plan & Delivery Tracker

Living PM document. One canonical artifact for every sprint, epic, milestone, owner, status, and risk.

- **Methodology:** 2‑week sprints inside 3‑month epics inside 4 phases (total 36 months to mainnet v1).
- **Status vocabulary:** `TODO` → `IN‑PROGRESS` → `REVIEW` → `DONE` → `BLOCKED`.
- **Definition of Done:** Code + tests + docs + CI green + peer review + security checklist.

> Update the "Current Sprint" section at the start of each sprint. Archive completed sprints in the History section.

---

## 0. Current Sprint

| Field           | Value                                                    |
| --------------- | -------------------------------------------------------- |
| Sprint          | **S0 — Foundation Sprint**                               |
| Dates           | 2026‑04‑22 → 2026‑05‑06                                  |
| Goal            | Ship a compiling Cargo workspace with 14 crates (13 foundation + `zekko-rpc` added in S1), each with stub‑but‑real implementations and passing unit tests. Land monetary policy (21T cap) as first hard‑enforced invariant. |
| Owners          | Agents A–E (see §6)                                      |
| Risk            | ZK libs (SP1, RISC Zero, plonky3) are moving targets — mitigated by feature‑gating. |
| Demo Artifacts  | `cargo test` green, `zekko-node devnet --validators 1` runs for 10 blocks |

### S0 Scope (Checklist)

- [x] Zekko_MASTER.md — canonical spec
- [x] SPRINT_PLAN.md — this file
- [x] CHANGELOG.md
- [x] README.md (industry standard)
- [x] CONTRIBUTING.md, ARCHITECTURE.md, LLM.md
- [x] LICENSE‑MIT + LICENSE‑APACHE + .gitignore
- [x] Workspace skeleton (root `Cargo.toml`, `rust-toolchain.toml`, `.cargo/config.toml`)
- [x] **M‑support:** `zekko-types` (primitives + tests)
- [x] **M‑support:** `zekko-crypto` (hash/sig/threshold wrappers + tests)
- [x] **M‑support:** `zekko-ledger` (UTXO + **21T monetary policy** + tests)
- [x] **M1:** `zekko-consensus` (BFT state machine + tests)
- [x] **M4:** `zekko-mempool` (encrypted + threshold decrypt + tests)
- [x] **M2:** `zekko-stark` (Prover/Verifier trait + mock impl + tests)
- [x] **M3:** `zekko-zkvm` (wasmtime-feature-gated, mock default + tests)
- [x] **M5:** `zekko-evm` (revm-feature-gated, mock default + tests)
- [x] **M6:** `zekko-prover-market` (job lifecycle + tests)
- [x] **M7:** `zekko-p2p` (in-process + libp2p feature-gated + tests)
- [x] `zekko-node` binary (wires everything, devnet verified)
- [x] `zekko-sdk` + `zekko-cli`
- [x] CI (GitHub Actions): fmt, clippy, test, audit
- [x] Integration test `crates/zekko-node/tests/e2e_transaction_lifecycle.rs`

### S0 Verification (run on 2026-04-22)

| Gate                                            | Result |
| ----------------------------------------------- | ------ |
| `cargo check --workspace --all-targets`         | ✅ green |
| `cargo test --workspace --all-targets`          | ✅ 60+ tests green |
| `cargo clippy --workspace --all-targets -D warnings` | ✅ green |
| `cargo fmt --all --check`                       | ✅ green |
| Devnet smoke: 3 validators × 5 blocks           | ✅ issuance matches 21T schedule |

---

## S1 — Persistence, RPC, Brand (in progress)

| Field           | Value                                                                                |
| --------------- | ------------------------------------------------------------------------------------ |
| Sprint          | **S1 — Persistence, RPC, Brand**                                                     |
| Dates           | 2026-04-22 → 2026-05-06                                                              |
| Goal            | Nodes become inspectable live (HTTP RPC), documents adopt the vendor brand kit, ticker is synced with the papers, and the on-disk path is unblocked for the next sprint. |
| Demo Artifacts  | `curl 127.0.0.1:26657/v1/ledger/tip` against a long-running `zekko-node run` daemon produces a JSON snapshot of the chain head; `zekko-cli tip/info/status` print the same data. |

### S1 Scope (Checklist)

- [x] **Ticker sync** — canonical `ZKO` applied across code, docs, and tests; all `ZKK` artefacts retired.
- [x] **Brand kit** — 64/128/256/512 PNG variants vendored at `docs/assets/logo/`; `BRAND.md` + `docs/assets/logo/README.md` authored; `.gitignore` excludes `ZEKKO-logo/` masters.
- [x] **README.md overhaul** — industry-standard header (centered logo, badge strip, navigation, status matrix, quickstart, architecture summary).
- [x] **Doc headers** — `ARCHITECTURE.md`, `CONTRIBUTING.md`, `LLM.md` adopt the vendored logo.
- [x] **Rust toolchain** — workspace `rust-version` synced to the `1.87` that S0 was verified on.
- [x] **New crate `zekko-rpc`** — axum-based HTTP server + typed `reqwest` client. Endpoints: `/health`, `/v1/info`, `/v1/ledger/tip`, `/v1/ledger/utxo/:txid/:idx`, `/v1/policy/block_reward/:height`. 5 unit tests.
- [x] **Node integration** — `zekko-node run` long-lived daemon; `zekko-node devnet --rpc <addr>` optional on the one-shot path.
- [x] **CLI integration** — `status` / `info` / `tip` / `get-utxo` / `block-reward` commands; default RPC `http://127.0.0.1:26657` overridable via `--rpc` or `ZEKKO_RPC` env.
- [x] **End-to-end smoke** — `zekko-node run` + curl every endpoint + every `zekko-cli` RPC command.
- [x] **Consensus round timeouts** — `Step` enum (`Propose`/`Prevote`/`Precommit`), `RoundConfig`, `on_timeout()` hook, round-scoped vote storage.
- [x] **JSON-RPC 2.0 migration** — single `POST /` endpoint, `JsonRpcRequest`/`JsonRpcResponse` wire types, client with atomic ID counter.
- [x] **redb-backed `PersistentLedger`** behind `zekko-ledger --features persistent` — UTXO table + head singleton, `preview_block`/`apply_block` parity verified.
- [x] **`genesis.toml` loader** for the node, replacing the hard-coded 3-validator default.
- [x] **rpassword integration tests** — offline CLI tests (`keygen`, `policy`, `send`) bypassing TTY prompt via explicit seed.
- [x] **libp2p placeholder** — feature-gated `LibP2pNetwork` stub compiles under `--features libp2p-backend`.
- [ ] **BLS aggregation** in `zekko-crypto` (threshold DKG stub upgrade). *(moved to S2 as Agent B workstream)*

### S1 Verification (run 2026-04-22)

| Gate                                                                 | Result |
| -------------------------------------------------------------------- | ------ |
| `cargo check --workspace --all-targets`                               | ✅ green |
| `cargo test --workspace --all-targets`                                | ✅ 70+ tests green (incl. 5 `zekko-rpc`, 4 `zekko-cli`, 2 `zekko-ledger` persistent) |
| `cargo clippy --workspace --all-targets -- -D warnings`              | ✅ green |
| `cargo fmt --all --check`                                            | ✅ green |
| `cargo test -p zekko-ledger --features persistent`                   | ✅ green |
| `cargo test -p zekko-p2p --features libp2p-backend`                  | ✅ green |
| `zekko-node run --rpc 127.0.0.1:26657` + all 5 endpoints via `curl` | ✅ green |
| `zekko-cli {status,info,tip,block-reward}` against the live node     | ✅ green |

---

## 1. Program Structure

```mermaid
gantt
    title Zekko 36-Month Roadmap
    dateFormat  YYYY-MM-DD
    section Phase 1 - Foundation
    Workspace + primitives       :p1a, 2026-04-22, 45d
    P2P + Consensus skeleton     :p1b, after p1a, 60d
    UTXO ledger + monetary law   :p1c, after p1a, 45d
    STARK prover v1 (SP1)        :p1d, after p1c, 90d
    50-node devnet               :p1e, after p1d, 60d
    section Phase 2 - Contracts
    zkVM alpha                   :p2a, after p1e, 90d
    Encrypted mempool            :p2b, after p1b, 90d
    EVM rollup alpha             :p2c, after p2a, 90d
    Prover market v1             :p2d, after p2a, 90d
    Public testnet               :p2e, after p2c, 90d
    section Phase 3 - Mainnet
    Audits x3                    :p3a, after p2e, 120d
    Fair-launch genesis          :p3b, after p3a, 30d
    zkVM production              :p3c, after p3b, 60d
    EVM production               :p3d, after p3b, 60d
    Mobile light node            :p3e, after p3b, 90d
```

---

## 2. Epics

| Epic ID | Epic                              | Phase | Modules         | Acceptance                                            |
| ------- | --------------------------------- | ----- | --------------- | ----------------------------------------------------- |
| E‑01    | Foundation & workspace hygiene    | 1     | All             | Workspace compiles, CI green, docs complete            |
| E‑02    | Networking & block propagation    | 1     | M7              | 1,000 nodes, < 500 ms propagation                     |
| E‑03    | Consensus: BFT PoS with slashing  | 1     | M1              | 32 validators, 1–2 s finality, slashing live          |
| E‑04    | UTXO ledger + 21T monetary policy | 1     | ledger          | Cap enforced at state root, halving provably correct  |
| E‑05    | STARK proof system v1             | 1/2   | M2              | Block proof < 60 s on A100, verify < 100 ms           |
| E‑06    | zkVM + privacy primitives         | 2     | M3              | Private token + private DEX end‑to‑end proven         |
| E‑07    | Encrypted mempool                 | 2     | M4              | Zero extractable MEV in adversarial test suite        |
| E‑08    | EVM rollup track                  | 2/3   | M5              | Uniswap V3 + Aave V3 running                         |
| E‑09    | Prover market                     | 2     | M6              | > 10 independent provers, slashing verified           |
| E‑10    | Public testnet                    | 2     | All             | > 1,000 validators, 30‑day > 99% uptime               |
| E‑11    | Security & audits                 | 3     | All             | 3 firms clear, formal verification of monetary law    |
| E‑12    | Fair‑launch mainnet               | 3     | All             | Genesis block produced, PoCPU bootstrap clean         |
| E‑13    | Mobile light nodes                | 3     | M2 + SDK        | iOS/Android full verification < 3 s                   |
| E‑14    | Governance + IBC + BTC peg        | 4     | All             | Time‑locked upgrades, cross‑chain bridges live        |

---

## 3. Sprint Backlog (Phase 1)

| Sprint | Theme                              | Deliverable                                                         |
| ------ | ---------------------------------- | ------------------------------------------------------------------- |
| S0     | Foundation                         | Compiling workspace + all module stubs + passing tests              |
| S1     | Types & Crypto                     | Finalize `zekko-types`, `zekko-crypto`; BLS agg + threshold DKG stub |
| S2     | Ledger & Monetary Policy           | UTXO state machine, halving circuit spec, 21T cap regression tests  |
| S3     | P2P Layer                          | libp2p gossip + Kademlia + peer scoring; 100‑node local sim         |
| S4     | Consensus state machine            | Tendermint‑style BFT: propose/prevote/precommit/commit, fork choice  |
| S5     | Block production loop              | Propose → mempool → execute → build → broadcast                     |
| S6     | STARK prover integration (SP1)     | Wire SP1 behind feature; prove simple block                         |
| S7     | Devnet bring‑up                    | 10‑node internal devnet, metrics, chaos tests                       |
| S8     | Mempool v1 (plaintext)             | Mempool validation + eviction + prioritization                      |
| S9     | Encrypted mempool v0               | BLS DKG + threshold decrypt happy path                              |
| S10    | Slashing + staking                 | Validator slashing (double sign, downtime), redelegation            |
| S11    | Block proof aggregation            | Recursive aggregator (periodic checkpoint)                          |
| S12    | Hardening & 50‑node devnet gate    | Zero invalid blocks across 72 h, Phase 1 done                       |

---

## 4. KPIs & Gates

| KPI                                    | Target                 | Gate        |
| -------------------------------------- | ---------------------- | ----------- |
| Workspace build time (cold)            | < 5 min                | S0          |
| Unit test suite runtime                | < 2 min                | S0          |
| Block proof generation (A100)          | < 60 s                 | S6          |
| Proof verification latency             | < 100 ms               | S6          |
| Block propagation p99                  | < 500 ms               | S3          |
| Consensus finality                     | 1–2 s                  | S5          |
| Validator downtime tolerance           | < 1/3 Byzantine faults | S4          |
| Mempool MEV extractable                | $0 in adversarial test | S9          |
| 72 h devnet run — invalid blocks       | 0                      | S12         |
| Public testnet uptime                  | > 99% for 30 days      | E‑10        |
| Mobile verification                    | < 3 s                  | E‑13        |

---

## 5. Risk Register

| ID     | Risk                                                    | Likelihood | Impact | Mitigation                                               | Owner   |
| ------ | ------------------------------------------------------- | ---------- | ------ | -------------------------------------------------------- | ------- |
| R‑01   | SP1 / RISC Zero API churn breaking build                | High       | Med    | Feature‑gate, pin git revs, abstract behind `Prover` trait | Agent C |
| R‑02   | Prover centralization (insufficient bidder diversity)   | Med        | High   | Open‑source prover runner, hardware cost tracker, stake cap | Agent D |
| R‑03   | BLS threshold DKG complexity on‑chain                   | Med        | High   | Use DRAND beacon + `threshold-bls` crate, stage DKG upgrade paths | Agent B |
| R‑04   | EVM rollup state explosion                              | Low        | Med    | Bound batch size, recursive state commitments            | Agent D |
| R‑05   | libp2p NAT traversal on hostile networks                | Med        | Med    | AutoNAT + Circuit Relay + TURN fallback                   | Agent E |
| R‑06   | Monetary policy bug in halving math                     | Low        | Critical | Property tests + formal verification + invariants on state root | Agent A |
| R‑07   | Recursive proof depth limits                            | Med        | High   | Hybrid SNARK‑wrapped STARK, chunked aggregators           | Agent C |
| R‑08   | Validator cartel (Nakamoto coefficient)                 | Med        | High   | Stake caps, delegate‑share disclosures, geographic bonuses | Agent B |
| R‑09   | Quantum attack on BLS / Ed25519                          | Low        | Critical | Documented migration to CRYSTALS‑Dilithium               | Agent A |
| R‑10   | Governance capture post‑Phase 4                         | Med        | Critical | Time‑locked upgrades, immutable monetary policy           | All     |

---

## 6. Agent Ownership

Agents are workstreams — not necessarily individual humans. Each agent owns its crates end‑to‑end: code, tests, docs, benchmarks, security.

| Agent  | Role                 | Crates Owned                                                   |
| ------ | -------------------- | -------------------------------------------------------------- |
| A      | Protocol Engineer    | `zekko-types`, `zekko-crypto`, `zekko-ledger`                  |
| B      | Consensus Engineer   | `zekko-consensus`, `zekko-mempool`                             |
| C      | ZK Engineer          | `zekko-stark`, `zekko-zkvm`                                    |
| D      | EVM/Rollup Engineer  | `zekko-evm`, `zekko-prover-market`                             |
| E      | Networking & Node    | `zekko-p2p`, `zekko-node`, `zekko-sdk`, `zekko-cli`            |
| F      | PM / Docs / Release  | All MD artifacts, CI, changelog, release engineering           |

---

## 7. Communication Rituals

| Cadence         | Ritual                                                          |
| --------------- | --------------------------------------------------------------- |
| Daily           | 15‑min async standup in `#zekko‑core` (Slack/Discord)            |
| Weekly          | Architecture review, security checklist walkthrough             |
| Bi‑weekly       | Sprint planning + retro                                         |
| Monthly         | Roadmap review with KPI dashboard                               |
| Quarterly       | Phase demo + audit/bug‑bounty status                            |

---

## 8. Definition of Done (Every Ticket)

- [ ] Code written, builds on stable Rust + pinned toolchain
- [ ] Unit tests present and green (`cargo test`)
- [ ] Property test added if the code handles invariants (ledger, proofs, consensus)
- [ ] `cargo fmt` + `cargo clippy --all-targets -- -D warnings` clean
- [ ] Benchmarks updated if perf‑sensitive (`cargo bench`)
- [ ] Docs updated (crate `README.md` or rustdoc)
- [ ] Changelog entry added
- [ ] Peer review by at least one other agent
- [ ] Security checklist walked (unsafe, deps, secrets, supply cap)

---

## 9. Release Train

| Version  | Tag       | Criteria                                                                 |
| -------- | --------- | ------------------------------------------------------------------------ |
| v0.1.0   | foundation | Workspace + stubs + CI (S0 close)                                         |
| v0.2.0   | p1‑core    | P2P + Consensus + Ledger + 21T policy + STARK v1 (Phase 1 close)         |
| v0.3.0   | p2‑privacy | zkVM + Encrypted Mempool + Prover Market (Phase 2 core)                   |
| v0.4.0   | p2‑testnet | EVM rollup + Public incentivized testnet (Phase 2 close)                 |
| v0.9.0   | rc‑main    | Audits clean, genesis block simulated, external security signoff         |
| v1.0.0   | mainnet    | Fair‑launch mainnet genesis block produced                               |

---

## 10. History (Completed Sprints)

### S0 — Foundation Sprint (2026-04-22 → 2026-04-22)

- Compiling Cargo workspace with **14 crates** shipped (13 foundation + `zekko-rpc` added in S1).
- 21T monetary policy enforced at the ledger layer, guarded by property tests.
- Full tx lifecycle (submit → encrypt → order → decrypt → propose → vote → commit → gossip) green in integration test.
- All CI gates (fmt, clippy `-D warnings`, test, build) green on local stable Rust 1.87.

---

*End of Sprint Plan.*
