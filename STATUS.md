# Zekko Scan Developer Preview (`zekko-pq`) — Implementation Status

> **Last Updated:** 2026-12-22 · **Baseline SHA:** `352b3f72` · **Scanner MSRV:** `rustc 1.85+` (CI pinned: `1.100.1`) · **License:** `MIT OR Apache-2.0`
> **Release Target:** [`v0.1.1-scanner`](https://github.com/codebytelabs/Zekko/releases/tag/v0.1.1-scanner) (**prebuilt binaries + `SHA256SUMS.txt` + live Git tag on `352b3f729a1dca23fc0049530f319ff3d12ef5f7`**, verified on Rust `1.85.0`, `1.87.0`, and `1.100.1`; existing `v0.1.0-scanner` remains immutable at `52635819`).
> **Audit Status:** **Pending.** Do not use for production custody, real assets, or customer secrets.
> **Standards Note:** ML-DSA is standardized in NIST FIPS 204; Zekko is not represented as a FIPS-validated module.

---

## Distribution &amp; Registry Truth

| Artifact | crates.io / npm Status | Current Verified Path |
|---|---|---|
| `zekko-scan` (`0.1.0`) | **Not published** (404 on crates.io) | Prebuilt binaries (`SHA256SUMS.txt`) &amp; Git tag [`v0.1.1-scanner`](https://github.com/codebytelabs/Zekko/releases/tag/v0.1.1-scanner) (Rust 1.85+ source install) |
| `zekko-types`, `zekko-crypto`, `zekko-wasm` | **Not published** (404 on crates.io) | Source checkout only |
| `@zekko/pq-sdk` | **Not published** (404 on npm) | Local build (`packages/pq-sdk`) |
| `@zekko/provider` | **Not published** (404 on npm; uses `file:../pq-sdk`) | Internal workspace package |
| `@zekko/design-tokens` | **Internal** (404 on npm) | Internal workspace package |

---

## Toolchain Baseline (L00)

| Tool | Local Verified Version |
|---|---|
| `rustc` | `1.100.1 (20ddd0171 2026-11-25)` (`aarch64-apple-darwin`) |
| `cargo` | `1.100.1 (3acc79c0c 2026-11-05)` |
| `node` | `v22.20.0` |
| `npm` | `10.9.3` |
| `wasm-pack` | `0.15.1` |

Note: `rust-toolchain.toml` is maintained by L00; keep local, CI, and container builders aligned to the pinned release that passes all locked checks.

---

## Workspace &amp; Package Matrix

| Component | Path | Status | Verification Evidence |
|---|---|---|---|
| `zekko-types` | [`crates/zekko-types`](crates/zekko-types) | Source preview | `cargo test --workspace --all-features`, `wasm32` check, `#![deny(unsafe_code)]` |
| `zekko-crypto` | [`crates/zekko-crypto`](crates/zekko-crypto) | Source preview | Pure-Rust `fips204 = "0.5.2"` (ML-DSA-44/65/87), `AuditedSigner`, Criterion bench (`docs/BENCHMARKS_PQ.md`, Apple M3 Pro, signature verification only), KAT vectors |
| `zekko-wasm` | [`crates/zekko-wasm`](crates/zekko-wasm) | Source preview | `wasm32-unknown-unknown` build (`246.36 KiB` gzipped `.wasm`), `wasm-bindgen = "0.2.130"` |
| `zekko-scan` | [`crates/zekko-scan`](crates/zekko-scan) | Released (`v0.1.1-scanner` prebuilt + Git tag; not on crates.io) | Offline `repo` &amp; `keys` scanner (CycloneDX 1.6 CBOM, SARIF 2.1.0, Markdown/JSON, `--fail-on`, `--fail-under`); verified on Rust `1.85.0`, `1.87.0`, and `1.100.1` |
| `zekko-ledger` | [`crates/zekko-ledger`](crates/zekko-ledger) | Source preview | Reference UTXO + 256-bit SMT + Kani supply-cap helper harness (not a protocol audit) |
| `zekko-testnet-node` | [`crates/zekko-testnet-node`](crates/zekko-testnet-node) | Reference node | `zekko-testnet-1` `redb` node (`30 s` default idle heartbeat, `2 s` active sealer), REST + JSON-RPC 2.0 + `/ws`, faucet, AMM pools (`ZKO-USDC`, `ZKO-WBTC`) |
| `@zekko/pq-sdk` | [`packages/pq-sdk`](packages/pq-sdk) | Source preview | TypeScript/ESM wrapper (`tsc` + `vitest run`) over `zekko-wasm` |
| `@zekko/design-tokens` | [`packages/design-tokens`](packages/design-tokens) | Internal | Sovereign Lattice Vault tokens, Tailwind preset |
| `@zekko/provider` | [`packages/zekko-provider`](packages/zekko-provider) | Internal preview | `window.zekko` connector, RPC/WS client, evaluation Web Vault (`file:../pq-sdk`) |
| `apps/web` | [`apps/web`](apps/web) | Preview | Next.js 15 docs, playground, status, and optional testnet demo pages |
| `wallet-extension` | [`apps/wallet-extension`](apps/wallet-extension) | Source preview | Chrome MV3 local-signing extension for testnet evaluation |
| `pq-playground` | [`apps/pq-playground`](apps/pq-playground) | Source preview | Standalone zero-backend browser WASM verification demo |
| `e2e` | [`apps/web/e2e`](apps/web/e2e) | Active | Playwright local &amp; live QA suites |
| `fuzz` | [`fuzz`](fuzz) | Active | `cargo-fuzz` libFuzzer targets (`fuzz_hybrid_envelope`, ML-DSA verify, ledger) |

---

## Reference Testnet Deployment (Optional Demo)

> Public reference testnet · test assets have no monetary value · service may reset · independent audit pending.

- **Web (`apps/web`, Vercel):** [`https://zekko-web-teal.vercel.app`](https://zekko-web-teal.vercel.app)
- **Node (`zekko-testnet-node`, Railway):** [`https://zekko-testnet-node-production.up.railway.app`](https://zekko-testnet-node-production.up.railway.app) (`wss://zekko-testnet-node-production.up.railway.app/ws`)
- **Prior Live QA Report:** [`docs/QA_REPORT_LIVE.md`](docs/QA_REPORT_LIVE.md) covers prior commit `ed3b6d3c`, **not** a blanket audit or the upcoming release candidate. Repeat L07 staging verification against the exact release SHA and immutable image digest before announcing.
- **Release Runbook:** [`docs/plans/ZEKKO_PREVIEW_RELEASE_RUNBOOK.md`](docs/plans/ZEKKO_PREVIEW_RELEASE_RUNBOOK.md)

---

## Scope Boundaries &amp; Archived Work

- Legacy L1 blockchain, BFT consensus, libp2p networking, and Plonky3 zkVM prototype are archived on git branch `archive/l1-prototype-2026`.
- **Audit pending.** Independent third-party cryptographic and implementation audit has not occurred.
- **Security disclosure:** [`SECURITY.md`](SECURITY.md) (`codebyte.devs@gmail.com` or GitHub Private Security Advisories).
