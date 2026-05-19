# Web3 Foundation Privacy Grant 2026

**Project:** Zekko — Encrypted Mempool + Shielded UTXO L1
**Ask:** $150,000
**Duration:** 12 months

## Overview

Zekko brings Zcash-grade privacy to a general-purpose smart contract platform through:
1. **Encrypted mempool**: Transactions encrypted until block inclusion
2. **Shielded UTXOs**: Pedersen commitments with STARK range proofs
3. **Anonymous staking**: Validators stake and vote without revealing identity

## Privacy Stack

```
User Wallet
    → Shielded Tx (zk-SNARK/STARK proof)
        → Encrypted Mempool (BLS threshold encryption)
            → Block inclusion
                → On-chain verification
```

## Innovations

### 1. Encrypted Mempool (R2 Complete)
- BLS threshold committee decrypts transactions at block time
- Prevents front-running and MEV extraction
- Tested with 7-validator DKG ceremony

### 2. Shielded UTXO Model (R4 Complete)
- Pedersen commitments: C = v*G + r*H
- Nullifier uniqueness prevents double-spend
- STARK range proofs prove value ∈ [0, 2^64)

### 3. Anonymous Consensus (R9 In Progress)
- Validators stake via shielded notes
- Anonymous voting with stake-weighted quorum
- Slashing evidence reveals commitment, not balance

## Deliverables

| Quarter | Deliverable |
|---------|-------------|
| Q1 | Encrypted mempool testnet (16 validators) |
| Q2 | Shielded transaction integration |
| Q3 | Anonymous staking live |
| Q4 | Public testnet with privacy features |

## Budget

| Category | Amount |
|----------|--------|
| Development | $100,000 |
| Security audit | $30,000 |
| Documentation/UX | $20,000 |
| **Total** | **$150,000** |

## Alignment with W3F

- **Privacy infrastructure**: Core mission alignment
- **Open source**: All code Apache 2.0
- **Interoperability**: Substrate bridge planned
- **Community**: Public testnet with validator incentives
