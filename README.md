<p align="center">
  <img src="docs/assets/logo/zekko-logo-256.png" alt="Zekko PQ" width="140" height="140">
</p>

<h1 align="center">Zekko PQ (<code>zekko-pq</code>)</h1>

<p align="center">
  <strong>Pure-Rust &amp; WebAssembly Post-Quantum Hybrid Custody SDK (NIST FIPS 204 ML-DSA + secp256k1 / Ed25519), Live PQ Public Testnet (<code>zekko-testnet-1</code>), Web Ecosystem &amp; CycloneDX/SARIF Exposure Scanner</strong>
</p>

<p align="center">
  <a href=".github/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/codebytelabs/Zekko/ci.yml?branch=main&label=CI"></a>
  <a href="rust-toolchain.toml"><img alt="Rust" src="https://img.shields.io/badge/rust-stable-orange.svg?logo=rust"></a>
  <a href="crates/zekko-wasm/Cargo.toml"><img alt="WASM" src="https://img.shields.io/badge/target-wasm32--unknown--unknown-654ff0.svg?logo=webassembly"></a>
  <a href="Cargo.toml"><img alt="Unsafe Denied" src="https://img.shields.io/badge/unsafe__code-denied-brightgreen.svg"></a>
  <a href=".github/workflows/kani.yml"><img alt="Kani" src="https://img.shields.io/badge/Kani-supply__cap%20verified-purple.svg"></a>
  <a href="LICENSE-MIT"><img alt="License" src="https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg"></a>
</p>

<p align="center">
  <a href="https://zekko-web-teal.vercel.app"><strong>Live Ecosystem</strong></a> ·
  <a href="#quickstarts">Quickstarts</a> ·
  <a href="#ecosystem-and-live-configuration">Ecosystem</a> ·
  <a href="#docker-60-second-demo">Docker Demo</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#benchmarks">Benchmarks</a> ·
  <a href="#security-model">Security</a> ·
  <a href="STATUS.md">Status</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

---

## Why Zekko PQ?

Wallets, exchanges, and digital-asset custodians face an urgent post-quantum migration gap across **2027–2030 compliance timelines**:

- **Zero C-FFI, Pure Rust (`wasm32`-ready):** Legacy Dilithium wrappers (`pqcrypto-dilithium`) bind Round-3 PQClean C code, failing `#![deny(unsafe_code)]` policies and failing to compile cleanly to browser WebAssembly. `zekko-pq` uses finalized **NIST FIPS 204** (`fips204 = "0.5.1"`, `ML-DSA-44/65/87`) in 100% pure Rust (`246.36 KiB` gzipped `.wasm`).
- **Dual-Curve Hybrid Custody:** Supports both **`secp256k1 + ML-DSA-65/87`** (Bitcoin / Ethereum, with canonical low-S ECDSA & EIP-55 EVM address derivation) and **`Ed25519 + ML-DSA-65/87`** (Solana / Sui / Cosmos / Zekko, with strict Ed25519 verification).
- **Downgrade & Key-Substitution Proof Envelopes:** `HybridEnvelope` (`ZEKKO_ENV_V1`) binds version, `CryptoScheme`, domain tag, payload, **`classical_pk`**, and **`pq_pk`** inside a single domain-separated signing preimage, with bounded `bincode` deserialization (`2 MiB` max) and scheme-separated deterministic KDF.
- **Automated Exposure Visibility:** Offline-first CLI (`zekko-scan`) inspects repositories, manifests, PEM/SSH keys, and BTC/ETH addresses to emit **CycloneDX 1.6 CBOM** JSON, **SARIF 2.1.0** for GitHub Code Scanning, and CI policy gates (`--fail-on`, `--fail-under`) around a **Quantum Readiness Score**.
- **Full Post-Quantum Testnet Ecosystem (`v1.0.0-testnet-beta`):** Ships `zekko-testnet-node` (`zekko-testnet-1`, `redb` persistence, `AuditedSigner` faucet, constant-product AMM pools, REST/JSON-RPC 2.0/WebSocket), the unified `@zekko/provider` SDK (`window.zekko` standard + AES-256-GCM Web Vault), `@zekko/design-tokens` brand system, Chrome MV3 wallet extension, and the `apps/web` portal (Explorer, Faucet, Wallet, Swap DEX, Playground, Docs, Contribute, Status).

