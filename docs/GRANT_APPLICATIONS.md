# Zekko PQ (`zekko-pq`) — FOSS Grant Applications Pack

> **Scope:** Purely open-source (`MIT OR Apache-2.0`) critical cryptographic public goods — zero L1 token, zero consensus network.  
> **Evidence Base:** [`README.md`](../README.md) · [`STATUS.md`](../STATUS.md) · [`docs/BENCHMARKS_PQ.md`](BENCHMARKS_PQ.md) · [`SECURITY.md`](../SECURITY.md)

---

## 1. NLnet Foundation (NGI0 Core / Open Internet Stack)

**Target Ask:** €50,000  
**Project Title:** *Zekko PQ: Pure-Rust, Zero-C-FFI NIST FIPS 204 Hybrid Signing & Browser WASM Tooling*

### Problem & Public-Good Gap
Open-source wallets, identity agents, and web applications migrating to NIST FIPS 204 (`ML-DSA`) currently rely on C-FFI bindings (`pqcrypto-dilithium`) that cannot compile cleanly to browser WebAssembly (`wasm32-unknown-unknown`) and introduce memory-safety risks. Furthermore, teams lack an offline-first CLI to inventory quantum-vulnerable keys and emit **CycloneDX CBOM** reports.

### Proposed Milestones (4 Months)
1. **M1 — Hardened `zekko-crypto` & `zekko-wasm` (`v0.2`):** Independent test-vector alignment against NIST ACVP FIPS 204 KATs, deterministic SLIP-10/BIP-32-style PQ derivation, and `no_std` auditability.
2. **M2 — `@zekko/pq-sdk` & Browser Extension Reference:** Published npm package (`246.36 KiB` gzipped `.wasm`) + open-source Chrome MV3 reference wallet (`apps/wallet-extension`) demonstrating local-only key custody.
3. **M3 — `zekko-scan` CycloneDX 1.6 CBOM Expansion:** Expand AST/dependency rules for Rust, TypeScript/JS, Go, and Python repositories.
4. **M4 — Documentation & Reproducible Benchmarks:** Public tutorial suite, Fuzz/Kani CI reproducibility, and developer migration guide.

---

## 2. Sovereign Tech Fund (STF)

**Target Ask:** €75,000 – €120,000  
**Project Title:** *Hardening Pure-Rust Post-Quantum Hybrid Cryptography & CBOM Exposure Tooling as Critical Digital Infrastructure*

### Why Critical Infrastructure Needs This
European and global digital-infrastructure maintainers face mandatory 2027–2030 post-quantum transition deadlines. `zekko-pq` provides a memory-safe (`#![deny(unsafe_code)]`, `unwrap_used = "deny"`, `panic = "deny"`), C-FFI-free Rust foundation (`fips204 = "0.5.1"`, `ed25519-dalek`, `k256`) with:
- **Downgrade-resistant `HybridEnvelope` (`ZEKKO_ENV_V1`):** Enforces conjunction (AND) verification of classical + FIPS 204 signatures with domain separation and low-S ECDSA normalization.
- **Automated Supply-Chain Hygiene:** `cargo-audit`, `cargo-deny`, `gitleaks`, nightly `cargo-fuzz` libFuzzer targets (`fuzz/`), and Kani bounded model checking (`crates/zekko-ledger`).
- **Offline CBOM Scanner (`zekko-scan`):** Enables maintainers to audit repositories and key inventories without sending source code or keys to external SaaS APIs.

### Deliverables
1. **Third-Party Cryptographic & Implementation Audit:** Fund an independent review of `zekko-crypto` (`HybridEnvelope`, `AgileKeypair`, `zeroize` hygiene) and `zekko-wasm`.
2. **Hardware/PKCS#11 & Key-Rotation Interfaces:** Standardize traits for HSM/smartcard hybrid signing and automated key-rotation manifests.
3. **Long-Term Maintenance & Fuzzing Corpus:** Expand `cargo-fuzz` targets and publish a reproducible security advisory & CVE response process (`SECURITY.md`).

---

## 3. Ethereum Foundation — Ecosystem Support Program (EF ESP / PQ Wishlist)

**Target Ask:** $60,000  
**Project Title:** *`zekko-pq`: Pure-Rust & WASM `secp256k1 + ML-DSA-65` Hybrid Signing SDK for Ethereum Wallets & EIP-8051 / ERC-4337 Tooling*

### Alignment with EF Post-Quantum Priorities
Ethereum's post-quantum roadmap requires practical, browser-compatible client tooling for wallets, Account Abstraction (`ERC-4337` / `EIP-7702`) bundlers, and off-chain co-signers long before L1 consensus changes finalize.

### What `zekko-pq` Already Ships Today
- **Pure-Rust `HybridSecp256k1MlDsa65`:** `133.99 µs` keygen, `312.59 µs` sign, `126.95 µs` verify (`7,819.1 envelopes/sec` single-thread batch on Apple M3 Pro; see [`docs/BENCHMARKS_PQ.md`](BENCHMARKS_PQ.md)).
- **Browser-Ready WASM (`@zekko/pq-sdk`):** `246.36 KiB` gzipped `.wasm` with zero C-FFI, running in Chrome MV3 (`apps/wallet-extension`) and interactive browser playground (`apps/pq-playground`).
- **Honest Calldata & Batching Analysis:** Documented trade-offs for 3,373-byte hybrid signatures in ERC-4337 paymasters, L2 blobspace, and off-chain co-signing.

### Grant Scope (3–4 Months)
1. **EIP-712 / Typed-Data Hybrid Envelope Adapter:** Clean TypeScript & Rust helpers for signing Ethereum typed data inside `HybridEnvelope` (`secp256k1` + `ML-DSA-65`).
2. **ERC-4337 UserOperation Off-Chain Co-Signer Reference:** Open-source bundler/paymaster verification example demonstrating sub-15 ms batch verification of 100 hybrid approvals.
3. **EIP-8051 / PQ Interop Test Vectors:** Publish cross-language JSON test vectors (`zekko-types` <-> `@zekko/pq-sdk`) for Ethereum PQ client interop testing.
