# Zekko PQ (`zekko-pq`) — Seed Investor Data Room Memo

> **Company / Project:** Zekko PQ (`zekko-pq`)  
> **Stage:** Seed · **Target Raise:** $2.5M · **License:** MIT OR Apache-2.0 (Open-Core)  
> **Live Web Ecosystem:** [zekko-web-teal.vercel.app](https://zekko-web-teal.vercel.app) · **Testnet RPC (Provisioned):** `https://zekko-testnet-node-production.up.railway.app` *(pending Railway GitHub App authorization for first container build)*  
> **Contact:** `codebyte.devs@gmail.com` · **Repository:** [github.com/codebytelabs/Zekko](https://github.com/codebytelabs/Zekko)

---

## 1. Why Now

1. **Dec 2, 2026 NSA / CISA Urgent PQC Advisory & Big Tech Joint Statement:** Federal and enterprise cryptographic guidance accelerated mandatory post-quantum migration timelines across 2027–2030 compliance gates.
2. **$30B+ Quantum-Vulnerable Custody Exodus:** Exposed classical public keys (`secp256k1` / `Ed25519`) in long-lived institutional wallets, multisigs, and custody APIs face immediate "harvest now, forge later" risk as migration windows compress.
3. **Capital Validation in PQC Custody & Migration:** Institutional investors are actively backing PQC infrastructure rounds (e.g., **Q.security** $11.5M Seed, **QIZ Security** $17M Seed, **pQCee** $3.9M Seed).

---

## 2. The Problem

Wallets, exchanges, and digital-asset custodians cannot simply "drop in" NIST FIPS 204 (`ML-DSA`) today:
- **C-FFI / Round-3 Lock-In:** Legacy bindings (`pqcrypto-dilithium`) wrap PQClean C code, failing `#![deny(unsafe_code)]` policies and **failing to compile to browser WebAssembly (`wasm32-unknown-unknown`)**.
- **Missing Dual-Curve Hybrid Custody:** Custodians need **simultaneous** `secp256k1 + ML-DSA-65` (Bitcoin/Ethereum) and `Ed25519 + ML-DSA-65` (Solana/Sui/Cosmos) verification inside domain-separated, downgrade-resistant envelopes.
- **Zero Automated Exposure Visibility:** Engineering teams lack an offline-first CLI that scans repositories and key inventories to emit **CycloneDX CBOM** reports and a **Quantum Readiness Score** in CI.

---

## 3. Solution & Verifiable Artifacts

`zekko-pq` ships a complete, pure-Rust + WebAssembly + TypeScript stack today:

| Artifact | Path | Capability |
|---|---|---|
| **Core Hybrid Crypto** | [`crates/zekko-crypto`](../crates/zekko-crypto) | Pure-Rust `fips204 = "0.5.1"` (ML-DSA-44/65/87) + `ed25519-dalek` + `k256` (`#![deny(unsafe_code)]`, `zeroize`) |
| **WASM + TypeScript SDK** | [`packages/pq-sdk`](../packages/pq-sdk) | `@zekko/pq-sdk` (`246.36 KiB` gzipped `.wasm`), zero C-FFI, browser & Node.js |
| **CBOM Exposure Scanner** | [`crates/zekko-scan`](../crates/zekko-scan) | Offline `zekko-scan repo` / `zekko-scan keys` emitting CycloneDX CBOM JSON & Markdown reports |
| **Chrome MV3 Wallet** | [`apps/wallet-extension`](../apps/wallet-extension) | Local-signing browser extension using `@zekko/pq-sdk` with zero server key transmission |
| **WASM Playground** | [`apps/pq-playground`](../apps/pq-playground) | Zero-backend browser demo for keygen, dual-curve sign/verify, and live WASM timing |
| **Reference Ledger** | [`crates/zekko-ledger`](../crates/zekko-ledger) | Hardened UTXO + 256-bit SMT + Kani supply-cap formal verification harnesses |

### Measured Performance ([`docs/BENCHMARKS_PQ.md`](BENCHMARKS_PQ.md))
Measured via Criterion on Apple M3 Pro (`rustc 1.100.1`):
- **`HybridEd25519MlDsa65`:** `125.88 µs` keygen · `314.34 µs` sign · `114.63 µs` verify (`8,701.7 envelopes/sec` single-thread batch)
- **`HybridSecp256k1MlDsa65`:** `133.99 µs` keygen · `312.59 µs` sign · `126.95 µs` verify (`7,819.1 envelopes/sec` single-thread batch)
- **WASM Footprint:** `246.36 KiB` gzipped (`zekko_wasm_bg.wasm`)

*(Honest disclosure: External cryptographic audit is pending; all benchmarks and CI checks are reproducible from source.)*

---

## 4. Business Model (Open-Core + Enterprise Services)

1. **Free Open-Source Wedge (`MIT OR Apache-2.0`):** `zekko-crypto`, `@zekko/pq-sdk`, and `zekko-scan` CLI drive developer adoption across wallets, exchanges, and L2s.
2. **Enterprise Custody SKU (Annual Subscription):**
   - HSM / MPC enclave adapters (AWS CloudHSM, Fireblocks/Fordefi/BitGo policy hooks)
   - Continuous CBOM monitoring & CI/CD policy gates for 2027–2030 compliance
   - Automated key-rotation orchestration & immutable compliance audit logs
3. **PQC Migration Retainers ($5k–$25k / engagement):** Hands-on architecture, CBOM inventory, and hybrid envelope integration for institutional custodians and protocols.

---

## 5. Market Comparables

| Company | Round | Lead / Notable Investors | Focus |
|---|---|---|---|
| **Q.security** | $11.5M Seed | Castle Island Ventures, Coinbase Ventures | Post-quantum crypto custody & key management |
| **QIZ Security** | $17M Seed | Bessemer Venture Partners, Merlin Ventures | Enterprise post-quantum migration & cryptographic agility |
| **pQCee** | $3.9M Seed | SGInnovate | Post-quantum cryptography hardware/software migration |

---

## 6. Use of Funds ($2.5M Seed)

- **45% Engineering:** Complete Enterprise HSM/MPC adapters, continuous CBOM SaaS control plane, and multi-chain Account Abstraction (`ERC-4337` / `EIP-7702`) verifiers.
- **25% Independent Security Audits:** Third-party cryptographic & implementation audit of `zekko-crypto`, `zekko-wasm`, and `@zekko/pq-sdk`.
- **30% GTM & Design Partners:** Convert initial PQC migration retainers into annual Enterprise Custody SKU contracts.
