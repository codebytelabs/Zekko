# NIST Post-Quantum Cryptography Grant Application — 2026

> **Project Title:** Zekko: A Post-Quantum-Native Layer-1 Blockchain with Dilithium-3 Signatures and Plonky3 STARK Proofs  
> **Applicant:** Zekko Labs (open-source project, github.com/codebytelabs/Zekko)  
> **Principal Investigator:** Vishnuvardhan Medara, Founding Engineer  
> **Requested Amount:** $500,000  
> **Duration:** 12 months  
> **Submission Date:** 2026-05-18

---

## 1. Executive Summary

Zekko is building the first Layer-1 blockchain designed from genesis with post-quantum (PQ) cryptography as a first-class primitive, not a retrofit. Our consensus layer verifies Dilithium-3 (NIST FIPS 204) signatures for every validator vote and user transaction. Our proof system uses Plonky3 STARKs — transparent, no-trusted-setup proofs that are naturally PQ-secure because they rely only on hash functions and finite-field arithmetic, not elliptic-curve pairings vulnerable to Shor's algorithm.

This grant will fund the transition from "PQ-ready scaffolding" to "PQ-native production": real Plonky3 AIR circuits for UTXO state transitions, Dilithium signature aggregation to solve the 3.3KB-per-signature bandwidth problem, and a public testnet that proves PQ security at 10,000+ TPS.

**Why NIST should care:**
- CNSA 2.0 mandates PQ migration by 2030 for US government systems.
- NSM-10 directs federal agencies to begin procurement of PQ-capable infrastructure.
- No existing L1 (Bitcoin, Ethereum, Solana) is PQ-native; all require contentious hard forks.
- Zekko offers a *clean-slate* PQ ledger that government RFPs can adopt without upgrade risk.

---

## 2. Technical Approach

### 2.1 Dilithium-3 in Consensus (Complete — S4–S5)

**Current state:**
- `zekko-crypto` crate wires `pqcrypto-dilithium` for key generation, signing, and verification.
- Address format supports three signature versions: Ed25519 (legacy), Hybrid (Ed25519+Dilithium), Dilithium-only (target).
- Ledger integration tests pass: `TxKind::Transfer` with Dilithium-3 signatures is validated end-to-end.
- Validator votes in `BftConsensus` carry Dilithium-3 signatures.

**Gap:** Per-signature size is 3.3KB. At 1,000 tx/block, signature bandwidth alone is 3.3MB/block. Without aggregation, the chain cannot scale.

### 2.2 Dilithium Aggregation via SNARK-of-N-Sigs (R3 — Month 3–4)

**Approach:** We will build a Plonky3 AIR circuit (`crates/zekko-stark/src/air/dilithium_air.rs`) that verifies N Dilithium-3 signatures in a single STARK proof. The circuit checks:
1. Each signature is a valid Dilithium-3 signature under its public key.
2. The set of public keys matches the current validator set root.
3. The message signed is the block hash at the correct height.

**Expected result:** 1,000 validator signatures → 1 aggregate proof ≤50KB, verifiable in <100ms.

**Fallback:** If SNARK-of-N-sigs proves too complex within 4 weeks, we commit to a hash-tree + Merkle inclusion approach for validator sigs (lower compression, but guaranteed to ship).

### 2.3 Plonky3 STARKs for UTXO State Transitions (R1 — Month 1–2)

**Current state:** STARK proofs are BLAKE3 digests (mock). The `sp1-backend` feature exists but uses a stub verifier.

**Approach:**
1. Define a Plonky3 AIR for `Tx::Transfer`: value conservation, range proofs, and tx-hash binding.
2. Integrate the Plonky3 prover into `zekko-stark` and the verifier into `zekko-consensus`.
3. Acceptance: `cargo test -p zekko-stark plonky3_e2e` passes with a real proof (<2s prove, <50ms verify on M3 Pro).

