# Zekko Roadmap

This is the **public roadmap**. It is intentionally directional rather than dated: timelines on a pre-mainnet protocol shift as research completes and the team scales. The internal sprint tracker is private; substantive milestones land here as they ship.

> **Last updated:** 2026 Q2
> **Current state:** v0.1.0, devnet only, 114 unit/integration/property tests green, 163 confirmed TPS measured (`BENCHMARKS.md`).

---

## Phase 1 — Foundations *(complete)*

- ✅ Workspace + 13 crates, deterministic builds (Rust 2021, pinned 1.87+)
- ✅ Native ZKO transfers on the UTXO ledger
- ✅ Tendermint-lite BFT consensus (3+ validators, ledger convergence)
- ✅ Fee-aware block production: proposer reward = subsidy + collected fees
- ✅ JSON-RPC: `health`, `info`, `tip`, `stats`, `mempool_pending`, `recent_blocks`, `block_by_height`, `get_tx`, `balance`, `devnet_*` faucet/transfer/derive
- ✅ libp2p devnet (Noise + GossipSub + Kad + mDNS), block + tx propagation
- ✅ Block explorer, browser wallet, MetaMask Snap companion, Enkrypt provider
- ✅ One-command Docker devnet stack (Prometheus + Grafana included)
- ✅ Property tests on monetary policy invariants
- ✅ CI gates: `cargo fmt --check`, `clippy -D warnings`, `cargo test --workspace`, `cargo audit`
- ✅ Reproducible TPS probe + canonical `BENCHMARKS.md`

## Phase 2 — Hardening *(in progress)*

- 🚧 Real STARK backend (SP1) wired through the proving / verification gate
- 🚧 Persistent validator set + BLS aggregation
- 🚧 Multi-node devnet at f=2 byzantine fault tolerance (7-validator topology)
- 🚧 Chaos testing scenarios: partition, slow node, node kill, packet loss
- 🚧 4-hour soak test with throughput + memory + p95 latency under load
- 🚧 Cross-compile CI matrix (Linux + macOS, x86_64 + aarch64)
- 🚧 Fuzz targets for RPC inputs and serialization paths

## Phase 3 — Public testnet *(planned)*

- ⏳ Encrypted mempool with real threshold DKG
- ⏳ Public testnet launch with rate-limited RPC + faucet
- ⏳ Validator onboarding playbook + reference operator tooling
- ⏳ Bug bounty program (Immunefi or similar) prior to launch
- ⏳ External professional security audit
- ⏳ Public dashboards (block explorer + chain stats + validator health)

## Phase 4 — Mainnet *(planned)*

- ⏳ Token generation event (token economics published, no premine)
- ⏳ Mainnet genesis with onboarded validators
- ⏳ DApp ecosystem seeding + grants pool
- ⏳ Bridge to Ethereum (ZK-native preferred over multisig)
- ⏳ Initial CEX listings post-stability window
- ⏳ Governance v0 (proposal + voting framework)

---

## Out-of-scope today

These appear in long-term design discussions but are **explicitly not on the roadmap until the core L1 is mainnet-stable**:

- User-deployed smart contracts (zkVM execution layer is currently a mock)
- Token standards or NFTs exposed to end users
- Private contract execution and private transfers (research stage)
- A production prover market (the current implementation is a reference, in-process)
- An EVM compatibility layer (`zekko-evm` is intentionally not in the workspace today)

---

## How to influence this roadmap

- **File an issue** with the `enhancement` label and a clear problem statement.
- **Open a discussion** for larger architectural ideas before drafting an issue.
- **Ship a PR** for a small win — that is the highest-bandwidth way to move the priority list.

For the day-to-day delivery cadence, see open issues and recent merges. For architectural reasoning, see [`ARCHITECTURE.md`](./ARCHITECTURE.md) and the whitepapers under [`docs/whitepapers/`](./docs/whitepapers/).
