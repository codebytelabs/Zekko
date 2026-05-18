# Post-Quantum Signature Migration Guide

## Overview

Zekko now supports three signature schemes on-chain simultaneously:

| Version | Prefix | Size | Description | Status |
|---------|--------|------|-------------|--------|
| Ed25519 | `0x01` | 64 B | Classic, fast, not PQ-safe | Legacy default |
| Hybrid | `0x02` | ~3357 B | Ed25519 + Dilithium-3 | Transitional |
| Dilithium-only | `0x03` | ~3294 B | Dilithium-3 only | **Recommended** |

No hard fork or chain restart is required. The version byte is embedded in the transaction input's `signature` field, and validators auto-detect the scheme.

## For Wallet Users

### New Wallets

New wallets should default to **Dilithium-only** (`0x03`). This provides:
- Full post-quantum security (NIST PQC Round 3 finalist).
- Smaller signatures than Hybrid (no redundant Ed25519 component).
- Same address format (`zk1...`) — the version byte is internal to the signature encoding.

### Existing Wallets

Existing Ed25519-only wallets continue to work without any changes. The ledger accepts all three schemes in the same block.

### Migrating to PQ

1. Create a new Dilithium-only wallet.
2. Transfer funds from the old Ed25519 wallet to the new one.
3. The old wallet remains usable; there is no deprecation timeline yet.

## For Validators

### Building

```bash
# Default build supports all three schemes
cargo build -p zekko-ledger

# If you want to disable post-quantum (not recommended):
cargo build -p zekko-ledger --no-default-features
```

### Consensus Notes

Validator BLS aggregation for consensus precommits remains Ed25519/BLS-based. A future research spike (S5.x) will evaluate STARK-based or hash-based aggregate signature schemes for Dilithium.

## For Developers

### Detecting Signature Version

```rust
use zekko_types::{TxIn, SignatureVersion};

fn check_version(input: &TxIn) {
    match input.signature_version() {
        SignatureVersion::Ed25519 => println!("Legacy Ed25519 signature"),
        SignatureVersion::Hybrid => println!("Hybrid Ed25519 + Dilithium"),
        SignatureVersion::DilithiumOnly => println!("Dilithium-only (recommended)"),
    }
}
```

### Creating Dilithium-only Transactions

```rust
use zekko_crypto::dilithium::Keypair;
use zekko_types::{TxIn, Tx, TxOut, TxKind, Amount};

let kp = Keypair::generate();
let dil_pk = kp.verifying().to_bytes();
let addr = Address::from_pubkey(&dil_pk);

// Build tx input
let hash = tx.signing_hash();
let sig = kp.sign(&hash.0);
let mut full_sig = Vec::with_capacity(1 + sig.to_bytes().len());
full_sig.push(0x03); // DilithiumOnly version prefix
full_sig.extend_from_slice(&sig.to_bytes());

let input = TxIn {
    prev_tx: utxo_tx,
    prev_idx: 0,
    pubkey: dil_pk,
    signature: full_sig,
};
```

## Timeline

- **Now (S5):** All three schemes coexist. New wallets default to Dilithium-only.
- **S5.x (research):** Evaluate validator aggregation path (STARK vs hash-based).
- **Future:** Potential deprecation of Ed25518-only after 6+ months of Dilithium-only dominance.
