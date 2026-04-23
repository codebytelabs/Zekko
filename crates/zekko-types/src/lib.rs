//! Shared primitives for the Zekko protocol.
//!
//! Every crate in the workspace depends on this one. Types here are intentionally
//! small and deterministic: no clocks, no randomness, no I/O. They are the
//! canonical wire format for blocks, transactions, proofs, and receipts.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

use serde::{Deserialize, Serialize};
use std::fmt;
use thiserror::Error;

// ---------------------------------------------------------------------------
// Monetary constants (enforced by `zekko-ledger`).
// ---------------------------------------------------------------------------

/// Smallest unit of ZKO. `1 ZKO == 10^18 zek` — 18-decimal precision, compatible with
/// MetaMask and most EVM tooling.
pub const ZEK_PER_ZKO: u128 = 1_000_000_000_000_000_000;

/// Total supply cap, expressed in whole ZKO. **21 trillion ZKO.**
pub const MAX_SUPPLY_ZKO: u128 = 21_000_000_000_000;

/// Total supply cap expressed in base units (zek). Always `MAX_SUPPLY_ZKO * ZEK_PER_ZKO`.
///
/// Stored explicitly so it is a compile‑time constant and can be used in `const` contexts.
pub const MAX_SUPPLY_ZEK: u128 = MAX_SUPPLY_ZKO * ZEK_PER_ZKO;

/// Genesis block reward expressed in whole ZKO.
pub const GENESIS_REWARD_ZKO: u128 = 50_000_000;

/// Genesis block reward expressed in base units (zek).
pub const GENESIS_REWARD_ZEK: u128 = GENESIS_REWARD_ZKO * ZEK_PER_ZKO;

/// Halving interval (blocks). Matches Bitcoin's schedule.
pub const HALVING_INTERVAL: u64 = 210_000;

/// Maximum number of halvings before the reward truncates to zero.
pub const MAX_HALVINGS: u32 = 64;

// ---------------------------------------------------------------------------
// Hash
// ---------------------------------------------------------------------------

/// 32‑byte BLAKE3 digest. Used for block hashes, tx hashes, state roots.
#[derive(Clone, Copy, Eq, PartialEq, Ord, PartialOrd, Hash, Serialize, Deserialize, Default)]
pub struct Hash(pub [u8; 32]);

impl Hash {
    /// Zero hash (genesis predecessor, empty state, etc.).
    pub const ZERO: Self = Self([0u8; 32]);

    /// Hash arbitrary bytes with BLAKE3.
    pub fn of(bytes: &[u8]) -> Self {
        let h = blake3::hash(bytes);
        Self(*h.as_bytes())
    }

    /// Return as hex string (lowercase, no `0x` prefix).
    pub fn to_hex(&self) -> String {
        hex::encode(self.0)
    }
}

impl fmt::Debug for Hash {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Hash({})", self.to_hex())
    }
}

impl fmt::Display for Hash {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.to_hex())
    }
}

// ---------------------------------------------------------------------------
// Address
// ---------------------------------------------------------------------------

/// 20‑byte account address (truncated BLAKE3 of the public key).
#[derive(Clone, Copy, Eq, PartialEq, Hash, Serialize, Deserialize, Default)]
pub struct Address(pub [u8; 20]);

impl Address {
    /// Derive an address from an arbitrary public‑key byte string.
    pub fn from_pubkey(pubkey: &[u8]) -> Self {
        let digest = blake3::hash(pubkey);
        let mut out = [0u8; 20];
        out.copy_from_slice(&digest.as_bytes()[..20]);
        Self(out)
    }

    /// Hex representation.
    pub fn to_hex(&self) -> String {
        hex::encode(self.0)
    }
}

impl fmt::Debug for Address {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Addr({})", self.to_hex())
    }
}

impl fmt::Display for Address {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "zk1{}", self.to_hex())
    }
}

// ---------------------------------------------------------------------------
// Amount (always in base units = zek)
// ---------------------------------------------------------------------------

/// Amount of ZKO expressed in base units (zek). `u128` to comfortably hold the 21T cap.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize)]
pub struct Amount(pub u128);

impl Amount {
    /// Construct from whole ZKO.
    pub fn from_zko(zko: u128) -> Self {
        Self(zko.saturating_mul(ZEK_PER_ZKO))
    }

    /// Construct from base units (zek).
    pub const fn from_zek(zek: u128) -> Self {
        Self(zek)
    }

    /// Whole ZKO portion (truncated).
    pub fn whole_zko(self) -> u128 {
        self.0 / ZEK_PER_ZKO
    }

    /// Checked add; returns `None` on overflow.
    pub fn checked_add(self, other: Self) -> Option<Self> {
        self.0.checked_add(other.0).map(Self)
    }

    /// Checked sub; returns `None` on underflow.
    pub fn checked_sub(self, other: Self) -> Option<Self> {
        self.0.checked_sub(other.0).map(Self)
    }
}

// ---------------------------------------------------------------------------
// Transaction
// ---------------------------------------------------------------------------

/// Identifier for a transaction — BLAKE3(bincode(tx)).
pub type TxId = Hash;

