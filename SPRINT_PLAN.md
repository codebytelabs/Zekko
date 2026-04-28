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
| Sprint          | **S5 — STARK Prover Integration**                        |

### S3 Scope (Checklist)

- [x] **P2P libp2p backend** — `LibP2pNetwork` gossipsub backend wired into `Node` behind `--features libp2p-backend`; mDNS peer discovery + tx/block gossip working.
- [x] **Vote struct round field** — `Vote { height, round, block_hash, voter, voting_power }`; stale-vote detection compares `vote.round` against engine round; slashing tests updated.
- [x] **RPC error code structural parsing** — `ClientError::JsonRpc { code, message }` replaces string-prefix matching; `get_utxo` matches `-32004` by code; regression test asserts structural parsing.
- [x] **PersistentLedger devnet path** — `PersistentLedger` (redb) wired into `zekko-node` behind `--features persistent` with `--data-dir <path>`; default path `.zekko/devnet/ledger.redb`.
- [x] **Multi-node libp2p propagation smoke** — `three_node_libp2p_propagation_smoke`: 3 nodes discover via mDNS, gossip tx + block, ledgers converge.

### S3 Verification (target)

| Gate                                                                 | Target |
| -------------------------------------------------------------------- | ------ |
| `cargo check --workspace --all-targets`                               | ✅ green |
| `cargo test --workspace --all-targets`                                | ✅ 80+ tests green |
| `cargo clippy --workspace --all-targets -- -D warnings`              | ✅ green |
| `cargo fmt --all --check`                                            | ✅ green |
| `cargo clippy -p zekko-ledger -p zekko-node --all-targets --features persistent -- -D warnings` | ✅ green |
| libp2p propagation smoke: 3 nodes, block + tx gossip, ledger converge | ✅ |
| Persistent restart test: produce block → drop → reopen → tip hash survives | ✅ |

### S4 Scope (Checklist) — COMPLETE ✅

- [x] **Vote gossip over P2P** — broadcast prevotes/precommits on a `votes` topic; nodes collect remote votes and feed them into `BftConsensus`.
- [x] **Multi-validator BFT smoke** — integration test with 3+ nodes each holding a share of a multi-validator set, reaching quorum via gossiped votes.
- [x] **Fork choice hardening** — `commit()` must handle the case where the winning proposal was received externally (not locally proposed) and verify it against the ledger.
- [x] **Slashing under load** — adversarial test: one validator double-votes, all honest nodes detect and slash, consensus continues with reduced set.
- [x] **Validator set changes** — wire `update_validators()` into a block-triggered epoch transition (e.g. every N blocks or via a staking tx type).

### S4 Verification

| Gate | Target |
|------|--------|
| `cargo fmt --all --check` | ✅ |
| `cargo clippy --workspace --all-targets -- -D warnings` | ✅ |
| `cargo clippy --features persistent -- -D warnings` | ✅ |
| `cargo test --workspace --all-targets` | ✅ |
| `cargo test --features persistent --all-targets` | ✅ |
| Multi-validator BFT smoke: 3 nodes, 3 validators, 3 blocks, ledger converge | ✅ |
| Slashing adversarial: 4 validators, 1 Byzantine, honest quorum continues | ✅ |

### S5 Scope (Checklist) — CURRENT SPRINT

- [ ] **STARK prover integration (SP1)** — wire SP1 behind feature flag; prove a simple block transition.
- [ ] **MockProver → SP1 fallback** — `Prover` trait already exists; add SP1 implementation gated by `--features sp1`.
- [ ] **Block proof generation test** — integration test: produce block → generate STARK proof → verify proof < 100 ms.
- [ ] **Proof serialization** — `Proof` struct must carry SP1 proof bytes; verify bincode roundtrip.

#### S5++ — Wallet Hardening (in flight, parallel track)

