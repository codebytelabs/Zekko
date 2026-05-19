# Zekko — One-Page Executive Summary

> **Version:** R14-v1.0 · **Date:** 2026-05-18 · **Next update:** After R1 ships (Month 2)

---

## Tagline

**Zekko is the only L1 you can trust when quantum computers exist, regulators are watching, and you still want sub-second finality.**

---

## At a Glance

| | |
|---|---|
| **What** | UTXO-based PoS L1 with Dilithium-3 PQ signatures, Plonky3 STARK proofs, BLS-DKG encrypted mempool, and shielded transactions |
| **Stage** | 18% complete — 6 sprints production-grade, 10 sprints funded by this raise |
| **Code** | 13 Rust crates, 147 green tests, live devnet (`docker compose up`) |
| **Team** | 1 founder (solo-built S0–S17) + 3 planned hires + AI dev-agent |
| **Ask** | **$2M grants** (non-dilutive) + **$5–10M seed** (equity/SAFE) |
| **Timeline** | Mainnet in **16 months** (GRAND_PLAN2) |

---

## Problem / Solution Fit

| Problem | Zekko's Solution | Evidence |
|---------|-----------------|----------|
| Quantum threat to Ed25519/ECDSA | Dilithium-3 from genesis (S4–S5 complete) | `pqcrypto-dilithium` wired, integrated, tested |
| MEV + surveillance in plaintext mempool | BLS-DKG threshold encryption (S6 crypto done, R2 wires it) | `dkg_4_of_7_completes` passes |
| Privacy requires toxic trusted setups | Plonky3 STARKs — no trusted setup (R1 target) | Spec drafted, `sp1-backend` feature exists |
| L1s overclaim and underdeliver | `ANTI_CLAIMS.md` + honest benchmarks | 3.5/5 deep-dive review: *"most intellectually honest L1"* |

---

## Key Metrics

| Metric | Value | Source |
|--------|-------|--------|
| Tests green | 147 | `cargo test --workspace` |
| Measured TPS (serial) | 146 | `BENCHMARKS.md` v0.2 |
| Theoretical TPS ceiling | 2,000 | 1,000 tx/block ÷ 0.5s block time |
| Target TPS (post-R7) | 10,000 | Turbine + QUIC + parallel execution |
| Block time | 500 ms – 3 s | Configurable |
| BFT finality | ~3 s | Tendermint-lite consensus |
| Supply cap | 21,000,000,000,000 ZKO | Hard-coded + property-tested |
| Signature size (Dilithium-3) | 3.3 KB | `pqcrypto-dilithium` |
| PQ aggregation target | ≤200 KB/block | R3 (SNARK-of-N-sigs) |

---

## Competitive Position

**Zekko is the only chain combining:**
- ✅ Post-quantum signatures (Dilithium-3)
- ✅ STARK-proven blocks (Plonky3, no trusted setup)
- ✅ Shielded transactions (zk-UTXO)
- ✅ Encrypted mempool (MEV-resistant)
- ✅ Solana-grade TPS target (10K)
- ✅ Smart contracts (zkVM on UTXO)

**Honest gaps (being fixed):**
- STARKs today are BLAKE3 mocks → R1 ships real proofs in Month 2.
- Shielded txs have empty proof vectors → R4 ships real ZK in Month 4.
- TPS is 146 today → R7 measures parallel path in Month 7.

---

## Business Model

1. **Gas fees** — $0.001–$0.005/tx at 10K TPS capacity.
2. **Sequencer/prover market** — Permissionless STARK proof generation with 0.1% chain fee.
3. **Enterprise licensing** — White-label validators, custody SDKs, compliance APIs.
4. **Grants** — NIST, DARPA, EF, NSF SBIR for open-source crypto R&D.

---

## Token Strategy

- **Grants phase (Months 1–12):** No token. This is a feature for government and enterprise funders.
- **Post-mainnet (Month 16+):** Governance token (ZKO) for staking and fees. 21T cap, no premine, 24-month investor vesting.

---

## The Ask

| Tranche | Amount | Unlocks When |
|---------|--------|--------------|
| Grants (non-dilutive) | $2M | R1 + R2 delivered (real STARK + wired DKG) |
| Seed (equity/SAFE) | $5–10M | Public testnet live, 30+ validators (Month 9) |

---

## Contact

- **Repo:** [github.com/codebytelabs/Zekko](https://github.com/codebytelabs/Zekko)
- **Founder:** Vishnuvardhan Medara · `@codebytelabs`
- **Docs:** `README.md` · `GRAND_PLAN2.md` · `BENCHMARKS.md`

---

*"Zekko is a PhD thesis with a devnet. Whether it becomes a blockchain depends on whether anyone cares enough to fund the remaining 10 sprints."*
— Deep-dive review, 2026-05-18

**We care. Fund us. We'll prove it with code.**
