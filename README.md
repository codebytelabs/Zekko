<p align="center">
  <img src="docs/assets/logo/zekko-logo-256.png" alt="Zekko PQ" width="140" height="140">
</p>

<h1 align="center">Zekko PQ (<code>zekko-pq</code>)</h1>

<p align="center">
  <strong>Pure-Rust &amp; WebAssembly Post-Quantum Hybrid Custody SDK (NIST FIPS 204 ML-DSA + secp256k1 / Ed25519) &amp; CycloneDX CBOM Quantum-Exposure Scanner</strong>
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
  <a href="#quickstarts">Quickstarts</a> ·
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
- **Automated Exposure Visibility:** Offline-first CLI (`zekko-scan`) inspects repositories, manifests, PEM/SSH keys, and BTC/ETH addresses to emit **CycloneDX 1.6 CBOM** JSON and a CI-enforceable **Quantum Readiness Score**.

---

## Architecture

```mermaid
flowchart LR
    subgraph Core["Pure-Rust Core (#![deny(unsafe_code)])"]
        TYPES["zekko-types<br/>CryptoScheme · HybridEnvelope<br/>Bech32m zk1 · UTXO Types"]
        CRYPTO["zekko-crypto<br/>FIPS 204 ML-DSA (44/65/87)<br/>Ed25519 · secp256k1 · SLIP-10<br/>AgileKeypair · ZeroizeOnDrop"]
        LEDGER["zekko-ledger (Reference)<br/>redb UTXO · 256-bit SMT<br/>Kani Supply-Cap Proofs"]
    end

    subgraph Surfaces["Developer & Custody Surfaces"]
        WASM["zekko-wasm (wasm32)<br/>246 KiB gzipped"]
        SDK["@zekko/pq-sdk<br/>TypeScript / Browser / Node"]
        SCAN["zekko-scan CLI<br/>Repo &amp; Key Exposure -> CycloneDX CBOM"]
        EXT["apps/wallet-extension<br/>Chrome MV3 · Local WASM · AES-GCM AAD"]
        PLAY["apps/pq-playground<br/>Zero-Backend Browser Demo &amp; Bench"]
    end

    TYPES --> CRYPTO
    TYPES --> LEDGER
    TYPES --> SCAN
    CRYPTO --> LEDGER
    CRYPTO --> WASM
    WASM --> SDK
    SDK --> EXT
    SDK --> PLAY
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

# Human-readable Markdown audit report with CI fail gate
cargo run -p zekko-scan -- repo . --format markdown --fail-on high

# Classify Bitcoin / Ethereum public keys & addresses
cargo run -p zekko-scan -- keys path/to/addresses.txt --format markdown
```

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
- **Public-Key-Bound Envelopes:** `HybridEnvelope::signing_preimage()` binds `version`, `scheme`, `domain`, `payload`, `classical_pk`, and `pq_pk` — preventing cross-leg key substitution and scheme-downgrade attacks.
- **Strict Curve Checks:** Canonical low-S `secp256k1` (`k256`) and strict `Ed25519` (`verify_strict`), plus public/secret key consistency verification on FIPS 204 import.
- **Key Hygiene:** `ZeroizeOnDrop` + `Zeroizing` temporaries, `0o600` Unix key files, scheme-domain-separated KDF, and AES-256-GCM with PBKDF2 (`600,000` iterations) + authenticated `additionalData` (AAD) in `apps/wallet-extension`.
- **Verification Gates:** Continuous `cargo-fuzz` targets (`fuzz/`), Kani formal supply-cap proofs (`crates/zekko-ledger/kani/`), `cargo audit`, `cargo deny`, and `gitleaks`.
- **Audit Status:** Independent third-party cryptographic audit is **pending**. Use for evaluation, R&D, and pilot integrations until audited.

---

## Repository Layout

| Component | Path | Purpose |
|---|---|---|
| `zekko-types` | [`crates/zekko-types`](crates/zekko-types) | `CryptoScheme`, `HybridEnvelope` (`ZEKKO_ENV_V1`), bounded codecs, Bech32m `zk1`, UTXO types |
| `zekko-crypto` | [`crates/zekko-crypto`](crates/zekko-crypto) | Pure-Rust FIPS 204 ML-DSA (`fips204`), Ed25519/secp256k1 hybrids, `AgileKeypair`, SLIP-10 |
| `zekko-wasm` | [`crates/zekko-wasm`](crates/zekko-wasm) | `wasm-bindgen` bindings for `wasm32-unknown-unknown` |
| `zekko-scan` | [`crates/zekko-scan`](crates/zekko-scan) | Offline Quantum-Exposure & CycloneDX 1.6 CBOM Scanner CLI |
| `zekko-ledger` | [`crates/zekko-ledger`](crates/zekko-ledger) | Hardened UTXO + 256-bit SMT + Kani supply-cap reference crate |
| `@zekko/pq-sdk` | [`packages/pq-sdk`](packages/pq-sdk) | Zero-dependency TypeScript/npm SDK wrapping `zekko-wasm` |
| `wallet-extension` | [`apps/wallet-extension`](apps/wallet-extension) | Chrome MV3 local-signing extension (`connect-src 'none'`, AES-GCM AAD vault) |
| `pq-playground` | [`apps/pq-playground`](apps/pq-playground) | Zero-backend browser demo for dual-curve signing, attack tests, and live WASM benchmarks |
| `fuzz` & `benches` | [`fuzz/`](fuzz) · [`benches/`](benches) | libFuzzer targets and Criterion benchmark suite |

*(The earlier L1 blockchain, BFT consensus, and Plonky3/zkVM prototype is archived cleanly on branch `archive/l1-prototype-2026`.)*

---

## Local Verification Suite

```bash
cargo fmt --all --check
cargo clippy --workspace --all-targets --all-features -- -D warnings
cargo test --workspace --all-features
cargo bench -p zekko-crypto --bench pq_bench -- --test
cargo check -p zekko-types -p zekko-crypto -p zekko-wasm --target wasm32-unknown-unknown --no-default-features --features "ml-dsa,secp256k1,wasm"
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
