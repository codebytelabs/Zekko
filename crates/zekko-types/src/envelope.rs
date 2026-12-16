// SPDX-License-Identifier: MIT OR Apache-2.0
//! Chain-agnostic post-quantum crypto-agility types and versioned signed envelopes.
//!
//! Provides [`CryptoScheme`], [`HybridPublicKeyBytes`], [`HybridSignatureBytes`],
//! and [`HybridEnvelope`] for portable off-chain auth, cross-chain custody, and
//! domain-separated hybrid signing.

use bincode::Options as _;
use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Current wire version for [`HybridEnvelope`].
pub const ENVELOPE_VERSION: u8 = 1;

/// Maximum allowed byte length for [`HybridEnvelope::domain`].
pub const MAX_DOMAIN_LEN: usize = 128;

/// Maximum allowed byte length for [`HybridEnvelope::payload`] (1 MiB).
pub const MAX_PAYLOAD_LEN: usize = 1024 * 1024;

/// Maximum allowed serialized byte length for [`HybridEnvelope::from_bytes`] (2 MiB).
pub const MAX_ENVELOPE_BYTES: u64 = 2 * 1024 * 1024;

/// Domain-separation prefix for [`HybridEnvelope::signing_preimage`].
pub const ENVELOPE_PREIMAGE_TAG: &[u8] = b"ZEKKO_ENV_V1";

// FIPS 204 ML-DSA public key and signature sizes (bytes).
const MLDSA44_PK_LEN: usize = 1312;
const MLDSA44_SIG_LEN: usize = 2420;
const MLDSA65_PK_LEN: usize = 1952;
const MLDSA65_SIG_LEN: usize = 3309;
const MLDSA87_PK_LEN: usize = 2592;
const MLDSA87_SIG_LEN: usize = 4627;

// Classical public key and signature sizes (bytes).
const ED25519_PK_LEN: usize = 32;
const ED25519_SIG_LEN: usize = 64;
const SECP256K1_COMPRESSED_PK_LEN: usize = 33;
const SECP256K1_COMPACT_SIG_LEN: usize = 64;

/// Supported classical, post-quantum (FIPS 204 ML-DSA), and hybrid signature schemes.
#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CryptoScheme {
    /// Classical Ed25519 (32B pk, 64B sig).
    Ed25519 = 1,
    /// Classical secp256k1 ECDSA with compressed public key and compact signature (33B pk, 64B sig).
    Secp256k1Ecdsa = 2,
    /// Pure post-quantum NIST FIPS 204 ML-DSA-44 (1312B pk, 2420B sig).
    MlDsa44 = 10,
    /// Pure post-quantum NIST FIPS 204 ML-DSA-65 (1952B pk, 3309B sig).
    MlDsa65 = 11,
    /// Pure post-quantum NIST FIPS 204 ML-DSA-87 (2592B pk, 4627B sig).
    MlDsa87 = 12,
    /// Hybrid Ed25519 + ML-DSA-65 (1984B pk, 3373B sig).
    HybridEd25519MlDsa65 = 20,
    /// Hybrid secp256k1 ECDSA + ML-DSA-65 (1985B pk, 3373B sig).
    HybridSecp256k1MlDsa65 = 21,
    /// Hybrid Ed25519 + ML-DSA-87 (2624B pk, 4691B sig).
    HybridEd25519MlDsa87 = 22,
    /// Hybrid secp256k1 ECDSA + ML-DSA-87 (2625B pk, 4691B sig).
    HybridSecp256k1MlDsa87 = 23,
}

impl CryptoScheme {
    /// All supported [`CryptoScheme`] variants.
    pub const ALL: [Self; 9] = [
        Self::Ed25519,
        Self::Secp256k1Ecdsa,
        Self::MlDsa44,
        Self::MlDsa65,
        Self::MlDsa87,
        Self::HybridEd25519MlDsa65,
        Self::HybridSecp256k1MlDsa65,
        Self::HybridEd25519MlDsa87,
        Self::HybridSecp256k1MlDsa87,
    ];

