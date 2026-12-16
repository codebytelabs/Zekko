# Zekko Path C — Burst-Dev Master Plan
**Product:** Zekko PQ Custody & Migration Kit (`zekko-pq`) — Pure-Rust + WASM + TypeScript Post-Quantum Hybrid Signing SDK & Quantum-Exposure Scanner  
**Target Window:** 10–12 calendar days (3 parallel burst devs / coding agents) -> OSS Launch & Investor/Grant Pitch (Jan 2027)  
**Trigger:** Dec 2, 2026 NSA/CISA urgent PQC advisory + \$30B+ quantum-vulnerable BTC movement + active PQC seed rounds (Q.security \$11.5M, QIZ \$17M, pQCee \$3.9M).

---

## 1. Non-Negotiable Engineering Rules (All Burst Devs)

1. **Zero C-FFI in Core Crypto:** Replace `pqcrypto-dilithium` (PQClean C bindings, Round-3) with pure-Rust **`fips204 = "0.5.1"`** (NIST FIPS 204 finalized ML-DSA-44/65/87, `#![no_std]`, WASM-safe).
2. **Exact FIPS 204 Byte Lengths (Do Not Reuse Legacy 3293):**
   - `ML-DSA-44`: pk = `1312` B, sk = `2560` B, sig = `2420` B
   - `ML-DSA-65`: pk = `1952` B, sk = `4032` B, sig = `3309` B *(default)*
   - `ML-DSA-87`: pk = `2592` B, sk = `4896` B, sig = `4627` B
3. **Workspace Safety Lints Stay Enforced:** `#![deny(unsafe_code)]`, `unwrap_used = "deny"`, `expect_used = "deny"`, `panic = "deny"` in non-test code.
4. **Zero Stubs or Fake Verifiers:** No placeholder AIRs, no XOR encryption with public keys, no `assert!(true)` Kani harnesses, no `MockProver` fuzz targets. If a feature is not real, delete it.
5. **Exclusive File Ownership:** Never edit files outside your ticket's **Owned Files** list. If you discover a missing type in another crate, stop and flag the blocking ticket.
6. **Definition of Done (Every Ticket):** Ticket's exact verification commands pass locally with exit code `0`, zero warnings (`-D warnings`), and clean `git diff`.

---

## 2. Wave Execution DAG

```mermaid
flowchart TD
    W0["Wave 0 (Day 1)<br/>W0-01: Archive L1 & Strip 70% Bloat"]

    subgraph Wave1["Wave 1 (Days 2-3 · 3 Parallel Devs)"]
        W1_01["W1-01<br/>Pure-Rust FIPS-204 ML-DSA<br/>(crates/zekko-crypto)"]
        W1_02["W1-02<br/>Crypto-Agile Wire Types<br/>(crates/zekko-types)"]
        W1_03["W1-03<br/>Harden Reference Ledger<br/>(crates/zekko-ledger)"]
    end

    subgraph Wave2["Wave 2 (Days 4-5 · 2 Parallel Devs)"]
        W2_01["W2-01<br/>Dual-Curve Hybrid Signer<br/>Ed25519+ML-DSA & secp256k1+ML-DSA"]
        W2_02["W2-02<br/>Quantum-Exposure & CBOM CLI<br/>(crates/zekko-scan)"]
    end

    subgraph Wave3["Wave 3 (Days 6-8 · 3 Parallel Devs)"]
        W3_01["W3-01<br/>WASM Crate + @zekko/pq-sdk<br/>(crates/zekko-wasm, packages/pq-sdk)"]
        W3_02["W3-02<br/>Native Rust Benchmarks<br/>(benches/pq_bench.rs)"]
        W3_03["W3-03<br/>Hardened CI + Real Fuzz/Kani<br/>(.github/workflows, fuzz/)"]
    end

    subgraph Wave4["Wave 4 (Days 9-11 · 3 Parallel Devs)"]
        W4_01["W4-01<br/>Local WASM Wallet Extension<br/>(apps/wallet-extension)"]
        W4_02["W4-02<br/>WASM Bench + Interactive Playground<br/>(apps/pq-playground)"]
        W4_03["W4-03<br/>OSS Docs + Investor/Grant Pack<br/>(README, STATUS, docs/, seed/)"]
    end

    W0 --> W1_01 & W1_02 & W1_03
    W1_01 & W1_02 --> W2_01
    W1_02 --> W2_02
    W2_01 --> W3_01 & W3_02
    W1_01 & W1_03 & W2_01 & W2_02 --> W3_03
    W3_01 --> W4_01
    W3_01 & W3_02 --> W4_02
    W2_02 & W3_02 & W3_03 --> W4_03
```

---

## 3. Target Workspace Architecture (After Wave 0–4)

