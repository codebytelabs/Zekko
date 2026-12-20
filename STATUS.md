# Zekko PQ (`zekko-pq`) — Implementation Status

> **Last Updated:** 2026-12-20 · **Release Target:** `v1.0.1-testnet` · **License:** `MIT OR Apache-2.0`  
> **External Cryptographic Audit:** **Pending** — use for evaluation, R&D, and pilot integrations until an independent third-party audit is completed.

---

## Workspace & Package Matrix

| Component | Path | Status | Verification Evidence |
|---|---|---|---|
| `zekko-types` | [`crates/zekko-types`](crates/zekko-types) | **Implemented** | `cargo test --workspace --all-features`, `wasm32` check, `#![deny(unsafe_code)]` |
| `zekko-crypto` | [`crates/zekko-crypto`](crates/zekko-crypto) | **Implemented** | Pure-Rust `fips204 = "0.5.1"` (ML-DSA-44/65/87), `AuditedSigner`, dual-curve hybrids, Criterion bench (`benches/pq_bench.rs`), cross-language KAT vectors (`tests/fips204_kat_and_vectors.rs`) |
| `zekko-wasm` | [`crates/zekko-wasm`](crates/zekko-wasm) | **Implemented** | `wasm32-unknown-unknown` build (`246.36 KiB` gzipped `.wasm`), `wasm-bindgen = "0.2.130"` |
| `zekko-scan` | [`crates/zekko-scan`](crates/zekko-scan) | **Implemented** | Offline repo & key-file scanner, CycloneDX 1.6 CBOM, **SARIF 2.1.0**, Markdown/JSON, CI gates (`--fail-on`, `--fail-under`) |
| `zekko-ledger` | [`crates/zekko-ledger`](crates/zekko-ledger) | **Implemented** | Hardened UTXO + 256-bit SMT + Kani supply-cap verification harnesses |
| `zekko-testnet-node` | [`crates/zekko-testnet-node`](crates/zekko-testnet-node) | **Implemented** | `zekko-testnet-1` persistent `redb` node, 2s block sealer, REST + JSON-RPC 2.0 + `/ws`, `AuditedSigner` faucet, AMM pools (`tZKO-tUSDC`, `tZKO-tWBTC`), `Dockerfile.testnet` + `railway.toml` |
| `@zekko/pq-sdk` | [`packages/pq-sdk`](packages/pq-sdk) | **Implemented** | TypeScript/ESM wrapper (`tsc` + `vitest run`) over `zekko-wasm` (`wasm` + `wasm-node`) |
| `@zekko/design-tokens` | [`packages/design-tokens`](packages/design-tokens) | **Implemented** | Sovereign Lattice Vault brandkit (`docs/brand/BRAND.md`, `DESIGN.md`), W3C DTCG tokens, Tailwind preset, WCAG 2.1 AA contrast tests |
| `@zekko/provider` | [`packages/zekko-provider`](packages/zekko-provider) | **Implemented** | Unified `window.zekko` connector, typed RPC/WS client, AES-256-GCM Web Vault (`tsc` + `vitest run`) |
| `apps/web` | [`apps/web`](apps/web) | **Implemented** | Next.js 15 ecosystem (`/`, `/explorer`, `/faucet`, `/wallet`, `/swap`, `/playground`, `/docs`, `/contribute`, `/status`) with configurable `NEXT_PUBLIC_ZEKKO_RPC_URL` / `NEXT_PUBLIC_SITE_URL` |
| `wallet-extension` | [`apps/wallet-extension`](apps/wallet-extension) | **Implemented** | Chrome MV3 local-signing extension (`window.zekko` provider, AES-GCM AAD vault, testnet signing) |
| `pq-playground` | [`apps/pq-playground`](apps/pq-playground) | **Implemented** | Standalone zero-backend browser demo for keygen, dual-curve sign/verify, and live WASM timing (CSP-hardened) |
| `e2e` | [`apps/web/e2e`](apps/web/e2e) | **Implemented** | Playwright config & journey spec (`desktop` 1280×800 + `mobile` 375×812 zero overflow, full wallet → faucet → transfer → swap → WASM verify → attack lab flow) |
| `fuzz` | [`fuzz`](fuzz) | **Implemented** | `cargo-fuzz` libFuzzer targets (`fuzz_hybrid_envelope`, ML-DSA verify, ledger) |
| `Docker` | [`Dockerfile`](Dockerfile), [`Dockerfile.testnet`](Dockerfile.testnet), [`docker-compose.yml`](docker-compose.yml), [`railway.toml`](railway.toml) | **Implemented** | Hardened non-root images for scanner, playground, and `zekko-testnet-node` |