- [x] **18-decimal `zek` base unit** across types/RPC/UI; matches MetaMask precision.
- [x] **Bech32m addresses** (`zk1…`) with 32-byte payload; legacy 20-byte hex addresses removed.
- [x] **Canonical SLIP-10 ed25519 derivation** in pure Rust (`zekko-crypto::slip10`) at path `m/44'/1409'/0'/0'/0'`; SLIP-0010 spec vectors as tests.
- [x] **Cross-app account parity** — same BIP-39 mnemonic yields the same `zk1` address in the web wallet, browser extension, MetaMask Snap, and Rust CLI; new `wallet_from_mnemonic` RPC is the single source of truth.
- [x] **Snap manifest pinned** to `["m","44'","1409'","0'","0'","0'"]` ed25519 entropy; double-derive bug fixed.
- [x] **Wallet schema v2** — both web wallet (`zekko_wallets[].schema`) and extension (`zekko_wallet_enc.schema`) stamp v2 records; legacy entries surface a clear "re-import via mnemonic" message instead of silently signing with the wrong key.
- [x] **Stale-test debt cleared** — CLI send fixture now uses bech32m; ledger supply-cap test uses `MAX_SUPPLY_ZEK` (10^18) instead of pre-decimal `10^8`.

### Sprint → Product Milestones (Plain English)

| Sprint | What It Means (Non-Technical) | What You Can Actually Do Right Now | Who This Is For |
| ------ | ----------------------------- | ----------------------------------- | --------------- |
| **S0** | The code compiles. | Run unit tests on your laptop. | Core developers |
| **S1** | One node can store data and answer RPC queries. | Start a node, ask it for the chain height. | Developers, QA |
| **S2** | Real transactions flow end-to-end. | Submit a transaction, watch it get mined into a block, query the result. | Early testers, demo audiences |
| **S3** | Multiple real nodes discover each other and sync. | Run 3 nodes on one laptop; submit a tx to one, see all ledgers match. Restart a node and it resumes where it left off. | Internal team, protocol reviewers |
| **S4** | The blockchain is **devnet-ready**. All core features (gossip, consensus, persistence, slashing) work together. You can invite others to run a node and it won't break. | Invite a friend to run a node; submit txs together; simulate a malicious validator and watch the network eject them. | Team, friends, bug-bounty hunters |
| **S5** | Blocks come with cryptographic proofs. | Generate a proof that a block is valid; verify it in under 100 ms. | ZK researchers, auditors |
| **S6** | A persistent internal devnet stays online. | Leave 10 nodes running for days; metrics dashboard shows health; chaos tests inject failures. | DevOps, SRE, investors |
| **S7** | Transactions are private in the mempool. | Submit a tx; no one (not even validators) can see who sent it or how much until it lands. | Privacy advocates, DeFi users |
| **S8** | Validators can stake money and get slashed for cheating. | Run a validator; misbehave and lose your deposit; honest operators earn rewards. | Validators, economists |
| **S9–S10** | The network is stable at scale. | 50 nodes run for 72 hours straight with zero invalid blocks. | Security auditors, VCs |
| **Phase 2 (S11+)** | **Public testnet.** Anyone can join, transact, and build apps. Token has test value (faucet). Bug bounties live. | Deploy a smart contract; run a light node on your phone. | Developers, community, press |
| **Phase 3 (v1.0)** | **Mainnet.** Real money. Immutable. Audited. | Genesis block launches. Fair launch. Monetary policy is live and unchangeable. | Everyone. |

### S2 — COMPLETE ✅

