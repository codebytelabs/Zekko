<p align="center">
  <img src="docs/assets/logo/zekko-logo-128.png" alt="Zekko" width="96" height="96">
</p>

# Zekko — Architecture

This document is an engineering‑oriented expansion of [`Zekko_MASTER.md`](./Zekko_MASTER.md). It explains the runtime topology, crate boundaries, data flows, threading model, state layout, and upgrade strategy. Read the master first; read this before hacking on any crate.

---

## Runtime Topology

A Zekko node is a single `tokio` multi‑threaded runtime hosting seven long‑running subsystems wired through typed message channels. There is no global mutable state — modules communicate exclusively via their trait surfaces and `tokio::sync::mpsc` / `broadcast` channels.

```mermaid
flowchart LR
    subgraph NODE["zekko-node process"]
        P2P[M7: zekko-p2p] -- encrypted txs --> MP[M4: zekko-mempool]
        P2P -- block + proof --> CONS[M1: zekko-consensus]
        MP -- ordered txs --> CONS
        CONS -- block candidate --> VM[M3: zekko-zkvm]
        CONS -- batch --> EVM[M5: zekko-evm]
        VM -- state delta --> LEDGER[(zekko-ledger)]
        EVM -- state delta --> LEDGER
        CONS -- block --> PROV[M6: zekko-prover-market]
        PROV -- job --> STARK[M2: zekko-stark]
        STARK -- proof --> CONS
        CONS -- finalized block --> P2P
        LEDGER -- state root --> CONS
    end
    RPC[jsonrpsee] --> MP
    CLI[zekko-cli] --> RPC
```

Key properties:
- **No blocking I/O on hot paths.** All disk/network is async.
- **Bounded channels.** Back‑pressure rather than OOM under load.
- **Single writer per state shard.** The ledger is the sole writer for state; consensus is the sole writer for chain metadata.

---

## Crate Boundaries

| Crate                   | Depends On                                              | Public API Surface (summary)                        |
| ----------------------- | ------------------------------------------------------- | --------------------------------------------------- |
| `zekko-types`           | (serde, bincode)                                        | `Hash`, `Address`, `Amount`, `Block`, `Tx`, `UTXO`, `Proof`, `Receipt` |
| `zekko-crypto`          | types                                                   | `hash()`, `sign()`, `verify()`, `bls::aggregate()`, `threshold::*` |
| `zekko-ledger`          | types, crypto                                           | `Ledger` trait, `InMemoryLedger`, `block_reward()`, `total_issued()` |
| `zekko-stark`           | types                                                   | `Prover`, `Verifier`, `Aggregator`; `MockProver` (always); `Sp1Prover`, `Risc0Prover` (features) |
| `zekko-zkvm`            | types, stark                                            | `Vm` trait; `WasmtimeVm`; `Receipt`                 |
| `zekko-mempool`         | types, crypto                                           | `EncryptedMempool` trait; `InMemoryMempool`         |
| `zekko-consensus`       | types, crypto, ledger, mempool, stark                   | `Consensus` trait; `BftConsensus`                   |
| `zekko-evm`             | types, stark                                            | `RollupExecutor` trait; `RevmExecutor`              |
| `zekko-prover-market`   | types, stark                                            | `Market` trait; `InMemoryMarket`                    |
| `zekko-p2p`             | types                                                   | `Network` trait; `LibP2pNetwork`                    |
| `zekko-node`            | everything                                              | binary only                                         |
| `zekko-sdk`             | types, crypto                                           | `Client`, `Wallet`, `TxBuilder`                     |
| `zekko-cli`             | sdk                                                     | binary only                                         |

Dependency DAG — no cycles; every upstream crate is oblivious to downstream crates.

---

## State Layout

The ledger is an append‑only event log with a derived UTXO index, backed initially by `redb` (ACID embedded KV). The state root is a Merkle commitment over the UTXO set plus monetary counters.

```
state-root = H(
  utxo_set_root         -- Merkle root of all unspent outputs
 || total_issued         -- cumulative ZKO (zek) minted to this block
 || next_block_height    -- ensures no height skipping
 || validator_set_root   -- BLS‑aggregated validator registry
)
```

Every block transition produces a new `state-root` and a STARK proof that the transition is correct. The state root is what mobile nodes verify.

**Monetary invariant (checked every block):**
```
total_issued_new = total_issued_old + block_reward(height)
assert(total_issued_new <= 21_000_000_000_000 * 10^8)   // 21T ZKO in zek
```

---

## Threading Model

Each subsystem runs as a `tokio` task (sometimes a small pool):

