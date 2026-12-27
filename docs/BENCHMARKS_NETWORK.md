# Zekko Network Load Benchmarks (`zekko-testnet-2`)

Honest, reproducible single-node loopback load measurements for `zekko-testnet-node` using real hybrid Ed25519 + NIST FIPS 204 ML-DSA-65 wallets (`@zekko/pq-sdk` in WASM) and canonical `zk1...` Bech32m addresses (`@zekko/provider`).

These numbers measure one local `zekko-testnet-node` process over loopback HTTP (`127.0.0.1`). They are **not** multi-validator WAN consensus TPS.

For pure cryptographic microbenchmarks (keygen, sign, verify in native Rust and WASM), see [BENCHMARKS_PQ.md](./BENCHMARKS_PQ.md).

## Test Environment

- **Date (UTC):** `2026-12-27`
- **Chain ID:** `zekko-testnet-2`
- **Genesis hash:** `72e31b20f2d52a4a107baaf4d0addc9f0bd9981b499a3278b519992dd8506485`
- **Signature scheme:** `hybrid-ed25519-mldsa65` (Ed25519 + ML-DSA-65, 1,984 B public key, 3,373 B signature)
- **Sealer cadence:** `2s` active (whenever mempool is non-empty) / `30s` idle heartbeat
- **CPU:** Apple M3 Pro (11 cores, `arm64`)
- **Memory:** 18 GiB
- **OS:** macOS 15.6.1 (`24G90`)
- **Node.js:** `v22.20.0`
- **Build:** `cargo build --locked --release -p zekko-testnet-node` (rustc `1.100.1`)
- **Harness:** [scripts/bench/network_load_test.mjs](../scripts/bench/network_load_test.mjs)

## Methodology

1. The harness spawns a fresh `zekko-testnet-node` on an ephemeral `127.0.0.1` port with `genesis/zekko-testnet-2.json`, `ZEKKO_FAUCET_COOLDOWN_SECS=0`, `ZEKKO_FAUCET_IP_MAX_PER_HOUR=0`, and `ZEKKO_HEARTBEAT_SECS=30`.
2. It generates 10 sender wallets plus 1 recipient wallet using `generateKeypair('hybrid-ed25519-mldsa65')` and verifies one envelope locally in WASM before sending load.
3. It funds all 10 sender wallets via `POST /v1/faucet` and waits for block confirmation before starting any timed phase.
4. During each phase, all 10 senders submit concurrently over HTTP (`POST /v1/tx/submit` for transfers, `POST /v1/swap/submit` for `ZKO -> USDC` AMM swaps with `min_amount_out: "1"`). Each sender awaits HTTP acceptance for nonce `n` before signing and submitting nonce `n + 1` so nonce ordering stays exact.
5. **Sustained confirmed tx/s** is computed honestly as:
   `confirmed_txs / (last_observed_confirmation_time - first_submit_start_time)`.
6. Confirmation polling reads `GET /v1/sync/blocks?from=H&limit=100` every `150 ms`. Node RSS RAM (MiB) and CPU % are sampled every `250 ms` via `ps -o rss=,pcpu= -p <pid>`.
7. Signing happens inline in WASM inside the single-threaded Node.js client (`inline-wasm` mode), so client-side signing latency (~0.8 ms p50 per envelope) is included in the wall-clock window.

## Measured Results

### 1. Standard Run (240 transfers + 50 swaps, 10 concurrent senders)

Run timestamp: `2026-12-27T11:38:33.349Z`. Idle node process before load: RSS `10.97 MiB`, CPU `0.5%`. Final chain state: height `3`, `300` total confirmed transactions (`300` PQ-verified), `state_root` `c1454a1d08eca4d5df4b2d90851505ced408cdc3f395d081b6e38c8bc37f5dbf`.

| Metric | Transfers (`/v1/tx/submit`) | AMM Swaps (`/v1/swap/submit`) |
|---|---:|---:|
| Attempted / Accepted (2xx) | 240 / 240 (100%) | 50 / 50 (100%) |
| 4xx / 5xx / Net errors | 0 / 0 / 0 | 0 / 0 / 0 |
| Confirmed / Blocks spanned | 240 / 1 (`h 1 -> 2`) | 50 / 1 (`h 2 -> 3`) |
| Submit window (s) | 0.37 | 0.08 |
| Submit throughput (req/s) | 644.79 | 650.52 |
| Confirm window (s) | 2.10 | 1.80 |
| **Sustained confirmed tx/s** | **114.54** | **27.74** |
| WASM sign latency p50 / p95 / p99 / max (ms) | 0.84 / 2.41 / 3.53 / 4.15 | 0.87 / 2.77 / 2.93 / 2.93 |
| HTTP submit latency p50 / p95 / p99 / max (ms) | 13.53 / 23.46 / 26.55 / 38.41 | 14.46 / 19.26 / 22.56 / 22.56 |
| **E2E confirm latency p50 / p95 / p99 / max (ms)** | **1,914.92 / 2,070.15 / 2,089.83 / 2,094.13** | **1,765.46 / 1,799.56 / 1,801.29 / 1,801.29** |
| Node RSS RAM min / avg / max (MiB) | 11.36 / 19.69 / 32.50 (10 samples) | 34.77 / 40.91 / 42.78 (9 samples) |
| Node CPU avg / max (%) | 4.03% / 13.2% | 3.14% / 13.4% |

