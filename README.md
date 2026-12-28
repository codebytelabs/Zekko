<p align="center">
  <img src="docs/assets/logo/zekko-logo-256.png" alt="Zekko" width="120" height="120">
</p>

<h1 align="center">Zekko Scan Developer Preview (<code>zekko-pq</code>)</h1>

<p align="center">
  <strong>Offline cryptography inventory CLI (CycloneDX 1.6 CBOM &amp; SARIF 2.1.0), browser WASM hybrid signature verification, offline CLI wallet (<code>zekko-wallet</code>), and an optional resettable public reference testnet (<code>zekko-testnet-2</code>).</strong>
</p>

<p align="center">
  <a href=".github/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/codebytelabs/Zekko/ci.yml?branch=main&label=CI"></a>
  <a href="rust-toolchain.toml"><img alt="Rust 1.100.1" src="https://img.shields.io/badge/rust-1.100.1-orange.svg?logo=rust"></a>
  <a href="crates/zekko-wasm/Cargo.toml"><img alt="WASM" src="https://img.shields.io/badge/target-wasm32--unknown--unknown-654ff0.svg?logo=webassembly"></a>
  <a href="Cargo.toml"><img alt="Unsafe Denied" src="https://img.shields.io/badge/unsafe__code-denied-brightgreen.svg"></a>
  <a href="LICENSE-MIT"><img alt="License" src="https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg"></a>
</p>