| Subsystem            | Tasks                                                               |
| -------------------- | ------------------------------------------------------------------- |
| `zekko-p2p`          | 1 swarm driver + N peer handlers (libp2p‑internal)                 |
| `zekko-mempool`      | 1 collector + 1 threshold‑decrypt worker                           |
| `zekko-consensus`    | 1 BFT state machine + 1 timeout driver                              |
| `zekko-zkvm`         | tokio‑managed pool (rayon parallelism inside trace generation)      |
| `zekko-stark`        | tokio pool; proving jobs CPU‑bound, use `spawn_blocking`            |
| `zekko-ledger`       | 1 writer + many async readers                                       |
| RPC (`jsonrpsee`)    | 1 listener + request‑scoped tasks                                   |

Inter‑task communication: typed `tokio::sync::mpsc::Sender<Event>` — never shared mutable state.

---

## Configuration

- **CLI flags** via `clap` on the node binary (highest precedence).
- **TOML config file** (`zekko.toml`) loaded from `$ZEKKO_HOME` (default `~/.zekko/`).
- **Environment variables** with `ZEKKO_` prefix override TOML.
- Keys live under `$ZEKKO_HOME/keys/` with 0600 perms; never in config.

---

## Feature Flags

| Crate                   | Feature           | Effect                                                        |
| ----------------------- | ----------------- | ------------------------------------------------------------- |
| `zekko-stark`           | `sp1`             | Wires `Sp1Prover` (Succinct Labs zkVM).                       |
| `zekko-stark`           | `risc0`           | Wires `Risc0Prover` (RISC Zero zkVM).                         |
| `zekko-stark`           | `winterfell`      | Wires `WinterfellProver` (pure‑Rust STARK prover).            |
| `zekko-zkvm`            | `wasmtime`        | WASM guest via `wasmtime` (default on).                       |
| `zekko-zkvm`            | `wasmer`          | Alternative WASM runtime (off by default).                    |
| `zekko-p2p`             | `quic`            | Enables QUIC transport alongside TCP.                         |
| `zekko-evm`             | `alloy`           | Enables `alloy` types for external interop.                   |
| all                     | `bench`           | Enables `criterion` benchmarks.                               |

Default build compiles with a **mock STARK prover** — fast, deterministic, test‑friendly. Production builds enable a real prover via feature flags.

---

## Error Handling

- Library crates expose `thiserror`‑derived error enums per crate.
- Binaries (`zekko-node`, `zekko-cli`) use `anyhow::Result` at the outermost boundary only.
- No `unwrap()` / `expect()` in production code paths. In tests they are fine.

---

## Telemetry & Observability

- All subsystems instrument with `tracing::instrument` on public entry points.
- Prometheus metrics exposed on `0.0.0.0:9100/metrics` (off by default in devnet).
- Structured JSON logs by default in production; pretty logs in devnet (`--dev` flag).

---

## Upgrade Strategy

- **Monetary policy is immutable.** No upgrade path changes cap, reward, or halving schedule.
- **Consensus / networking upgrades** proceed through on‑chain time‑locked proposals (Phase 4).
- Soft forks use feature‑flagged consensus rules with activation height.
- Hard forks require > 2/3 validator signalling and a 4‑week lead time.

---

## Testing Strategy

| Level          | Tool                               | Coverage Target                                     |
| -------------- | ---------------------------------- | --------------------------------------------------- |
| Unit           | built‑in `#[test]`                 | All functions; roundtrip, boundary, error paths    |
| Property       | `proptest`                         | Monetary policy, serialization, consensus invariants|
| Fuzz           | `cargo fuzz` (future)              | Tx parsing, proof verification, network framing     |
| Integration    | `tests/e2e_transaction_lifecycle.rs` | Full submit → finalize path                        |
| Benchmarks     | `criterion`                        | Proof verify, block validate, ledger apply         |
| Chaos / soak   | devnet chaos suite (future)        | Byzantine validators, network partitions            |

---

## Storage Footprint (Design Intent)

- Validator node: chain head + proof chain + state — **< 50 GB** steady state.
- Full node (mobile): **< 1 MB** — single recursive proof + headers.
- Archive node: **multi‑TB** — full historical blocks, traces, witness data (optional).

---

## Out of Scope (this doc)

Product narrative, market analysis, competitive positioning → [`01 Zekko_ProductPaper.md`](./01%20Zekko_ProductPaper.md) and [`Zekko_MASTER.md`](./Zekko_MASTER.md).

Deep cryptographic specifications (proof circuits, DKG protocol) are tracked in the forthcoming `docs/specs/` directory, populated module‑by‑module during Phases 1–3.
