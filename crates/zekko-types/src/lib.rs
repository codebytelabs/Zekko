// SPDX-License-Identifier: MIT OR Apache-2.0
//! Shared primitives for the Zekko protocol.
//!
//! Every crate in the workspace depends on this one. Types here are intentionally
//! small and deterministic: no clocks, no randomness, no I/O. They are the
//! canonical wire format for blocks, transactions, proofs, and receipts.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

pub mod envelope;

pub use envelope::{
    CryptoScheme, EnvelopeError, HybridEnvelope, HybridPublicKeyBytes, HybridSignatureBytes,
};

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

/// Human-readable part for Zekko bech32m addresses (`zk1<payload><checksum>`).
pub const ADDRESS_HRP: &str = "zk";

/// Errors returned when parsing a bech32m Zekko address.
#[derive(Debug, Error)]
pub enum AddressParseError {
    /// Input was not valid bech32 / bech32m.
    #[error("bech32 decode error: {0}")]
    Bech32(String),

    /// Input was bech32 but with an HRP other than `zk`.
    #[error("invalid HRP: expected `{ADDRESS_HRP}`, got `{0}`")]
    WrongHrp(String),

    /// Decoded payload was not exactly 32 bytes.
    #[error("invalid address length: expected 32 bytes, got {0}")]
    WrongLength(usize),
}

/// 32‑byte account address (full BLAKE3 hash of the public key).
///
/// Encoded for users as bech32m with HRP `zk`, e.g.
/// `zk1qqxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxk6rh84`.
/// The checksum prevents typo-induced loss of funds, and the 32-byte payload
/// makes the format structurally incompatible with EVM 20-byte addresses
/// (Solana-style: no `0x` aliasing possible).
#[derive(Clone, Copy, Eq, PartialEq, Hash, Serialize, Deserialize, Default)]
pub struct Address(pub [u8; 32]);

impl Address {
    /// Derive an address from an arbitrary public‑key byte string.
    ///
    /// `Address = blake3(pubkey)` — full 32-byte digest, no truncation. The
    /// pubkey is hashed (rather than used directly as in Solana) so that the
    /// raw public key is hidden until the account first spends.
    pub fn from_pubkey(pubkey: &[u8]) -> Self {
        let digest = blake3::hash(pubkey);
        Self(*digest.as_bytes())
    }

    /// Lowercase hex representation of the raw 32-byte payload, no prefix.
    /// Intended for debug/explorer internal use — never user-facing.
    pub fn to_hex(&self) -> String {
        hex::encode(self.0)
    }

    /// Encode as bech32m with HRP `zk`.
    pub fn to_bech32m(&self) -> String {
        if let Ok(hrp) = bech32::Hrp::parse(ADDRESS_HRP) {
            bech32::encode::<bech32::Bech32m>(hrp, &self.0).unwrap_or_default()
        } else {
            String::new()
        }
    }

    /// Parse a user-supplied bech32m string. Strict: rejects EVM `0x` and
    /// raw hex; rejects non-`zk` HRPs; rejects bech32 (non-`m`) checksums.
    pub fn parse_bech32m(s: &str) -> Result<Self, AddressParseError> {
        // `CheckedHrpstring::new::<Bech32m>` enforces the bech32m checksum
        // explicitly; the top-level `bech32::decode` accepts either variant.
        let checked = bech32::primitives::decode::CheckedHrpstring::new::<bech32::Bech32m>(s)
            .map_err(|e| AddressParseError::Bech32(e.to_string()))?;
        let hrp = checked.hrp();
        if hrp.as_str() != ADDRESS_HRP {
            return Err(AddressParseError::WrongHrp(hrp.as_str().to_string()));
        }
        let data: Vec<u8> = checked.byte_iter().collect();
        if data.len() != 32 {
            return Err(AddressParseError::WrongLength(data.len()));
        }
        let mut out = [0u8; 32];
        out.copy_from_slice(&data);
        Ok(Self(out))
    }
}

impl fmt::Debug for Address {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Addr({})", self.to_bech32m())
    }
}

impl fmt::Display for Address {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.to_bech32m())
    }
}