> **Developer Preview &amp; Audit Disclosure:**
> - **What Zekko is (and is not):** Open-source post-quantum signature toolkit, offline CBOM scanner, offline CLI wallet, and a single-operator reference testnet with verifying followers. **No privacy / zk-SNARK features** exist, **not EVM-compatible** (raw MetaMask cannot natively sign ML-DSA-65; `@zekko/snap` Developer Preview runs on MetaMask Flask only), **single-node loopback load only** (`485.44 tx/s` transfers, `268.00 tx/s` swaps in [`docs/BENCHMARKS_NETWORK.md`](docs/BENCHMARKS_NETWORK.md) — not WAN consensus TPS), and **not decentralized or immutable today**. See [`What Zekko Is (and Is Not)`](https://zekko.network/docs/what-zekko-is) and [`If zekko.network Goes Away`](docs/IF_ZEKKO_DISAPPEARS.md) ([web](https://zekko.network/docs/if-zekko-disappears)).
> - **Audit status:** Independent third-party cryptographic audit is **pending**. Use for evaluation, R&amp;D, and non-production fixtures only; **do not** use for production custody, real assets, or customer secrets.
> - **Standards:** ML-DSA is standardized in NIST FIPS 204; Zekko is not represented as a FIPS-validated module.
> - **Registry status:** Source preview on registries (`zekko-scan`, `zekko-types`, `zekko-crypto`, and `zekko-wasm` are **not** yet published on crates.io; `@zekko/pq-sdk`, `@zekko/provider`, `@zekko/design-tokens`, and `@zekko/snap` are **not** yet published on npm). `zekko-scan` ships today via prebuilt binaries (zero Rust required) and verified Git tag [`v0.1.1-scanner`](https://github.com/codebytelabs/Zekko/releases/tag/v0.1.1-scanner) (`352b3f72`, Rust 1.85+).
> - **Optional testnet:** Public reference testnet · test assets have no monetary value · service may reset · independent audit pending.

---

## Primary Quickstart: Offline Scanner (`zekko-scan`)

`zekko-scan` runs offline with zero telemetry and zero uploads against supported repository files and manifests. No findings is **not** a clean bill of health; the numeric score is a heuristic, not a readiness certification.

### Install ([`v0.1.1-scanner`](https://github.com/codebytelabs/Zekko/releases/tag/v0.1.1-scanner))

**Prebuilt binaries (recommended — zero Rust required):** Download the archive for Linux (`x86_64`, `aarch64`), macOS (`aarch64`, `x86_64`), or Windows (`x86_64`) and verify against `SHA256SUMS.txt` on the [Releases page](https://github.com/codebytelabs/Zekko/releases/tag/v0.1.1-scanner).

**Or install from source (Rust 1.85+; verified on 1.85.0, 1.87.0, and 1.100.1 — not yet on crates.io):**

```bash
cargo install --locked --git https://github.com/codebytelabs/Zekko --tag v0.1.1-scanner zekko-scan

# Generate CycloneDX 1.6 CBOM JSON
zekko-scan repo ./my-repo --format cbom --out cbom.json

# Generate SARIF 2.1.0 JSON for CI artifact review / opt-in Code Scanning
zekko-scan repo ./my-repo --format sarif --out sarif.json

# Optional deterministic CI gate (writes report first, exits 2 on policy failure)
zekko-scan repo ./my-repo --format sarif --fail-on high --out sarif.json
```

### Or run from a source checkout

```bash
cargo run --locked -p zekko-scan -- repo ./my-repo --format cbom --out cbom.json
cargo run --locked -p zekko-scan -- repo ./my-repo --format sarif --out sarif.json
```

Exit codes: `0` pass · `2` policy violation (after output is written) · `1` runtime/IO error.

---

## Secondary Path: Browser Signature Verification (`@zekko/pq-sdk`)

Docs (`/docs`) and browser verification (`/playground`) require no wallet, account, or live RPC. `@zekko/pq-sdk` is a source preview (not yet published on npm) — build locally and link via a `file:` dependency:

```bash
git clone https://github.com/codebytelabs/Zekko.git
cd Zekko/packages/pq-sdk && npm ci && npm run build:wasm && npm run build && npm test
# Then add in your project's package.json:
# "@zekko/pq-sdk": "file:../Zekko/packages/pq-sdk"
# Or import directly via relative path: '../Zekko/packages/pq-sdk/dist/index.js'
```

```ts
import { initPqSdk, generateKeypair, signEnvelope, verifyEnvelope } from '@zekko/pq-sdk';

await initPqSdk();
const kp = generateKeypair('hybrid-ed25519-mldsa65');
const envelope = signEnvelope(kp, 'zekko-custody-v1', 'example-intent');
const valid = verifyEnvelope(envelope); // Signature verification only
```

### Rust library (`zekko-crypto` + `zekko-types`)

```rust
use zekko_crypto::agility::{verify_envelope, AgileKeypair};
use zekko_types::CryptoScheme;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let kp = AgileKeypair::generate(CryptoScheme::HybridEd25519MlDsa65)?;
    let envelope = kp.sign_envelope("zekko-custody-v1", b"example-intent")?;
    verify_envelope(&envelope)?; // Both Ed25519 and ML-DSA-65 must verify
    Ok(())
}
```

---

## Optional Public Reference Testnet (`zekko-testnet-2`)

> Public reference testnet · test assets have no monetary value · service may reset · independent audit pending.
> Single-operator block sealer for evaluation only (no external validator set or decentralized consensus yet). Verifying followers (`ZEKKO_FOLLOW_URL`), published `genesis/zekko-testnet-2.json`, deterministic BLAKE3 state commitments ([`docs/STATE_COMMITMENT.md`](docs/STATE_COMMITMENT.md)), and offline snapshot `export`/`import` are supported.

```bash
# Run a disposable local testnet node (REST, JSON-RPC 2.0, WebSocket /ws)
ZEKKO_LISTEN=127.0.0.1:26657 ZEKKO_DATA_DIR=./target/testnet-data \
  cargo run -p zekko-testnet-node --locked

# Probe liveness and chain info
curl -s http://127.0.0.1:26657/health
curl -s http://127.0.0.1:26657/v1/info

# Run apps/web locally against your node
cd apps/web && NEXT_PUBLIC_ZEKKO_RPC_URL=http://127.0.0.1:26657 npm run dev
```

- **Block cadence:** `30 s` default idle heartbeat (`ZEKKO_HEARTBEAT_SECS`); non-empty mempools use the `2 s` sealer. Raw issuance counters include idle block issuance and are not a token plan or calendar schedule.
- **Test assets:** `ZKO` (18 decimals), `USDC` (6 decimals; test asset, not USD-backed), `WBTC` (8 decimals; test asset, not BTC-backed).
- **Web deployments:** Configured via `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_ZEKKO_RPC_URL` (public web: `https://zekko.network`; public reference testnet node: `https://testnet-rpc.zekko.network`).
- **Wallet paths on `/wallet`:** Browser Web Wallet (24 recovery words), MetaMask Snap (Flask Developer Preview via `@zekko/snap`), and Native Zekko Wallets (Chrome MV3 Extension + `zekko-wallet` CLI).

---

## Measured Signature Benchmarks

Criterion native benchmarks (`rustc 1.100.1 (20ddd0171 2026-11-25)`) and Node.js `v22.20.0` WASM timings on **Apple M3 Pro (11 cores, 18 GiB RAM, macOS 15.6.1)**. Full details: [`docs/BENCHMARKS_PQ.md`](docs/BENCHMARKS_PQ.md).

**Scope note:** Measurements cover standalone signature verification, keygen, and sign only: **not** network TPS, consensus, finality, or audit evidence.

| Scheme | Role | Public Key (B) | Signature (B) | Native Keygen (µs) | Native Sign (µs) | Native Verify (µs) | WASM Verify (µs) |
|---|---|---:|---:|---:|---:|---:|---:|
| `Ed25519` | Classical baseline | 32 | 64 | 9.87 | 9.75 | 26.89 | — |
| `Secp256k1Ecdsa` | Classical baseline (low-S) | 33 | 64 | 16.55 | 20.47 | 39.26 | — |
| `MlDsa44` | NIST FIPS 204 Cat 2 | 1,312 | 2,420 | 66.61 | 179.92 | 54.26 | — |
| `MlDsa65` | NIST FIPS 204 Cat 3 | 1,952 | 3,309 | 116.82 | 302.48 | 88.01 | — |
| `MlDsa87` | NIST FIPS 204 Cat 5 | 2,592 | 4,627 | 161.64 | 337.80 | 141.79 | — |
| `HybridEd25519MlDsa65` | Ed25519 + ML-DSA-65 | 1,984 | 3,373 | 125.88 | 314.34 | 114.63 | 162.00 |
| `HybridSecp256k1MlDsa65` | secp256k1 + ML-DSA-65 | 1,985 | 3,373 | 133.99 | 312.59 | 126.95 | 304.00 |

- **WASM bundle:** `246.36 KiB` gzipped (`786.83 KiB` raw, `wasm-opt -Oz`).
- **Single-thread batch verify (`N = 100`):** `8,701.7 envelopes/sec` (`HybridEd25519MlDsa65`) · `7,819.1 envelopes/sec` (`HybridSecp256k1MlDsa65`).

---

## Repository Layout

| Component | Path | Distribution Status | Purpose |
|---|---|---|---|
| `zekko-types` | [`crates/zekko-types`](crates/zekko-types) | Source preview (not on crates.io) | `CryptoScheme`, `HybridEnvelope` (`ZEKKO_ENV_V1`), bounded codecs, Bech32m `zk1` |
| `zekko-crypto` | [`crates/zekko-crypto`](crates/zekko-crypto) | Source preview (not on crates.io) | Pure-Rust ML-DSA (`fips204`), Ed25519/secp256k1 hybrids, `AgileKeypair`, `AuditedSigner`, KAT vectors |
| `zekko-wasm` | [`crates/zekko-wasm`](crates/zekko-wasm) | Source preview (not on crates.io) | `wasm-bindgen` bindings for `wasm32-unknown-unknown` |
| `zekko-scan` | [`crates/zekko-scan`](crates/zekko-scan) | Release [`v0.1.1-scanner`](https://github.com/codebytelabs/Zekko/releases/tag/v0.1.1-scanner) (prebuilt + Rust 1.85+ source; not on crates.io) | Offline crypto inventory CLI (CycloneDX 1.6 `cbom`, `sarif` 2.1.0, Markdown/JSON) |
| `zekko-ledger` | [`crates/zekko-ledger`](crates/zekko-ledger) | Source preview | Reference UTXO + 256-bit SMT + Kani supply-cap helper harness |
| `zekko-testnet-node` | [`crates/zekko-testnet-node`](crates/zekko-testnet-node) | Reference node | `zekko-testnet-2` (`redb`, signed blocks, verifying follower, snapshot CLI, REST, JSON-RPC 2.0, `/ws`, faucet, AMM pools) |
| `zekko-wallet` | [`crates/zekko-wallet`](crates/zekko-wallet) | Source preview (not on crates.io) | Offline Rust CLI wallet (24 BIP-39 words, Argon2id + AES-256-GCM keystore, `zeroize`, offline sign/broadcast) |
| `@zekko/pq-sdk` | [`packages/pq-sdk`](packages/pq-sdk) | Source preview (not on npm) | TypeScript wrapper over `zekko-wasm` |
| `@zekko/provider` | [`packages/zekko-provider`](packages/zekko-provider) | Internal preview (not on npm; uses `file:../pq-sdk`) | `window.zekko` connector, RPC/WS client, Zekko Wallet (this browser) with AES-256-GCM encryption |
| `@zekko/snap` | [`packages/zekko-snap`](packages/zekko-snap) | Developer Preview (not on npm) | MetaMask Snap Developer Preview (pure-Rust FIPS 204 ML-DSA-65 WASM inside MetaMask Flask SES sandbox; zero network-access permission; public `snaps.metamask.io` listing pending third-party audit) |
| `@zekko/design-tokens` | [`packages/design-tokens`](packages/design-tokens) | Internal | Brand tokens and Tailwind preset |
| `apps/web` | [`apps/web`](apps/web) | Deployed preview | Next.js 15 docs, playground, status, and optional testnet demo pages |
| `wallet-extension` | [`apps/wallet-extension`](apps/wallet-extension) | Source preview | Chrome MV3 local-signing extension for testnet evaluation |
| `pq-playground` | [`apps/pq-playground`](apps/pq-playground) | Source preview | Standalone browser WASM verification demo |

*(The earlier L1 blockchain/zkVM prototype is archived on branch `archive/l1-prototype-2026`.)*

---

## Security &amp; Disclosure

- **Security policy &amp; private disclosure:** [`SECURITY.md`](SECURITY.md) (`codebyte.devs@gmail.com` or GitHub Private Security Advisories; do not open public issues for vulnerabilities).
- **Engineering controls:** `#![deny(unsafe_code)]`, `unwrap_used = "deny"`, `expect_used = "deny"`, `panic = "deny"` in non-test code; `cargo audit`, `cargo deny`, `gitleaks`, nightly `cargo-fuzz` targets, and Kani bounded model checking on the supply-cap helper (`crates/zekko-ledger/kani/supply_cap_kani.rs`).
- **Audit pending:** Neither CI checks, QA runs, nor Kani harnesses constitute an independent cryptographic or security audit.

---

## Documentation &amp; License

- [`docs/IF_ZEKKO_DISAPPEARS.md`](docs/IF_ZEKKO_DISAPPEARS.md) ([`/docs/if-zekko-disappears`](https://zekko.network/docs/if-zekko-disappears)): Key recovery (24 recovery words), `zekko-wallet` CLI, verifying follower mode, and single-operator disclosure
- [`docs/STATE_COMMITMENT.md`](docs/STATE_COMMITMENT.md): Deterministic BLAKE3 state commitment specification for `zekko-testnet-2`
- [`docs/BENCHMARKS_NETWORK.md`](docs/BENCHMARKS_NETWORK.md): Honest single-node loopback load measurements (`485.44 tx/s` transfers, `268.00 tx/s` swaps)
- [`docs/KILL_SWITCH_DRILL.md`](docs/KILL_SWITCH_DRILL.md): Scripted offline kill-switch sovereignty drill (`scripts/drill/kill_switch_drill.mjs`)
- [`/docs/what-zekko-is`](https://zekko.network/docs/what-zekko-is): Capability truth table (no privacy/zk-SNARKs, not EVM-compatible, audit pending, single-operator sealer)
- [`STATUS.md`](STATUS.md) — Current implementation, toolchain pin, and registry status
- [`docs/plans/ZEKKO_DEVELOPER_PREVIEW_LAUNCH.md`](docs/plans/ZEKKO_DEVELOPER_PREVIEW_LAUNCH.md) — Launch decision record and tickets L00–L08
- [`docs/plans/ZEKKO_PREVIEW_RELEASE_RUNBOOK.md`](docs/plans/ZEKKO_PREVIEW_RELEASE_RUNBOOK.md) — Release evidence sheet, staging verification, restore rehearsal, canary, and L08 Go/No-Go
- [`docs/BENCHMARKS_PQ.md`](docs/BENCHMARKS_PQ.md) — Full benchmark tables and reproduction commands
- [`docs/GRANT_APPLICATIONS.md`](docs/GRANT_APPLICATIONS.md) — Proposed funding scopes (awards not confirmed)
- [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

Dual-licensed under either [Apache License, Version 2.0](LICENSE-APACHE) or [MIT License](LICENSE-MIT) at your option.