    /// Numeric wire identifier (`#[repr(u8)]`).
    pub const fn id(self) -> u8 {
        self as u8
    }

    /// Decode a [`CryptoScheme`] from its numeric wire identifier.
    pub const fn from_id(id: u8) -> Option<Self> {
        match id {
            1 => Some(Self::Ed25519),
            2 => Some(Self::Secp256k1Ecdsa),
            10 => Some(Self::MlDsa44),
            11 => Some(Self::MlDsa65),
            12 => Some(Self::MlDsa87),
            20 => Some(Self::HybridEd25519MlDsa65),
            21 => Some(Self::HybridSecp256k1MlDsa65),
            22 => Some(Self::HybridEd25519MlDsa87),
            23 => Some(Self::HybridSecp256k1MlDsa87),
            _ => None,
        }
    }

    /// Returns `true` if the scheme includes a post-quantum component (pure ML-DSA or hybrid).
    pub const fn is_post_quantum(self) -> bool {
        !matches!(self, Self::Ed25519 | Self::Secp256k1Ecdsa)
    }

    /// Returns `true` if the scheme combines a classical and a post-quantum signature.
    pub const fn is_hybrid(self) -> bool {
        matches!(
            self,
            Self::HybridEd25519MlDsa65
                | Self::HybridSecp256k1MlDsa65
                | Self::HybridEd25519MlDsa87
                | Self::HybridSecp256k1MlDsa87
        )
    }

    /// Canonical lowercase kebab-case identifier string.
    pub const fn canonical_name(self) -> &'static str {
        match self {
            Self::Ed25519 => "ed25519",
            Self::Secp256k1Ecdsa => "secp256k1-ecdsa",
            Self::MlDsa44 => "mldsa44",
            Self::MlDsa65 => "mldsa65",
            Self::MlDsa87 => "mldsa87",
            Self::HybridEd25519MlDsa65 => "hybrid-ed25519-mldsa65",
            Self::HybridSecp256k1MlDsa65 => "hybrid-secp256k1-mldsa65",
            Self::HybridEd25519MlDsa87 => "hybrid-ed25519-mldsa87",
            Self::HybridSecp256k1MlDsa87 => "hybrid-secp256k1-mldsa87",
        }
    }

    /// Expected byte length of the classical public key component (`0` for pure PQ schemes).
    pub const fn expected_classical_pk_len(self) -> usize {
        match self {
            Self::Ed25519 | Self::HybridEd25519MlDsa65 | Self::HybridEd25519MlDsa87 => {
                ED25519_PK_LEN
            }
            Self::Secp256k1Ecdsa | Self::HybridSecp256k1MlDsa65 | Self::HybridSecp256k1MlDsa87 => {
                SECP256K1_COMPRESSED_PK_LEN
            }
            Self::MlDsa44 | Self::MlDsa65 | Self::MlDsa87 => 0,
        }
    }

    /// Expected byte length of the post-quantum public key component (`0` for pure classical schemes).
    pub const fn expected_pq_pk_len(self) -> usize {
        match self {
            Self::Ed25519 | Self::Secp256k1Ecdsa => 0,
            Self::MlDsa44 => MLDSA44_PK_LEN,
            Self::MlDsa65 | Self::HybridEd25519MlDsa65 | Self::HybridSecp256k1MlDsa65 => {
                MLDSA65_PK_LEN
            }
            Self::MlDsa87 | Self::HybridEd25519MlDsa87 | Self::HybridSecp256k1MlDsa87 => {
                MLDSA87_PK_LEN
            }
        }
    }

    /// Exact total public key byte length (classical + post-quantum).
    pub const fn expected_pk_len(self) -> usize {
        self.expected_classical_pk_len() + self.expected_pq_pk_len()
    }

    /// Expected byte length of the classical signature component (`0` for pure PQ schemes).
    pub const fn expected_classical_sig_len(self) -> usize {
        match self {
            Self::Ed25519 | Self::HybridEd25519MlDsa65 | Self::HybridEd25519MlDsa87 => {
                ED25519_SIG_LEN
            }
            Self::Secp256k1Ecdsa | Self::HybridSecp256k1MlDsa65 | Self::HybridSecp256k1MlDsa87 => {
                SECP256K1_COMPACT_SIG_LEN
            }
            Self::MlDsa44 | Self::MlDsa65 | Self::MlDsa87 => 0,
        }
    }

    /// Expected byte length of the post-quantum signature component (`0` for pure classical schemes).
    pub const fn expected_pq_sig_len(self) -> usize {
        match self {
            Self::Ed25519 | Self::Secp256k1Ecdsa => 0,
            Self::MlDsa44 => MLDSA44_SIG_LEN,
            Self::MlDsa65 | Self::HybridEd25519MlDsa65 | Self::HybridSecp256k1MlDsa65 => {
                MLDSA65_SIG_LEN
            }
            Self::MlDsa87 | Self::HybridEd25519MlDsa87 | Self::HybridSecp256k1MlDsa87 => {
                MLDSA87_SIG_LEN
            }
        }
    }

    /// Exact total signature byte length (classical + post-quantum).
    pub const fn expected_sig_len(self) -> usize {
        self.expected_classical_sig_len() + self.expected_pq_sig_len()
    }
}

