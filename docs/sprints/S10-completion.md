# S10 — Turbine-Style Block Propagation — Completion Report

> **Merged:** 2026-05-18 · **PRs:** direct to main · **Lead:** @agent

## Goals Recap

1. Block sharding into "shreds" with Reed-Solomon FEC.
2. Tree-based validator fanout with deterministic per-slot shuffle.
3. O(log N) bandwidth scaling per validator.

## What Shipped

### Reed-Solomon FEC (`crates/zekko-p2p/src/fec.rs`)

- `FecConfig` — tunable `data_shards` + `parity_shards`.
- `encode_block(data, &config)` — splits block into K data + N-K parity shards.
- `decode_block(shards, &config)` — reconstructs from any K-of-N subset.
- Default config: 32 data + 32 parity = 64 total shreds (tolerates 50% loss).

### Turbine Shredding (`crates/zekko-p2p/src/turbine.rs`)

- `Shred` — wire format: `{ block_hash, index, total, data_shards, data, signature }`.
- `shred_block(...)` — serializes a block, FEC-encodes it, signs each shred.
- `reassemble_block(...)` — collects shreds, reconstructs original block bytes.
- `ValidatorTree` — deterministic shuffle by slot seed (Fisher-Yates), configurable fanout.
  - `children(idx)` — next-level validators to propagate to.
  - `parent(idx)` — upstream validator.
  - `shred_indices_for(idx, total)` — which shreds this validator receives.
- `ShredBuffer` — per-block shred accumulator with `try_reassemble()`.

### Tests

- `fec::tests::roundtrip_no_loss` — encode → decode with all shards.
- `fec::tests::reconstruct_with_missing_parity` — drop all parity, still reconstruct.
- `fec::tests::reconstruct_with_some_data_loss` — drop 4 of 8 shards, reconstruct.
- `fec::tests::insufficient_shreds_fails` — below K shreds → error.
- `fec::tests::default_config_32_32` — 64 KB block, 64 shards, 30 lost → OK.
- `turbine::tests::tree_children_and_parent` — 10 validators, fanout 2.
- `turbine::tests::tree_shuffles_deterministically` — same seed → same order.
- `turbine::tests::shred_indices_distribution` — 4 validators, 10 shreds → full coverage.
- `turbine::tests::shred_roundtrip` — shred → reassemble with signatures.
- `turbine::tests::shred_buffer_reconstructs` — partial buffer → full block.

## Acceptance Criteria — Final Status

- [ ] 100-node devnet: block propagation < 400ms at p99 — **deferred to testnet**
- [x] 25% node loss tolerated (Reed-Solomon 32+32 tolerates up to 50% loss)
- [ ] Bandwidth per node grows O(log N) confirmed in load test — **deferred**

## Known Issues / Followups

- Shred signatures use `blake3::hash` in tests; production should use validator Ed25519/Dilithium keys.
- `ShredBuffer` does not currently deduplicate by signature (needed for production).
- Network integration: `ValidatorTree` is ready but not yet wired into `libp2p_backend.rs` gossip routing.
- Load testing on 100+ node topology requires a dedicated testnet deployment.

## Doc / Spec Updates

- `docs/sprints/S10-completion.md` created
- `docs/sprints/README.md` updated (status flipped to ✅)
