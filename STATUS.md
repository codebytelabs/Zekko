# Zekko PQ (`zekko-pq`) — Implementation Status

> **Last Updated:** 2026-12-17 · **Release Target:** `v0.1.0-pq-sdk` · **License:** `MIT OR Apache-2.0`  
> **External Cryptographic Audit:** **Pending** — use for evaluation, R&D, and pilot integrations until an independent third-party audit is completed.

---

## Workspace & Package Matrix

| Component | Path | Status | Verification Evidence |
|---|---|---|---|
| `zekko-types` | [`crates/zekko-types`](crates/zekko-types) | **Implemented** | `cargo test --workspace --all-features`, `wasm32` check, `#![deny(unsafe_code)]` |
| `zekko-crypto` | [`crates/zekko-crypto`](crates/zekko-crypto) | **Implemented** | Pure-Rust `fips204 = "0.5.1"` (ML-DSA-44/65/87) + `ed25519-dalek` + `k256` dual-curve hybrids; Criterion bench (`benches/pq_bench.rs`) |
| `zekko-wasm` | [`crates/zekko-wasm`](crates/zekko-wasm) | **Implemented** | `wasm32-unknown-unknown` build (`246.36 KiB` gzipped `.wasm`), `wasm-bindgen = "0.2.130"` |
| `zekko-scan` | [`crates/zekko-scan`](crates/zekko-scan) | **Implemented** | Offline repo & key-file scanner, CycloneDX CBOM JSON + Markdown Quantum Readiness Score |
| `zekko-ledger` | [`crates/zekko-ledger`](crates/zekko-ledger) | **Implemented** | Hardened UTXO + 256-bit SMT + Kani supply-cap verification harnesses |
| `@zekko/pq-sdk` | [`packages/pq-sdk`](packages/pq-sdk) | **Implemented** | TypeScript/ESM wrapper (`tsc` + `vitest run`) over `zekko-wasm` (`wasm` + `wasm-node`) |
| `wallet-extension` | [`apps/wallet-extension`](apps/wallet-extension) | **Implemented** | Chrome MV3 local-signing extension using `@zekko/pq-sdk` (zero server key transmission) |
| `pq-playground` | [`apps/pq-playground`](apps/pq-playground) | **Implemented** | Zero-backend browser demo for keygen, dual-curve sign/verify, and live WASM timing (CSP-hardened) |
| `fuzz` | [`fuzz`](fuzz) | **Implemented** | `cargo-fuzz` libFuzzer targets (`fuzz_hybrid_envelope`, ML-DSA verify, ledger) |
| `Docker` | [`Dockerfile`](Dockerfile), [`docker-compose.yml`](docker-compose.yml) | **Implemented** | Hardened multi-stage non-root images (`scanner` uid 10001, `playground` nginx uid 101, read-only FS, `cap_drop: ALL`) |

---

## CI & Verification Gates (`.github/workflows/ci.yml`)

| CI Job | What It Verifies |
|---|---|
| `rust-check` | `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --all-features -- -D warnings`, `cargo test --workspace --all-features` (incl. `bench_smoke`), `cargo bench -p zekko-crypto --bench pq_bench -- --test`, `cargo doc --workspace --no-deps` (`RUSTDOCFLAGS=-D warnings`) |
| `wasm-check` | `cargo check -p zekko-types -p zekko-crypto -p zekko-wasm --target wasm32-unknown-unknown --no-default-features --features "ml-dsa,secp256k1,wasm"` |
| `scanner-smoke` | `cargo run -p zekko-scan -- repo crates/zekko-crypto --format cbom` validated as CycloneDX JSON |
| `security-supply-chain` | `cargo audit`, `cargo deny check` (`deny.toml`), `gitleaks` |
| `ts-sdk-and-extension` | `wasm-pack` WASM build + `npm ci && npm run build && npm test` in `packages/pq-sdk`, `apps/wallet-extension` (`verify`), and `apps/pq-playground` |
| `fuzz-smoke` | Nightly `cargo fuzz run fuzz_hybrid_envelope --manifest-path fuzz/Cargo.toml -- -max_total_time=60` |

---

## Engineering & Safety Guarantees

- **Zero C-FFI in Core Crypto:** Pure-Rust `fips204 = "0.5.1"` (NIST FIPS 204 finalized ML-DSA-44/65/87), `ed25519-dalek = "2"`, and `k256 = "0.14.0"`.
- **Exact FIPS 204 Sizes:**
  - `ML-DSA-44`: pk `1,312` B, sk `2,560` B, sig `2,420` B
  - `ML-DSA-65` *(default)*: pk `1,952` B, sk `4,032` B, sig `3,309` B
  - `ML-DSA-87`: pk `2,592` B, sk `4,896` B, sig `4,627` B
- **Workspace Lints:** `#![deny(unsafe_code)]`, `unwrap_used = "deny"`, `expect_used = "deny"`, `panic = "deny"` in non-test code.
- **Measured Performance:** See [`docs/BENCHMARKS_PQ.md`](docs/BENCHMARKS_PQ.md) for reproducible Criterion numbers on Apple M3 Pro (`125.88–133.99 µs` hybrid keygen, `312.59–314.34 µs` hybrid sign, `114.63–126.95 µs` hybrid verify).

---

## Scope Boundaries & Archived Work

- The legacy L1 blockchain, BFT consensus, libp2p networking, and Plonky3 zkVM/shielded prototype were archived to git branch `archive/l1-prototype-2026`.
- **External cryptographic audit:** **Pending.** Do not deploy in high-value production custody without completing an independent cryptographic & implementation audit.