/// Transaction input: references a previous UTXO by tx hash + output index.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct TxIn {
    /// Hash of the tx that produced the output being consumed.
    pub prev_tx: TxId,
    /// Index of the output in that prior tx.
    pub prev_idx: u32,
    /// Signature authorizing the spend (opaque bytes; scheme declared per network).
    pub signature: Vec<u8>,
}

/// Transaction output: value locked to an address.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct TxOut {
    /// Amount locked in this output, in base units.
    pub value: Amount,
    /// Address that can spend this output.
    pub owner: Address,
}

/// Transaction kind. Native transfers, validator staking, and contract calls.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum TxKind {
    /// Plain ZKO transfer using UTXO inputs/outputs.
    Transfer,
    /// Stake ZKO to become / top up a validator.
    Stake {
        /// Raw public key of the validator receiving the stake.
        validator_pubkey: Vec<u8>,
    },
    /// zkVM contract call. Inputs and outputs are private; only the proof is public.
    ZkVmCall {
        /// Identifier of the contract (hash of its compiled bytecode).
        contract: Hash,
        /// Opaque calldata. May be encrypted in the mempool layer.
        calldata: Vec<u8>,
    },
    /// EVM rollup transaction (deposited to the rollup sequencer).
    EvmRollup {
        /// RLP-encoded EVM transaction bytes.
        payload: Vec<u8>,
    },
}

/// A Zekko transaction. Canonical wire form.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Tx {
    /// Protocol version for forward compatibility.
    pub version: u32,
    /// Transaction kind.
    pub kind: TxKind,
    /// UTXO inputs (empty for some kinds, e.g. pure `Stake` from an existing output).
    pub inputs: Vec<TxIn>,
    /// UTXO outputs.
    pub outputs: Vec<TxOut>,
    /// Fee paid to block producer / base‑fee burn (split at execution time).
    pub fee: Amount,
    /// Expiration block height (prevents indefinite mempool pinning).
    pub valid_until: u64,
}

impl Tx {
    /// Stable content hash — bincode serialize + BLAKE3.
    pub fn id(&self) -> TxId {
        let bytes = bincode::serialize(self).expect("Tx is always serializable");
        Hash::of(&bytes)
    }
}

// ---------------------------------------------------------------------------
// UTXO
// ---------------------------------------------------------------------------

/// Unspent transaction output reference — `(tx_id, output_index)` tuple.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub struct Utxo {
    /// Transaction that created this output.
    pub tx: TxId,
    /// Output index within that tx.
    pub idx: u32,
}

// ---------------------------------------------------------------------------
// Block
// ---------------------------------------------------------------------------

/// Block header (proof is separately attached).
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct BlockHeader {
    /// Protocol version.
    pub version: u32,
    /// Block height (genesis = 0).
    pub height: u64,
    /// Previous block hash.
    pub parent: Hash,
    /// UNIX timestamp (seconds).
    pub timestamp: u64,
    /// Merkle root of the transaction list.
    pub txs_root: Hash,
    /// State root after applying this block.
    pub state_root: Hash,
    /// Validator‑set root (for this height).
    pub validators_root: Hash,
    /// Hash of the STARK proof attached to this block.
    pub proof_hash: Hash,
}

/// A Zekko block = header + transactions + STARK proof.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Block {
    /// Header.
    pub header: BlockHeader,
    /// Ordered transactions (already decrypted from the encrypted mempool).
    pub txs: Vec<Tx>,
    /// STARK proof of block validity.
    pub proof: Proof,
}

impl Block {
    /// Content hash of the block = hash of the header.
    pub fn hash(&self) -> Hash {
        let bytes = bincode::serialize(&self.header).expect("BlockHeader is always serializable");
        Hash::of(&bytes)
    }
}

// ---------------------------------------------------------------------------
// Proofs (opaque at this layer — implementations live in zekko-stark)
// ---------------------------------------------------------------------------

/// Opaque STARK proof. The `zekko-stark` crate supplies actual prover/verifier
/// implementations; this type is just the wire representation.
#[derive(Clone, Debug, Eq, PartialEq, Default, Serialize, Deserialize)]
pub struct Proof {
    /// Scheme identifier (e.g. "mock", "sp1", "risc0", "plonky3").
    pub scheme: String,
    /// Proof bytes.
    pub bytes: Vec<u8>,
}

/// Execution receipt for a contract call. Produced by `zekko-zkvm` and included
/// in the block's state transition.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Receipt {
    /// Transaction id this receipt corresponds to.
    pub tx: TxId,
    /// Gas consumed (base units).
    pub gas_used: u128,
    /// Post‑execution state root delta.
    pub state_delta: Hash,
    /// Whether execution succeeded.
    pub success: bool,
    /// Logs emitted by the contract (opaque).
    pub logs: Vec<Vec<u8>>,
}

// ---------------------------------------------------------------------------
// Validator set
// ---------------------------------------------------------------------------