/// Errors returned when validating or serializing a [`HybridEnvelope`] or key/signature container.
#[derive(Debug, Error)]
pub enum EnvelopeError {
    /// Envelope version is not supported.
    #[error("unsupported envelope version: expected {expected}, got {actual}")]
    UnsupportedVersion {
        /// Expected envelope version.
        expected: u8,
        /// Actual envelope version.
        actual: u8,
    },
    /// Domain separation string exceeds [`MAX_DOMAIN_LEN`] bytes.
    #[error("domain exceeds maximum length of {max} bytes: got {len}")]
    DomainTooLong {
        /// Actual byte length.
        len: usize,
        /// Maximum allowed byte length.
        max: usize,
    },
    /// Payload exceeds [`MAX_PAYLOAD_LEN`] bytes.
    #[error("payload exceeds maximum length of {max} bytes: got {len}")]
    PayloadTooLarge {
        /// Actual byte length.
        len: usize,
        /// Maximum allowed byte length.
        max: usize,
    },
    /// Classical public key length does not match [`CryptoScheme::expected_classical_pk_len`].
    #[error(
        "invalid classical public key length for {scheme:?}: expected {expected}, got {actual}"
    )]
    InvalidClassicalPkLength {
        /// Scheme specified.
        scheme: CryptoScheme,
        /// Expected byte length.
        expected: usize,
        /// Actual byte length.
        actual: usize,
    },
    /// Post-quantum public key length does not match [`CryptoScheme::expected_pq_pk_len`].
    #[error(
        "invalid post-quantum public key length for {scheme:?}: expected {expected}, got {actual}"
    )]
    InvalidPqPkLength {
        /// Scheme specified.
        scheme: CryptoScheme,
        /// Expected byte length.
        expected: usize,
        /// Actual byte length.
        actual: usize,
    },
    /// Classical signature length does not match [`CryptoScheme::expected_classical_sig_len`].
    #[error(
        "invalid classical signature length for {scheme:?}: expected {expected}, got {actual}"
    )]
    InvalidClassicalSigLength {
        /// Scheme specified.
        scheme: CryptoScheme,
        /// Expected byte length.
        expected: usize,
        /// Actual byte length.
        actual: usize,
    },
    /// Post-quantum signature length does not match [`CryptoScheme::expected_pq_sig_len`].
    #[error(
        "invalid post-quantum signature length for {scheme:?}: expected {expected}, got {actual}"
    )]
    InvalidPqSigLength {
        /// Scheme specified.
        scheme: CryptoScheme,
        /// Expected byte length.
        expected: usize,
        /// Actual byte length.
        actual: usize,
    },
    /// JSON serialization or deserialization failed.
    #[error("json serialization error: {0}")]
    Json(#[from] serde_json::Error),
    /// Bincode serialization or deserialization failed.
    #[error("bincode serialization error: {0}")]
    Bincode(#[from] bincode::Error),
}

/// Split classical + post-quantum public key bytes tagged with a [`CryptoScheme`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HybridPublicKeyBytes {
    /// Cryptographic scheme identifier.
    pub scheme: CryptoScheme,
    /// Classical public key bytes (empty if pure ML-DSA).
    pub classical: Vec<u8>,
    /// Post-quantum public key bytes (empty if pure classical).
    pub pq: Vec<u8>,
}