---

## Architecture

```mermaid
flowchart LR
    subgraph Core["Pure-Rust Core (#![deny(unsafe_code)])"]
        TYPES["zekko-types<br/>CryptoScheme · HybridEnvelope<br/>Bech32m zk1 · UTXO Types"]
        CRYPTO["zekko-crypto<br/>FIPS 204 ML-DSA (44/65/87)<br/>Ed25519 · secp256k1 · SLIP-10<br/>AuditedSigner · KAT Vectors"]
        LEDGER["zekko-ledger (Reference)<br/>redb UTXO · 256-bit SMT<br/>Kani Supply-Cap Proofs"]
        NODE["zekko-testnet-node<br/>zekko-testnet-1 · redb<br/>REST · JSON-RPC 2.0 · WS<br/>Faucet · Constant-Product AMM"]
    end

    subgraph Packages["SDKs &amp; Design System"]
        WASM["zekko-wasm (wasm32)<br/>246 KiB gzipped"]
        SDK["@zekko/pq-sdk<br/>TypeScript / Browser / Node"]
        PROV["@zekko/provider<br/>window.zekko · RPC/WS<br/>AES-256-GCM Web Vault"]
        TOKENS["@zekko/design-tokens<br/>Brandkit · W3C DTCG · Tailwind"]
    end

    subgraph Surfaces["Developer &amp; Ecosystem Surfaces"]
        SCAN["zekko-scan CLI<br/>CycloneDX 1.6 CBOM · SARIF 2.1.0"]
        WEB["apps/web (Next.js 15)<br/>Explorer · Faucet · Wallet · Swap<br/>Playground · Docs · Status"]
        EXT["apps/wallet-extension<br/>Chrome MV3 · window.zekko"]
        PLAY["apps/pq-playground<br/>Zero-Backend Browser Demo &amp; Bench"]
    end

    TYPES --> CRYPTO
    TYPES --> LEDGER
    TYPES --> SCAN
    TYPES --> NODE
    CRYPTO --> LEDGER
    CRYPTO --> NODE
    CRYPTO --> WASM
    WASM --> SDK
    SDK --> PROV
    SDK --> PLAY
    PROV --> WEB
    PROV --> EXT
    TOKENS --> WEB
    TOKENS --> EXT
    NODE --> WEB
    NODE --> EXT
```

---

## Quickstarts

### 1. Rust (`zekko-crypto` + `zekko-types`)

```rust
use zekko_crypto::agility::{verify_envelope, AgileKeypair};
use zekko_types::CryptoScheme;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    // Dual-curve hybrid for Bitcoin / Ethereum custody (secp256k1 + NIST FIPS 204 ML-DSA-65)
    let kp = AgileKeypair::generate(CryptoScheme::HybridSecp256k1MlDsa65)?;
    let envelope = kp.sign_envelope("zekko-custody-v1", b"transfer:1000:0x...")?;

    // Enforces BOTH canonical low-S secp256k1 AND ML-DSA-65 + public-key commitment
    verify_envelope(&envelope)?;
    Ok(())
}
```

### 2. TypeScript / Browser & Node WASM (`@zekko/pq-sdk`)

```bash
cd packages/pq-sdk && npm ci && npm run build:wasm && npm run build && npm test
```

```ts
import {
  initPqSdk,
  generateKeypair,
  signEnvelope,
  verifyEnvelope,
} from '@zekko/pq-sdk';

await initPqSdk();
const kp = generateKeypair('hybrid-secp256k1-mldsa65');
const envelope = signEnvelope(kp, 'zekko-custody-v1', 'transfer:1000:0x...');
const valid = verifyEnvelope(envelope); // true (zero keys leave client)
```

### 3. Quantum-Exposure & CycloneDX CBOM Scanner (`zekko-scan`)

```bash
# Emit CycloneDX 1.6 CBOM JSON
cargo run -p zekko-scan -- repo . --format cbom --out cbom.json

# Emit SARIF 2.1.0 for GitHub Code Scanning with policy threshold
cargo run -p zekko-scan -- repo . --format sarif --out results.sarif --fail-under 85

# Human-readable Markdown audit report with CI fail gate
cargo run -p zekko-scan -- repo . --format markdown --fail-on high

# Classify Bitcoin / Ethereum public keys & addresses
cargo run -p zekko-scan -- keys path/to/addresses.txt --format markdown
```

