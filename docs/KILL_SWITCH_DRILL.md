# Zekko Kill-Switch Sovereignty Drill (`zekko-testnet-2`)

This drill tests what actually survives if `zekko.network` disappears and the sole block-sealing leader node is killed abruptly with `SIGKILL`. It runs completely offline on loopback (`127.0.0.1`) and never contacts any `zekko.network` endpoint.

Script: [scripts/drill/kill_switch_drill.mjs](../scripts/drill/kill_switch_drill.mjs)

## What the Drill Tests

1. **D1-01:** Spawns an isolated leader node (`genesis/zekko-testnet-2.json`) and a verifying follower node (`--follow-url http://127.0.0.1:<leader_port>`), confirming identical `chain_id` and `genesis_hash`.
2. **D1-02:** Generates a fresh 32-byte seed, encodes it as a 24-word BIP-39 English recovery phrase (`seedHexToMnemonic`), funds the derived `zk1...` address via the local faucet, sends a hybrid Ed25519 + ML-DSA-65 transfer (`12.345 ZKO`), and waits until the follower matches the leader's exact height and BLAKE3 `state_root`.
3. **D1-03 (Kill switch):** Terminates the leader with `SIGKILL` and asserts that `GET /health` fails with `ECONNREFUSED`.
4. **D1-04 (Key survival):** Drops live keypair references and restores the wallet strictly from the 24 recovery words (`mnemonicToSeedHex` -> `deriveKeypairFromSeed` -> `keyIdHexToZkAddress`). Asserts an exact address match.
5. **D1-05 (History and signature survival):** Queries `/v1/address/<addr>` and `/v1/tx/<tx_id>` on the surviving follower, verifies exact sender and recipient balances, and re-verifies the 3,309-byte ML-DSA-65 hybrid envelope locally in WASM (`verifyEnvelope`).
6. **D1-06 (Honest liveness boundary):** Sends `POST /v1/faucet` to the surviving follower and confirms it returns `HTTP 409 Conflict`, pointing at the dead leader.
7. **D1-07 (Portable snapshot survival):** Exports `genesis` plus all blocks from the surviving follower's sync API (`GET /v1/genesis` + `GET /v1/sync/blocks`) to a JSONL snapshot, then runs `zekko-testnet-node import` into a brand-new 3rd `redb` directory and asserts identical `chain_id`, `genesis_hash`, `height`, `total_txs`, and `state_root`.
8. **D1-08 (Offline follower CLI export -> verified import):** Stops the follower, asserts `sealer.key` is absent before and after running `zekko-testnet-node export --data-dir <follower_dir>`, and runs `zekko-testnet-node import` into a fresh `redb` directory verifying identical `chain_id`, `genesis_hash`, `height`, `total_txs`, and `state_root`.

## Latest Recorded Run

Run timestamp: `2026-12-27T11:47:53.866Z` on Apple M3 Pro (`arm64`), macOS 15.6.1 (`24G90`), Node `v22.20.0`, `zekko-testnet-node` release build (`rustc 1.100.1`).

```text
[PASS] D1-01 Boot leader + verifying follower (zekko.network unused) (496 ms) - chain=zekko-testnet-2 genesis=72e31b20f2d52a4a...
[PASS] D1-02 24-word wallet funded, hybrid transfer confirmed & follower synced (3883 ms) - height=2 block=2 state_root=4c1ce4e0b16741a4... txs=2
[PASS] D1-03 Kill switch: leader terminated with SIGKILL and unreachable (6 ms) - leader=http://127.0.0.1:61689 error=ECONNREFUSED
[PASS] D1-04 Cold restore strictly from 24 recovery words (2 ms) - address=zk12fsyn8aqnk3weq6...fsq77k7q (exact match)
[PASS] D1-05 Follower serves intact balance + locally re-verified ML-DSA-65 envelope (9 ms) - sender_zko=999987654000000000000000 recip_zko=12345000000000000000 pq_sig_bytes=3309 wasm_verify=true
[PASS] D1-06 Read-only follower rejects writes while sole leader is dead (expected until Wave 3) (2 ms) - HTTP 409 (node is a read-only follower; submit writes to the leader at http://127.0.0.1:61689)
[PASS] D1-07 Snapshot export (from live follower) -> Rust verified import into fresh 3rd redb dir (50 ms) - blocks=3 bytes=113353 lines=4 height=2 state_root=4c1ce4e0b16741a4... total_txs=2
[PASS] D1-08 Offline CLI export on follower data dir (no sealer.key) -> verified import (83 ms) - bytes=113353 sealer_key=absent height=2 state_root=4c1ce4e0b16741a4... total_txs=2

============================================================
Zekko Kill-Switch Sovereignty Drill Scorecard
============================================================
Started (UTC)        : 2026-12-27T11:47:53.866Z
Chain ID             : zekko-testnet-2
Genesis hash         : 72e31b20f2d52a4a107baaf4d0addc9f0bd9981b499a3278b519992dd8506485
Verified height      : 2 (total_txs=2)
Verified state_root  : 4c1ce4e0b16741a4e99c659efe5236e1b2a77424ce0bdcd27dd2c86d797e62cc
Snapshot size        : 113353 bytes (4 JSONL lines)
External hosts used  : NONE (loopback only; zero zekko.network calls)
Result               : 8 PASS, 0 WARN, 0 FAIL (8 checks)
```

## What Survives vs. What Stops

| Capability | Status with `zekko.network` and leader offline | Notes |
|---|---|---|
| Wallet keys & `zk1...` address | **Survives** | Derived deterministically from 24 BIP-39 words (`D1-04`). |
| Verified balances & tx history | **Survives** | Served by any synced follower (`D1-05`). |
| Post-quantum signature verification | **Survives** | Full `HybridEnvelope` verified locally in WASM (`D1-05`). |
| Portable snapshot export (HTTP) & Rust verified import | **Survives** | Sync API JSONL snapshot verified into a fresh `redb` dir (`D1-07`). |
| Offline CLI `export` on a follower `data_dir` | **Survives** | `Command::Export` uses `NodeState::open_for_export` (read-only, no `sealer.key` created or required) and re-imports identically (`D1-08`). |
| New block production / write admission | **Stops** | Follower rejects writes with `HTTP 409` (`D1-06`) until Wave 3 multi-sealer consensus lands. |

### Resolved Defect (`D1-08`)

Previously, `Command::Export` in `crates/zekko-testnet-node/src/main.rs` called `NodeState::open_with_genesis()`, which generated a random `sealer.key` on a follower `data_dir` and failed the `pinned_sealer_v1` check. Fixed in `I1` by adding `NodeState::open_for_export()` (`Database::open`, read-only metadata/genesis validation, zero writes, zero `sealer.key` access) and covering it in both `crates/zekko-testnet-node/tests/sovereignty.rs` and `D1-08`.

## Reproduce on Your Machine

```bash
cargo build --locked --release -p zekko-testnet-node
node scripts/drill/kill_switch_drill.mjs --bin target/release/zekko-testnet-node
```

Pass `--keep-data` to inspect the temporary leader, follower, imported `redb` directories, and JSONL snapshot file after the drill completes.
