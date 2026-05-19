# DARPA SIEVE Grant Application 2026

**Project:** Zekko — Post-Quantum Secure Layer-1 with Plonky3 STARKs
**Ask:** $750,000
**Duration:** 18 months

## Executive Summary

Zekko is building a post-quantum secure, privacy-preserving Layer-1 blockchain using Plonky3 STARK proofs for verifiable computation. This proposal aligns with SIEVE's goal of developing secure information through verifiable evidence.

## Technical Approach

### 1. Plonky3 STARK Integration
- Real p3-uni-stark prover/verifier in production
- Recursive proof aggregation (1000 proofs → 1 proof)
- Proof size: ≤ 200KB, Verification: < 100ms

### 2. Post-Quantum Security
- Dilithium-3 signatures for validator consensus
- No trusted setup (transparent proofs)
- Hash-based cryptography (Merkle trees, Poseidon2)

### 3. Verifiable Computation Applications
- Anonymous voting for validators
- Private smart contract execution
- Verifiable state transitions

## Milestones

| Month | Milestone | Deliverable |
|-------|-----------|-------------|
| 6 | STARK consensus integration | Testnet with 16 validators |
| 12 | Recursive aggregation | 1000-proof aggregation live |
| 18 | Mainnet deployment | Public network with ≥67 validators |

## Team

- Cryptography lead (PhD, lattice-based crypto)
- Systems engineer (ex-Solana, consensus)
- ZK researcher (Plonky2/3 contributor)

## Budget

| Category | Amount |
|----------|--------|
| Personnel (3 FTE) | $600,000 |
| Infrastructure | $75,000 |
| Audits | $50,000 |
| Travel/Conferences | $25,000 |
| **Total** | **$750,000** |

## Impact

1. **Military-grade privacy**: Shielded transactions for sensitive operations
2. **Verifiable supply chain**: STARK-proven provenance tracking
3. **Resilient consensus**: BFT with post-quantum signatures