- [x] **Mempool v0 (plaintext)** — wire `InMemoryMempool` into `Node`. `submit_tx` RPC endpoint accepts bincode-serialised `Tx`. Node drains mempool into `produce_block`.
- [x] **P2P tx gossip** — broadcast submitted txs on `Topic("txs")`; nodes subscribe and inject into local mempool.
- [x] **Block production loop v1** — `propose()` receives real tx list from mempool instead of `vec![]`. Mempool commits the ordering after successful `commit()`.
- [x] **Coinbase tx routing** — block producer reward is the first tx in every block, minted by the ledger's existing monetary policy.
- [x] **Devnet transaction smoke** — integration test: start node, submit tx via RPC, poll `tip` until block height advances, verify UTXO exists.
- [x] **BLS aggregation / threshold DKG stub** in `zekko-crypto`. *(Agent B workstream; can land in parallel)*
- [x] **Docs & CHANGELOG** — update `ARCHITECTURE.md` node section; add S2 entry to `CHANGELOG.md`.
- [x] **BUG #6 fix** — `propose()` no longer resets round to 0; multi-round consensus works after timeouts.
- [x] **BUG #8 fix** — Dedicated `-32004` JSON-RPC error code for `NotFound`; client matches stable code prefix.
- [x] **Ledger deduplication** — Extracted `validate_and_delta` and `recompute_root_from_entries` as shared free functions used by both `InMemoryLedger` and `PersistentLedger`.

### S2 Verification (target)

| Gate                                                                 | Target |
| -------------------------------------------------------------------- | ------ |
| `cargo check --workspace --all-targets`                               | ✅ green |
| `cargo test --workspace --all-targets`                                | ✅ 75+ tests green |
| `cargo clippy --workspace --all-targets -- -D warnings`              | ✅ green |
| `cargo fmt --all --check`                                            | ✅ green |
| Devnet smoke: submit 1 tx → mined in next block → UTXO queryable     | ✅ |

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
| S0     | Foundation                         | Compiling workspace + all module stubs + passing tests               |
| S1     | Persistence, RPC, Brand            | JSON-RPC 2.0, redb ledger, genesis.toml, round timeouts, CLI tests    |
| **S2** | **Mempool & Transaction Flow**       | Wire plaintext mempool into node, tx gossip, blocks with real txs    |
| S3     | P2P Layer (real)                   | libp2p gossip + Kademlia + peer scoring; multi-node local sim        |
| S4     | Consensus hardening                | Fork choice, slashing conditions, validator set changes              |
| S5     | STARK prover integration (SP1)     | Wire SP1 behind feature; prove simple block                         |
| S6     | Devnet bring‑up                    | 10‑node internal devnet, metrics, chaos tests                       |
| S7     | Encrypted mempool v0               | BLS DKG + threshold decrypt happy path                              |
| S8     | Slashing + staking                 | Validator slashing (double sign, downtime), redelegation            |
| S9     | Block proof aggregation            | Recursive aggregator (periodic checkpoint)                          |
| S10    | Hardening & 50‑node devnet gate    | Zero invalid blocks across 72 h, Phase 1 close                      |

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

### S0 — Foundation Sprint (2026-04-22)

- Compiling Cargo workspace with **14 crates** shipped.
- 21T monetary policy enforced at the ledger layer, guarded by property tests.
- Full tx lifecycle (submit → encrypt → order → decrypt → propose → vote → commit → gossip) green in integration test.
- All CI gates (fmt, clippy `-D warnings`, test, build) green on local stable Rust 1.87.

### S1 — Persistence, RPC, Brand (2026-04-22)

- **Consensus round timeouts** — `Step` enum, `RoundConfig`, round-scoped prevotes/precommits, `on_timeout()` hook. *(Note: `propose()` unconditionally reset `round = 0`, breaking multi-round consensus; fixed in S2 review.)*
- **JSON-RPC 2.0 migration** — single `POST /` endpoint, typed wire format, atomic ID counter client.
- **redb `PersistentLedger`** — feature-gated behind `--features persistent`, UTXO table + head singleton, `preview_block`/`apply_block` root parity verified.
- **`genesis.toml` loader** — CLI `--genesis <path>` replaces hard-coded validator defaults.
- **Offline CLI tests** — `keygen`, `policy`, `send` integration tests bypass TTY via explicit seed.
- **libp2p placeholder** — feature-gated `LibP2pNetwork` stub compiles under `--features libp2p-backend`.
- All CI gates green. Workspace: **70+ tests**, `cargo clippy -D warnings` clean.

---

### S2 — Transactions, Mempool & Devnet Hardening (2026-04-22)