impl HybridPublicKeyBytes {
    /// Verify that `classical` and `pq` byte lengths match `self.scheme`.
    pub fn validate(&self) -> Result<(), EnvelopeError> {
        let expected_classical = self.scheme.expected_classical_pk_len();
        if self.classical.len() != expected_classical {
            return Err(EnvelopeError::InvalidClassicalPkLength {
                scheme: self.scheme,
                expected: expected_classical,
                actual: self.classical.len(),
            });
        }
        let expected_pq = self.scheme.expected_pq_pk_len();
        if self.pq.len() != expected_pq {
            return Err(EnvelopeError::InvalidPqPkLength {
                scheme: self.scheme,
                expected: expected_pq,
                actual: self.pq.len(),
            });
        }
        Ok(())
    }

    /// Return the concatenated classical || pq public key bytes.
    pub fn to_concatenated(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.classical.len() + self.pq.len());
        out.extend_from_slice(&self.classical);
        out.extend_from_slice(&self.pq);
        out
    }
}

/// Split classical + post-quantum signature bytes tagged with a [`CryptoScheme`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HybridSignatureBytes {
    /// Cryptographic scheme identifier.
    pub scheme: CryptoScheme,
    /// Classical signature bytes (empty if pure ML-DSA).
    pub classical: Vec<u8>,
    /// Post-quantum signature bytes (empty if pure classical).
    pub pq: Vec<u8>,
}

impl HybridSignatureBytes {
    /// Verify that `classical` and `pq` byte lengths match `self.scheme`.
    pub fn validate(&self) -> Result<(), EnvelopeError> {
        let expected_classical = self.scheme.expected_classical_sig_len();
        if self.classical.len() != expected_classical {
            return Err(EnvelopeError::InvalidClassicalSigLength {
                scheme: self.scheme,
                expected: expected_classical,
                actual: self.classical.len(),
            });
        }
        let expected_pq = self.scheme.expected_pq_sig_len();
        if self.pq.len() != expected_pq {
            return Err(EnvelopeError::InvalidPqSigLength {
                scheme: self.scheme,
                expected: expected_pq,
                actual: self.pq.len(),
            });
        }
        Ok(())
    }

    /// Return the concatenated classical || pq signature bytes.
    pub fn to_concatenated(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.classical.len() + self.pq.len());
        out.extend_from_slice(&self.classical);
        out.extend_from_slice(&self.pq);
        out
    }
}

/// Portable, versioned, domain-separated hybrid signature envelope.
///
/// Used by wallets, custodians, EVM/BTC/Solana off-chain auth, and cross-chain custody.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HybridEnvelope {
    /// Envelope format version (must be [`ENVELOPE_VERSION`] = `1`).
    pub version: u8,
    /// Cryptographic scheme used to sign [`HybridEnvelope::signing_preimage`].
    pub scheme: CryptoScheme,
    /// Domain separation string (e.g. `"zekko-custody-v1"`, max 128 bytes).
    pub domain: String,
    /// Arbitrary message or transaction hash payload.
    pub payload: Vec<u8>,
    /// Classical public key bytes (empty if pure ML-DSA).
    pub classical_pk: Vec<u8>,
    /// Post-quantum public key bytes (empty if pure classical).
    pub pq_pk: Vec<u8>,
    /// Classical signature bytes (empty if pure ML-DSA).
    pub classical_sig: Vec<u8>,
    /// Post-quantum signature bytes (empty if pure classical).
    pub pq_sig: Vec<u8>,
}