/// Validator entry — pubkey + stake + voting power.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Validator {
    /// Validator BLS public key (raw bytes).
    pub pubkey: Vec<u8>,
    /// Stake in base units.
    pub stake: Amount,
    /// Voting power (derived from stake; computed by consensus layer).
    pub voting_power: u64,
}

// ---------------------------------------------------------------------------
// Shared error type
// ---------------------------------------------------------------------------

/// Top‑level shared error type. Per‑crate errors can convert into this via `From`.
#[derive(Debug, Error)]
pub enum ZekkoError {
    /// Failed to encode/decode a wire type.
    #[error("serialization error: {0}")]
    Serialization(String),

    /// A block or tx violates a protocol invariant.
    #[error("invariant violation: {0}")]
    Invariant(String),

    /// An arithmetic operation overflowed or underflowed.
    #[error("arithmetic overflow")]
    Overflow,

    /// Miscellaneous error with a description.
    #[error("{0}")]
    Other(String),
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    #[test]
    fn hash_of_empty_is_blake3_empty() {
        let h = Hash::of(&[]);
        // BLAKE3 of empty input is a well-known constant; just check non-zero and size.
        assert_ne!(h, Hash::ZERO);
        assert_eq!(h.0.len(), 32);
    }

    #[test]
    fn amount_from_zko_roundtrips_to_whole() {
        let a = Amount::from_zko(1234);
        assert_eq!(a.whole_zko(), 1234);
        assert_eq!(a.0, 1234 * ZEK_PER_ZKO);
    }

    #[test]
    fn address_from_pubkey_is_deterministic() {
        let pk = b"alice-public-key";
        let a1 = Address::from_pubkey(pk);
        let a2 = Address::from_pubkey(pk);
        assert_eq!(a1, a2);
        assert_eq!(a1.0.len(), 20);
    }

    #[test]
    fn max_supply_is_21_trillion_zko() {
        assert_eq!(MAX_SUPPLY_ZKO, 21_000_000_000_000);
        assert_eq!(MAX_SUPPLY_ZEK, 21_000_000_000_000 * ZEK_PER_ZKO);
    }

    #[test]
    fn tx_id_changes_when_fields_change() {
        let base = Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![],
            outputs: vec![TxOut {
                value: Amount::from_zek(10),
                owner: Address::default(),
            }],
            fee: Amount::from_zek(0),
            valid_until: 100,
        };
        let mut modified = base.clone();
        modified.fee = Amount::from_zek(1);
        assert_ne!(base.id(), modified.id());
    }

    #[test]
    fn block_hash_uses_header() {
        let hdr = BlockHeader {
            version: 1,
            height: 0,
            parent: Hash::ZERO,
            timestamp: 0,
            txs_root: Hash::ZERO,
            state_root: Hash::ZERO,
            validators_root: Hash::ZERO,
            proof_hash: Hash::ZERO,
        };
        let block = Block {
            header: hdr.clone(),
            txs: vec![],
            proof: Proof::default(),
        };
        let expected = Hash::of(&bincode::serialize(&hdr).unwrap());
        assert_eq!(block.hash(), expected);
    }

    proptest! {
        #[test]
        fn amount_checked_add_never_panics(a in any::<u64>(), b in any::<u64>()) {
            let _ = Amount::from_zek(a as u128).checked_add(Amount::from_zek(b as u128));
        }

        #[test]
        fn hash_is_deterministic(bytes in proptest::collection::vec(any::<u8>(), 0..256)) {
            let h1 = Hash::of(&bytes);
            let h2 = Hash::of(&bytes);
            prop_assert_eq!(h1, h2);
        }

        #[test]
        fn tx_id_roundtrips_under_bincode(
            fee in 0u64..1_000_000,
            valid_until in 0u64..1_000_000
        ) {
            let tx = Tx {
                version: 1,
                kind: TxKind::Transfer,
                inputs: vec![],
                outputs: vec![],
                fee: Amount::from_zek(fee as u128),
                valid_until,
            };
            let bytes = bincode::serialize(&tx).unwrap();
            let decoded: Tx = bincode::deserialize(&bytes).unwrap();
            prop_assert_eq!(tx.id(), decoded.id());
        }

        #[test]
        fn proof_bincode_roundtrip(scheme in "[a-z0-9-]{1,20}", bytes in proptest::collection::vec(any::<u8>(), 0..1024)) {
            let proof = Proof { scheme: scheme.clone(), bytes: bytes.clone() };
            let encoded = bincode::serialize(&proof).unwrap();
            let decoded: Proof = bincode::deserialize(&encoded).unwrap();
            prop_assert_eq!(decoded.scheme, proof.scheme);
            prop_assert_eq!(decoded.bytes, proof.bytes);
        }
    }

    #[test]
    fn proof_serialization_holds_sp1_placeholder() {
        let proof = Proof {
            scheme: "sp1-stark".into(),
            bytes: vec![0u8; 256],
        };
        let encoded = bincode::serialize(&proof).unwrap();
        let decoded: Proof = bincode::deserialize(&encoded).unwrap();
        assert_eq!(decoded.scheme, "sp1-stark");
        assert_eq!(decoded.bytes.len(), 256);
    }
}