### 4. Local PQ Public Testnet Node (`zekko-testnet-1`) & Web Ecosystem

```bash
# 1. Run persistent testnet node (REST, JSON-RPC 2.0, WebSocket /ws)
ZEKKO_LISTEN=127.0.0.1:26657 ZEKKO_DATA_DIR=./target/testnet-data \
  cargo run -p zekko-testnet-node --locked

# 2. Verify liveness & chain metadata
curl -s http://127.0.0.1:26657/health
curl -s http://127.0.0.1:26657/v1/info

# 3. Run the unified web ecosystem pointed at your node
cd apps/web && NEXT_PUBLIC_ZEKKO_RPC_URL=http://127.0.0.1:26657 npm run dev
```

---

## Ecosystem and Live Configuration

Public deployment endpoints are configured at build/runtime via environment variables (no hard-coded private hosts):

| Variable | Surface | Purpose |
|---|---|---|
| `NEXT_PUBLIC_ZEKKO_RPC_URL` | `apps/web` / `@zekko/provider` | Testnet HTTP REST & JSON-RPC 2.0 base URL (e.g. Railway deployment of `zekko-testnet-node`, or `http://127.0.0.1:26657` locally); `/ws` is derived automatically. |
| `NEXT_PUBLIC_SITE_URL` | `apps/web` | Canonical public web origin for metadata, OpenGraph, and sitemap generation. |
| `ZEKKO_LISTEN` | `zekko-testnet-node` | Listen socket (`0.0.0.0:26657` default; `Dockerfile.testnet` + `railway.toml` ready). |
| `ZEKKO_DATA_DIR` | `zekko-testnet-node` | Directory for persistent `testnet.redb` database (mount Railway volume at `/data`). |
| `ZEKKO_FAUCET_COOLDOWN_SECS` | `zekko-testnet-node` | Per-IP and per-address faucet cooldown in seconds (`600` default; `0` for E2E CI). |
| `ZEKKO_CORS_ORIGINS` | `zekko-testnet-node` | Allowed CORS origins for browser clients. |

**Web Ecosystem Routes (`apps/web`):**

| Route | Purpose |
|---|---|
| `/` | Landing page with live `zekko-testnet-1` telemetry ticker and dual-curve demo |
| `/explorer` | Block explorer with `/explorer/block/[id]`, `/explorer/tx/[txid]` (local WASM proof re-verification), and `/explorer/address/[addr]` |
| `/faucet` | Rate-limited `100 tZKO + 500 tUSDC` coin dispenser backed by `AuditedSigner` |
| `/wallet` | AES-256-GCM encrypted Web Vault & Chrome Extension (`window.zekko`) wallet with local WASM signing |
| `/swap` | Constant-product AMM DEX (`tZKO-tUSDC`, `tZKO-tWBTC`) with locally signed `SwapIntent` envelopes |
| `/playground` | Hybrid Signer & Attack Lab (bit-flip, downgrade, swap-PQ-key), 7-scheme WASM Benchmark, Quantum Exposure Check |
| `/docs` | Searchable technical documentation portal (`/docs/testnet-rpc`, `/docs/cbom-scanner`, `/docs/benchmarks-and-kat`, `/docs/tokenomics`, `/docs/security-and-audit`) |
| `/contribute` | Open-source contribution hub, workspace matrix, and grant tracks |
| `/status` | Live node telemetry, monetary issuance schedule, and tokenomics transparency |

---

## Docker 60-Second Demo

Run the zero-backend WASM playground (hardened non-root Nginx, read-only container, strict CSP, `application/wasm` MIME) or the offline CBOM scanner with Docker:

```bash
# 1. Launch interactive WASM Playground on http://localhost:8080
docker compose up --build -d pq-playground

# 2. Run offline CBOM scanner against any mounted repo (read-only)
docker compose --profile cli run --rm zekko-scan

# Tear down
docker compose down
```

---

## Benchmarks

Reproducible Criterion benchmarks (`cargo bench -p zekko-crypto --bench pq_bench -- --quick`) and Node.js `v22.20.0` V8 WASM timings on Apple M3 Pro (11-core ARM64, macOS 15.6.1, `rustc 1.100.1`). Full tables, batch throughput, and honest calldata trade-offs live in [`docs/BENCHMARKS_PQ.md`](docs/BENCHMARKS_PQ.md).

