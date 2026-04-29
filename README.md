<p align="center">
  <img src="docs/assets/logo/zekko-logo-256.png" alt="Zekko" width="180" height="180">
</p>

<h1 align="center">Zekko</h1>

<p align="center">
  <strong>The world's first ZK-native Bitcoin 2.0 protocol.</strong><br>
  Store of value · Fee-aware devnet · Wallets & explorer · ZK roadmap · Zero carbon
</p>

<p align="center">
  <a href="./.github/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/badge/ci-green-brightgreen?logo=github-actions&logoColor=white"></a>
  <a href="./LICENSE-MIT"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-yellow.svg"></a>
  <a href="./LICENSE-APACHE"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/License-Apache%202.0-blue.svg"></a>
  <a href="./rust-toolchain.toml"><img alt="Rust" src="https://img.shields.io/badge/rust-1.87%2B-orange.svg?logo=rust"></a>
  <a href="./BENCHMARKS.md"><img alt="Benchmarks" src="https://img.shields.io/badge/benchmarks-%7E17%20TPS%20confirmed-blueviolet.svg"></a>
  <a href="#monetary-policy-at-a-glance"><img alt="Supply cap" src="https://img.shields.io/badge/supply-21T%20ZKO-critical.svg"></a>
</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#run-the-devnet-docker-one-command">Run Devnet</a> ·
  <a href="#architecture--six-modules-design-target">Architecture</a> ·
  <a href="#monetary-policy-at-a-glance">Monetary policy</a> ·
  <a href="#status">Status</a> ·
  <a href="./CONTRIBUTING.md">Contributing</a> ·
  <a href="./docs/brand.md">Brand</a>
</p>

---

## Overview

Zekko is a zero-knowledge-native, proof-of-stake Layer 1 blockchain written in Rust. The current repository ships a working devnet centered on the UTXO ledger, fee-aware transfers, RPC, explorer, faucet, browser wallet, MetaMask Snap companion, and Enkrypt integration. The long-term architecture includes STARK-verified blocks, a zkVM execution layer, encrypted mempool, and a prover market, but those pieces are still scaffolded or mock/reference implementations today rather than end-user-ready features.

**Monetary policy is Bitcoin-shaped but denomination-scaled:** **21,000,000,000,000 ZKO** hard cap, genesis reward **50,000,000 ZKO**, halving every **210,000 blocks**, no premine, fair launch.

> *Bitcoin-like monetary guarantees, a ZK-first execution roadmap, lightweight verification goals, and privacy-oriented architecture — unified in one base chain design.*

Start with the [whitepapers](./docs/whitepapers/) for full context. This README focuses on the **current implementation state**.

### Current implementation scope

**What is live today**

- Native ZKO transfers on the UTXO ledger
- Fee-aware block production where proposer reward = subsidy + collected fees
- JSON-RPC, faucet, explorer, browser wallet, MetaMask Snap companion, and Enkrypt integration
- libp2p-backed devnet operation, persistence, and activity/balance UX fixes

**What is not live yet**

- User-deployed smart contracts
- NFTs or token standards exposed to end users
- Private contract execution or private transfers
- A production STARK prover/verifier path
- A production prover market or encrypted mempool

---

## Why Zekko (design target)

| Bitcoin Gap              | Zekko Fix                                          |
| ------------------------ | -------------------------------------------------- |
| Energy-intensive PoW     | ZK-verified PoS block proofs (~0.005 % of BTC)     |
| No programmability       | Planned zkVM execution layer (current devnet is transfer-focused) |
| No privacy by default    | Planned private execution + encrypted mempool      |
| 600 GB full nodes        | Single-proof verification → mobile full nodes      |
| 7 TPS / 60-min finality  | 50k–100k TPS, 1–2 s BFT finality, zero reorgs      |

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

## Architecture — Six Modules (design target)

```mermaid
graph TB
    W[Wallet / zkApp] --> M4
    M4[M4 Mempool] --> M1
    M1[M1 PoS + BFT Consensus] --> M2
    M2[M2 STARK Proof System] --> M1
    M1 --> M3[M3 zkVM]
    M3 --> M1
    M1 --> M7[M7 P2P Network]
    M6[M6 Prover Market] --> M2
    M2 --> M6
    M7 --> NODES[Validator / Full Nodes]
    NODES --> M2
    style M2 fill:#0F3460,color:#fff
    style M1 fill:#E94560,color:#fff
```

