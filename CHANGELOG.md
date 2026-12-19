# Changelog

All notable changes to Zekko will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.0.0-testnet-beta] — 2026-12-19 — **Zekko v1.0.0 Full Ecosystem Beta (`zekko-testnet-1`)**

> Introduces the full post-quantum public testnet ecosystem alongside upgraded core crypto/scanner verification primitives. External third-party cryptographic audit remains **pending** — use for evaluation, testnet experimentation, and pilot integrations.

### Added
- **Public PQ Testnet Node (`crates/zekko-testnet-node`, `Dockerfile.testnet`, `railway.toml`)** — persistent `redb` state engine (`zekko-testnet-1`), 2-second block sealer, REST + JSON-RPC 2.0 + WebSocket `/ws` event stream, rate-limited faucet (`100 tZKO + 500 tUSDC`, configurable `ZEKKO_FAUCET_COOLDOWN_SECS`), and constant-product AMM pools (`tZKO-tUSDC`, `tZKO-tWBTC`).
- **Audited Signer & Cross-Language KAT Vectors (`crates/zekko-crypto`)** — added `AuditedSigner` (`src/signer.rs`) backing testnet faucet attestations and NIST FIPS 204 Known Answer Test & cross-language interoperability vectors (`tests/fips204_kat_and_vectors.rs`).
- **SARIF 2.1.0 & Policy Gates (`crates/zekko-scan`)** — added `--format sarif` (SARIF 2.1.0 for GitHub Code Scanning), rule deduplication, and deterministic CI policy flags (`--fail-on`, `--fail-under`) verified in `tests/sarif_and_gates.rs`.
- **Brandkit & Design Tokens (`@zekko/design-tokens`, `docs/brand/`)** — Sovereign Lattice Vault SVG/PNG logo system, `BRAND.md`, `DESIGN.md`, W3C DTCG tokens, Tailwind preset, and WCAG 2.1 AA contrast tests.
- **Unified Provider SDK (`@zekko/provider`)** — `window.zekko` wallet connector standard, typed RPC/WS client (configurable via `NEXT_PUBLIC_ZEKKO_RPC_URL`), React provider, and AES-256-GCM browser Web Vault.
- **Full Web Ecosystem (`apps/web`, Next.js 15)** — landing page with live telemetry ticker (`/`), Block Explorer with local browser WASM proof re-verification (`/explorer`, `/explorer/block/[id]`, `/explorer/tx/[txid]`, `/explorer/address/[addr]`), Testnet Faucet (`/faucet`), Hybrid Web Wallet (`/wallet`), AMM Swap DEX (`/swap`), Interactive Post-Quantum Playground & Attack Lab (`/playground`), searchable Technical Docs Portal (`/docs`, `/docs/testnet-rpc`, etc.), GitHub Contribution Hub (`/contribute`), and live Network Status & Tokenomics page (`/status`).
- **Chrome MV3 Extension Testnet Upgrade (`apps/wallet-extension`)** — updated with `window.zekko` provider injection and `@zekko/provider` / `@zekko/design-tokens` testnet support.
- **Playwright E2E Suite & CI Expansion (`apps/web/playwright.config.ts`, `apps/web/e2e/testnet-journey.spec.ts`, `.github/workflows/ci.yml`)** — automated desktop (`1280×800`) and mobile (`375×812` zero horizontal overflow) journey covering wallet creation, faucet claim, transfer, AMM swap, local WASM proof re-verification, `Swap PQ Key` attack rejection, and docs/contribute/status health; CI updated with `spdx-check`, `testnet-node`, `@zekko/design-tokens`, `@zekko/provider`, and `apps/web` checks.

### Deployment Configuration
- Live endpoints are intentionally configured via `NEXT_PUBLIC_ZEKKO_RPC_URL` and `NEXT_PUBLIC_SITE_URL` (`zekko-testnet-node` Railway deployment + `apps/web` Vercel deployment).

---

## [0.1.0-pq-sdk] — 2026-12-17 — **Zekko PQ SDK Pivot & Security Hardening**

> The legacy L1 blockchain prototype (`v0.1.0`–`v0.5.0-oss-preview`) was archived to local git branch `archive/l1-prototype-2026`. `main` now ships **Zekko PQ (`zekko-pq`)** — a pure-Rust + WebAssembly + TypeScript post-quantum hybrid custody SDK and offline CBOM quantum-exposure scanner.