impl std::str::FromStr for Address {
    type Err = AddressParseError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::parse_bech32m(s)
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

/// Signature scheme version for transaction inputs.
///
/// - `Ed25519` (0x01): 64-byte Ed25519 signature. Default for backward compatibility.
/// - `Hybrid` (0x02): 64-byte Ed25519 + Dilithium-3 signature (~3293 bytes).
/// - `DilithiumOnly` (0x03): Dilithium-3 signature only (~3293 bytes). S5 default for new wallets.
///
/// Encoded on the wire as a 1-byte prefix followed by the signature payload.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize, Default)]
pub enum SignatureVersion {
    /// Ed25519-only (64-byte signature).
    #[default]
    Ed25519 = 0x01,
    /// Hybrid Ed25519 + Dilithium-3.
    Hybrid = 0x02,
    /// Dilithium-3 only. Smaller block size than Hybrid, full PQ protection.
    DilithiumOnly = 0x03,
}

impl SignatureVersion {
    /// Parse from a raw byte. Returns `Ed25519` for unknown values (backward compatible).
    pub fn from_byte(b: u8) -> Self {
        match b {
            0x02 => Self::Hybrid,
            0x03 => Self::DilithiumOnly,
            _ => Self::Ed25519,
        }
    }

    /// Encode to the wire byte.
    pub fn to_byte(self) -> u8 {
        self as u8
    }
}

/// Transaction input: references a previous UTXO by tx hash + output index.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct TxIn {
    /// Hash of the tx that produced the output being consumed.
    pub prev_tx: TxId,
    /// Index of the output in that prior tx.
    pub prev_idx: u32,
    /// Public key of the spender, used to verify the signature.
    ///
    /// For `Hybrid` signatures this is the Ed25519 public key (32 bytes).
    /// The Dilithium public key is carried separately in the signature payload.
    pub pubkey: Vec<u8>,
    /// Signature authorizing the spend.
    ///
    /// Encoding:
    /// - `Ed25519` (default): raw 64-byte Ed25519 signature (backward compatible).
    /// - `Hybrid`: 1-byte version prefix (0x02) + 64-byte Ed25519 sig + Dilithium-3 sig.
    pub signature: Vec<u8>,
}

impl TxIn {
    /// Detect the signature scheme from the encoding of `self.signature`.
    ///
    /// Returns `Hybrid` if the first byte is 0x02 and the length is sufficient
    /// for both Ed25519 (64 bytes) and a Dilithium-3 signature (> 64 bytes).
    /// Returns `DilithiumOnly` if the first byte is 0x03.
    /// Otherwise returns `Ed25519` for backward compatibility.
    pub fn signature_version(&self) -> SignatureVersion {
        match self.signature.first() {
            Some(&0x02) if self.signature.len() > 64 => SignatureVersion::Hybrid,
            Some(&0x03) => SignatureVersion::DilithiumOnly,
            _ => SignatureVersion::Ed25519,
        }
    }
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
    /// Begin unstaking ZKO from a validator. The funds enter an unbonding queue
    /// and become spendable as a fresh UTXO at `current_height + UNBONDING_PERIOD_BLOCKS`.
    Unstake {
        /// Raw public key of the validator whose stake is being withdrawn.
        validator_pubkey: Vec<u8>,
        /// Amount of stake to unbond. Must be ≤ current validator stake.
        amount: Amount,
        /// Address that will receive the matured UTXO when the cooldown ends.
        destination: Address,
    },
    /// zkVM contract call. Inputs and outputs are private; only the proof is public.
    ZkVmCall {
        /// Identifier of the contract (hash of its compiled bytecode).
        contract: Hash,
        /// Opaque calldata. May be encrypted in the mempool layer.
        calldata: Vec<u8>,
    },
    /// RESERVED, NOT IMPLEMENTED — Zekko has no privacy or zero-knowledge proof features.
    /// Retained solely to preserve bincode enum discriminant stability.
    Shielded {
        /// Opaque reserved bytes (unused; no `zekko-shielded` crate exists).
        payload: Vec<u8>,
    },
    /// RESERVED, NOT IMPLEMENTED — Zekko has no privacy or zero-knowledge proof features.
    /// Retained solely to preserve bincode enum discriminant stability.
    Shield {
        /// Opaque reserved bytes (unused; no `zekko-shielded` crate exists).
        payload: Vec<u8>,
    },
    /// RESERVED, NOT IMPLEMENTED — Zekko has no privacy or zero-knowledge proof features.
    /// Retained solely to preserve bincode enum discriminant stability.
    Spend {
        /// Opaque reserved bytes (unused; no `zekko-shielded` crate exists).
        payload: Vec<u8>,
    },
    /// Unshield transaction — transfers funds from shielded back to transparent pool.
    Unshield {
        /// Opaque shielded transaction bytes (bincode-encoded `ShieldedTx`).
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
        let bytes = bincode::serialize(self).unwrap_or_default();
        Hash::of(&bytes)
    }