| Module | Purpose                                | Crate                                |
| ------ | -------------------------------------- | ------------------------------------ |
| M1     | Consensus (PoS + Tendermint BFT)       | `zekko-consensus`                    |
| M2     | Proof abstractions + mock prover today | `zekko-stark`                        |
| M3     | zkVM abstractions + mock execution     | `zekko-zkvm`                         |
| M4     | Mempool (plaintext today → encrypted later) | `zekko-mempool`                 |
| M6     | Reference prover market                | `zekko-prover-market`                |
| M7     | P2P networking (in-process / libp2p)   | `zekko-p2p`                          |

Supporting: `zekko-types`, `zekko-crypto`, `zekko-ledger`.
Node & client: `zekko-node`, `zekko-sdk`, `zekko-cli`.

In the current devnet, the actively user-facing path is the transfer / wallet / explorer stack. M2, M3, and M6 are important architectural building blocks, but they are not yet exposed as production smart-contract features.

Full architecture → [`ARCHITECTURE.md`](./ARCHITECTURE.md) · Whitepapers → [`docs/whitepapers/`](./docs/whitepapers/).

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

## Performance Targets

| Metric              | Bitcoin | Ethereum | Zekko target v1 | Zekko target v2 |
| ------------------- | ------- | -------- | ------------ | ------------ |
| L1 TPS              | 7       | 30       | **50,000**   | **100,000+** |
| Finality            | ~60 min | ~12 s    | **1–2 s**    | **< 1 s**    |
| Full node size      | 600 GB  | ~1 TB    | **< 1 MB**   | **< 500 KB** |
| Energy / tx         | 700 kWh | 0.01 kWh | **< 1 Wh**   | **< 0.1 Wh** |
| New node sync       | Days    | Hours    | **Seconds**  | **ms**       |
| Proof verification  | —       | —        | **< 100 ms** | **< 10 ms**  |

> **Devnet Observation (v0.1.0):** On a stock single-node Docker devnet (3 internal validators, 3 s blocks, 100 user txs per block) measured on an Apple M3 Pro, Zekko sustains its configured **~33 TPS confirmed-throughput ceiling**, measured at **16.89 TPS for 50 parallel transfers in a single block** with 100% confirmation and exact balance reconciliation. Parallel JSON-RPC submit ingress peaked at **~310 RPS**. The 50k+ TPS figure is a **v1 target** on tuned validator hardware with shorter block times and recursive proof aggregation, not the current stack. Full methodology and raw data: [`BENCHMARKS.md`](./BENCHMARKS.md).

> **Devnet Observation (v0.4 UI refresh, 2026-04-30):** On the same M3 Pro single-node Docker stack with the rebuilt persistent ledger and `--block-time-ms 500`, the devnet sustained **127.74 confirmed TPS** for 64 parallel `devnet_transfer`s (all in 1 block, RPC ingress 209 RPS) and **145.57 confirmed TPS** for 128 parallel transfers (across 2 consecutive blocks, RPC ingress 235 RPS). All three runs (8 / 64 / 128 senders) exited with `sink_balance_matches_expected = true` and `negative_fee_rejected = true`. Full methodology and raw data: [`docs/reports/v0.4-ui-refresh-validation.md`](./docs/reports/v0.4-ui-refresh-validation.md).

---

## Status

| Phase                                                        | State           |
| ------------------------------------------------------------ | --------------- |
| **S0 — Foundation (v0.1.0)**                                 | ✅ Complete      |
| **S1 — Persistence, RPC, brand**                             | ✅ Complete      |
| **S2 — Plaintext mempool, `submit_tx`, block production v1** | ✅ Complete      |
| **S3 — libp2p devnet (Noise + GossipSub + Kad + mDNS)**      | ✅ Complete      |
| **S4 — Devnet UX**: explorer, browser wallet, faucet, Snap, Enkrypt provider, **fee model (subsidy + fees)** | ✅ Complete      |
| **S5 — BLS aggregation + persistent validator set**          | 🚧 In progress — building in public |
| S6 — Encrypted mempool (real threshold DKG)                  | ⏳ Planned      |
| Phase 2 — Incentivized public testnet                        | ⏳ 2026 Q4      |
| Phase 3 — Mainnet genesis                                    | ⏳ 2027 Q2      |

Every module trait is defined, every crate has a default deterministic implementation, and the workspace is fully green under `fmt · clippy -D warnings · test`. Throughput evidence: [`BENCHMARKS.md`](./BENCHMARKS.md). Validation: [`docs/reports/`](./docs/reports/).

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
  <em>Zekko: the store of value that the next century can actually use.</em>
</p>
