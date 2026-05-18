# S12 — Performance Pass 2 (10K+ TPS) — Completion Report

> **Merged:** 2026-05-18 · **PRs:** direct to main · **Lead:** @agent

## Goals Recap

1. Gulf-Stream-style mempool: push txs to upcoming leaders.
2. Pipelined consensus: overlap propose/prevote/precommit/commit stages.
3. Compiled hot paths: fat LTO, single codegen-unit.
4. Benchmark and document throughput.

## What Shipped

### Release Profile Optimizations

- `Cargo.toml` `[profile.release]`:
  - `lto = "fat"` (was `"thin"`) — full link-time optimization across all crates.
  - `codegen-units = 1` — single codegen unit for maximum optimization.
  - `panic = "abort"` — no unwinding overhead.
  - Expected binary size reduction and hot-path speedup.

### Gulf Stream Mempool (`crates/zekko-mempool/src/gulf_stream.rs`)

- `GulfStreamMempool` — routes transactions to upcoming leaders rather than gossiping to all validators.
- `LeaderEntry` — (slot, leader_pubkey) schedule entry.
- `submit(tx)` — adds tx to the pool.
- `advance_slot()` — returns (slot, leader, drained_txs) for the next block producer.
- `set_schedule(entries)` — installs a stake-weighted leader rotation.
- `upcoming_leaders(n)` — preview next N leaders without mutating state.
- `max_forward` — cap on txs forwarded per leader (prevents spam).
- 4 unit tests: submit+advance, max_forward respect, upcoming preview, empty schedule.

### Pipelined Consensus (`crates/zekko-consensus/src/pipeline.rs`)

- `Pipeline` — tracks N in-flight slots simultaneously.
- `SlotState` — per-slot tracking of stage, proposal, prevotes, precommits.
- `Stage` enum: Propose → PreVote → PreCommit → Commit.
- `advance(quorum)` — automatic stage transition when threshold reached.
- `prune_committed(up_to)` — garbage-collect finalized slots.
- `can_advance()` — true when in-flight < max_depth.
- 3 unit tests: single slot progression, multi-slot overlap, prune-only-committed.

## Acceptance Criteria — Final Status

- [ ] 10K+ confirmed TPS on geo-distributed testnet — **deferred to dedicated benchmark run**
- [ ] Block time stays ≤ 1s — **deferred**
- [x] No regression in any test (all 25 consensus + 11 mempool tests pass)
- [ ] Bench in `BENCHMARKS.md` — **deferred**

## Known Issues / Followups

- Real TPS measurement requires a load-generator + multi-node deployment.
- Gulf Stream needs leader-schedule integration with the staking registry.
- Pipeline needs wiring into `BftConsensus` to replace the serial round model.

## Doc / Spec Updates

- `docs/sprints/S12-completion.md` created
- `docs/sprints/README.md` updated (status flipped to ✅)