### Added
- **Pure-Rust NIST FIPS 204 Hybrid Custody (`zekko-types`, `zekko-crypto`)** — finalized `fips204 = "0.5.1"` (ML-DSA-44/65/87) paired with `k256` (`secp256k1`, Ethereum/Bitcoin) and `ed25519-dalek` (Solana/Cosmos), zero C-FFI, `#![deny(unsafe_code)]`.
- **WebAssembly & TypeScript SDK (`zekko-wasm`, `@zekko/pq-sdk`)** — `wasm-bindgen` bindings (~246 KiB gzipped `.wasm`) with dual `wasm` / `wasm-node` builds and Vitest suite.
- **Offline CBOM Quantum-Exposure Scanner (`zekko-scan`)** — scans repositories and keystores completely offline to emit CycloneDX 1.6 CBOM JSON and Markdown Quantum Readiness Scores.
- **Browser Wallet Extension & Playground (`apps/wallet-extension`, `apps/pq-playground`)** — Chrome MV3 local-signing hybrid wallet with AES-GCM encrypted vault and zero-backend WASM playground.
- **Benchmarks & Fuzzing** — Criterion suite (`benches/pq_bench.rs`), deterministic benchmark smoke test (`crates/zekko-crypto/tests/bench_smoke.rs`), and 3 `cargo-fuzz` targets (`fuzz/`).
- **Hardened Multi-Stage Docker Setup (`Dockerfile`, `docker-compose.yml`, `.dockerignore`)** — non-root `scanner` (`uid 10001`) and `playground` (`nginx` `uid 101`, `application/wasm` MIME, strict CSP, `HEALTHCHECK`, read-only FS, `cap_drop: ALL`).

### Security
- **Public-key binding in `HybridEnvelope::signing_preimage()`** — binds length-prefixed `classical_pk` and `pq_pk` into the signed preimage to prevent key-substitution / cross-scheme malleability.
- **Bounded deserialization & WASM DoS limits** — enforced `MAX_PAYLOAD_LEN` (1 MiB), `MAX_ENVELOPE_BYTES` (2 MiB), `bincode` byte limits, and WASM `iterations <= 10_000` cap.
- **Cryptographic hygiene** — domain-separated KDF by `scheme.id()`, `Zeroizing`/`ZeroizeOnDrop` on secret material, `0o600` keyfile permissions on Unix, Ed25519 `verify_strict()`, ML-DSA `from_bytes` pk-derivation consistency check, redacted SLIP-10 `chain_code` Debug output.
- **Ledger hardening (`zekko-ledger`)** — closed empty-input `TxKind::Stake` exemption, eliminated `PersistentLedger::apply_block` TOCTOU race under a single write lock, made `InMemoryLedger::commit_delta` atomic.
- **Vault & CSP hardening (`apps/wallet-extension`, `apps/pq-playground`)** — in-place key scrubbing on lock, AES-GCM AAD binding (vault schema v4), bounded PBKDF2 iterations (`100k..=2M`), strict MV3 & HTML CSP (`connect-src 'none'`).
- **Scanner & supply-chain hardening** — `MAX_WALK_DEPTH = 64`, 2 MiB file/binary/symlink guards, Markdown injection escaping, zero Trivy CVEs and zero Gitleaks findings.

---

## [0.5.0-oss-preview] — 2026-05-20 (Legacy L1 Prototype — Archived to `archive/l1-prototype-2026`)

### Added
- **40 Kani mathematical formal harnesses** verifying `supply_cap_never_exceeded` and `bft_quorum_requires_two_thirds` classic BFT quorum safety bounds, fully integrated into CI.
- **5 fuzz targets expanded** (`fuzz_stark_verifier`, `fuzz_ledger_deserialize_block`, `fuzz_ledger_apply`, `fuzz_bft_message`, `fuzz_rpc_json`) with 300 seconds execution run time wired in CI.
- **SPDX license headers CI hygiene check** to automatically enforce Apache 2.0 / MIT headers on all `.rs` workspace files.
- **`apps/wallet-extension` Chromium popup wallet** fully configured with react, webpack, and typescript loader builds.
- **Next.js rate-limited Faucet API** enforcing IP-based windows (3 requests/hour/IP), with retry-after header and strict RPC error handling.
- **`docs/THREAT_MODEL.md`** classifying adversary types, capabilities, and system mitigation vectors.
- **`docs/CRYPTO_REVIEW.md`** detailing cryptographic assumptions and verification checklist.
- **`docs/AUDIT_SCOPE.md`** defining in-scope components, out-of-scope components, and pre-audit security coverage.
- **`deny.toml` permissive license checks** and required CI `cargo audit` CVE vulnerability screening.
- **`cargo geiger` SAST baseline scan** integrated into CI checks.
- **Dilithium-3 post-quantum signature suite** with high-throughput cryptographic benchmarks.

