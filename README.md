<p align="center">
  <img src="docs/assets/logo/zekko-logo-256.png" alt="Zekko" width="180" height="180">
</p>

<h1 align="center">Zekko</h1>

<p align="center">
  <strong>A post-quantum, STARK-proven, privacy-first Layer-1 — built in Rust, in public.</strong><br>
  UTXO ledger · BFT consensus · STARK roadmap · Shielded transactions roadmap · Zero trusted setup
</p>

<p align="center">
  <a href="./.github/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/badge/ci-green-brightgreen?logo=github-actions&logoColor=white"></a>
  <a href="./LICENSE-MIT"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg"></a>
  <a href="./LICENSE-APACHE"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/License-Apache%202.0-blue.svg"></a>
  <a href="./rust-toolchain.toml"><img alt="Rust" src="https://img.shields.io/badge/rust-1.87%2B-orange.svg?logo=rust"></a>
  <a href="./BENCHMARKS.md"><img alt="Benchmarks" src="https://img.shields.io/badge/devnet-146%20TPS%20confirmed-blueviolet.svg"></a>
  <a href="#monetary-policy-at-a-glance"><img alt="Supply cap" src="https://img.shields.io/badge/supply-21T%20ZKO-critical.svg"></a>
  <a href="./docs/GRAND_PLAN.md"><img alt="Grand Plan" src="https://img.shields.io/badge/roadmap-S0%E2%86%92S17-informational.svg"></a>
</p>

<p align="center">
  <a href="#what-zekko-is-today">What it is today</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="#run-the-devnet-docker-one-command">Run Devnet</a> ·
  <a href="#the-grand-plan-s0--s17">Roadmap</a> ·
  <a href="#honesty-notes">Honesty Notes</a> ·
  <a href="#monetary-policy-at-a-glance">Monetary Policy</a> ·
  <a href="./CONTRIBUTING.md">Contributing</a>
</p>

---

## What Zekko Is Today

Zekko is an open, Rust-built Layer-1 blockchain currently in **devnet phase**. The architecture targets five long-term properties simultaneously — post-quantum signatures, STARK-proven state transitions, shielded transactions without trusted setup, Solana-grade throughput, and a Rust-native zkVM. Some are wired, some are scaffolded, some are sprint deliverables ahead.

