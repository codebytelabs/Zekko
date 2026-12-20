# Zekko PQ (`zekko-pq`) — Proposed Funding Scopes

> **Status:** Draft proposed funding scopes only. **No grant or funding award is confirmed.** Timelines are intentionally omitted until funding is committed.
> **Scope:** Open-source (`MIT OR Apache-2.0`) cryptographic tooling and offline inventory — no token sale, no production custody launch.
> **Evidence Base:** [`README.md`](../README.md) · [`STATUS.md`](../STATUS.md) · [`docs/BENCHMARKS_PQ.md`](BENCHMARKS_PQ.md) · [`SECURITY.md`](../SECURITY.md)

---

## 1. NLnet Foundation (NGI0 Core / Open Internet Stack)

**Target request · award not confirmed:** €50,000
**Proposed Scope Title:** *Pure-Rust, Zero-C-FFI ML-DSA Hybrid Signing, Browser WASM Tooling &amp; Offline CBOM Scanner*

### Problem Statement
Open-source wallets, identity agents, and web applications evaluating NIST FIPS 204 (`ML-DSA`) often depend on C-FFI bindings that complicate `wasm32-unknown-unknown` builds and memory-safety policies. Teams also need an offline-first CLI to inventory recognized cryptographic usage and emit CycloneDX 1.6 CBOM and SARIF 2.1.0 artifacts for review.

### Proposed Work Items (Unfunded / Not Committed)
1. Independent test-vector alignment against NIST ACVP FIPS 204 KATs and `no_std` auditability review.
2. Verified package distribution for `@zekko/pq-sdk` (`246.36 KiB` gzipped `.wasm`) and Chrome MV3 evaluation wallet example (`apps/wallet-extension`).
3. Expanded `zekko-scan` rules across Rust, TypeScript/JS, Go, and Python repositories with pinned schema validation.
4. Reproducible benchmarks and developer migration documentation.

---

## 2. Sovereign Tech Fund (STF)

**Target request · award not confirmed:** €75,000 – €120,000
**Proposed Scope Title:** *Hardening Pure-Rust Post-Quantum Hybrid Cryptography &amp; Offline CBOM Tooling*

### Technical Context
`zekko-pq` enforces `#![deny(unsafe_code)]`, `unwrap_used = "deny"`, `expect_used = "deny"`, and `panic = "deny"` in non-test code using `fips204 = "0.5.1"`, `ed25519-dalek`, and `k256`. ML-DSA is standardized in NIST FIPS 204; Zekko is not represented as a FIPS-validated module. Independent third-party audit is pending.

### Proposed Work Items (Unfunded / Not Committed)
1. Fund an independent third-party cryptographic and implementation audit of `zekko-crypto` (`HybridEnvelope`, `AgileKeypair`, `zeroize` hygiene) and `zekko-wasm`.
2. Define hardware/PKCS#11 signer traits and key-rotation manifest formats.
3. Expand `cargo-fuzz` targets and maintain documented security advisory response workflows ([`SECURITY.md`](../SECURITY.md)).

---

## 3. Ethereum Foundation — Ecosystem Support Program (EF ESP / PQ Wishlist)

**Target request · award not confirmed:** $60,000
**Proposed Scope Title:** *`secp256k1 + ML-DSA-65` Hybrid Signing Tooling for Wallets &amp; ERC-4337 / EIP-8051 Evaluation*

### Current Measured Baseline (`docs/BENCHMARKS_PQ.md`)
- `HybridSecp256k1MlDsa65` on **Apple M3 Pro (11 cores, 18 GiB RAM, macOS 15.6.1, `rustc 1.100.1`)**: `133.99 µs` keygen, `312.59 µs` sign, `126.95 µs` native verify (`7,819.1 envelopes/sec` single-thread batch, `N = 100`). Standalone signature verification only — not consensus, finality, or audit evidence.
- Browser/Node WASM (`@zekko/pq-sdk`, source preview): `246.36 KiB` gzipped `.wasm`, `304.00 µs` verify in Node.js `v22.20.0` on Apple M3 Pro.
- Signature size trade-off: `3,373 B` hybrid signatures are unsuitable for direct L1 calldata without paymasters, blobspace, or aggregation.

### Proposed Work Items (Unfunded / Not Committed)
1. EIP-712 typed-data `HybridEnvelope` adapter (`secp256k1` + `ML-DSA-65`).
2. ERC-4337 off-chain co-signer verification example.
3. Cross-language interop test vectors (`zekko-types` ↔ `@zekko/pq-sdk`).