### Changed
- **Plonky3 STARK defaults** — enabled `plonky3-backend` as the default prover in default cargo builds, feature-gated `mock-prover`.
- **Compile-time mainnet protection** — introduced `PEDERSEN_G = 7` BabyBear generator compile-time safety checks when compiling under `--features mainnet`.
- **BLS signature length parity verification** — aggregated votes verify that the public key roster length strictly matches the signatures list.
- **Ledger modularization** — split single `zekko-ledger` file into 6 separate focused modules.
- **Proposer weighted stake rotation** — updated Tendermint-lite proposer rotation to select proposers deterministically proportional to active staking power.
- **Unstaking cooldown & unbonding queue** — implemented 2000-block cooldown queue for unstaking, with automated slashing during double-voting consensus faults.
- **Persistent Prover Market reference** — persistent redb-backed prover marketplace indexing stake balances, job queues, and counter tables.

---

## [0.3.0] — 2026-04-29 (S4 — Devnet UX: explorer, wallets, fee model, multinode libp2p)

### Added
- **Multi-node libp2p devnet** (`docker-compose.multinode.yml`) — 7-node stack (1 producer, 6 followers) with real cross-container GossipSub + mDNS mesh, `ZEKKO_LOG` telemetry, and chaos test script (`scripts/devnet-chaos.sh`).
- **P2P backend wiring in `zekko-node`** — `--p2p inprocess|libp2p`, `--listen`, `--peer`, `--produce-blocks`, `--initial-delay-ms` CLI flags; libp2p swarm listens on configurable multiaddrs with bootstrap peer dialing and 300s idle-connection timeout for low-traffic GossipSub stability.
- **Public-readiness files for open-sourcing.** `SECURITY.md` (responsible disclosure policy + scope), `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), `ROADMAP.md` (public-facing roadmap), `.github/ISSUE_TEMPLATE/{bug_report.yml, feature_request.yml, config.yml}`, `.github/PULL_REQUEST_TEMPLATE.md`, `.github/CODEOWNERS`, `.github/FUNDING.yml`.
- **Supply-chain hygiene.** `deny.toml` (cargo-deny config: permissive licenses only, registry/source allowlist, duplicate detection) and `.cargo/audit.toml` (cargo-audit ignore list with per-advisory rationale and upgrade tracking).
- **CI hardening.** New jobs: `cargo deny check bans licenses sources` (advisories handled separately by `cargo audit` due to upstream CVSS 4.0 parse bug in `cargo-deny 0.18.x`), `gitleaks` repository scan, and `cargo doc --workspace --no-deps -D warnings`. The existing `cargo audit` job is now a required gate (no longer `continue-on-error`).
- **One-command Docker devnet** (`docker-compose.devnet.yml`) bringing up node, explorer, wallet UI, MetaMask Snap companion, Prometheus, and Grafana on a private Docker network. Healthcheck-gated startup so dependants only launch once the node responds to `health`.
- **Block explorer** (Flask) at `:8080` — blocks, txs, addresses, faucet links; canonical `zk1` bech32m address handling, `0x`/raw-hex inputs rejected with 400.
- **Browser wallet UI** at `:8081` — create/import wallets, BIP39 mnemonic backup/recovery, faucet, send-tx with selectable fee (default `0.001 ZKO`), balance + activity polling.
- **MetaMask Snap + companion site** at `:9000` — `transferZko` RPC, in-Snap key derivation, fee input wired through `devnet_transfer`.
- **Enkrypt provider (vendored fork)** at `external/enKrypt` (`feat/zekko-spike` on `codebytelabs/enKrypt`) — Zekko network entry, `zekkoDevnetTransfer` background handler, send + verify screens with explicit fee row, success screen with explorer link, Activity tab merging confirmed (`address_txs`) and pending (`mempool_pending` + `get_tx`) entries, top-card balance auto-refresh (5s), tolerant tx-hash extraction, and bypass of empty activity cache.
- **Devnet `devnet_transfer` RPC** with minimum fee enforcement (`DEVNET_MIN_FEE_ZEK = 0.001 ZKO`); rejects underpriced txs with `400 BadRequest`.
- **Faucet rate limits** (per-request / per-address window / per-block) baked into the RPC handler.
- **Wallet-Snap Docker service + Dockerfile/.dockerignore** so the local Snap is Compose-owned.

### Changed
- **Consensus proposer payout = subsidy + Σ tx fees.** `BftConsensus::propose` sums included tx fees and pays `subsidy + fees` to the beneficiary in the coinbase output. Coinbase fee remains `0`. Debug log now reports `subsidy_zek`, `fees_zek`, `reward_zek` separately.
- **Ledger validation** updated to require `coinbase.outputs.sum == block_reward(height) + Σ block_tx_fees`; `total_issued` cap still counts subsidy only (fees are a transfer, not new issuance). New `LedgerError::InvalidReward` regression coverage.
- **libp2p backend** now binds the swarm on `0.0.0.0` (was `127.0.0.1`) and explicitly add/remove GossipSub peers on mDNS discovered/expired events so multi-node devnets propagate over LAN.
- **Address model is canonical `zk1` bech32m** end-to-end (parser/RPC/UI/Snap/explorer) — no more `0x` aliasing. Devnet wipe required because address width/encoding changed.
- `external/` and `.zekko/`/`data/` are now gitignored to keep the Zekko repo clean of vendored forks and runtime ledger data.
- README: new “Run the Devnet (Docker, one command)” section with service URL table, smoke test, and wallet hookup instructions; dead `zekko-evm` references removed.

### Fixed
- **Enkrypt: missing transaction explorer link.** Background handler now returns the `tx_id` as a plain string and the verify screen extracts the hash from any of `result | result.tx_id | tx_id | JSON-stringified result`.
- **Enkrypt: empty Activity tab after send.** Activity cache wrapper now bypasses cache when the cached list is empty, so freshly-sent pending txs surface immediately.
- **Enkrypt: stale prominent balance.** Top account card refreshes `activeBalances` every 5s and on every account/network change (was only refreshed on `setNetwork`).
- **Multi-node libp2p smoke test** rewritten to a valid two-block lifecycle (block 0 coinbase → block 1 spending it).

### Verification
- `cargo check --workspace --all-targets` — green.
- `cargo test --workspace --all-targets` — green.
- Manual: `docker compose -f docker-compose.devnet.yml up -d --build` → block height advances; explorer, wallet UI, Snap, and Enkrypt all show synchronised balances, fees, and tx history.

---

## [Unreleased] — v0.2.0-dev (S2 — Mempool & Transaction Flow)

### Added
- **Plaintext mempool (`PlaintextMempool` trait + `InMemoryPlainMempool`)** in `zekko-mempool` — S2 scaffold for real user txs, superseded by encrypted path in S7.
- **`submit_tx` RPC endpoint** — accepts hex-encoded bincode-serialised `Tx`, injects into node's plaintext mempool, returns stable `tx_id`.
- **CLI `send --rpc <url>`** — builds and signs a transfer tx locally, then submits it to a running node via the new `submit_tx` endpoint; falls back to offline print (with tx bytes) if the node is unreachable.
- **Block production loop v1** — `produce_block` drains up to 100 pending txs from the plaintext mempool, prepends the coinbase (block reward), and feeds the full list to consensus.
- **Tx gossip (S2 forward-look)** — `run_long` subscribes to `Topic("txs")` on the in-process network and injects received txs into the local mempool; full libp2p gossip lands in S3.
- **Integration test `devnet_plaintext_mempool_smoke`** — end-to-end: RPC submit → mempool → block production → ledger UTXO verification, running against the in-memory axum router.

### Changed
- `zekko-node` `bootstrap()` now instantiates an `InMemoryPlainMempool`; `Node` carries both ledger and mempool.
- `zekko-rpc::serve` and `build_router` gain a `mempool: Arc<InMemoryPlainMempool>` parameter (breaking API change for direct callers).
- `zekko-node` `produce_block` no longer produces empty blocks — it always attempts to include mempool txs.

### Verification
- `cargo check --workspace --all-targets` — **green**.
- `cargo test --workspace --all-targets` — **green** (76 tests).
- `cargo clippy --workspace --all-targets -- -D warnings` — **green**.
- `cargo fmt --all --check` — **green**.

---

## [Unreleased] — v0.2.0-dev (S1 — Persistence, RPC, Brand)

### Added
- **New crate `zekko-rpc`** — HTTP server + typed async client for running nodes.
  - `GET /health` — liveness probe.
  - `GET /v1/info` — version, network, monetary-policy constants.
  - `GET /v1/ledger/tip` — current height, state root, cumulative issuance.
  - `GET /v1/ledger/utxo/:txid/:idx` — UTXO lookup; 404 on miss.
  - `GET /v1/policy/block_reward/:height` — deterministic reward at a given height.
  - 5 unit tests (all endpoints round-tripped against a live ephemeral server).
- **`zekko-node run`** — long-lived daemon: produces blocks on a configurable timer and serves the RPC until SIGINT.
- **`zekko-node devnet --rpc <addr>`** — one-shot devnet optionally exposes the RPC for the duration of the run.
- **`zekko-cli` goes online:** new `status` / `info` / `tip` / `get-utxo` / `block-reward` subcommands target a running node via RPC. Offline commands (`keygen`, `send`, `policy`) are unchanged.
- **Brand kit vendored in-repo** at `docs/assets/logo/` with 64 / 128 / 256 / 512 px PNG variants (color + gray). `docs/assets/logo/README.md` documents the vendored set, and `docs/brand.md` is the canonical brand / press-kit page.
- `.gitignore` now excludes the `ZEKKO-logo/` raw asset source (masters live outside Git).

### Changed
- **Ticker renamed `ZKK` → `ZKO`** across the entire workspace to match `Zekko_MASTER.md` and both whitepapers (which always said `ZKO`). 55 occurrences rewritten in 11 files, zero functional changes.
- **README.md** rewritten to industry-standard form with centered logo, navigation strip, updated status matrix (S0 done, S1 in progress), and fixed paths (the integration test now lives under `crates/zekko-node/tests/`).
- **Docs get a consistent logo header:** `ARCHITECTURE.md`, `CONTRIBUTING.md`, `LLM.md`.
- **Workspace `rust-version`** bumped from `1.78` → `1.87` to match the local toolchain actually in use.

### Fixed (correctness pass after external code review)
- **Ledger — closed the infinite-mint side door** (CVSS-equivalent: critical). `apply_block` previously skipped value conservation for *any* transaction with empty inputs, letting a block author include `[coinbase, { inputs: [], outputs: [1 ZKO → attacker] }]` and silently create ZKO that was not tracked by `total_issued`. Non-coinbase transactions with empty inputs are now rejected with `LedgerError::NonCoinbaseEmptyInputs { index }`. Regression test: `tests::non_coinbase_empty_input_tx_is_rejected`.
- **Ledger — `preview_block` trait method.** Pure two-phase validator: computes the post-apply state root without mutating the ledger, so the consensus proposer can seal the correct `state_root` into the block header *before* hashing. Determinism guarded by `tests::preview_block_matches_apply_block_root`.
- **Consensus — strict `> 2/3` BFT quorum** (Tendermint convention). Previous formula `ceil(2n/3)` produced `20` for `n = 30` (exactly 2/3, not strictly greater). Now `(2 * total) / 3 + 1` — e.g. 21/30, 3/3, 67/100. Regression test: `tests::quorum_is_strictly_greater_than_two_thirds`.
- **Consensus — block hash stability** across propose → commit. The proposer now uses `Ledger::preview_block` to compute the real post-state root, seals it into `header.state_root`, and only then hashes the header. The hash validators voted on is identical to `finalised.hash()` returned by `commit()`. Regression test: `tests::block_hash_is_stable_across_propose_and_commit`.
- **E2E test hardened** to a two-block flow where block 1 contains a user tx that spends block 0's coinbase, exercising the UTXO spend path and proving the money invariant (`sum(live utxo values) == total_issued`) end-to-end through the mempool → consensus → ledger pipeline.

### Verification
- `cargo check --workspace --all-targets` — **green**.
- `cargo test --workspace --all-targets` — **green** (69 tests, +4 regressions vs the previous commit).
- `cargo clippy --workspace --all-targets -- -D warnings` — **green**.
- `cargo fmt --all --check` — **green**.
- End-to-end smoke: `zekko-node run` with `--rpc 127.0.0.1:26657` produces a block every 250 ms; `curl` against every endpoint succeeds; `zekko-cli {status,info,tip,block-reward}` all return correctly; 404 is correctly emitted for a missing UTXO.

---

## [0.1.0] — 2026-04-22 — **Foundation**

### Added
- `Zekko_MASTER.md` — canonical specification: product + tech + OSS + architecture + mermaid diagrams + feature catalog.
- `SPRINT_PLAN.md` — PM sprint tracker with 4‑phase roadmap, epics, sprint backlog, KPIs, risk register, agent ownership.
- `README.md` — industry‑standard README with badges, quickstart, architecture summary, contributing and licensing.
- `CONTRIBUTING.md`, `ARCHITECTURE.md`, `LLM.md` — contributor and agent guides.
- Dual licensing: `LICENSE-MIT` and `LICENSE-APACHE` (project is MIT OR Apache‑2.0).
- `.gitignore`, `.cargo/config.toml`, `rust-toolchain.toml` — workspace hygiene.
- Cargo workspace skeleton with **13 crates**:
  - `zekko-types` — shared primitives (Hash, Address, Amount, Block, Tx, UTXO, proof).
  - `zekko-crypto` — hashing (BLAKE3 + SHA‑256), Ed25519, BLS12‑381, threshold‑BLS stubs.
  - `zekko-ledger` — UTXO state + **21 trillion ZKO supply cap enforcement** + halving schedule.
  - `zekko-stark` (M2) — `Prover`/`Verifier`/`Aggregator` traits + mock STARK implementation.
  - `zekko-zkvm` (M3) — zkVM trait + wasmtime‑backed execution.
  - `zekko-mempool` (M4) — encrypted mempool + threshold decrypt pipeline.
  - `zekko-consensus` (M1) — Tendermint‑lite BFT state machine.
  - `zekko-evm` (M5) — revm wrapper with batch execution + validity‑proof placeholder.
  - `zekko-prover-market` (M6) — job lifecycle, bidding, slashing.
  - `zekko-p2p` (M7) — libp2p‑based networking (GossipSub + Kademlia + Noise).
  - `zekko-node` — node binary wiring all modules, CLI via `clap`.
  - `zekko-sdk` — client SDK: keygen, tx building, RPC client.
  - `zekko-cli` — human‑ops CLI: keygen, send, query.
- Integration test `tests/e2e_transaction_lifecycle.rs` exercising the full tx path.
- CI workflow (`.github/workflows/ci.yml`) running `fmt`, `clippy`, `test`, `audit`.

### Changed
- **Monetary policy:** supply cap updated from 21 million to **21 trillion ZKO** (genesis block reward 50,000,000 ZKO, halving every 210,000 blocks). Same geometric curve as Bitcoin, denomination scaled by 10⁶ for programmable‑finance granularity and population‑scale distribution. Rationale added to `Zekko_MASTER.md §3.1` and `01 Zekko_ProductPaper.md §7.2.1`.

### Security
- Monetary‑policy invariant now enforced at the ledger layer and checked by every block application; a property‑test suite guards the halving curve.

### Verification
- `cargo check --workspace --all-targets` — **green**.
- `cargo test --workspace --all-targets` — **green** (60+ tests across 11 crates; 1 integration test).
- `cargo clippy --workspace --all-targets -- -D warnings` — **green**.
- `cargo fmt --all --check` — **green**.
- Smoke test: `cargo run -p zekko-node -- devnet --validators 3 --blocks 5` produces 5 signed, BFT‑finalised blocks; issuance matches the 21T halving schedule exactly.

---

[Unreleased]: https://github.com/codebytelabs/Zekko/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/codebytelabs/Zekko/releases/tag/v0.1.0
