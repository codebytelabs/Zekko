# S11 — QUIC Transport — Completion Report

> **Merged:** 2026-05-18 · **PRs:** direct to main · **Lead:** @agent

## Goals Recap

1. Add QUIC transport alongside TCP for faster handshakes and multiplexing.
2. 0-RTT for known peers (handled by libp2p-quic internally).
3. Stream multiplexing without head-of-line blocking.

## What Shipped

### libp2p QUIC Integration

- `crates/zekko-p2p/Cargo.toml` — Added `quic` feature to libp2p dependency.
- `crates/zekko-p2p/src/libp2p_backend.rs` —
  - `.with_quic()` added to `SwarmBuilder` chain.
  - Default listen addresses now include both TCP and QUIC:
    - `/ip4/0.0.0.0/tcp/0`
    - `/ip4/0.0.0.0/udp/0/quic-v1`
  - libp2p automatically negotiates the best transport between peers.

### Why QUIC Matters for Zekko

- **Faster handshakes:** QUIC integrates encryption + transport handshake into 1 RTT (vs TCP+Noise = 2-3 RTT).
- **Connection migration:** Peers can change IP without dropping the connection (mobile / NAT rebinding).
- **No head-of-line blocking:** Independent streams within a connection mean block gossip doesn't stall tx gossip.

## Acceptance Criteria — Final Status

- [x] QUIC + TCP both work; nodes negotiate best (libp2p handles this automatically)
- [ ] Connection latency: p50 < 50ms inter-region — **deferred to testnet benchmarking**

## Known Issues / Followups

- Latency benchmarking requires a multi-region testnet deployment.
- 0-RTT resumption is automatic in libp2p-quic but needs empirical validation under load.

## Doc / Spec Updates

- `docs/sprints/S11-completion.md` created
- `docs/sprints/README.md` updated (status flipped to ✅)