**PQ relevance:** STARKs use only hash functions (BLAKE3, Keccak) and finite-field operations. They do not depend on elliptic-curve discrete log, which Shor's algorithm breaks. This makes STARKs the only major proof system that is *already* post-quantum secure.

### 2.4 BLS-DKG Encrypted Mempool (R2 — Month 2)

**Current state:** BLS-DKG cryptography is implemented and passes 4-of-7 distributed key generation tests. The async gossip protocol is not yet wired to libp2p.

**Approach:** Build an async state machine (`crates/zekko-p2p/src/dkg_protocol.rs`) that runs DKG ceremonies over QUIC+GossipSub. Acceptance: 7-validator testnet finalizes DKG in <5s; 6-of-7 with one offline node completes in <8s.

**PQ relevance:** The encrypted mempool prevents MEV and front-running. For government and enterprise use cases, transactional privacy is a procurement requirement.

---

## 3. Innovation

### 3.1 First PQ-Native L1

No existing blockchain is PQ-native from genesis:
- **Bitcoin / Ethereum:** Ed25519/ECDSA — Shor-broken. PQ upgrades require hard forks with no guarantee of adoption.
- **Zcash:** Same signature layer as Bitcoin; privacy depends on SNARKs with trusted setups.
- **Starknet:** STARK proofs (good), but Ethereum L1 underneath is not PQ.
- **Mina:** Recursive SNARKs (tiny light clients), but again on non-PQ foundations.

Zekko is the only chain where *every layer* — consensus signatures, transaction signatures, block proofs, and mempool encryption — is designed for PQ security.

### 3.2 Honesty-as-a-Moat Methodology

We maintain `docs/ANTI_CLAIMS.md`: a living document that explicitly forbids marketing claims we cannot prove. Every mock module is labeled `mock`, `stub`, or `scaffold`. Every benchmark publishes both theoretical ceiling and measured reality.

This discipline is not PR — it is a procurement differentiator. Government RFPs increasingly score "audited transparency" as a weighted criterion.

### 3.3 Dev-Agent-Accelerated Development

Zekko's specs are written to be executable by coding agents (Cascade, Claude, Codex). One human + one agent can outpace a 5-engineer team on well-specified tasks. This grant funds the human oversight; the agent provides 24/7 implementation velocity.

---

## 4. Team Qualifications

| Role | Name | Qualifications |
|------|------|----------------|
| **PI / Founding Engineer** | Vishnuvardhan Medara | Solo-built 13 Rust crates from scratch. Deep expertise in Rust, distributed systems, and cryptographic engineering. Led S0–S17 with 147 green tests and a live devnet. |
| **STARK/ZK Engineer** | TBD (hire Month 2) | Target: 3+ years experience with Plonky3, SP1, or RISC Zero. Will be recruited from ZK research community (Zk Summit, EthCC). |
| **Formal-Methods Researcher** | TBD (part-time, Month 3) | Target: Academic with `kani` or `creusot` experience. Will verify consensus invariants. |

**Advisory target:** One NIST-affiliated cryptographer to review Dilithium integration by Month 6.

---

## 5. Budget ($500,000 over 12 months)

| Category | Amount | Details |
|----------|--------|---------|
| **Personnel** | $350,000 | PI stipend ($60K), STARK/ZK engineer ($200K), formal-methods researcher ($90K part-time) |
| **Equipment** | $30,000 | M3 Max workstations, cloud compute (AWS c6i.4xlarge for testnets), GPU instances for proof benchmarks |
| **Travel** | $20,000 | NIST PQC standards meetings, IEEE S&P, Crypto conference presentations |
| **Open-source tooling** | $50,000 | Dev-agent subscriptions, CI infrastructure, security audits (cargo-audit, fuzzing rigs) |
| **Indirect / admin** | $50,000 | Legal, accounting, grant compliance |
| **Total** | **$500,000** | |

---

## 6. Milestones and Deliverables

