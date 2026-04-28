# Zekko — Master Specification

**The World's First ZK-Native Bitcoin 2.0 Protocol**

**Single source of truth.** When this document disagrees with any other paper, this document wins. Product, tech, OSS building blocks, architecture, module contracts, monetary policy, roadmap, and acceptance criteria — all in one place.

- **Version:** 0.1.0 (build‑phase)
- **Last updated:** 2026‑04‑22
- **Supply cap:** **21,000,000,000,000 ZKO** (21 trillion)
- **Language:** Rust (edition 2021)
- **License:** MIT OR Apache‑2.0

---

## Table of Contents

1. [What Zekko Is (One Paragraph)](#1-what-zekko-is-one-paragraph)
2. [Product Thesis](#2-product-thesis)
3. [Monetary Policy (21 Trillion)](#3-monetary-policy-21-trillion)
4. [The 7 Modules](#4-the-7-modules)
5. [Full System Architecture](#5-full-system-architecture)
6. [End‑to‑End Transaction Lifecycle](#6-end-to-end-transaction-lifecycle)
7. [Recursive Proof Aggregation](#7-recursive-proof-aggregation)
8. [Open‑Source Building Blocks](#8-open-source-building-blocks)
9. [Cryptographic Primitives](#9-cryptographic-primitives)
10. [Cargo Workspace Layout](#10-cargo-workspace-layout)
11. [Module Contracts (Rust Traits)](#11-module-contracts-rust-traits)
12. [Performance Targets](#12-performance-targets)
13. [Security Model & Threat Matrix](#13-security-model--threat-matrix)
14. [Roadmap — 36 Month Milestones](#14-roadmap--36-month-milestones)
15. [Feature Catalog](#15-feature-catalog)
16. [Non‑Goals](#16-non-goals)
17. [Glossary](#17-glossary)

---

## 1. What Zekko Is (One Paragraph)

Zekko is a zero‑knowledge‑native, proof‑of‑stake Layer 1 blockchain written in Rust. Block validity is established by a **recursive STARK proof** attached to every block, not by re‑execution. Any device that can verify a STARK proof — including a smartphone — is a cryptographically complete full node. Execution happens inside a privacy‑preserving **zkVM** (Rust/WASM/RISC‑V), with a parallel **EVM rollup track** for unchanged Solidity deployment. Transactions hit an **encrypted mempool** with threshold decryption, making MEV cryptographically impossible. Proof generation is outsourced to a **permissionless, slashable prover market**. The monetary layer preserves Bitcoin’s geometric emission curve, scaled to a **21 trillion ZKO hard cap** with fair launch and no premine.

> Bitcoin’s monetary guarantees, Ethereum’s programmability, Mina’s node accessibility, Zcash’s privacy model — unified in one ZK‑native base chain, built for the next 100 years.

---

## 2. Product Thesis

Zekko resolves five structural gaps in Bitcoin simultaneously, without abandoning Bitcoin’s monetary philosophy:

| Bitcoin Gap              | Zekko Fix                                         |
| ------------------------ | ------------------------------------------------- |
| Energy‑intensive PoW     | ZK‑verified PoS block proofs (~0.005% of BTC)     |
| No programmability       | Native zkVM + day‑1 EVM rollup track              |
| No privacy by default    | ZK execution: inputs/outputs private by default   |
| Node centralization      | Constant‑cost verification → mobile full nodes    |
| Low throughput & finality| 50k–100k TPS, 1–2 s BFT finality, no reorgs       |

Additional unlocks only Zekko offers together:
- **ESG‑compliant store of value** → opens the ~$30–40T ESG‑mandated AUM that is structurally locked out of PoW assets.
- **Institutional on‑chain finance** → ZK privacy removes the public‑state dealbreaker.
- **Provably‑scarce CBDC rails** → scarcity without broadcasting treasury positions.

---

## 3. Monetary Policy (21 Trillion)

**Supply is immutable.** No governance vote can alter the cap or schedule. Any block that violates the issuance schedule produces an invalid STARK proof and is rejected by every verifier on the network.

| Parameter                      | Value                                                        |
| ------------------------------ | ------------------------------------------------------------ |
| Maximum supply                 | **21,000,000,000,000 ZKO** (21 trillion)                     |
| Genesis block reward           | **50,000,000 ZKO**                                           |
| Halving interval               | Every **210,000 blocks** (~4 years)                          |
| Halvings to asymptote          | 33 (same geometric curve as Bitcoin, scaled by 10^6)         |
| Smallest unit                  | **1 zek = 10⁻⁸ ZKO** (identical precision to Bitcoin satoshi)|
| Base‑unit total supply         | 2,100,000,000,000,000,000,000 zek (fits in u128)             |
| Genesis distribution           | 100% public — no premine, no VC, no team allocation          |
| Bootstrap mechanism            | Proof‑of‑CPU mining for first 1,000 blocks, then pure PoS    |
| Fee model                      | EIP‑1559 base‑fee burn + validator tip                       |
| Validator rewards (post‑genesis)| Transaction fees only — zero inflation                       |

### 3.1 Why 21 Trillion (not 21 Million)

Same curve as Bitcoin — finer denomination. The reasoning:

- **Programmable‑finance granularity.** 21T × 10⁸ zek = ~2.1 × 10²¹ base units. Enables sub‑nanocent M2M payments, RWA fractionalization down to 10⁻¹⁴ of a share, and fee market compression without rounding loss.
- **Population‑scale distribution.** At 21T, ten billion humans can each hold a meaningful ~2,100 ZKO. At 21M, the median holder is forced into satoshi‑denominated balances.
- **Institutional sizing.** RWA vaults and private DeFi positions denominate cleanly in whole ZKO units.
- **No inflation delta.** Scaling the denominator does not scale inflation; the cap remains fixed.

**Reward formula** (enforced by zkVM circuit + ledger check):

```rust
// base units (zek), integer math, no floats
const ZEK_PER_ZKO: u128      = 100_000_000;                    // 10^8
const GENESIS_REWARD: u128   = 50_000_000 * ZEK_PER_ZKO;       // 5 * 10^15 zek
const HALVING_INTERVAL: u64  = 210_000;
const MAX_HALVINGS: u32      = 64; // reward -> 0 long before this

pub fn block_reward(height: u64) -> u128 {
    let halvings = (height / HALVING_INTERVAL) as u32;
    if halvings >= MAX_HALVINGS { 0 } else { GENESIS_REWARD >> halvings }
}
```

### 3.2 Prover Economics

Provers stake ZKO as slashable collateral, bid on block proofs, and earn a share of the block’s fee pool. Incorrect proofs slash stake. Hardware accessibility commoditizes over time (GPU → ZK ASIC → consumer GPU), keeping the prover set decentralized.

---

## 4. The 7 Modules

Each module has a defined trait surface, can be developed independently, and can be swapped at build time.

| ID  | Module              | Responsibility                                                    | Primary OSS Foundation             |
| --- | ------------------- | ----------------------------------------------------------------- | ---------------------------------- |
| M1  | Consensus           | PoS validator set, Tendermint‑BFT finality, block proposal/commit | `tendermint-rs`, patterns from `lighthouse`, `grandpa` |
| M2  | STARK Proof System  | Recursive STARK proof generation, aggregation, verification       | `sp1`, `risc0`, `plonky3`, `winterfell`, `halo2` |
| M3  | zkVM                | Privacy‑native contract execution (Rust/WASM/RISC‑V → STARK)      | `risc0-zkvm`, `sp1-sdk`, `noir`, `wasmtime`, `wasmer` |
| M4  | Encrypted Mempool   | Threshold‑encrypted submission, commit‑then‑decrypt ordering      | `threshold-bls`, `drand`, Penumbra, Timeboost |
| M5  | EVM Rollup Track    | Unchanged Solidity deployment w/ ZK validity proofs               | `revm`, `reth`, `alloy`, Scroll, Polygon zkEVM |
| M6  | Prover Market       | Permissionless proving jobs, bidding, slashing                    | `sp1-cc`, EigenLayer AVS patterns, Jolt |
| M7  | P2P Network         | Peer discovery, block/tx propagation, validator comms             | `rust-libp2p`, `discv5`, `quinn` |

Supporting layers: **Ledger** (UTXO + state), **Crypto** (Poseidon2/BLS/Ed25519/X25519), **Types** (shared primitives), **Node** (binary), **SDK** (client), **CLI**.

---

## 5. Full System Architecture

```mermaid
graph TB
    subgraph CLIENT["Client Layer"]
        W[Wallet / zkApp] --> M4
        E[EVM dApp] --> M5
    end

    subgraph CORE["Zekko Core (L1)"]
        M4[M4: Encrypted Mempool] -->|decrypted txs| M1
        M1[M1: PoS + BFT Consensus] -->|block candidate| M2
        M2[M2: STARK Proof System] -->|block + proof| M1
        M1 -->|contract calls| M3
        M3[M3: zkVM] -->|execution proof| M1
        M1 -->|valid block| M7
    end

    subgraph ROLLUP["EVM Rollup Track"]
        M5[M5: EVM Rollup] -->|batch + validity proof| M1
    end

    subgraph PROVERS["Prover Market"]
        M6[M6: Prover Market] -->|STARK proofs| M2
        M2 -->|proving jobs + fee| M6
    end

    subgraph NET["P2P Layer"]
        M7[M7: libp2p / GossipSub / Kademlia]
        M7 --> NODES[Validator / Full Nodes]
        NODES -->|verify proof| M2
    end

    style M2 fill:#0F3460,color:#fff
    style M1 fill:#E94560,color:#fff
    style M4 fill:#16213E,color:#fff
```

---

## 6. End‑to‑End Transaction Lifecycle

```mermaid
flowchart TD
    A[User builds tx] --> B[Encrypt with committee pubkey]
    B --> C[Submit to P2P mempool]
    C --> D[Validators collect encrypted txs]
    D --> E[Order encrypted txs - contents unknown]
    E --> F[Commit block ordering hash]
    F --> G[Threshold decrypt in committed order]
    G --> H{Native or EVM?}
    H -->|Native zkVM| I[Execute in zkVM - STARK trace]
    H -->|EVM Rollup| J[Execute in revm sequencer]
    I --> K[Prover market generates block STARK proof]
    J --> K
    K --> L[Tendermint BFT vote - validators verify proof]
    L --> M[Block finalized - 1 to 2 seconds]
    M --> N[State root updated on L1]
    N --> O[Recursive aggregator folds block proof]
    O --> P[Mobile node verifies single aggregate proof]
```

### 6.1 Block Production Sequence

```mermaid
sequenceDiagram
    participant U as User
    participant MP as Encrypted Mempool
    participant V as Proposer Validator
    participant PM as Prover Market
    participant N as All Validators
    U->>MP: Submit encrypted tx
    MP->>V: Threshold decrypt + order txs
    V->>V: Execute txs, build block candidate
    V->>PM: Request STARK proof for block
    PM-->>V: Return recursive STARK proof
    V->>N: Broadcast block + proof
    N->>N: Verify STARK proof (milliseconds)
    N->>N: Tendermint BFT vote
    N-->>V: Finalized block (1-2 sec)
```

### 6.2 Encrypted Mempool

```mermaid
sequenceDiagram
    participant U as User
    participant MEM as Mempool
    participant V as Validators (t-of-n)
    participant B as Block
    U->>MEM: Submit Enc(tx, committee_pubkey)
    MEM->>V: Broadcast encrypted txs
    V->>B: Order encrypted txs (cannot see contents)
    B->>B: Commit to ordered block hash
    V->>V: Threshold decrypt (requires t validators)
    V->>B: Decrypt txs in committed order
    B->>B: Execute decrypted txs
    Note over V,B: Reordering after commit == invalid proof
```

### 6.3 Prover Market Workflow

```mermaid
sequenceDiagram
    participant V as Validator
    participant PM as Prover Market Contract
    participant P1 as Prover A
    participant P2 as Prover B
    V->>PM: Post proving job + fee escrow
    PM->>P1: Broadcast job
    PM->>P2: Broadcast job
    P1->>P1: Generate STARK proof
    P2->>P2: Generate STARK proof
    P1->>PM: Submit proof (faster)
    PM->>PM: Verify proof on-chain
    PM->>P1: Release fee to Prover A
    PM->>P2: Job closed (no reward)
    V->>V: Include proof in block
```

### 6.4 zkVM Contract Execution

```mermaid
sequenceDiagram
    participant D as Developer
    participant C as Contract (Rust/WASM)
    participant VM as zkVM
    participant P as Prover
    participant L as Ledger
    D->>C: Write contract in Rust
    C->>VM: Compile to RISC-V / WASM
    VM->>P: Generate execution trace
    P->>P: Produce STARK proof of trace
    P->>L: Submit state change + proof
    L->>L: Verify proof (not re-execute)
    L-->>D: State updated, proof stored
    Note over L: Inputs/outputs remain private
```

### 6.5 EVM Rollup Track

```mermaid
graph TB
    SDEV[Solidity Developer] -->|Deploy unchanged contract| SEQ
    USER[EVM User] -->|Submit EVM tx| SEQ
    SEQ[EVM Sequencer] -->|Batch txs| EXEC
    EXEC[revm Execution] -->|Execution trace| ZKP
    ZKP[ZK Proof Generator] -->|Validity proof| L1
    L1[Zekko L1] -->|Verify proof| STATE
    STATE[Update EVM State Root] -->|Immediate finality| USER
    style L1 fill:#E94560,color:#fff
    style ZKP fill:#0F3460,color:#fff
```

---

## 7. Recursive Proof Aggregation

The chain’s entire history compresses to one verifiable artifact. New nodes verify one proof to become full nodes.

```mermaid
graph LR
    B1[Block 1 Proof] --> A1
    B2[Block 2 Proof] --> A1
    B3[Block 3 Proof] --> A1
    B4[Block 4 Proof] --> A2
    B5[Block 5 Proof] --> A2
    B6[Block 6 Proof] --> A2
    A1[Aggregate Proof 1-3] --> R
    A2[Aggregate Proof 4-6] --> R
    R[Root Proof: Entire Chain History]
    style R fill:#E94560,color:#fff
    style A1 fill:#0F3460,color:#fff
    style A2 fill:#0F3460,color:#fff
```

**Proof SLOs:**

| Metric                          | v1 Mainnet                     | v2 Optimized              |
| ------------------------------- | ------------------------------ | ------------------------- |
| Block proof generation          | < 30 s (parallel provers)      | < 5 s                     |
| Block proof size                | 100–200 KB                     | < 50 KB (recursive)       |
| Proof verification time         | < 100 ms (any hardware)        | < 10 ms                   |
| Aggregation proof (1,000 blocks)| < 5 min (prover cluster)       | < 1 min                   |
| Mobile verification             | Full iOS / Android             | Near‑instant              |

---

## 8. Open‑Source Building Blocks

All critical dependencies are MIT or Apache‑2.0. Versions pinned in `Cargo.toml` `[workspace.dependencies]`.

### 8.1 Rust Runtime Core

| Crate              | Role                                              |
| ------------------ | ------------------------------------------------- |
| `tokio`            | Async runtime, event loop                         |
| `serde` / `serde_json` | Serialization across all types                |
| `bincode`          | Compact binary wire format                        |
| `anyhow` / `thiserror` | Error plumbing                                |
| `clap`             | CLI for node + cli binaries                       |
| `tracing` / `tracing-subscriber` | Structured logging/diagnostics      |
| `rayon`            | Parallelism for proof generation                  |
| `parking_lot`      | High‑performance locks                            |
| `dashmap`          | Concurrent hashmap for mempool indexing           |
| `once_cell`        | Lazy static init                                  |
| `futures`, `async-trait` | Async abstractions                          |

### 8.2 Crypto Primitives

| Crate              | Role                                              |
| ------------------ | ------------------------------------------------- |
| `blake3`           | Fast content hashing, Merkle leaves               |
| `sha2`, `sha3`     | SHA‑256/3, Keccak                                 |
| `ed25519-dalek`    | Ed25519 user‑key signatures                       |
| `blst`             | BLS12‑381 validator signatures + aggregation       |
| `x25519-dalek`     | Node‑to‑node key exchange                         |
| `zeroize`          | Secure key erasure                                |
| `rand` / `rand_chacha` | CSPRNG                                        |

### 8.3 ZK Stack (feature‑gated)

| Crate              | Role                                              |
| ------------------ | ------------------------------------------------- |
| `sp1-sdk`          | Succinct Labs zkVM: Rust → RISC‑V → STARK         |
| `risc0-zkvm`       | RISC Zero zkVM, segment‑level parallelism         |
| `plonky3` (git)    | STARK field arithmetic, FRI                       |
| `winterfell`       | Pure‑Rust STARK prover/verifier                   |
| `noir` / `nargo`   | ZK DSL for custom constraint systems              |
| `halo2`            | Recursive PLONK reference                         |

### 8.4 Networking

| Crate              | Role                                              |
| ------------------ | ------------------------------------------------- |
| `libp2p`           | Core P2P: Kademlia, GossipSub, Noise, Yamux, QUIC |
| `quinn`            | Low‑latency QUIC transport for validator comms    |
| `discv5`           | Ethereum‑compatible peer discovery (optional)     |

### 8.5 Execution

| Crate              | Role                                              |
| ------------------ | ------------------------------------------------- |
| `revm`             | Pure Rust EVM for M5 rollup                       |
| `alloy`            | Modern Rust Ethereum primitives                   |
| `wasmtime`         | Production WASM runtime for zkVM front‑end        |

### 8.6 State / RPC / Observability

| Crate              | Role                                              |
| ------------------ | ------------------------------------------------- |
| `redb`             | Embedded ACID KV store for state DB               |
| `jsonrpsee`        | JSON‑RPC server (node RPC endpoints)              |
| `axum` / `tower`   | Optional REST/GraphQL gateway                     |
| `reqwest`          | HTTP client for off‑chain integrations            |
| `criterion`        | Benchmarks                                        |
| `proptest`         | Property‑based tests                              |

---

## 9. Cryptographic Primitives

| Primitive            | Algorithm            | Purpose                                 | Quantum Resistant |
| -------------------- | -------------------- | --------------------------------------- | ----------------- |
| Hash (ZK‑friendly)   | Poseidon2            | Merkle trees, ZK circuits               | ✅ (hash‑based)    |
| Hash (general)       | BLAKE3 + SHA‑256     | Content addressing, sig digests         | ✅                 |
| User signatures      | Ed25519              | Tx signing                              | ❌ (upgrade path)  |
| Validator signatures | BLS12‑381            | Aggregatable votes                      | ❌ (upgrade path)  |
| Threshold encryption | ElGamal + BLS DKG    | Encrypted mempool                       | ❌ (upgrade path)  |
| Key exchange         | X25519 (Noise)       | Node‑to‑node encrypted transport        | ❌ (upgrade path)  |
| ZK proof system      | FRI + STARK          | Block validity, contract execution      | ✅                 |
| VRF                  | ECVRF / DRAND        | Validator selection, randomness beacon  | Partial           |

**Post‑quantum migration path:** STARK proofs already quantum‑resistant. Validator BLS sigs migrate to CRYSTALS‑Dilithium as NIST PQC standards finalize.

---

## 10. Cargo Workspace Layout

```
Zekko/
├── Cargo.toml                      # workspace manifest + shared deps
├── rust-toolchain.toml             # pinned toolchain
├── .cargo/config.toml              # target & lint config
├── README.md
├── CHANGELOG.md
├── CONTRIBUTING.md
├── ARCHITECTURE.md
├── LLM.md                          # agent guide (per user RULES.md)
├── SPRINT_PLAN.md                  # PM tracker
├── Zekko_MASTER.md                 # this file
├── LICENSE-MIT
├── LICENSE-APACHE
├── crates/
│   ├── zekko-types/                # shared primitives
│   ├── zekko-crypto/               # hashing, signatures, threshold crypto
│   ├── zekko-ledger/               # UTXO state, monetary policy (21T enforcement)
│   ├── zekko-stark/                # M2: STARK prover/verifier abstraction
│   ├── zekko-zkvm/                 # M3: zkVM abstraction (wasmtime + optional sp1/risc0)
│   ├── zekko-mempool/              # M4: encrypted mempool + threshold decrypt
│   ├── zekko-consensus/            # M1: Tendermint-lite BFT
│   ├── zekko-prover-market/        # M6: proving job marketplace
│   ├── zekko-p2p/                  # M7: libp2p networking
│   ├── zekko-node/                 # node binary (wires all modules)
│   ├── zekko-sdk/                  # client SDK
│   └── zekko-cli/                  # keygen/send/query CLI
└── tests/
    └── e2e_transaction_lifecycle.rs
```

---

## 11. Module Contracts (Rust Traits)

The following are the canonical module interfaces. Implementations may be swapped (mock → production) without touching callers.

### 11.1 `zekko-stark` — Proof System (M2)

```rust
pub trait Prover: Send + Sync {
    fn prove(&self, statement: &Statement, witness: &Witness) -> Result<Proof, ProverError>;
}

pub trait Verifier: Send + Sync {
    fn verify(&self, statement: &Statement, proof: &Proof) -> Result<bool, VerifyError>;
}

pub trait Aggregator: Send + Sync {
    fn aggregate(&self, proofs: &[Proof]) -> Result<Proof, ProverError>;
}
```

### 11.2 `zekko-zkvm` — Execution (M3)

```rust
pub trait Vm: Send + Sync {
    fn execute(&self, program: &Program, input: &Input) -> Result<Receipt, VmError>;
}
```

### 11.3 `zekko-mempool` — Encrypted Mempool (M4)

```rust
pub trait EncryptedMempool: Send + Sync {
    fn submit(&self, ciphertext: Ciphertext) -> Result<TxId, MempoolError>;
    fn propose_order(&self, max: usize) -> Vec<TxId>;
    fn commit_order(&self, order: &OrderCommitment) -> Result<(), MempoolError>;
    fn threshold_decrypt(&self, committed: &OrderCommitment) -> Result<Vec<Tx>, MempoolError>;
}
```

### 11.4 `zekko-consensus` — BFT (M1)

```rust
pub trait Consensus: Send + Sync {
    fn propose(&mut self, height: u64) -> Result<BlockProposal, ConsensusError>;
    fn prevote(&mut self, proposal: &BlockProposal) -> Vote;
    fn precommit(&mut self, proposal: &BlockProposal) -> Vote;
    fn commit(&mut self, proposal: BlockProposal) -> Result<Block, ConsensusError>;
}
```

### 11.5 `zekko-p2p` — Networking (M7)

```rust
pub trait Network: Send + Sync {
    fn gossip(&self, topic: &Topic, msg: Bytes) -> Result<(), NetError>;
    fn request(&self, peer: PeerId, msg: Request) -> Result<Response, NetError>;
    fn subscribe(&self, topic: Topic) -> Receiver<GossipMessage>;
}
```

### 11.6 `zekko-evm` — EVM Rollup (M5) **[PLANNED — POST-MAINNET]**

> ⚠️ **Not in workspace yet.** The EVM rollup track is intentionally deferred until after mainnet stabilises (Phase 2 of the roadmap). The crate `zekko-evm/` is **not** present in `Cargo.toml` and the trait below is a forward-looking contract, not shipping code. RPC's Ethereum-shim methods (`eth_getBalance`, `eth_chainId`, etc.) live in `zekko-rpc` for wallet compatibility only — they do **not** execute EVM bytecode.

```rust
// PLANNED — sketches the future contract; no implementation exists today.
pub trait RollupExecutor: Send + Sync {
    fn execute_batch(&self, batch: Batch) -> Result<BatchReceipt, RollupError>;
    fn settle(&self, batch_receipt: BatchReceipt, proof: Proof) -> Result<StateRoot, RollupError>;
}
```

### 11.7 `zekko-prover-market` — Prover Market (M6)

```rust
pub trait Market: Send + Sync {
    fn register(&mut self, prover: ProverId, stake: u128) -> Result<(), MarketError>;
    fn post_job(&mut self, job: Job, escrow: u128) -> JobId;
    fn submit_proof(&mut self, id: JobId, prover: ProverId, proof: Proof) -> Result<(), MarketError>;
    fn settle(&mut self, id: JobId) -> Result<Settlement, MarketError>;
    fn slash(&mut self, prover: ProverId, amount: u128) -> Result<(), MarketError>;
}
```

### 11.8 `zekko-ledger` — UTXO & Monetary (supporting layer)

```rust
pub trait Ledger: Send + Sync {
    fn apply_block(&mut self, block: &Block) -> Result<StateRoot, LedgerError>;
    fn state_root(&self) -> StateRoot;
    fn total_issued(&self) -> u128;
    fn block_reward(&self, height: u64) -> u128;
    fn enforces_supply_cap(&self) -> bool; // must return true — 21T hard cap
}
```

---

## 12. Performance Targets

| Metric              | Bitcoin      | Ethereum       | Zekko v1            | Zekko v2            |
| ------------------- | ------------ | -------------- | ------------------- | ------------------- |
| L1 TPS              | 7            | 30             | **50,000**          | **100,000+**        |
| Finality            | ~60 min      | ~12 s          | **1–2 s**           | **< 1 s**           |
| Energy / tx         | 700 kWh      | 0.01 kWh       | **< 0.001 kWh**     | **< 0.0001 kWh**    |
| Full node size      | 600 GB       | ~1 TB          | **< 1 MB proof only** | **< 500 KB**      |
| New node sync time  | Days         | Hours          | **Seconds**         | **Milliseconds**    |
| EVM rollup TPS      | —            | ~3,000         | **10,000+**         | **50,000+**         |
| Block proof time    | —            | —              | **< 30 s**          | **< 5 s**           |
| Proof verification  | —            | —              | **< 100 ms**        | **< 10 ms**         |

---

## 13. Security Model & Threat Matrix

| Threat                   | Classical PoS Defense            | Zekko Additional Layer                                    |
| ------------------------ | -------------------------------- | --------------------------------------------------------- |
| 51% validator collusion  | Economic slashing                | Cryptographic: cannot produce valid proofs for bad blocks |
| Long‑range attacks       | Weak subjectivity checkpoints    | ZK aggregate proofs at checkpoints                        |
| MEV / front‑running      | None (structural hole)           | Encrypted mempool: cryptographically impossible           |
| Prover centralization    | —                                | Permissionless prover market + multi‑prover redundancy    |
| Smart contract exploits  | Audits + bug bounties            | zkVM formal verification, resource‑linear types           |
| Eclipse attacks          | Peer diversity, Kademlia         | libp2p peer scoring, peer diversity quotas                |
| Quantum adversary        | BLS/ECDSA vulnerable             | STARK quantum‑resistant; BLS → Dilithium migration path   |
| Supply inflation bug     | N/A                              | Monetary policy enforced by STARK circuit at every block  |

**Audits:** 3 independent firms (targets: Trail of Bits, Zellic, +1), formal verification of ZK circuits and monetary policy, bug bounty up to $250K from testnet.

---

## 14. Roadmap — 36 Month Milestones

### Phase 1 — Core Infrastructure (Months 1–12)
- M1.1 P2P: `rust-libp2p` node with GossipSub — 1,000 nodes, < 500 ms propagation
- M1.2 Consensus: Tendermint BFT with ZKO staking — 32‑validator devnet, 1–2 s finality
- M1.3 Ledger: UTXO + monetary policy — enforces 21T cap + halving schedule
- M1.4 STARK Prover v1: SP1 or RISC Zero — < 60 s per block proof on A100
- M1.5 Devnet: 50‑node internal network — zero invalid blocks over 72 h

### Phase 2 — Contract & Privacy Layer (Months 13–24)
- M2.1 zkVM Alpha: RISC‑V with STARK trace — Fibonacci, hash, basic token contract proven
- M2.2 Encrypted Mempool: threshold decryption — zero extractable value in MEV tests
- M2.3 EVM Rollup Alpha: revm + zkEVM pipeline — Uniswap V2 deploys + runs
- M2.4 Prover Market v1: permissionless registration — > 10 independent provers
- M2.5 Public Testnet: incentivized validators — > 1,000 validators, 30‑day > 99% uptime

### Phase 3 — Mainnet (Months 25–36)
- M3.1 Security Audits × 3 — all critical findings resolved
- M3.2 Fair Launch Genesis — no premine, PoCPU bootstrap
- M3.3 zkVM Production — private token + private DEX live
- M3.4 EVM Production — Uniswap V3 + Aave V3 live, > $10M TVL in 90 days
- M3.5 Mobile Node — iOS + Android, proof verification in < 3 s on mobile

### Phase 4 — Scale & Ecosystem (Months 37–60)
- zkEVM track natively proven at L1
- Institutional gateway: compliance tools, private RWA registry
- Recursive proof depth optimization: 100K+ TPS
- On‑chain governance with time‑locked execution
- Ethereum ZK bridge, Bitcoin peg

---

## 15. Feature Catalog

### Monetary
- 21 trillion ZKO fixed cap enforced by STARK circuit
- 10⁸‑precision base unit (zek) for micro‑denominated payments
- Fair‑launch genesis, no premine, no VC allocation
- Halving every 210,000 blocks, 33 halvings to asymptote

### Execution
- zkVM: Rust / AssemblyScript / WASM / RISC‑V contracts with STARK proofs
- Private tokens, private DEX, private lending, selective disclosure
- EVM rollup: unchanged Solidity, instant ZK finality (no 7‑day challenge)

### Consensus & Security
- PoS validator set with BLS‑aggregated signatures
- Tendermint BFT finality (1–2 s, zero reorg)
- Mandatory recursive STARK block proofs
- Encrypted mempool with threshold decryption
- Permissionless slashable prover market

### Networking
- rust‑libp2p with GossipSub 1.1, Kademlia DHT, Noise, Yamux, QUIC, mDNS
- NAT traversal via AutoNAT + Circuit Relay

### Developer Experience
- `zekko-sdk`: typed Rust client, keygen, tx building, RPC client
- `zekko-cli`: human ops — keygen, send, query, devnet
- JSON‑RPC (jsonrpsee) + optional REST (axum)
- zkVM SDK for Rust‑native contracts
- EVM SDK (alloy) for Solidity contracts

### Mobile & Light Clients
- Single‑proof full verification on iOS/Android
- Chain history compresses to one recursive proof

### Governance
- Monetary policy immutable (no governance path)
- Protocol upgrades require time‑locked on‑chain proposals (Phase 4)

---

## 16. Non‑Goals

- **Not a Layer 2.** Zekko is an L1 with ZK verification at base layer.
- **Not optimistic.** No fraud proofs; no 7‑day challenge window.
- **Not a privacy‑only chain.** Privacy is opt‑out per contract, not forced.
- **Not a governance token.** ZKO is money; protocol rules are immutable.
- **Not an inflationary chain.** Post‑genesis emission is zero beyond the halving schedule.

---

## 17. Glossary

- **BFT** — Byzantine Fault Tolerant consensus; tolerates < 1/3 malicious validators.
- **Fair launch** — Genesis supply = 0. All coins enter circulation through block rewards open to anyone.
- **MEV** — Maximal Extractable Value; value extracted by reordering/inserting transactions.
- **Mobile node** — Full node running on a smartphone; capable of full proof verification.
- **Prover** — Node that generates STARK proofs for blocks; distinct from validator.
- **Recursive STARK** — A STARK that proves the validity of another STARK, enabling history compression.
- **Threshold encryption** — Encryption where decryption requires cooperation of t‑of‑n parties.
- **UTXO** — Unspent Transaction Output; Bitcoin‑style ledger model.
- **Validator** — Node participating in BFT consensus by proposing/voting on blocks.
- **zek** — Zekko base unit, 10⁻⁸ ZKO.
- **ZKO** — Zekko’s native currency.
- **zkVM** — Zero‑knowledge virtual machine; execution environment that outputs STARK proofs.

---

*End of Zekko Master Specification.*