| Scheme | Role | Public Key (B) | Signature (B) | Native Keygen (µs) | Native Sign (µs) | Native Verify (µs) | WASM Verify (µs) |
|---|---|---:|---:|---:|---:|---:|---:|
| `Ed25519` | Classical baseline | 32 | 64 | 9.87 | 9.75 | 26.89 | — |
| `Secp256k1Ecdsa` | Classical baseline | 33 | 64 | 16.55 | 20.47 | 39.26 | — |
| `MlDsa44` | NIST FIPS 204 Cat 2 | 1,312 | 2,420 | 66.61 | 179.92 | 54.26 | — |
| `MlDsa65` *(default)* | NIST FIPS 204 Cat 3 | 1,952 | 3,309 | 116.82 | 302.48 | 88.01 | — |
| `MlDsa87` | NIST FIPS 204 Cat 5 | 2,592 | 4,627 | 161.64 | 337.80 | 141.79 | — |
| `HybridEd25519MlDsa65` | Solana / Sui / Cosmos hybrid | 1,984 | 3,373 | 125.88 | 314.34 | 114.63 | 162.00 |
| `HybridSecp256k1MlDsa65` | Bitcoin / Ethereum hybrid | 1,985 | 3,373 | 133.99 | 312.59 | 126.95 | 304.00 |

- **WASM Bundle:** `246.36 KiB` gzipped (`786.83 KiB` raw, `wasm-opt -Oz`).
- **Single-Thread Batch Verify (`N = 100`):** `8,701.7 envelopes/sec` (`HybridEd25519MlDsa65`) · `7,819.1 envelopes/sec` (`HybridSecp256k1MlDsa65`).
- **Automated Benchmark Verification:** Run `cargo test -p zekko-crypto --test bench_smoke` or `cargo bench -p zekko-crypto --bench pq_bench -- --test`.

---

## Security Model

Full threat model and disclosure process: [`SECURITY.md`](SECURITY.md).

- **Memory Safety:** `#![deny(unsafe_code)]`, `unwrap_used = "deny"`, `expect_used = "deny"`, `panic = "deny"` workspace-wide.
- **Public-Key-Bound Envelopes & Signer Auditing:** `HybridEnvelope::signing_preimage()` binds `version`, `scheme`, `domain`, `payload`, `classical_pk`, and `pq_pk` — preventing cross-leg key substitution and scheme-downgrade attacks. `AuditedSigner` wraps hybrid signing operations with structured audit hooks (used by the testnet faucet attestation flow).
- **Strict Curve Checks:** Canonical low-S `secp256k1` (`k256`) and strict `Ed25519` (`verify_strict`), plus public/secret key consistency verification on FIPS 204 import and cross-language NIST FIPS 204 KAT vectors (`crates/zekko-crypto/tests/fips204_kat_and_vectors.rs`).
- **Key Hygiene:** `ZeroizeOnDrop` + `Zeroizing` temporaries, `0o600` Unix key files, scheme-domain-separated KDF, and AES-256-GCM with PBKDF2 (`600,000` iterations) + authenticated `additionalData` (AAD) in `apps/wallet-extension` and `@zekko/provider` Web Vault.
- **Verification Gates:** Continuous `cargo-fuzz` targets (`fuzz/`), Kani formal supply-cap proofs (`crates/zekko-ledger/kani/`), `zekko-scan` SARIF 2.1.0 + CycloneDX 1.6 CBOM gates, Playwright E2E suite (`apps/web/e2e/testnet-journey.spec.ts`), `cargo audit`, `cargo deny`, SPDX header checks, and `gitleaks`.
- **Audit Status:** Independent third-party cryptographic audit is **pending**. Use for evaluation, R&D, and pilot integrations until audited.

---

## Repository Layout