- **Plaintext mempool** — `InMemoryPlainMempool` wired into `Node`; `submit_tx` RPC endpoint accepts hex-encoded bincode `Tx`.
- **Block production v1** — `produce_block` drains mempool (max 100 txs), consensus `propose()` prepends coinbase tx internally.
- **P2P tx gossip** — broadcast on `Topic("txs")`; subscribers inject deserialized txs into local mempool with `warn!` on failure.
- **CLI send --rpc** — `zekko-cli send --rpc <url>` submits tx to node; offline path still builds + signs locally.
- **Devnet transaction smoke** — integration test `plaintext_mempool_smoke_with_rpc`: genesis → mine block 0 → submit user tx via RPC → mine block 1 → query UTXO.
- **Critical bug fixes** — `propose()` no longer resets `round = 0` (multi-round consensus fixed); dedicated `-32004` JSON-RPC error code for `NotFound`; ledger `validate_and_delta` + `recompute_root_from_entries` deduplicated as shared free functions.
- All CI gates green. Workspace: **75+ tests**, `cargo clippy -D warnings` clean.

### S3 — P2P Layer (Real) (2026-04-22)

- **libp2p gossipsub backend** — `LibP2pNetwork` with GossipSub + mDNS + Identify wired into `Node` behind `--features libp2p-backend`.
- **Vote struct round field** — `Vote { height, round, block_hash, voter, voting_power }`; stale-vote detection compares `vote.round` against engine round; slashing tests updated.
- **Structural JSON-RPC error parsing** — `ClientError::JsonRpc { code, message }` replaces string-prefix matching; `get_utxo` matches `-32004` by code; regression test asserts structural parsing.
- **Arc<dyn Ledger> abstraction** — `BftConsensus`, `build_router`, `serve`, and `Node` all operate on `Arc<dyn Ledger>`; persistent backend is a drop-in replacement.
- **PersistentLedger devnet path** — `PersistentLedger` (redb) wired into `zekko-node` behind `--features persistent` with optional `--data-dir <path>`; default path `.zekko/devnet/ledger.redb`.
- **Resume-from-tip on restart** — `next_block_height()` and `ledger.tip_hash()` used to resume block production after node restart; persistent restart regression test verifies tip hash survives reopen.
- **Multi-node libp2p propagation smoke** — `three_node_libp2p_propagation_smoke`: 3 nodes discover via mDNS, gossip tx + block, ledgers converge.
- **Two micro-fixes** — `#[serde(default)]` on `Vote.round` for backward-compatible wire format; `next_block_height` checks `tip_hash == Hash::ZERO` instead of `total_issued == 0`.
- All CI gates green. Workspace: **80+ tests**, `cargo clippy -D warnings` clean.

### S4 — Consensus Hardening (2026-04-22)

- **Vote gossip over P2P** — `vote_topic: Topic::new("votes")` in `Node`; `produce_block()` broadcasts serialized prevotes + precommits after local registration; `run_long()` subscribes to vote gossip and feeds remote votes into `BftConsensus`.
- **Multi-validator BFT smoke** — `three_validator_bft_consensus_smoke`: 3 nodes share a 3-validator set, each node proposes, all validator votes injected into every node's engine, `commit()` succeeds with quorum, block broadcast via `InProcessNetwork`, ledger convergence verified.
- **Fork choice hardening** — `receive_proposal()` + external proposal lookup in `commit()` exercised via block gossip in multi-validator test.
- **Slashing under load** — `consensus_continues_after_slashing_byzantine` adversarial test: 4 validators (100 power each), Byzantine double-votes → slashed, honest 3/4 quorum (300 ≥ 267) continues through subsequent rounds.
- **Validator set epoch wiring** — `--epoch-length` CLI arg added to both `devnet` and `run` commands (default 100); `produce_block()` triggers `update_validators()` at epoch boundary (placeholder for S8 staking-tx-driven transitions).
- All CI gates green. Workspace: **85+ tests**, `cargo clippy -D warnings` clean.

*End of Sprint Plan.*