We ship what's real and label what isn't. Read the [Honesty Notes](#honesty-notes) before quoting anything from this README.

### Live in this devnet

- ✅ UTXO ledger with persistent storage (redb) and Sparse Merkle Tree state root
- ✅ Tendermint-style BFT consensus with stake-weighted proposer selection and 2000-block unbonding + slashing
- ✅ libp2p networking (TCP + Noise + GossipSub + mDNS), gossip-based block sync
- ✅ BLS signature aggregation for validator votes (feature-gated: `--features bls`)
- ✅ JSON-RPC, faucet, browser wallet, block explorer, MetaMask Snap companion, Enkrypt fork
- ✅ Honest fee model: `proposer_reward = block_subsidy + collected_fees`, fee floor enforced
- ✅ Property-tested money conservation and emission schedule
- ✅ 146 confirmed TPS at 128 senders on a single-node Docker devnet (M3 Pro, methodology in [BENCHMARKS.md](./BENCHMARKS.md))

### On the roadmap — not yet shipped

- 🛠 Real SP1 STARK proofs per block (currently a BLAKE3 `MockProver` by default; SP1 stub behind feature flag) — **S2**
- 🛠 Plonky3 migration + recursive proof aggregation — **S3**
- 🛠 Post-quantum signatures (ML-DSA / Dilithium-3, hybrid then native) — **S4–S5**
- 🛠 Real threshold encryption (BLS-DKG) for front-running-resistant mempool — **S6** (current implementation is a labeled non-secure scaffold)
- 🛠 Shielded UTXOs with STARK-backed nullifier set, no trusted setup — **S7–S8**
- 🛠 Rust-native zkVM smart contracts — **S9**
- 🛠 Turbine-style block propagation, QUIC transport, 10K+ TPS — **S10–S12**
- 🛠 Light client + cross-chain bridges (Ethereum, Bitcoin, Solana) — **S13**

Full sprint specifications live in **[docs/GRAND_PLAN.md](./docs/GRAND_PLAN.md)** — the canonical engineering roadmap.

**Monetary policy:** **21,000,000,000,000 ZKO** hard cap, genesis reward **50,000,000 ZKO**, halving every **210,000 blocks**, no premine, fair launch. Enforced at the ledger layer, property-tested.

---

## Why Zekko

Every existing L1 picks two or three properties from the list below and ships. Zekko aims to land all five.

| Property | Bitcoin | Ethereum | Solana | Zcash | Mina / Aleo | Starknet | **Zekko (target)** |
|----------|--------|---------|--------|------|-------------|----------|----------|
| Post-quantum signatures | ❌ | ❌ | ❌ | ❌ | ❌ | Partial (STARK only) | **✅ Native ML-DSA (S5)** |
| STARK-proven transitions | ❌ | Partial (L2) | ❌ | ❌ | ✅ (SNARK) | ✅ (L2) | **✅ Plonky3 native (S3)** |
| Privacy / shielded | ❌ | ❌ | ❌ | ✅ (with ceremony) | Partial | ❌ | **✅ No trusted setup (S7)** |
| Solana-grade throughput | ❌ (7 TPS) | ❌ (30 TPS) | ✅ | ❌ | ❌ | Partial | **✅ Target 10K+ TPS (S12)** |
| Rust-native zkVM | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ (Cairo) | **✅ Rust → RISC-V (S9)** |
| No trusted setup | ✅ | ✅ | ✅ | ❌ | ❌ (Halo2 partial) | ✅ | **✅ STARK-native** |
| UTXO model | ✅ | ❌ | ❌ | ✅ | ❌ | ❌ | **✅** |

What's genuinely standout *today*: a single 13-crate Rust codebase that has every one of these properties either built or specified down to the function signature in [`docs/GRAND_PLAN.md`](./docs/GRAND_PLAN.md). Most projects pick one of these and call it a brand.

---

## Repository Layout

```
Zekko/
├── README.md / CHANGELOG.md / ARCHITECTURE.md / BENCHMARKS.md
├── CONTRIBUTING.md          ← how to contribute
├── LICENSE-MIT / LICENSE-APACHE
├── Cargo.toml               ← workspace manifest
├── rust-toolchain.toml      ← pinned Rust 1.87
├── .cargo/config.toml       ← workspace-wide rustflags
├── .github/workflows/ci.yml ← fmt · clippy · test · audit
├── docs/
│   ├── brand.md             ← brand & press kit
│   ├── whitepapers/        ← product, tech, OSS building blocks
│   ├── reports/             ← versioned validation reports
│   └── assets/
│       └── logo/            ← vendored logo variants (64/128/256/512, color + gray)
├── crates/
│   ├── zekko-types/           # primitives (Amount, Hash, Tx, Address, ...)
│   ├── zekko-crypto/          # hashing, signatures, BIP39/SLIP-10
│   ├── zekko-ledger/          # UTXO + 21T monetary policy + fee accounting
│   ├── zekko-stark/           # M2: proof abstractions + mock prover by default
│   ├── zekko-zkvm/            # M3: zkVM abstractions + mock VM (no live contracts yet)
│   ├── zekko-mempool/         # M4: plaintext (S2) → encrypted (S7) mempool
│   ├── zekko-consensus/       # M1: Tendermint-lite BFT (subsidy + fees payout)
│   ├── zekko-prover-market/   # M6: in-memory prover-market reference
│   ├── zekko-p2p/             # M7: networking (in-process / libp2p)
│   ├── zekko-rpc/             # JSON-RPC server (devnet_transfer, get_tx, ...)
│   ├── zekko-node/            # node binary + integration tests
│   ├── zekko-sdk/             # client SDK
│   └── zekko-cli/             # ops CLI
├── explorer/                  # Flask block explorer (Docker-built)
├── wallet-ui/                 # browser wallet + faucet (Docker-built)
├── wallet-snap/               # MetaMask Snap + companion site (Docker-built)
├── wallet-extension/          # standalone Chromium popup wallet
├── external/enKrypt/          # forked enKrypt (Zekko provider) — separate repo
├── docker-compose.devnet.yml  # one-command devnet stack
└── Dockerfile                 # zekko-node container
```

---

## Quickstart

**Prerequisites:** Rust **1.87+** (via [rustup](https://rustup.rs)), a C toolchain (clang recommended), Git.

```bash
# Clone
git clone https://github.com/codebytelabs/Zekko
cd Zekko

# Build everything (default features — fast)
cargo build --workspace --release

# Run the full test suite
cargo test --workspace

# Start a local 3-validator in-process devnet producing 5 blocks
cargo run -p zekko-node --release -- devnet --validators 3 --blocks 5

# Generate a deterministic wallet
cargo run -p zekko-cli -- keygen --seed 0000000000000000000000000000000000000000000000000000000000000042

# Print the monetary policy
cargo run -p zekko-cli -- policy
```

### Optional heavy back-ends

Everything heavy is feature-gated and off by default. The libp2p back-end is live today; the STARK and WASM back-ends are currently placeholder/reference wiring for future phases.

```bash
cargo build -p zekko-stark  --features winterfell-backend   # placeholder hook for future real STARK backend
cargo build -p zekko-zkvm   --features wasmtime-backend     # placeholder WASM backend (not yet wired end-to-end)
cargo build -p zekko-p2p    --features libp2p-backend       # real P2P (Noise + GossipSub + Kad)
```

---

## Run the Devnet (Docker, one command)

The full local Zekko stack — node, explorer, browser wallet, MetaMask Snap companion, Prometheus, and Grafana — is wired into a single Docker Compose file.

Current devnet scope: native transfers, fee accounting, wallets, explorer, faucet, and RPC. It does **not** yet expose user-deployed smart contracts, NFTs, or private execution.

**Prerequisites:** [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine + Compose v2). No Rust toolchain required.

```bash
# 1. Clone
git clone https://github.com/codebytelabs/Zekko && cd Zekko

# 2. (optional) override the Grafana admin password
cp .env.example .env

# 3. Bring everything up
docker compose -f docker-compose.devnet.yml up -d --build

# 4. Tail node logs (block production every 3s)
docker compose -f docker-compose.devnet.yml logs -f zekko-node

# 5. Tear it all down (and wipe ledger data)
docker compose -f docker-compose.devnet.yml down -v
```

Once the stack is healthy you have:

| Service        | URL                              | What it does                                                        |
| -------------- | -------------------------------- | ------------------------------------------------------------------- |
| Zekko node RPC | `http://localhost:26657`         | JSON-RPC: `health`, `submit_tx`, `devnet_transfer`, `get_tx`, etc.  |
| Block explorer | `http://localhost:8080`          | Live blocks, txs, addresses (zk1…), faucet links                    |
| Wallet UI      | `http://localhost:8081`          | Create wallet, faucet, send ZKO with a configurable fee             |
| Wallet Snap    | `http://localhost:9000`          | MetaMask Snap companion site (`local:http://localhost:9000`)        |
| Prometheus     | `http://localhost:9091`          | Metrics scrape                                                      |
| Grafana        | `http://localhost:3000`          | Dashboards (login `admin` / `${GRAFANA_ADMIN_PASSWORD}`)            |

**Smoke test the devnet in 30 seconds:**

```bash
# Wait for the node to start producing blocks, then:
curl -sX POST http://localhost:26657 \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"health","params":{}}'
# → {"jsonrpc":"2.0","id":1,"result":{"ok":true,...}}
```

Open the explorer at `http://localhost:8080` — you should see the block height climbing in real time.

### Connect a wallet

- **Browser wallet:** open `http://localhost:8081`, create a wallet, hit the faucet, send a tx. Fee defaults to `0.001 ZKO`.
- **MetaMask Snap:** open `http://localhost:9000`, install the local Snap, send a transfer. Verify on the explorer.
- **Enkrypt extension** *(optional, separate repo)*: clone [`codebytelabs/enKrypt`](https://github.com/codebytelabs/enKrypt) (`feat/zekko-spike`), `yarn && yarn workspace @enkryptcom/extension build:chrome`, load `dist/` as an unpacked extension, select Zekko Devnet.

---

## Architecture

```mermaid
graph TB
    W[Wallet / zkApp] --> RPC[zekko-rpc]
    RPC --> MP[zekko-mempool]
    MP --> C[zekko-consensus<br/>Tendermint-BFT]
    C --> L[zekko-ledger<br/>UTXO + SMT + redb]
    C --> STARK[zekko-stark<br/>Plonky3 / SP1]
    STARK --> C
    C --> P2P[zekko-p2p<br/>libp2p / QUIC]
    P2P --> NODES[Validator / Full / Light Nodes]
    NODES --> STARK
    L --> ZKVM[zekko-zkvm<br/>Rust→RISC-V<br/>contracts S9]
    ZKVM --> STARK
    SHIELD[zekko-shielded<br/>S7–S8] --> L
    style C fill:#E94560,color:#fff
    style STARK fill:#0F3460,color:#fff
    style SHIELD fill:#2d6a4f,color:#fff
    style ZKVM fill:#6a4c93,color:#fff
```

| Crate | Purpose | Status |
|-------|---------|--------|
| `zekko-types` | Primitives: `Amount`, `Hash`, `Tx`, `Address`, `Block` | ✅ |
| `zekko-crypto` | BLAKE3, Ed25519, BLS12-381, SLIP-10, threshold scaffold | ✅ (PQ added S4) |
| `zekko-ledger` | UTXO state, SMT, redb persistence, monetary policy | ✅ |
| `zekko-consensus` | Tendermint-style BFT, BLS aggregation, slashing | ✅ |
| `zekko-mempool` | Plaintext mempool live; encrypted mempool scaffold | Encrypted real in S6 |
| `zekko-stark` | Prover/Verifier/Aggregator traits + MockProver + SP1 stub | Real STARK in S2–S3 |
| `zekko-zkvm` | Smart-contract VM interface | Real VM in S9 |
| `zekko-shielded` | Shielded UTXO primitives | New in S7 |
| `zekko-p2p` | libp2p TCP+Noise+GossipSub; QUIC in S11; Turbine in S10 | ✅ baseline |
| `zekko-rpc` | JSON-RPC server | ✅ |
| `zekko-prover-market` | Reference prover market | Scaffold |
| `zekko-node` | Node binary + integration tests | ✅ |
| `zekko-sdk`, `zekko-cli` | Client SDK + ops CLI | ✅ |

Full architecture → [`ARCHITECTURE.md`](./ARCHITECTURE.md) · Whitepapers → [`docs/whitepapers/`](./docs/whitepapers/) · Engineering plan → [`docs/GRAND_PLAN.md`](./docs/GRAND_PLAN.md).

---

## Monetary Policy at a Glance

| Parameter            | Value                                        |
| -------------------- | -------------------------------------------- |
| Supply cap           | **21,000,000,000,000 ZKO** (21 trillion)     |
| Genesis block reward | **50,000,000 ZKO**                           |
| Halving interval     | Every 210,000 blocks (~4 years)              |
| Smallest unit        | **1 zek = 10⁻⁸ ZKO**                         |
| Distribution         | 100 % public — fair launch, no premine       |
| Bootstrap            | PoCPU for first 1,000 blocks, then pure PoS  |

**Rule is enforced at the ledger layer and guarded by property tests.** Any block that deviates from the emission schedule is rejected by every node; deviation from the cap is mathematically impossible without breaking BLAKE3 or the BFT quorum. See [`zekko-ledger`](./crates/zekko-ledger/src/lib.rs).

---

## Performance — Measured vs Targeted

| Metric              | Bitcoin | Ethereum | Solana (real) | **Zekko measured (devnet)** | **Zekko target (S12)** |
| ------------------- | ------- | -------- | ------------- | --------------------------- | ---------------------- |
| L1 TPS              | 7       | 30       | 3,000–5,000   | **146 (single-node)**       | **10,000+ (testnet)**  |
| Block finality      | ~60 min | ~12 s    | ~12 s         | **~3 s BFT**                | **< 1 s**              |
| Light-client size   | 600 GB  | ~1 TB    | ~150 GB       | n/a (S13 work)              | **< 10 MB**            |
| Proof verify (block)| —       | —        | —             | mock                        | **< 50 ms (Plonky3)**  |
| Energy / tx         | 700 kWh | 0.01 kWh | 0.0006 kWh    | **< 0.001 kWh**             | **< 0.001 kWh**        |

> **Devnet Measurement (2026-04-30, M3 Pro, single-node Docker, persistent ledger, 500ms blocks):**
> - 64 parallel `devnet_transfer`s → **127.74 confirmed TPS** (1 block, 209 RPS RPC ingress)
> - 128 parallel `devnet_transfer`s → **145.57 confirmed TPS** (2 blocks, 235 RPS RPC ingress)
> - All runs: `sink_balance_matches_expected = true`, `negative_fee_rejected = true`
> - Full methodology + raw data: [`BENCHMARKS.md`](./BENCHMARKS.md), [`docs/reports/v0.4-ui-refresh-validation.md`](./docs/reports/v0.4-ui-refresh-validation.md)

Targets above are **not extrapolations from the devnet** — they are deliverable gates in **[docs/GRAND_PLAN.md](./docs/GRAND_PLAN.md)** sprints S1 (parallel execution, ≥1K TPS), S10 (Turbine), S11 (QUIC), and S12 (Solana-grade pipelining).

---

## The Grand Plan (S0 → S17)

The full sprint-by-sprint engineering spec is in **[docs/GRAND_PLAN.md](./docs/GRAND_PLAN.md)**. Every sprint declares its scope, files to touch, dependencies, tests, and acceptance criteria — designed so any competent engineer (or coding agent) can execute without further reasoning.

| Sprint | Theme | Outcome |
|--------|-------|---------|
| **S0** | Foundation Honesty | README + CI + doc hygiene |
| **S1** | Parallel Execution | ≥1,000 TPS single-node via Rayon |
| **S2** | Real SP1 STARK | Every block carries a real STARK proof |
| **S3** | Plonky3 Migration | <1s proving, recursive aggregation |
| **S4** | PQ Hybrid Signatures | Ed25519 + ML-DSA co-signed transactions |
| **S5** | PQ Native Signatures | Default Dilithium-only wallets |
| **S6** | Real Threshold Encryption | BLS-DKG, encrypted mempool |
| **S7** | Shielded Txs v1 | Pedersen + STARK range/nullifier — no trusted setup |
| **S8** | Shielded Txs v2 | Recursive proofs + private staking |
| **S9** | zkVM Contracts | Rust → RISC-V smart contracts |
| **S10** | Turbine Propagation | Sub-400ms block propagation at 1000 nodes |
| **S11** | QUIC Transport | Multiplexed transport, 0-RTT |
| **S12** | Performance Pass 2 | 10K+ TPS testnet |
| **S13** | Light Client + Bridges | Mobile light client, ETH/BTC/SOL bridges |
| **S14** | Mobile + Hardware Wallets | iOS/Android + Ledger Dilithium app |
| **S15** | Public Testnet | 100+ external validators, 6-month soak |
| **S16** | Security Audits | Two independent professional audits + Immunefi |
| **S17** | Mainnet Genesis | Launch |

Expected timeline: 18–24 months with 2-3 engineers, 30+ months solo.

---

## Honesty Notes

We believe honesty is the most undervalued asset in crypto. Here is what the default `cargo build` actually ships today:

- **The "STARK proof" in default builds is a BLAKE3 digest.** The `MockProver` is the active prover unless you `--features sp1-real` and build the SP1 guest ELF. See [`crates/zekko-stark/src/lib.rs`](./crates/zekko-stark/src/lib.rs). Real STARK proving is sprint **S2**.
- **Post-quantum signatures are not yet implemented.** Today we use Ed25519 (user) and BLS12-381 (validators), both Shor-broken — same as Bitcoin / Ethereum / Solana. PQ migration is sprints **S4–S5**.
- **The encrypted mempool is explicitly labeled "non-secure" in source.** Real BLS-DKG threshold encryption is sprint **S6**.
- **No shielded / private transactions yet.** All current transfers are transparent UTXO. Sprints **S7–S8**.
- **No user-deployed smart contracts.** `zekko-zkvm` is interface-scaffold. Sprint **S9**.
- **Performance numbers are devnet, not mainnet.** 146 TPS is a single-node Docker measurement. Mainnet figures will come from sprint **S15** public testnet.
- **No external security audit yet.** Sprint **S16** budgets $150K–$500K for two independent professional audits before mainnet.

If any of the above changes, this section is updated in the same PR.

---

## Status

Devnet phase complete. We are at the start of the new sprint cadence defined in [`docs/GRAND_PLAN.md`](./docs/GRAND_PLAN.md).

| Foundation (pre-S0) | State |
|--------------------|-------|
| UTXO ledger + persistence | ✅ Shipped |
| Tendermint BFT consensus | ✅ Shipped |
| libp2p networking + block sync | ✅ Shipped |
| BLS aggregation (feature-gated) | ✅ Shipped |
| Browser wallet, explorer, faucet, MetaMask Snap, Enkrypt fork | ✅ Shipped |
| Fee-aware block production | ✅ Shipped |
| 163/163 tests passing | ✅ Green |
| `cargo clippy -D warnings` workspace-clean | ✅ Green |

| Active Grand-Plan Sprint | State |
|--------------------------|-------|
| **S0 — Foundation Honesty** | 🟡 In progress |
| S1 — Parallel Execution | ⚪ Next |
| S2 → S17 | ⚪ Specified in [`docs/GRAND_PLAN.md`](./docs/GRAND_PLAN.md) |

Throughput evidence: [`BENCHMARKS.md`](./BENCHMARKS.md) · Validation reports: [`docs/reports/`](./docs/reports/) · Engineering doctrine: [`docs/GRAND_PLAN.md`](./docs/GRAND_PLAN.md).

---

## Contributing

Please read [`CONTRIBUTING.md`](./CONTRIBUTING.md) before opening a PR. In short:

- Run `cargo fmt --all`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace` locally.
- Every feature needs tests (unit and/or property). Critical invariants (monetary policy, consensus, threshold crypto) need property tests.
- Keep changes minimal and well-scoped. Update the `CHANGELOG.md`.
- Security-sensitive code (crypto, consensus, ledger) requires review by at least one other maintainer.

For AI agents working in this repo, read [`CONTRIBUTING.md`](./CONTRIBUTING.md).

---

## Security

Found a vulnerability? **Do not open a public issue.** Email `security@zekko.org` (placeholder — replace with real contact once bootstrapped). Bug bounty up to **$250,000** active from public testnet onward.

---

## License

Zekko is dual-licensed under either of

- MIT License ([`LICENSE-MIT`](./LICENSE-MIT))
- Apache License 2.0 ([`LICENSE-APACHE`](./LICENSE-APACHE))

at your option. Unless explicitly stated otherwise, any contribution intentionally submitted for inclusion in the Zekko project shall be dual-licensed as above, without any additional terms or conditions.

---

<p align="center">
  <img src="docs/assets/logo/zekko-logo-gray-256.png" alt="Zekko" width="96" height="96"><br>
  <em>Built in public. Audited before launch. Honest about what's shipped.</em>
</p>
