# Zekko — Developer Status Report

> **Last updated:** 2026-04-29  
> **Repo:** `github.com/codebytelabs/Zekko`  
> **Current tag:** v0.3.0  
> **Build state:** `cargo fmt · clippy -D warnings · test` — all green  
> **CI:** `cargo audit`, `cargo deny`, `gitleaks` — all required gates

---

## 1. What Exists Today (v0.3.0)

### 1.1 Core Protocol (13 Rust crates)

| Crate | Module | State | What it does |
|-------|--------|-------|--------------|
| `zekko-types` | Primitives | ✅ Production | Amount, Hash, Tx, Address (canonical `zk1` bech32m), Block, BlockHeader |
| `zekko-crypto` | Cryptography | ✅ Production | BLAKE3 hashing, Ed25519 signatures, BLS12-381 primitives, BIP39/SLIP-10 key derivation |
| `zekko-ledger` | Ledger + monetary policy | ✅ Production | UTXO ledger, 21T ZKO supply cap, halving schedule, fee accounting, property-tested invariants |
| `zekko-consensus` | BFT consensus | ✅ Devnet-ready | Tendermint-lite BFT, `>2/3` voting power quorum, round-robin proposer, slashing detection, epoch transitions (placeholder) |
| `zekko-mempool` | Mempool | ✅ Devnet-ready | Plaintext in-memory mempool, tx gossip injection, 100 tx/block drain |
| `zekko-p2p` | Networking | ✅ Production | Two backends: `InProcessNetwork` (single-process tests) and `LibP2pNetwork` (real TCP, Noise, GossipSub, mDNS, Kademlia) |
| `zekko-rpc` | JSON-RPC server | ✅ Production | `health`, `info`, `tip`, `stats`, `mempool_pending`, `recent_blocks`, `block_by_height`, `get_tx`, `balance`, `devnet_faucet`, `devnet_transfer`, `devnet_derive` |
| `zekko-node` | Node binary | ✅ Production | `devnet` (one-shot N blocks), `run` (long-lived with block timer), `--p2p inprocess|libp2p`, `--produce-blocks`, `--initial-delay-ms`, `--data-dir` (persistent optional) |
| `zekko-sdk` | Client SDK | ✅ Production | TypeScript + Rust bindings, tx building, signing, balance polling |
| `zekko-cli` | Command-line tool | ✅ Production | `send`, `balance`, key generation |
| `zekko-stark` | Proof system | 🚧 Scaffold | Mock prover by default. SP1 backend feature-gated (ELF-compiled guest). Winterfell placeholder. Not wired end-to-end |
| `zekko-zkvm` | Execution layer | 🚧 Scaffold | WASM VM abstraction, mock executor. No live smart-contract deployment path |
| `zekko-prover-market` | Prover marketplace | 🚧 Scaffold | In-memory reference implementation (register, post job, submit proof, slash). Not a production market |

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
| **S3 — libp2p networking** | `LibP2pNetwork` backend, Noise encryption, GossipSub, mDNS peer discovery, Kademlia DHT skeleton | 2026 Q2 | `crates/zekko-p2p/src/libp2p_backend.rs` |
| **S4 — Devnet UX + fee model** | Explorer, wallet UI, MetaMask Snap, Enkrypt, fee-aware transfers (`subsidy + fees` to proposer), rate-limited faucet | 2026 Q2 | Live at `:8080`–`:9000` |
| **Phase 1 (repo cleanup)** | Moved docs, tightened `.gitignore`, removed private files | 2026-04-29 | Git history |
| **Phase 4 (pre-OSS hardening)** | `SECURITY.md`, `CODE_OF_CONDUCT.md`, issue/PR templates, `CODEOWNERS`, `cargo-deny`, `cargo-audit`, `gitleaks` CI | 2026-04-29 | `.github/workflows/ci.yml` |

---

## 3. In Progress

### S5 — BLS Aggregation + Persistent Validator Set  
**Status:** 🚧 Building in public  
**Target:** Q2–Q3 2026

| Sub-task | Status | Blocker / Notes |
|----------|--------|-----------------|
| BLS signature aggregation (`aggregate` + `fast_aggregate_verify`) | Not started | Needs pairing-crypto implementation in `bls.rs` |
| Aggregate votes into compact 96-byte proofs per block | Not started | Replaces current hash-set vote counting in `BftConsensus` |
| On-chain validator set (staking transactions mutate roster) | Not started | Requires new `TxKind::Stake`, epoch transition parsing |
| Permissionless validator onboarding | Not started | Needs validator registration + stake bonding logic |
| Proposer rotation beyond round-robin | Not started | Can reuse existing `proposer()` once set is dynamic |

**Why this matters:** Without S5, the validator set is hardcoded in `genesis.toml` and votes are stored one-by-one. This works for 3–7 validators in a devnet but does not scale to a public network. S5 is the **gateway to incentivized testnet**.

---

## 4. Planned

| Phase | Target | Key deliverables |
|-------|--------|----------------|
| **S6 — Encrypted mempool** | 2026 Q3 | Real threshold DKG for tx encryption before block inclusion |
| **Phase 2 — Public testnet** | 2026 Q4 | Rate-limited RPC, faucet, validator onboarding playbook, bug bounty, external security audit |
| **Phase 3 — Mainnet** | 2027 Q2 | Token generation (no premine), genesis validators, DApp grants, Ethereum bridge |

---

## 5. Architecture at a Glance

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
│  Noise + mDNS + Kad (DHT skeleton)     │
└─────────────────────────────────────────┘
```

**Trait boundaries** allow swapping mock → production backends without rewrites:
- `Prover` / `Verifier` in `zekko-stark` (mock today, SP1/Winterfell tomorrow)
- `Ledger` in `zekko-ledger` (in-memory today, `redb` persistent optional)
- `Network` in `zekko-p2p` (in-process for tests, libp2p for real net)

---

## 6. Metrics & Validation

| Metric | Value | Source |
|--------|-------|--------|
| Unit + integration + property tests | 114+ green | `cargo test --workspace` |
| Confirmed TPS (single-node devnet) | ~17 TPS | `BENCHMARKS.md` v0.2.0 |
| JSON-RPC submit RPS (parallel) | ~310 RPS | `BENCHMARKS.md` |
| Block time (configurable) | 500 ms – 3 s | `docker-compose.devnet.yml` |
| libp2p mesh convergence | < 20 s | `v0.3-multinode-validation.md` |
| Supply cap | 21,000,000,000,000 ZKO | Hard-coded + property-tested |

---

## 7. Honest Gaps (What Zekko Does NOT Do Yet)

1. **No user-deployed smart contracts.** `zekko-zkvm` is a scaffold; no deploy path exists.
2. **No NFT or token standard.** UTXO model supports it, but no contract layer to define them.
3. **No privacy.** Transfers are plaintext on-chain. Encrypted mempool is S6.
4. **No production STARK proving.** SP1 ELF compiles, but proof is not verified in consensus.
5. **No real prover market.** `zekko-prover-market` is in-memory reference code.
6. **No historical block sync.** Followers re-converge only within GossipSub mcache window (~2 s).
7. **No BLS aggregation.** Votes counted by address hash-set; signatures not aggregated.
8. **No permissionless validator entry.** Validator set is genesis-loaded, not stake-mutated.

---

## 8. Quick Start for New Devs

```bash
# Clone
git clone https://github.com/codebytelabs/Zekko.git && cd Zekko

# One-command devnet (Docker)
docker compose -f docker-compose.devnet.yml up -d --build

# Or build from source
cargo test --workspace          # 114 tests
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
