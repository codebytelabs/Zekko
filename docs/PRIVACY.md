# Zekko Privacy Model

This document describes the privacy guarantees of Zekko's shielded transaction system.

## Overview

Zekko supports two transaction types:

1. **Transparent transactions** — similar to Bitcoin UTXOs, with public amounts and addresses
2. **Shielded transactions** — using zk-STARK proofs to hide amounts and sender/receiver information

## Shielded Transaction Privacy Properties

### Confidentiality

- **Amounts hidden**: Transaction values are encrypted using Pedersen commitments
- **Sender hidden**: The origin of funds is not publicly visible
- **Receiver hidden**: The recipient address is not publicly visible in the transaction graph
- **Metadata hidden**: Transaction metadata is encrypted

### Unlinkability

- **No address reuse**: Each shielded transaction generates fresh addresses
- **No transaction graph correlation**: Observers cannot link transactions to the same user

### Double-Spend Prevention

- **Nullifiers**: Each note has a unique nullifier that is published when spent
- **Nullifier set**: The global nullifier set prevents double-spending without revealing which note was spent

## Cryptographic Primitives

### Pedersen Commitments

Used to hide transaction values while allowing verification of balance equations:

```
C = g^value * h^blinding
```

- `value`: The transaction amount
- `blinding`: Random blinding factor
- `g, h`: Generator points

### Merkle Trees

Used to prove note inclusion in the global commitment tree without revealing the note's position.

### zk-STARKs

All shielded transaction proofs are generated using Plonky3 STARK proofs:
- No trusted setup required
- Post-quantum secure
- Transparent verification

## Threat Model

### Privacy Guarantees Against

- **Network observers**: Cannot see amounts or participants
- **Blockchain analysts**: Cannot build transaction graphs
- **Future quantum computers**: STARKs are post-quantum secure

### Privacy Not Guaranteed Against

- **Timing attacks**: Transaction timing patterns may reveal information
- **Network-level attacks**: IP addresses may be visible (use Tor/I2P for network privacy)
- **Side-channel attacks**: Implementation-level side channels

## Usage Recommendations

### For Maximum Privacy

1. Always use shielded transactions for sensitive transfers
2. Avoid reusing shielded addresses
3. Use random delays between transactions
4. Run nodes over anonymizing networks (Tor/I2P)
5. Keep the `--insecure-plaintext-mempool` flag disabled in production

### For Development/Testing

The `--insecure-plaintext-mempool` flag disables mempool encryption for debugging. **Never use this in production** as it exposes transaction metadata on the network.

## Security Audits

The shielded transaction system should undergo:
- Cryptographic review by independent experts
- Formal verification of proof systems
- Side-channel analysis of implementation
- Penetration testing of the full stack

## References

- [Zcash Protocol Specification](https://zips.z.cash/protocol/protocol.pdf)
- [Plonky3 Documentation](https://github.com/Plonky3/Plonky3)
- [Pedersen Commitments](https://www.iacr.org/archive/asiacrypt2008/53500329/53500329.pdf)