| Component | Path | Purpose |
|---|---|---|
| `zekko-types` | [`crates/zekko-types`](crates/zekko-types) | `CryptoScheme`, `HybridEnvelope` (`ZEKKO_ENV_V1`), bounded codecs, Bech32m `zk1`, UTXO types |
| `zekko-crypto` | [`crates/zekko-crypto`](crates/zekko-crypto) | Pure-Rust FIPS 204 ML-DSA (`fips204`), Ed25519/secp256k1 hybrids, `AgileKeypair`, `AuditedSigner`, SLIP-10, KAT vectors |
| `zekko-wasm` | [`crates/zekko-wasm`](crates/zekko-wasm) | `wasm-bindgen` bindings for `wasm32-unknown-unknown` |
| `zekko-scan` | [`crates/zekko-scan`](crates/zekko-scan) | Offline Quantum-Exposure CLI (`markdown`, `json`, CycloneDX 1.6 `cbom`, `sarif` 2.1.0, `--fail-on`, `--fail-under`) |
| `zekko-ledger` | [`crates/zekko-ledger`](crates/zekko-ledger) | Hardened UTXO + 256-bit SMT + Kani supply-cap reference crate |
| `zekko-testnet-node` | [`crates/zekko-testnet-node`](crates/zekko-testnet-node) | Persistent `zekko-testnet-1` node (`redb`, REST, JSON-RPC 2.0, `/ws`, `AuditedSigner` faucet, AMM pools) |
| `@zekko/pq-sdk` | [`packages/pq-sdk`](packages/pq-sdk) | Zero-dependency TypeScript/npm SDK wrapping `zekko-wasm` |
| `@zekko/design-tokens` | [`packages/design-tokens`](packages/design-tokens) | Sovereign Lattice Vault brandkit, SVG/PNG logo system, W3C DTCG tokens, Tailwind preset |
| `@zekko/provider` | [`packages/zekko-provider`](packages/zekko-provider) | Unified `window.zekko` wallet connector, typed RPC/WS client, AES-256-GCM Web Vault |
| `apps/web` | [`apps/web`](apps/web) | Next.js 15 public ecosystem: Explorer, Faucet, Wallet, Swap DEX, Playground, Docs, Contribute, Status + Playwright E2E |
| `wallet-extension` | [`apps/wallet-extension`](apps/wallet-extension) | Chrome MV3 local-signing extension (`window.zekko` provider, AES-GCM AAD vault, testnet signing) |
| `pq-playground` | [`apps/pq-playground`](apps/pq-playground) | Zero-backend standalone browser demo for dual-curve signing, attack tests, and live WASM benchmarks |
| `fuzz` & `benches` | [`fuzz/`](fuzz) · [`benches/`](benches) | libFuzzer targets and Criterion benchmark suite |

*(The earlier L1 blockchain, BFT consensus, and Plonky3/zkVM prototype is archived cleanly on branch `archive/l1-prototype-2026`.)*

---

## Local Verification Suite

```bash
./scripts/check_spdx_headers.sh
cargo fmt --all --check
cargo clippy --workspace --all-targets --all-features -- -D warnings
cargo test --workspace --all-features
cargo bench -p zekko-crypto --bench pq_bench -- --test
cargo check -p zekko-types -p zekko-crypto -p zekko-wasm --target wasm32-unknown-unknown --no-default-features --features "ml-dsa,secp256k1,wasm"

# TypeScript packages & apps
(cd packages/design-tokens && npm ci && npm run build && npm test)
(cd packages/zekko-provider && npm ci && npm run build && npm test)
(cd apps/web && npm ci && npm run typecheck && npm run build)
```

For end-to-end Playwright testing against a live local `zekko-testnet-node`:

```bash
cd apps/web && npx playwright test
# Or target a deployed URL:
PLAYWRIGHT_BASE_URL="$NEXT_PUBLIC_SITE_URL" \
NEXT_PUBLIC_ZEKKO_RPC_URL="$NEXT_PUBLIC_ZEKKO_RPC_URL" \
PLAYWRIGHT_START_SERVERS=0 \
  npx playwright test
```

---

## Documentation & License

- **Status & Gap Log:** [`STATUS.md`](STATUS.md)
- **Security & Threat Model:** [`SECURITY.md`](SECURITY.md)
- **Benchmarks:** [`docs/BENCHMARKS_PQ.md`](docs/BENCHMARKS_PQ.md)
- **Investor Memo:** [`docs/PITCH_DATA_ROOM.md`](docs/PITCH_DATA_ROOM.md)
- **Grant Proposals:** [`docs/GRANT_APPLICATIONS.md`](docs/GRANT_APPLICATIONS.md)
- **Contributing:** [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

Dual-licensed under either of [Apache License, Version 2.0](LICENSE-APACHE) or [MIT License](LICENSE-MIT) at your option.