---

## CI & Verification Gates (`.github/workflows/ci.yml`)

| CI Job | What It Verifies |
|---|---|
| `rust-check` | `./scripts/check_spdx_headers.sh`, `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --all-features -- -D warnings`, `cargo test --workspace --all-features` (incl. `bench_smoke`, `fips204_kat_and_vectors`, `sarif_and_gates`), `cargo bench -p zekko-crypto --bench pq_bench -- --test`, `cargo doc --workspace --no-deps` (`RUSTDOCFLAGS=-D warnings`) |
| `testnet-node` | `cargo clippy -p zekko-testnet-node --all-targets -- -D warnings`, `cargo test -p zekko-testnet-node --all-features`, `cargo build -p zekko-testnet-node --locked` |
| `wasm-check` | `cargo check -p zekko-types -p zekko-crypto -p zekko-wasm --target wasm32-unknown-unknown --no-default-features --features "ml-dsa,secp256k1,wasm"` |
| `scanner-smoke` | `cargo run -p zekko-scan -- repo crates/zekko-crypto --format cbom` validated as CycloneDX JSON |
| `security-supply-chain` | `cargo audit`, `cargo deny check` (`deny.toml`), `gitleaks` |
| `ts-sdk-and-extension` | `wasm-pack` WASM build + build/test/typecheck across `packages/pq-sdk`, `packages/design-tokens`, `packages/zekko-provider`, `apps/web`, `apps/wallet-extension` (`verify`), and `apps/pq-playground` |
| `fuzz-smoke` | Nightly `cargo fuzz run --fuzz-dir fuzz {fuzz_hybrid_envelope,fuzz_mldsa_verify,fuzz_ledger_apply} -- -max_total_time=30 -rss_limit_mb=4096` |
| `qa` | Builds `zekko-testnet-node` (`--release --locked`), WASM + `@zekko/pq-sdk`, `@zekko/design-tokens`, `@zekko/provider`, `apps/web`, and runs `./scripts/qa/run-local.sh` (zero-skip Playwright, `cooldown=0` & `cooldown=600`) |

## Deployment Endpoints (LIVE)

- **Web Ecosystem (`apps/web`, Vercel Production):** [`https://zekko-web-teal.vercel.app`](https://zekko-web-teal.vercel.app) — HTTP `200` verified across all 15 routes (`/`, `/explorer`, `/explorer/block/0`, `/faucet`, `/wallet`, `/swap`, `/playground`, `/docs`, `/docs/testnet-rpc`, `/contribute`, `/status`, `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/media/zekko-launch.mp4`).
- **Testnet RPC / WebSocket (`zekko-testnet-node`, Railway Production):** [`https://zekko-testnet-node-production.up.railway.app`](https://zekko-testnet-node-production.up.railway.app) (`wss://zekko-testnet-node-production.up.railway.app/ws`) — deployed via `ghcr.io/codebytelabs/zekko-testnet-node:latest` (persistent `/data` volume, CORS allowlisted to `https://zekko-web-teal.vercel.app`). Verified HTTP `200` on `/health`, `/v1/info`, `/v1/pools`, `/v1/txs`, and live PQ-verified faucet transaction (`pq_verified_txs: 1`).
- **Live Verification Suite:** [`docs/QA_REPORT_LIVE.md`](docs/QA_REPORT_LIVE.md) — **10/10** live API contract checks against Railway + **10/10** Playwright zero-skip live QA (`0` failed, `0` unexpected skips across desktop `1280×800` & mobile `390×844`), including real-time wallet/explorer balance sync (`2,453 ms`), live PQ-signed transfers, AMM swaps, CORS, and `wss://` handshake.
- **Pre-Funding Launch Checklist:** [`docs/plans/PRE_FUNDING_LAUNCH_CHECKLIST.md`](docs/plans/PRE_FUNDING_LAUNCH_CHECKLIST.md) — tracks domain acquisition (`zekko.network` RDAP-available), subdomain ecosystem cutover, custom email & social channels, and grants/pre-seed execution.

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