```text
Zekko/
├── Cargo.toml                      # Clean 6-member Rust workspace (down from 18!)
├── crates/
│   ├── zekko-types/                # CryptoScheme, HybridEnvelope, Bech32m zk1, UTXO types
│   ├── zekko-crypto/               # Pure-Rust FIPS-204 ML-DSA + Ed25519/secp256k1 Hybrid + SLIP-10
│   ├── zekko-wasm/                 # wasm-bindgen bindings (wasm32-unknown-unknown)
│   ├── zekko-scan/                 # Quantum-Exposure & CycloneDX CBOM Scanner CLI
│   └── zekko-ledger/               # Fixed UTXO + 256-bit SMT + Kani supply-cap reference crate
├── fuzz/                           # Real libFuzzer targets (ML-DSA verify, HybridEnvelope, ledger)
├── benches/pq_bench.rs             # Criterion benchmarks (native latency & byte sizes)
├── packages/pq-sdk/                # @zekko/pq-sdk TypeScript/npm wrapper around zekko-wasm
├── apps/
│   ├── wallet-extension/           # Chrome MV3 extension using local @zekko/pq-sdk WASM (zero server keys)
│   └── pq-playground/              # Zero-backend browser demo: keygen, dual-curve sign/verify, live timing
├── .github/workflows/ci.yml        # Single strict CI (Rust, WASM, TS, audit, deny, Kani)
├── docs/plans/                     # This master plan + burst-dev ticket specs
└── seed/                           # /seed-investor-finder Form D + ranked investor JSON
```

---

## 4. Master Ticket Matrix & Exclusive File Ownership

| Ticket | Wave | Blocked By | Est. Effort | Owned Files (Exclusive) | Spec File |
|---|---|---|---|---|---|
| **W0-01** | 0 | None | 0.5d | Root `Cargo.toml`, git branches, deletions of dead L1 crates/apps/infra | [W0-01.md](./tickets/W0-01.md) |
| **W1-01** | 1 | W0-01 | 1.5d | `crates/zekko-crypto/{Cargo.toml,src/lib.rs,src/mldsa.rs,src/signing.rs}` | [W1-01.md](./tickets/W1-01.md) |
| **W1-02** | 1 | W0-01 | 1d | `crates/zekko-types/{Cargo.toml,src/**}` | [W1-02.md](./tickets/W1-02.md) |
| **W1-03** | 1 | W0-01 | 1.5d | `crates/zekko-ledger/{Cargo.toml,src/**,tests/**,kani/**}` | [W1-03.md](./tickets/W1-03.md) |
| **W2-01** | 2 | W1-01, W1-02 | 2d | `crates/zekko-crypto/src/{hybrid.rs,hybrid_secp256k1.rs,agility.rs}` | [W2-01.md](./tickets/W2-01.md) |
| **W2-02** | 2 | W1-02 | 2d | `crates/zekko-scan/**` | [W2-02.md](./tickets/W2-02.md) |
| **W3-01** | 3 | W2-01 | 2d | `crates/zekko-wasm/**`, `packages/pq-sdk/**` | [W3-01.md](./tickets/W3-01.md) |
| **W3-02** | 3 | W2-01 | 1d | `benches/pq_bench.rs`, `docs/BENCHMARKS_PQ.md` | [W3-02.md](./tickets/W3-02.md) |
| **W3-03** | 3 | W1-01, W1-03, W2-01, W2-02 | 1.5d | `.github/workflows/**`, `fuzz/**`, `deny.toml` | [W3-03.md](./tickets/W3-03.md) |
| **W4-01** | 4 | W3-01 | 2d | `apps/wallet-extension/**` | [W4-01.md](./tickets/W4-01.md) |
| **W4-02** | 4 | W3-01, W3-02 | 1.5d | `apps/pq-playground/**` | [W4-02.md](./tickets/W4-02.md) |
| **W4-03** | 4 | W2-02, W3-02, W3-03 | 1.5d | `README.md`, `STATUS.md`, `SECURITY.md`, `docs/PITCH_DATA_ROOM.md`, `seed/**` | [W4-03.md](./tickets/W4-03.md) |

---

## 5. Pinned Dependency Versions (Verified on crates.io Dec 2026)

| Crate / Package | Version | Purpose |
|---|---|---|
| `fips204` | `"0.5.1"` | Pure-Rust NIST FIPS 204 ML-DSA-44/65/87 (`#![no_std]`, WASM-safe) |
| `k256` | `"0.14.0"` | Pure-Rust secp256k1 ECDSA + Schnorr (BTC/ETH hybrid support) |
| `ed25519-dalek` | `"2"` | Pure-Rust Ed25519 (Solana/Sui/Cosmos/Zekko hybrid support) |
| `wasm-bindgen` | `"0.2.130"` | Rust <-> JS/TS WebAssembly bindings |
| `getrandom` | `"0.2"` (`js`) / `"0.3"` (`wasm_js`) | Browser CSPRNG (`crypto.getRandomValues`) for WASM keygen |
| `zeroize` | `"1"` (`zeroize_derive`) | Automatic memory zeroing for all secret keys |
| `clap` | `"4"` (`derive`) | `zekko-scan` CLI |
| `serde` / `serde_json` | `"1"` | Canonical JSON / CBOM serialization |

---

## 6. How to Dispatch Burst Devs

1. Run **W0-01** first on a fresh branch `refactor/pq-sdk` (after archiving current dirty tree to `archive/l1-prototype-2026`). Merge W0-01 to `refactor/pq-sdk`.
2. For each wave `N`, spawn 1 dev/agent per ticket on branch `feat/wN-XX` branched from `refactor/pq-sdk`.
3. Hand each dev **only**:
   - Link to this Master Plan (`Section 1` rules + `Section 5` versions)
   - Their single ticket file `docs/plans/tickets/WN-XX.md`
4. Gate wave merge: every ticket PR in Wave `N` must pass its own verification commands before starting Wave `N+1`.
5. After Wave 4 merges, tag `v0.1.0-pq-sdk`, open-source publicly, and execute investor/grant outreach from `W4-03`.
