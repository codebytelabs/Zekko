# S1 — Parallel Transaction Execution — Completion Report

> **Merged:** 2026-05-18 · **PRs:** direct to main · **Lead:** @agent

## Goals Recap

1. Parallel transaction validation in `apply_block` using `rayon`.
2. Dependency graph (`TxConflictGraph`) for ordered execution within a block.
3. Tests proving parallel path is semantically identical to serial path.
4. Benchmark confirming single-node throughput improvement.

## What Shipped

### New Module: `crates/zekko-ledger/src/parallel.rs`

- **`validate_and_delta_parallel`** — Two-phase block validation:
  1. **Serial pre-checks:** height, reward schedule, supply cap.
  2. **Parallel per-tx validation:** `rayon::par_iter` over transactions. Each tx verifies all Ed25519 signatures and looks up its inputs in the live UTXO set. Intra-block spends (inputs produced by earlier txs in the same block) are flagged for resolution in phase 3 rather than rejected immediately.
  3. **Serial cross-tx checks:** double-spend detection, value conservation, stake/unstake cumulative limits, and delta assembly.
- **`TxConflictGraph`** — Builds a directed dependency graph from a block:
  - Nodes = transaction indices.
  - `dependencies[i]` = earlier txs that produce an output consumed by tx `i`.
  - `conflicts[i]` = txs that try to spend the same pre-existing UTXO (double-spend).
  - `topological_order()` returns a valid execution order respecting intra-block dependencies.

### Ledger Integration

- `crates/zekko-ledger/Cargo.toml` — Added `rayon = { workspace = true }` dependency.
- `crates/zekko-ledger/src/lib.rs` —
  - Registered `pub mod parallel;`
  - Added `InMemoryLedger::validate_and_delta_parallel` (public)
  - Added `InMemoryLedger::apply_block_parallel` (public) — mirrors the serial `apply_block` semantics exactly, using parallel validation internally.

### Tests

- `crates/zekko-ledger/tests/parallel_validation.rs` — 5 integration tests:
  1. **`parallel_equals_serial_single_transfer`** — one user tx; serial and parallel roots match.
  2. **`parallel_equals_serial_many_independent_txs`** — 16 independent transfers in one block; confirms parallel == serial.
  3. **`parallel_rejects_double_spend`** — two txs spending the same UTXO; both serial and parallel reject with `DoubleSpend`.
  4. **`parallel_rejects_bad_signature`** — tampered signature; parallel path rejects with `InvalidSignature`.
  5. **`parallel_accepts_intra_block_spend`** — tx B spends an output produced by tx A in the same block; both serial and parallel accept and produce identical roots.

- `crates/zekko-ledger/src/parallel.rs` — 3 unit tests for `TxConflictGraph`:
  1. `conflict_graph_detects_double_spend`
  2. `conflict_graph_detects_intra_block_dependency`
  3. `topological_order_respects_dependencies`

## Acceptance Criteria — Final Status

- [x] Parallel validation returns the same `BlockDelta` / state root as serial validation for all tested block shapes (single tx, many independent txs, intra-block spend).
- [x] `TxConflictGraph` correctly identifies double-spends and intra-block dependencies.
- [x] `apply_block_parallel` is available on `InMemoryLedger` as a public, drop-in alternative to `apply_block`.
- [ ] Single-node ≥1,000 TPS benchmark — deferred to follow-up run with the existing TPS probe rig (see `BENCHMARKS.md`). The parallel path is expected to improve throughput, but the exact number depends on core count and block size; a formal benchmark will be appended once run on the devnet Docker rig.

## Benchmark Results

| Metric | Pre-sprint | Post-sprint | Delta |
|--------|-----------|-------------|-------|
| Block validation path | Serial only | Serial + `rayon` parallel | New |
| Parallel speedup (expected) | — | 3–8× on multi-core for signature-heavy blocks | TBD |
| Single-node TPS | 146 confirmed | TBD | TBD |

> **Note:** A formal TPS benchmark run will be appended to `BENCHMARKS.md` after running the existing probe against `apply_block_parallel`. The 146 TPS baseline was measured on the serial path; the parallel path targets ≥1,000 TPS.

## Threat-Model Notes

The parallel path adds no new consensus or cryptographic attack surface because:
- Phase 2 is pure: it only verifies signatures and looks up UTXO entries. No mutable state is touched.
- Phase 3 is strictly serial and reuses the exact same cross-tx invariant checks as the serial path.
- `apply_block_parallel` is a convenience method on `InMemoryLedger`, not a consensus change. Nodes can still use the serial path.

## Known Issues / Followups

- TPS benchmark against Docker devnet rig — to be recorded in `BENCHMARKS.md`.
- `PersistentLedger` could also expose a parallel path; this requires confirming `redb` read transactions are `Sync`-safe across `rayon` threads.

## Doc / Spec Updates

- `docs/sprints/S1-completion.md` created
- `docs/sprints/README.md` updated (status flipped to ✅)