Because all 240 transfers arrived in `0.37 s` and all 50 swaps arrived in `0.08 s`, each batch sealed inside a single `2s` block tick. Their reported confirmed tx/s is therefore dominated by the `~2s` sealer wait rather than execution saturation.

### 2. Sustained Multi-Block Run (2,000 transfers + 500 swaps, 10 concurrent senders)

Run timestamp: `2026-12-27T11:38:41.647Z`. Idle node process before load: RSS `12.91 MiB`, CPU `0%`. Final chain state: height `4`, `2,510` total confirmed transactions (`2,510` PQ-verified), `state_root` `4e6585024a8476999c5a9e54312e8b284e97c384debcebc4311369e1dac60d5c`.

| Metric | Transfers (`/v1/tx/submit`) | AMM Swaps (`/v1/swap/submit`) |
|---|---:|---:|
| Attempted / Accepted (2xx) | 2,000 / 2,000 (100%) | 500 / 500 (100%) |
| 4xx / 5xx / Net errors | 0 / 0 / 0 | 0 / 0 / 0 |
| Confirmed / Blocks spanned | 2,000 / 2 (`h 1 -> 3`) | 500 / 1 (`h 3 -> 4`) |
| Submit window (s) | 2.89 | 0.66 |
| Submit throughput (req/s) | 691.76 | 753.63 |
| Confirm window (s) | 4.12 | 1.87 |
| **Sustained confirmed tx/s** | **485.44** | **268.00** |
| WASM sign latency p50 / p95 / p99 / max (ms) | 0.81 / 2.18 / 3.29 / 7.44 | 0.79 / 2.20 / 3.14 / 4.87 |
| HTTP submit latency p50 / p95 / p99 / max (ms) | 12.59 / 20.49 / 25.68 / 67.61 | 11.82 / 17.68 / 22.44 / 24.56 |
| **E2E confirm latency p50 / p95 / p99 / max (ms)** | **1,897.96 / 2,935.01 / 3,062.15 / 3,096.63** | **1,538.43 / 1,828.17 / 1,857.30 / 1,862.82** |
| Node RSS RAM min / avg / max (MiB) | 13.09 / 49.58 / 111.95 (17 samples) | 116.14 / 152.33 / 180.22 (9 samples) |
| Node CPU avg / max (%) | 20.29% / 38.1% | 17.93% / 32.3% |

## Honest Caveats and Bottlenecks

- **Single local node on loopback:** There is no WAN latency, no peer-to-peer block gossip, and no multi-validator consensus round. Adding rotating PoA sealers (Wave 3) and internet propagation will lower throughput and raise confirmation latency.
- **2-second sealer cadence sets the latency floor:** Non-empty mempools seal on a `2s` ticker. A single transaction submitted right after a tick waits up to `~2s` (plus polling up to `150 ms` in this harness) even under zero load.
- **Large PQ envelopes drive RSS growth:** Each `hybrid-ed25519-mldsa65` envelope carries a `3,373 B` signature and `1,984 B` public key. After `2,510` transactions, node RSS rose from `~12.9 MiB` idle to `180.22 MiB` peak due to `redb` page caching and mempool/block serialization buffers.
- **Client-side single-threaded WASM signing:** This run signs inline inside one Node.js event loop. Pass `--pre-sign` to isolate node ingestion from client signing CPU.
- **No rate-limiting or TLS termination in loopback runs:** Production deployments sit behind a reverse proxy with faucet quotas, TLS, and shared container CPU/RAM limits.

## Reproduce on Your Machine

Build the node binary (use a separate `CARGO_TARGET_DIR` if you want to keep your main `target/` untouched):

```bash
cargo build --locked --release -p zekko-testnet-node
```

Run the standard load test against a locally spawned ephemeral node:

```bash
node scripts/bench/network_load_test.mjs \
  --bin target/release/zekko-testnet-node \
  --senders 10 \
  --transfers 240 \
  --swaps 50
```

Run the larger multi-block test and save JSON output:

```bash
node scripts/bench/network_load_test.mjs \
  --bin target/release/zekko-testnet-node \
  --senders 10 \
  --transfers 2000 \
  --swaps 500 \
  --json-out /tmp/zekko-bench.json
```

Run against an already-running local node (must have `ZEKKO_FAUCET_COOLDOWN_SECS=0` and `ZEKKO_FAUCET_IP_MAX_PER_HOUR=0`):

```bash
node scripts/bench/network_load_test.mjs \
  --rpc http://127.0.0.1:26657 \
  --pid <node_pid> \
  --senders 10 \
  --transfers 240 \
  --swaps 50
```