impl HybridEnvelope {
    /// Canonical length-prefixed signing preimage:
    /// `b"ZEKKO_ENV_V1" || version || scheme.id() || (domain.len() as u16 BE) || domain || (payload.len() as u32 BE) || payload || (classical_pk.len() as u16 LE) || classical_pk || (pq_pk.len() as u16 LE) || pq_pk`.
    ///
    /// Both classical and post-quantum signers sign these exact domain-separated bytes,
    /// binding both public keys to prevent scheme downgrade and cross-leg key substitution attacks.
    pub fn signing_preimage(&self) -> Vec<u8> {
        let domain_bytes = self.domain.as_bytes();
        let domain_len = u16::try_from(domain_bytes.len()).unwrap_or(u16::MAX);
        let payload_len = u32::try_from(self.payload.len()).unwrap_or(u32::MAX);
        let classical_pk_len = u16::try_from(self.classical_pk.len()).unwrap_or(u16::MAX);
        let pq_pk_len = u16::try_from(self.pq_pk.len()).unwrap_or(u16::MAX);

        let total = ENVELOPE_PREIMAGE_TAG
            .len()
            .checked_add(1)
            .and_then(|n| n.checked_add(1))
            .and_then(|n| n.checked_add(2))
            .and_then(|n| n.checked_add(domain_bytes.len()))
            .and_then(|n| n.checked_add(4))
            .and_then(|n| n.checked_add(self.payload.len()))
            .and_then(|n| n.checked_add(2))
            .and_then(|n| n.checked_add(self.classical_pk.len()))
            .and_then(|n| n.checked_add(2))
            .and_then(|n| n.checked_add(self.pq_pk.len()))
            .unwrap_or(0);
        let mut out = Vec::with_capacity(total);
        out.extend_from_slice(ENVELOPE_PREIMAGE_TAG);
        out.push(self.version);
        out.push(self.scheme.id());
        out.extend_from_slice(&domain_len.to_be_bytes());
        out.extend_from_slice(domain_bytes);
        out.extend_from_slice(&payload_len.to_be_bytes());
        out.extend_from_slice(&self.payload);
        out.extend_from_slice(&classical_pk_len.to_le_bytes());
        out.extend_from_slice(&self.classical_pk);
        out.extend_from_slice(&pq_pk_len.to_le_bytes());
        out.extend_from_slice(&self.pq_pk);
        out
    }

    /// Validate envelope version, domain length, payload length, and exact public key / signature
    /// byte lengths for `self.scheme`.
    pub fn validate_structure(&self) -> Result<(), EnvelopeError> {
        if self.version != ENVELOPE_VERSION {
            return Err(EnvelopeError::UnsupportedVersion {
                expected: ENVELOPE_VERSION,
                actual: self.version,
            });
        }
        if self.domain.len() > MAX_DOMAIN_LEN {
            return Err(EnvelopeError::DomainTooLong {
                len: self.domain.len(),
                max: MAX_DOMAIN_LEN,
            });
        }
        if self.payload.len() > MAX_PAYLOAD_LEN {
            return Err(EnvelopeError::PayloadTooLarge {
                len: self.payload.len(),
                max: MAX_PAYLOAD_LEN,
            });
        }

        let expected_classical_pk = self.scheme.expected_classical_pk_len();
        if self.classical_pk.len() != expected_classical_pk {
            return Err(EnvelopeError::InvalidClassicalPkLength {
                scheme: self.scheme,
                expected: expected_classical_pk,
                actual: self.classical_pk.len(),
            });
        }

        let expected_pq_pk = self.scheme.expected_pq_pk_len();
        if self.pq_pk.len() != expected_pq_pk {
            return Err(EnvelopeError::InvalidPqPkLength {
                scheme: self.scheme,
                expected: expected_pq_pk,
                actual: self.pq_pk.len(),
            });
        }

        let expected_classical_sig = self.scheme.expected_classical_sig_len();
        if self.classical_sig.len() != expected_classical_sig {
            return Err(EnvelopeError::InvalidClassicalSigLength {
                scheme: self.scheme,
                expected: expected_classical_sig,
                actual: self.classical_sig.len(),
            });
        }

        let expected_pq_sig = self.scheme.expected_pq_sig_len();
        if self.pq_sig.len() != expected_pq_sig {
            return Err(EnvelopeError::InvalidPqSigLength {
                scheme: self.scheme,
                expected: expected_pq_sig,
                actual: self.pq_sig.len(),
            });
        }

        Ok(())
    }