### R1 — Real STARK Vertical Slice (Month 1–2)
- **Deliverable:** `Tx::Transfer` produces a real Plonky3 STARK proof, verified by consensus.
- **Evidence:** `cargo test -p zekko-stark plonky3_e2e` passes; proof <2s, verify <50ms.
- **Report:** `docs/sprints/R1-completion.md` + `docs/STARK_SPEC.md` published.

### R2 — Wire DKG Over libp2p (Month 2–3)
- **Deliverable:** 7-validator DKG ceremony over real libp2p gossip; encrypted mempool default.
- **Evidence:** Integration tests pass (<5s completion, <8s with one offline node).
- **Report:** `docs/sprints/R2-completion.md` + `docs/DKG_PROTOCOL.md` published.

### R3 — Dilithium Aggregation (Month 3–4)
- **Deliverable:** SNARK-of-N Dilithium signatures or hash-tree fallback; ≤200KB/block at 1,000 tx.
- **Evidence:** Benchmarks in `docs/BENCHMARKS.md`; negative tests for mutated proofs.
- **Report:** `docs/sprints/R3-completion.md` + `docs/DILITHIUM_AGGREGATION.md` published.

### R4 — Real Shielded ZK Proofs (Month 4–6)
- **Deliverable:** Every `SpendDescription` carries a real Plonky3 proof; EC Pedersen commitments enforce balance without opening.
- **Evidence:** `tests/shielded_real_proof_e2e` passes; prove <1s, verify <10ms.
- **Report:** `docs/sprints/R4-completion.md` + `docs/PRIVACY.md` published.

### R5 — QUIC Transport + Turbine Wire-Up (Month 5–6)
- **Deliverable:** Block propagation over QUIC with Turbine FEC; 32-node reconstruction <200ms.
- **Evidence:** `tests/turbine_quic_propagation` passes; Wireshark confirms QUIC frames.
- **Report:** `docs/sprints/R5-completion.md` + `docs/NETWORKING.md` published.

### R6 — zkVM Smart Contracts (Month 6–8)
- **Deliverable:** Working RISC-V zkVM (SP1/RISC Zero) with AMM, lending, stablecoin reference contracts.
- **Evidence:** `tests/amm_swap_e2e` passes; zkVM prove <10s, verify <100ms.
- **Report:** `docs/sprints/R6-completion.md` + `docs/UTXO_CONTRACTS_MODEL.md` published.

---

## 7. Impact Statement

### 7.1 Scientific Impact

This project will produce:
- The first open-source Plonky3 AIR specification for UTXO state transitions.
- The first practical SNARK-of-N Dilithium aggregation scheme.
- A publicly reproducible benchmark suite for PQ blockchain performance.

All code, specs, and benchmarks will be open-sourced under MIT/Apache-2.0 dual license.

### 7.2 Societal Impact

- **Government readiness:** Federal agencies can prototype PQ-capable ledgers without waiting for Bitcoin/Ethereum hard forks.
- **Enterprise custody:** Banks and asset managers can offer 30-year quantum-resistant vaults.
- **DeFi resilience:** A PQ-native chain ensures that $100B+ in on-chain value does not evaporate when cryptographically relevant quantum computers arrive.

### 7.3 Economic Impact

- Direct: 3 FTEs + 1 part-time researcher employed in US-based open-source cryptography.
- Indirect: Lowered barrier to PQ blockchain adoption → accelerated migration of government and enterprise infrastructure → reduced national security risk.

---

## 8. Data Management Plan

All code, specifications, and benchmark data will be hosted in the public GitHub repository `github.com/codebytelabs/Zekko`. Raw benchmark outputs will be stored as GitHub release artifacts. No proprietary or classified data is involved.

---

## 9. Letters of Support

- **TBD:** Trail of Bits (security audit partner, letter requested Month 1).
- **TBD:** Ethereum Foundation (ecosystem grant co-reference, letter requested Month 2).

---

*Application prepared by Vishnuvardhan Medara, 2026-05-18. Questions: docs@zekko.org*
