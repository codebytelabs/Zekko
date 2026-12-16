# Zekko Post-Quantum & Hybrid Signature Benchmarks (`zekko-pq`)

Honest, reproducible Criterion benchmarks comparing classical baselines (`Ed25519`, `Secp256k1Ecdsa`), pure-Rust NIST FIPS 204 (`ML-DSA-44/65/87`), and Dual-Curve Hybrids (`HybridEd25519MlDsa65`, `HybridSecp256k1MlDsa65`) across keygen, envelope signing, envelope verification, and byte footprint.

## Test Environment & Reproducibility

- **CPU:** Apple M3 Pro (11 cores)
- **Memory:** 18 GiB (19,327,352,832 bytes)
- **OS:** macOS 15.6.1 (`24G90`)
- **Rust Compiler:** `rustc 1.100.1 (20ddd0171 2026-11-25)`
- **Core Crypto Crates:**
  - `fips204 = "0.5.1"` (pure-Rust NIST FIPS 204 ML-DSA-44/65/87, `#![no_std]`, zero C-FFI)
  - `ed25519-dalek = "2"` (pure-Rust Ed25519)
  - `k256 = "0.14.0"` (pure-Rust secp256k1 ECDSA with low-S normalization)
- **Benchmark Harness:** `benches/pq_bench.rs` (`criterion = "0.5"`)
- **Payload & Domain:** Fixed 32-byte BLAKE3 transaction hash + `"zekko-custody-v1"` domain separation string via `HybridEnvelope` (`ZEKKO_ENV_V1`).

### Reproduction Command

```bash
cargo bench -p zekko-crypto --bench pq_bench
# Quick smoke run (used for the measurements below):
cargo bench -p zekko-crypto --bench pq_bench -- --quick
```

---

## Native Latency & Byte Footprint

All latency values are Criterion point estimates (median) from `cargo bench -p zekko-crypto --bench pq_bench -- --quick`.

| Scheme | Security / Role | Public Key (B) | Signature (B) | Sig Overhead vs Classical | Keygen (µs) | Sign Envelope (µs) | Verify Envelope (µs) |
|---|---|---:|---:|---:|---:|---:|---:|
| `Ed25519` | Classical baseline (Solana/Sui/Cosmos) | 32 | 64 | 1.0x | 9.87 | 9.75 | 26.89 |
| `Secp256k1Ecdsa` | Classical baseline (Bitcoin/Ethereum) | 33 | 64 | 1.0x | 16.55 | 20.47 | 39.26 |
| `MlDsa44` | NIST FIPS 204 Cat 2 | 1,312 | 2,420 | 37.8x | 66.61 | 179.92 | 54.26 |
| `MlDsa65` *(default)* | NIST FIPS 204 Cat 3 | 1,952 | 3,309 | 51.7x | 116.82 | 302.48 | 88.01 |
| `MlDsa87` | NIST FIPS 204 Cat 5 | 2,592 | 4,627 | 72.3x | 161.64 | 337.80 | 141.79 |
| `HybridEd25519MlDsa65` | Dual-curve hybrid (Ed25519 + ML-DSA-65) | 1,984 | 3,373 | 52.7x | 125.88 | 314.34 | 114.63 |
| `HybridSecp256k1MlDsa65` | Dual-curve hybrid (secp256k1 + ML-DSA-65) | 1,985 | 3,373 | 52.7x | 133.99 | 312.59 | 126.95 |

### Key Takeaways

- **Sub-millisecond hybrid operations:** `HybridEd25519MlDsa65` and `HybridSecp256k1MlDsa65` complete keygen in **~126–134 µs**, envelope signing in **~313–314 µs**, and dual-curve verification in **~115–127 µs** on native ARM64.
- **Verification is fast:** Hybrid verification (~115–127 µs) is ~2.5x–2.7x faster than hybrid signing (~313–314 µs) and only ~3.2x–4.3x slower than classical verification, making pure-Rust FIPS 204 verification practical for high-throughput custody gateways and rollups.

---

## Batch Verification Throughput (`N = 100`, Sequential)

Sequential single-threaded verification of `N = 100` distinct `HybridEnvelope` instances (unique keys and messages per envelope) using `verify_envelope`:

| Scheme | Mode | Batch Size (`N`) | Total Time (ms) | Throughput (envelopes/sec) |
|---|---|---:|---:|---:|
| `HybridEd25519MlDsa65` | Sequential (1 thread) | 100 | 11.492 | 8,701.7 |
| `HybridSecp256k1MlDsa65` | Sequential (1 thread) | 100 | 12.789 | 7,819.1 |

*(Note: Multi-core Rayon parallel batch verification is linear up to memory bandwidth since each `verify_envelope` call is stateless and independent.)*

---

## WASM vs Native

WebAssembly (`wasm32-unknown-unknown` via `@zekko/pq-sdk` in Node.js `v22.20.0` V8 Liftoff/TurboFan on Apple M3 Pro `arm64`, 500 iterations per scheme after warmup).

- **WASM Binary (`zekko_wasm_bg.wasm`):** `805,711 B` raw (`786.83 KiB`), **`252,275 B` gzipped (`246.36 KiB`)**

| Scheme | Operation | Native (µs) | WASM (`wasm32`) (µs) | WASM / Native Ratio |
|---|---|---:|---:|---:|
| `HybridEd25519MlDsa65` | Keygen | 125.88 | 212.00 | 1.68x |
| `HybridEd25519MlDsa65` | Sign Envelope | 314.34 | 484.00 | 1.54x |
| `HybridEd25519MlDsa65` | Verify Envelope | 114.63 | 162.00 | 1.41x |
| `HybridSecp256k1MlDsa65` | Keygen | 133.99 | 258.00 | 1.93x |
| `HybridSecp256k1MlDsa65` | Sign Envelope | 312.59 | 612.00 | 1.96x |
| `HybridSecp256k1MlDsa65` | Verify Envelope | 126.95 | 304.00 | 2.39x |

---

## Honest Trade-Offs: Why 3.3 KB Signatures Matter

Post-quantum security is not free. Compared to 64-byte Ed25519 or ECDSA signatures, **ML-DSA-65 adds ~3.3 KB per signature (51.7x–52.7x)** and **~1.95 KB per public key (~60x–62x)**:

1. **L1 Blockspace & Calldata Cost:** Putting raw 3,373-byte hybrid signatures directly on Ethereum L1 calldata or Bitcoin witness space increases per-transaction byte fees proportionally (~52x signature bytes). Raw ML-DSA-65 does **not** fit into classical 64-byte transaction slots without protocol changes or calldata compression.
2. **Custody UX & Off-Chain Authorization:** For **off-chain custody approvals, MPC/multisig quorum attestations, API request signing, and intent authorization**, 3.3 KB is negligible (~3.3 KB over HTTPS/WebSockets takes microseconds) while eliminating "harvest now, decrypt/forge later" exposure on long-lived keys.
3. **Account Abstraction (ERC-4337) & Batching:** On-chain, hybrid signatures are best paired with **Account Abstraction (ERC-4337 / EIP-7702) paymasters, L2 blobspace (EIP-4844), or off-chain co-signing + ZK/STARK batch aggregation** where 100+ hybrid approvals are verified off-chain (~11.5–12.8 ms on 1 core) and settled with a single succinct proof or session-key delegation on-chain.
4. **Why Hybrid (`Classical + ML-DSA-65`) Is the Default:** Pure ML-DSA-65 protects against quantum adversaries, while the classical leg (`Ed25519` or `secp256k1`) guarantees that even if a future cryptanalytic break weakens ML-DSA, the hybrid envelope remains at least as strong as classical custody today.