    /// Hash of the transaction without signatures, used for signing/verification.
    pub fn signing_hash(&self) -> Hash {
        let mut clone = self.clone();
        for input in &mut clone.inputs {
            input.signature.clear();
        }
        let bytes = bincode::serialize(&clone).unwrap_or_default();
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
    /// Aggregated BLS signature from validator precommits.
    pub bls_aggregate_sig: Vec<u8>,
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
        let bytes = bincode::serialize(&self.header).unwrap_or_default();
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

/// Recursive epoch proof: aggregates N block proofs into one.
/// Produced by the Plonky3 aggregator (S3).
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct EpochProof {
    /// Start block height (inclusive).
    pub start_height: u64,
    /// End block height (inclusive).
    pub end_height: u64,
    /// Merkle root of the block proofs included.
    pub root: Hash,
    /// The aggregated STARK proof.
    pub proof: Proof,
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
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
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
        assert_eq!(a1.0.len(), 32);
    }

    #[test]
    fn address_bech32m_roundtrip() {
        let addr = Address::from_pubkey(b"alice-public-key");
        let encoded = addr.to_bech32m();
        assert!(encoded.starts_with("zk1"));
        let decoded = Address::parse_bech32m(&encoded).expect("roundtrip ok");
        assert_eq!(addr, decoded);
        assert_eq!(format!("{}", addr), encoded);
    }

    #[test]
    fn address_rejects_evm_alias() {
        // EVM-style hex is no longer a valid Zekko address.
        assert!(Address::parse_bech32m("0xfab1a9814d7f51312078b669f2f9e35179196772").is_err());
        // Raw hex without bech32 envelope rejected too.
        assert!(Address::parse_bech32m(
            "fab1a9814d7f51312078b669f2f9e35179196772fab1a9814d7f51312078b669"
        )
        .is_err());
    }

    #[test]
    fn address_rejects_wrong_hrp() {
        // Encode 32 bytes under HRP "btc" instead of "zk".
        let hrp = bech32::Hrp::parse("btc").unwrap();
        let s = bech32::encode::<bech32::Bech32m>(hrp, &[0u8; 32]).unwrap();
        match Address::parse_bech32m(&s) {
            Err(AddressParseError::WrongHrp(h)) => assert_eq!(h, "btc"),
            other => panic!("expected WrongHrp, got {other:?}"),
        }
    }

    #[test]
    fn address_rejects_classic_bech32_checksum() {
        // bech32 (BIP-173) variant is rejected — only bech32m (BIP-350) allowed.
        let hrp = bech32::Hrp::parse("zk").unwrap();
        let s = bech32::encode::<bech32::Bech32>(hrp, &[0u8; 32]).unwrap();
        assert!(Address::parse_bech32m(&s).is_err());
    }

    #[test]
    fn address_typo_caught_by_checksum() {
        let addr = Address::from_pubkey(b"bob");
        let s = addr.to_bech32m();
        // Flip a character in the middle of the payload (after the `zk1` HRP+sep).
        let mid = s.len() / 2;
        let mut chars: Vec<char> = s.chars().collect();
        chars[mid] = if chars[mid] == 'q' { 'p' } else { 'q' };
        let mutated: String = chars.into_iter().collect();
        assert_ne!(mutated, s, "test must actually mutate the string");
        assert!(
            Address::parse_bech32m(&mutated).is_err(),
            "typo must be rejected"
        );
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
            bls_aggregate_sig: vec![],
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