    /// Serialize to canonical JSON string.
    pub fn to_json(&self) -> Result<String, EnvelopeError> {
        Ok(serde_json::to_string(self)?)
    }

    /// Deserialize from a JSON string.
    pub fn from_json(json: &str) -> Result<Self, EnvelopeError> {
        Ok(serde_json::from_str(json)?)
    }

    /// Serialize to compact binary wire format (`bincode`).
    pub fn to_bytes(&self) -> Result<Vec<u8>, EnvelopeError> {
        Ok(bincode::serialize(self)?)
    }

    /// Deserialize from compact binary wire format (`bincode`) with strict size cap
    /// ([`MAX_ENVELOPE_BYTES`]) to prevent OOM DoS from crafted length prefixes.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, EnvelopeError> {
        Ok(bincode::DefaultOptions::new()
            .with_fixint_encoding()
            .allow_trailing_bytes()
            .with_limit(MAX_ENVELOPE_BYTES)
            .deserialize(bytes)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_envelope_for(scheme: CryptoScheme) -> HybridEnvelope {
        HybridEnvelope {
            version: ENVELOPE_VERSION,
            scheme,
            domain: "zekko-custody-v1".to_string(),
            payload: b"transfer-100-zko".to_vec(),
            classical_pk: vec![0x11; scheme.expected_classical_pk_len()],
            pq_pk: vec![0x22; scheme.expected_pq_pk_len()],
            classical_sig: vec![0x33; scheme.expected_classical_sig_len()],
            pq_sig: vec![0x44; scheme.expected_pq_sig_len()],
        }
    }

    #[test]
    fn scheme_id_roundtrip_and_flags() {
        for scheme in CryptoScheme::ALL {
            assert_eq!(CryptoScheme::from_id(scheme.id()), Some(scheme));
            assert!(!scheme.canonical_name().is_empty());
            assert_eq!(
                scheme.expected_pk_len(),
                scheme.expected_classical_pk_len() + scheme.expected_pq_pk_len()
            );
            assert_eq!(
                scheme.expected_sig_len(),
                scheme.expected_classical_sig_len() + scheme.expected_pq_sig_len()
            );
        }
        assert_eq!(CryptoScheme::from_id(0), None);
        assert_eq!(CryptoScheme::from_id(255), None);

        assert!(!CryptoScheme::Ed25519.is_post_quantum());
        assert!(!CryptoScheme::Secp256k1Ecdsa.is_post_quantum());
        assert!(CryptoScheme::MlDsa65.is_post_quantum());
        assert!(!CryptoScheme::MlDsa65.is_hybrid());
        assert!(CryptoScheme::HybridEd25519MlDsa65.is_post_quantum());
        assert!(CryptoScheme::HybridEd25519MlDsa65.is_hybrid());
        assert_eq!(CryptoScheme::HybridEd25519MlDsa65.expected_pk_len(), 1984);
        assert_eq!(CryptoScheme::HybridSecp256k1MlDsa65.expected_pk_len(), 1985);
        assert_eq!(CryptoScheme::HybridEd25519MlDsa65.expected_sig_len(), 3373);
        assert_eq!(
            CryptoScheme::HybridSecp256k1MlDsa65.expected_sig_len(),
            3373
        );
    }

    #[test]
    fn envelope_json_and_bincode_roundtrip_all_schemes() {
        for scheme in CryptoScheme::ALL {
            let env = valid_envelope_for(scheme);
            assert!(env.validate_structure().is_ok());

            let json = env.to_json().unwrap();
            let from_json = HybridEnvelope::from_json(&json).unwrap();
            assert_eq!(env, from_json);

            let bytes = env.to_bytes().unwrap();
            let from_bytes = HybridEnvelope::from_bytes(&bytes).unwrap();
            assert_eq!(env, from_bytes);
        }
    }

    #[test]
    fn validate_structure_rejects_bad_version_and_long_domain() {
        let mut env = valid_envelope_for(CryptoScheme::HybridEd25519MlDsa65);
        env.version = 2;
        assert!(matches!(
            env.validate_structure(),
            Err(EnvelopeError::UnsupportedVersion {
                expected: 1,
                actual: 2
            })
        ));

        let mut env = valid_envelope_for(CryptoScheme::HybridEd25519MlDsa65);
        env.domain = "a".repeat(MAX_DOMAIN_LEN + 1);
        assert!(matches!(
            env.validate_structure(),
            Err(EnvelopeError::DomainTooLong { len: 129, max: 128 })
        ));

        // Exactly MAX_DOMAIN_LEN is allowed.
        env.domain = "a".repeat(MAX_DOMAIN_LEN);
        assert!(env.validate_structure().is_ok());
    }

    #[test]
    fn validate_structure_rejects_mismatched_lengths_and_missing_hybrid_components() {
        // Hybrid missing classical pk.
        let mut env = valid_envelope_for(CryptoScheme::HybridSecp256k1MlDsa65);
        env.classical_pk.clear();
        assert!(matches!(
            env.validate_structure(),
            Err(EnvelopeError::InvalidClassicalPkLength {
                expected: 33,
                actual: 0,
                ..
            })
        ));

        // Hybrid missing pq pk.
        let mut env = valid_envelope_for(CryptoScheme::HybridSecp256k1MlDsa65);
        env.pq_pk.pop();
        assert!(matches!(
            env.validate_structure(),
            Err(EnvelopeError::InvalidPqPkLength {
                expected: 1952,
                actual: 1951,
                ..
            })
        ));

        // Hybrid missing classical sig.
        let mut env = valid_envelope_for(CryptoScheme::HybridEd25519MlDsa87);
        env.classical_sig.clear();
        assert!(matches!(
            env.validate_structure(),
            Err(EnvelopeError::InvalidClassicalSigLength {
                expected: 64,
                actual: 0,
                ..
            })
        ));

        // Hybrid missing pq sig.
        let mut env = valid_envelope_for(CryptoScheme::HybridEd25519MlDsa87);
        env.pq_sig.clear();
        assert!(matches!(
            env.validate_structure(),
            Err(EnvelopeError::InvalidPqSigLength {
                expected: 4627,
                actual: 0,
                ..
            })
        ));

        // Pure ML-DSA rejects non-empty classical component.
        let mut env = valid_envelope_for(CryptoScheme::MlDsa65);
        env.classical_sig = vec![0x01; 64];
        assert!(matches!(
            env.validate_structure(),
            Err(EnvelopeError::InvalidClassicalSigLength {
                expected: 0,
                actual: 64,
                ..
            })
        ));
    }

    #[test]
    fn signing_preimage_is_domain_separated() {
        let base = valid_envelope_for(CryptoScheme::HybridEd25519MlDsa65);
        let base_preimage = base.signing_preimage();

        let mut diff_scheme = base.clone();
        diff_scheme.scheme = CryptoScheme::HybridSecp256k1MlDsa65;
        assert_ne!(base_preimage, diff_scheme.signing_preimage());

        let mut diff_domain = base.clone();
        diff_domain.domain = "zekko-custody-v2".to_string();
        assert_ne!(base_preimage, diff_domain.signing_preimage());

        let mut diff_payload = base.clone();
        diff_payload.payload = b"transfer-101-zko".to_vec();
        assert_ne!(base_preimage, diff_payload.signing_preimage());

        let mut diff_classical_pk = base.clone();
        diff_classical_pk.classical_pk[0] ^= 0xFF;
        assert_ne!(base_preimage, diff_classical_pk.signing_preimage());

        let mut diff_pq_pk = base.clone();
        diff_pq_pk.pq_pk[0] ^= 0xFF;
        assert_ne!(base_preimage, diff_pq_pk.signing_preimage());

        // Length-prefixing prevents domain/payload boundary ambiguity.
        let mut env_a = base.clone();
        env_a.domain = "ab".to_string();
        env_a.payload = b"c".to_vec();
        let mut env_b = base;
        env_b.domain = "a".to_string();
        env_b.payload = b"bc".to_vec();
        assert_ne!(env_a.signing_preimage(), env_b.signing_preimage());
    }

    #[test]
    fn validate_structure_rejects_oversized_payload() {
        let mut env = valid_envelope_for(CryptoScheme::Ed25519);
        env.payload = vec![0xAA; MAX_PAYLOAD_LEN + 1];
        assert!(matches!(
            env.validate_structure(),
            Err(EnvelopeError::PayloadTooLarge {
                len,
                max: MAX_PAYLOAD_LEN
            }) if len == MAX_PAYLOAD_LEN + 1
        ));

        // Exactly MAX_PAYLOAD_LEN is allowed.
        env.payload.pop();
        assert!(env.validate_structure().is_ok());
    }

    #[test]
    fn from_bytes_rejects_crafted_huge_length_oom_payload() {
        // Bincode wire layout: version (u8) || scheme variant index (u32 LE) || domain len (u64 LE)
        // Claim a 1 TiB domain string length; bounded bincode MUST reject cleanly without OOM/panic.
        let mut crafted = Vec::new();
        crafted.push(ENVELOPE_VERSION);
        crafted.extend_from_slice(&0u32.to_le_bytes()); // CryptoScheme::Ed25519 variant 0
        crafted.extend_from_slice(&(1u64 << 40).to_le_bytes()); // 1 TiB length prefix
        crafted.extend_from_slice(b"junk");

        let err = HybridEnvelope::from_bytes(&crafted).unwrap_err();
        assert!(matches!(err, EnvelopeError::Bincode(_)));

        // Also reject valid-looking buffer claiming > MAX_ENVELOPE_BYTES payload.
        let mut crafted_payload = Vec::new();
        crafted_payload.push(ENVELOPE_VERSION);
        crafted_payload.extend_from_slice(&0u32.to_le_bytes());
        crafted_payload.extend_from_slice(&4u64.to_le_bytes());
        crafted_payload.extend_from_slice(b"test");
        crafted_payload.extend_from_slice(&(MAX_ENVELOPE_BYTES + 1).to_le_bytes());
        let err2 = HybridEnvelope::from_bytes(&crafted_payload).unwrap_err();
        assert!(matches!(err2, EnvelopeError::Bincode(_)));
    }

    #[test]
    fn hybrid_key_and_sig_bytes_validate_and_concatenate() {
        let scheme = CryptoScheme::HybridEd25519MlDsa65;
        let pk = HybridPublicKeyBytes {
            scheme,
            classical: vec![1u8; 32],
            pq: vec![2u8; 1952],
        };
        assert!(pk.validate().is_ok());
        assert_eq!(pk.to_concatenated().len(), scheme.expected_pk_len());

        let sig = HybridSignatureBytes {
            scheme,
            classical: vec![3u8; 64],
            pq: vec![4u8; 3309],
        };
        assert!(sig.validate().is_ok());
        assert_eq!(sig.to_concatenated().len(), scheme.expected_sig_len());
    }
}
