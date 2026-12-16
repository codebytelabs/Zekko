// SPDX-License-Identifier: MIT OR Apache-2.0
//! Pure-Rust NIST FIPS 204 ML-DSA (Module-Lattice-Based Digital Signature Standard).
//!
//! Wraps [`fips204`] (`ML-DSA-44`, `ML-DSA-65`, `ML-DSA-87`) with zero C-FFI,
//! `#![deny(unsafe_code)]`, `wasm32`-compatible CSPRNG via `getrandom`, and
//! automatic secret-key zeroization on drop.
//!
//! Exact NIST FIPS 204 byte lengths:
//! - `ML-DSA-44`: pk = `1312` B, sk = `2560` B, sig = `2420` B
//! - `ML-DSA-65`: pk = `1952` B, sk = `4032` B, sig = `3309` B *(default)*
//! - `ML-DSA-87`: pk = `2592` B, sk = `4896` B, sig = `4627` B

use crate::CryptoError;
use fips204::traits::{KeyGen, SerDes, Signer, Verifier};
use fips204::{ml_dsa_44, ml_dsa_65, ml_dsa_87};
use serde::{Deserialize, Serialize};
use std::fmt;
use zeroize::{ZeroizeOnDrop, Zeroizing};

/// Maximum FIPS 204 context string length in bytes.
pub const MAX_CONTEXT_LEN: usize = 255;

/// NIST FIPS 204 ML-DSA security parameter set.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum MlDsaLevel {
    /// ML-DSA-44 (NIST Category 2 / 128-bit security).
    MlDsa44,
    /// ML-DSA-65 (NIST Category 3 / 192-bit security). Default.
    #[default]
    MlDsa65,
    /// ML-DSA-87 (NIST Category 5 / 256-bit security).
    MlDsa87,
}

impl MlDsaLevel {
    /// ML-DSA-44 public key length in bytes (`1312`).
    pub const ML_DSA_44_PK_LEN: usize = ml_dsa_44::PK_LEN;
    /// ML-DSA-44 secret key length in bytes (`2560`).
    pub const ML_DSA_44_SK_LEN: usize = ml_dsa_44::SK_LEN;
    /// ML-DSA-44 signature length in bytes (`2420`).
    pub const ML_DSA_44_SIG_LEN: usize = ml_dsa_44::SIG_LEN;

    /// ML-DSA-65 public key length in bytes (`1952`).
    pub const ML_DSA_65_PK_LEN: usize = ml_dsa_65::PK_LEN;
    /// ML-DSA-65 secret key length in bytes (`4032`).
    pub const ML_DSA_65_SK_LEN: usize = ml_dsa_65::SK_LEN;
    /// ML-DSA-65 signature length in bytes (`3309`).
    pub const ML_DSA_65_SIG_LEN: usize = ml_dsa_65::SIG_LEN;

    /// ML-DSA-87 public key length in bytes (`2592`).
    pub const ML_DSA_87_PK_LEN: usize = ml_dsa_87::PK_LEN;
    /// ML-DSA-87 secret key length in bytes (`4896`).
    pub const ML_DSA_87_SK_LEN: usize = ml_dsa_87::SK_LEN;
    /// ML-DSA-87 signature length in bytes (`4627`).
    pub const ML_DSA_87_SIG_LEN: usize = ml_dsa_87::SIG_LEN;

    /// Exact public key length in bytes for this parameter set.
    #[must_use]
    pub const fn pk_len(self) -> usize {
        match self {
            Self::MlDsa44 => Self::ML_DSA_44_PK_LEN,
            Self::MlDsa65 => Self::ML_DSA_65_PK_LEN,
            Self::MlDsa87 => Self::ML_DSA_87_PK_LEN,
        }
    }

    /// Exact secret key length in bytes for this parameter set.
    #[must_use]
    pub const fn sk_len(self) -> usize {
        match self {
            Self::MlDsa44 => Self::ML_DSA_44_SK_LEN,
            Self::MlDsa65 => Self::ML_DSA_65_SK_LEN,
            Self::MlDsa87 => Self::ML_DSA_87_SK_LEN,
        }
    }

    /// Exact signature length in bytes for this parameter set.
    #[must_use]
    pub const fn sig_len(self) -> usize {
        match self {
            Self::MlDsa44 => Self::ML_DSA_44_SIG_LEN,
            Self::MlDsa65 => Self::ML_DSA_65_SIG_LEN,
            Self::MlDsa87 => Self::ML_DSA_87_SIG_LEN,
        }
    }

    /// Human-readable NIST parameter set name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::MlDsa44 => "ML-DSA-44",
            Self::MlDsa65 => "ML-DSA-65",
            Self::MlDsa87 => "ML-DSA-87",
        }
    }
}

impl fmt::Display for MlDsaLevel {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Clone, ZeroizeOnDrop)]
enum SecretKeyInner {
    MlDsa44(Box<ml_dsa_44::PrivateKey>),
    MlDsa65(Box<ml_dsa_65::PrivateKey>),
    MlDsa87(Box<ml_dsa_87::PrivateKey>),
}

#[derive(Clone)]
enum PublicKeyInner {
    MlDsa44(Box<ml_dsa_44::PublicKey>),
    MlDsa65(Box<ml_dsa_65::PublicKey>),
    MlDsa87(Box<ml_dsa_87::PublicKey>),
}

/// ML-DSA keypair owning both the public and secret key for a specific [`MlDsaLevel`].
///
/// Secret key material is zeroized on drop and redacted in [`fmt::Debug`].
#[derive(ZeroizeOnDrop)]
pub struct MlDsaKeypair {
    #[zeroize(skip)]
    level: MlDsaLevel,
    #[zeroize(skip)]
    pk: MlDsaPublicKey,
    sk: SecretKeyInner,
}

impl MlDsaKeypair {
    /// Generate a fresh ML-DSA keypair using the platform CSPRNG (`getrandom`).
    pub fn generate(level: MlDsaLevel) -> Result<Self, CryptoError> {
        let (pk_inner, sk_inner) = match level {
            MlDsaLevel::MlDsa44 => {
                let (pk, sk) = ml_dsa_44::KG::try_keygen()
                    .map_err(|e| CryptoError::InvalidKey(format!("ML-DSA-44 keygen: {e}")))?;
                (
                    PublicKeyInner::MlDsa44(Box::new(pk)),
                    SecretKeyInner::MlDsa44(Box::new(sk)),
                )
            }
            MlDsaLevel::MlDsa65 => {
                let (pk, sk) = ml_dsa_65::KG::try_keygen()
                    .map_err(|e| CryptoError::InvalidKey(format!("ML-DSA-65 keygen: {e}")))?;
                (
                    PublicKeyInner::MlDsa65(Box::new(pk)),
                    SecretKeyInner::MlDsa65(Box::new(sk)),
                )
            }
            MlDsaLevel::MlDsa87 => {
                let (pk, sk) = ml_dsa_87::KG::try_keygen()
                    .map_err(|e| CryptoError::InvalidKey(format!("ML-DSA-87 keygen: {e}")))?;
                (
                    PublicKeyInner::MlDsa87(Box::new(pk)),
                    SecretKeyInner::MlDsa87(Box::new(sk)),
                )
            }
        };

        Ok(Self {
            level,
            pk: MlDsaPublicKey {
                level,
                inner: pk_inner,
            },
            sk: sk_inner,
        })
    }

    /// Deterministically derive an ML-DSA keypair from a 32-byte seed (`ML-DSA.KeyGen_internal`).
    ///
    /// Enables BIP-39 / SLIP-10 seed-based key recovery.
    pub fn from_seed(level: MlDsaLevel, seed: [u8; 32]) -> Result<Self, CryptoError> {
        let seed = Zeroizing::new(seed);
        let (pk_inner, sk_inner) = match level {
            MlDsaLevel::MlDsa44 => {
                let (pk, sk) = ml_dsa_44::KG::keygen_from_seed(&seed);
                (
                    PublicKeyInner::MlDsa44(Box::new(pk)),
                    SecretKeyInner::MlDsa44(Box::new(sk)),
                )
            }
            MlDsaLevel::MlDsa65 => {
                let (pk, sk) = ml_dsa_65::KG::keygen_from_seed(&seed);
                (
                    PublicKeyInner::MlDsa65(Box::new(pk)),
                    SecretKeyInner::MlDsa65(Box::new(sk)),
                )
            }
            MlDsaLevel::MlDsa87 => {
                let (pk, sk) = ml_dsa_87::KG::keygen_from_seed(&seed);
                (
                    PublicKeyInner::MlDsa87(Box::new(pk)),
                    SecretKeyInner::MlDsa87(Box::new(sk)),
                )
            }
        };

        Ok(Self {
            level,
            pk: MlDsaPublicKey {
                level,
                inner: pk_inner,
            },
            sk: sk_inner,
        })
    }

    /// Reconstruct an ML-DSA keypair from raw public and secret key bytes.
    ///
    /// Verifies that the public key derived from `sk` matches `pk`, rejecting mismatched pairs.
    pub fn from_bytes(level: MlDsaLevel, pk: &[u8], sk: &[u8]) -> Result<Self, CryptoError> {
        let parsed_pk = MlDsaPublicKey::from_bytes(level, pk)?;
        if sk.len() != level.sk_len() {
            return Err(CryptoError::InvalidKey(format!(
                "{level} secret key: expected {} bytes, got {}",
                level.sk_len(),
                sk.len()
            )));
        }

        let sk_inner = match level {
            MlDsaLevel::MlDsa44 => {
                let mut arr = Zeroizing::new([0u8; ml_dsa_44::SK_LEN]);
                arr.copy_from_slice(sk);
                let parsed = ml_dsa_44::PrivateKey::try_from_bytes(*arr)
                    .map_err(|e| CryptoError::InvalidKey(format!("ML-DSA-44 sk: {e}")))?;
                if parsed.get_public_key().into_bytes().as_slice() != pk {
                    return Err(CryptoError::InvalidKey(
                        "ML-DSA-44 public key does not match secret key".to_owned(),
                    ));
                }
                SecretKeyInner::MlDsa44(Box::new(parsed))
            }
            MlDsaLevel::MlDsa65 => {
                let mut arr = Zeroizing::new([0u8; ml_dsa_65::SK_LEN]);
                arr.copy_from_slice(sk);
                let parsed = ml_dsa_65::PrivateKey::try_from_bytes(*arr)
                    .map_err(|e| CryptoError::InvalidKey(format!("ML-DSA-65 sk: {e}")))?;
                if parsed.get_public_key().into_bytes().as_slice() != pk {
                    return Err(CryptoError::InvalidKey(
                        "ML-DSA-65 public key does not match secret key".to_owned(),
                    ));
                }
                SecretKeyInner::MlDsa65(Box::new(parsed))
            }
            MlDsaLevel::MlDsa87 => {
                let mut arr = Zeroizing::new([0u8; ml_dsa_87::SK_LEN]);
                arr.copy_from_slice(sk);
                let parsed = ml_dsa_87::PrivateKey::try_from_bytes(*arr)
                    .map_err(|e| CryptoError::InvalidKey(format!("ML-DSA-87 sk: {e}")))?;
                if parsed.get_public_key().into_bytes().as_slice() != pk {
                    return Err(CryptoError::InvalidKey(
                        "ML-DSA-87 public key does not match secret key".to_owned(),
                    ));
                }
                SecretKeyInner::MlDsa87(Box::new(parsed))
            }
        };

        Ok(Self {
            level,
            pk: parsed_pk,
            sk: sk_inner,
        })
    }

    /// Load a keypair from `path`, or generate and persist one if the file does not exist.
    ///
    /// File format: `pk || sk` using exact FIPS 204 byte lengths for `level`.
    /// On Unix, newly created key files are written with restrictive `0o600` permissions.
    #[cfg(feature = "std")]
    pub fn load_or_generate(
        path: &std::path::Path,
        level: MlDsaLevel,
    ) -> Result<Self, CryptoError> {
        let pk_len = level.pk_len();
        let sk_len = level.sk_len();
        if path.exists() {
            let bytes = Zeroizing::new(std::fs::read(path).map_err(|e| {
                CryptoError::InvalidKey(format!("read {level} key {}: {e}", path.display()))
            })?);
            if bytes.len() != pk_len + sk_len {
                return Err(CryptoError::InvalidKey(format!(
                    "{level} key file {}: expected {} bytes, got {}",
                    path.display(),
                    pk_len + sk_len,
                    bytes.len()
                )));
            }
            return Self::from_bytes(level, &bytes[..pk_len], &bytes[pk_len..]);
        }

        let kp = Self::generate(level)?;
        let mut bytes = Zeroizing::new(Vec::with_capacity(pk_len + sk_len));
        bytes.extend_from_slice(&kp.pk.to_bytes());
        let sk_bytes = Zeroizing::new(kp.to_secret_bytes());
        bytes.extend_from_slice(&sk_bytes);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                CryptoError::InvalidKey(format!("create {level} key dir {}: {e}", parent.display()))
            })?;
        }
        #[cfg(unix)]
        {
            use std::io::Write as _;
            use std::os::unix::fs::OpenOptionsExt as _;
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(path)
                .map_err(|e| {
                    CryptoError::InvalidKey(format!("create {level} key {}: {e}", path.display()))
                })?;
            file.write_all(&bytes).map_err(|e| {
                CryptoError::InvalidKey(format!("write {level} key {}: {e}", path.display()))
            })?;
        }
        #[cfg(not(unix))]
        {
            std::fs::write(path, bytes.as_slice()).map_err(|e| {
                CryptoError::InvalidKey(format!("write {level} key {}: {e}", path.display()))
            })?;
        }
        Ok(kp)
    }

    /// Return the security parameter set of this keypair.
    #[must_use]
    pub const fn level(&self) -> MlDsaLevel {
        self.level
    }

    /// Return a reference to the public key.
    #[must_use]
    pub const fn public_key(&self) -> &MlDsaPublicKey {
        &self.pk
    }

    /// Return a cloned copy of the public (verifying) key.
    #[must_use]
    pub fn verifying(&self) -> MlDsaPublicKey {
        self.pk.clone()
    }

    /// Export the raw secret key bytes.
    #[must_use]
    pub fn to_secret_bytes(&self) -> Vec<u8> {
        match &self.sk {
            SecretKeyInner::MlDsa44(sk) => {
                let arr = Zeroizing::new((**sk).clone().into_bytes());
                arr.to_vec()
            }
            SecretKeyInner::MlDsa65(sk) => {
                let arr = Zeroizing::new((**sk).clone().into_bytes());
                arr.to_vec()
            }
            SecretKeyInner::MlDsa87(sk) => {
                let arr = Zeroizing::new((**sk).clone().into_bytes());
                arr.to_vec()
            }
        }
    }

    /// Sign `msg` with FIPS 204 domain-separation context `ctx` (hedged/randomized).
    ///
    /// Rejects `ctx.len() > 255` with [`CryptoError::Signing`].
    pub fn sign(&self, msg: &[u8], ctx: &[u8]) -> Result<MlDsaSignature, CryptoError> {
        validate_context(ctx)?;
        let bytes = match &self.sk {
            SecretKeyInner::MlDsa44(sk) => sk
                .try_sign(msg, ctx)
                .map_err(|e| CryptoError::Signing(format!("ML-DSA-44 sign: {e}")))?
                .to_vec(),
            SecretKeyInner::MlDsa65(sk) => sk
                .try_sign(msg, ctx)
                .map_err(|e| CryptoError::Signing(format!("ML-DSA-65 sign: {e}")))?
                .to_vec(),
            SecretKeyInner::MlDsa87(sk) => sk
                .try_sign(msg, ctx)
                .map_err(|e| CryptoError::Signing(format!("ML-DSA-87 sign: {e}")))?
                .to_vec(),
        };
        Ok(MlDsaSignature {
            level: self.level,
            bytes,
        })
    }

    /// Sign `msg` deterministically with FIPS 204 context `ctx` (zero signing randomness).
    ///
    /// Rejects `ctx.len() > 255` with [`CryptoError::Signing`].
    pub fn sign_deterministic(
        &self,
        msg: &[u8],
        ctx: &[u8],
    ) -> Result<MlDsaSignature, CryptoError> {
        validate_context(ctx)?;
        const ZERO_SEED: [u8; 32] = [0u8; 32];
        let bytes = match &self.sk {
            SecretKeyInner::MlDsa44(sk) => sk
                .try_sign_with_seed(&ZERO_SEED, msg, ctx)
                .map_err(|e| CryptoError::Signing(format!("ML-DSA-44 deterministic sign: {e}")))?
                .to_vec(),
            SecretKeyInner::MlDsa65(sk) => sk
                .try_sign_with_seed(&ZERO_SEED, msg, ctx)
                .map_err(|e| CryptoError::Signing(format!("ML-DSA-65 deterministic sign: {e}")))?
                .to_vec(),
            SecretKeyInner::MlDsa87(sk) => sk
                .try_sign_with_seed(&ZERO_SEED, msg, ctx)
                .map_err(|e| CryptoError::Signing(format!("ML-DSA-87 deterministic sign: {e}")))?
                .to_vec(),
        };
        Ok(MlDsaSignature {
            level: self.level,
            bytes,
        })
    }
}

impl fmt::Debug for MlDsaKeypair {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MlDsaKeypair")
            .field("level", &self.level)
            .field("public_key", &self.pk)
            .field("secret_key", &"[REDACTED]")
            .finish()
    }
}

/// ML-DSA public (verifying) key.
#[derive(Clone)]
pub struct MlDsaPublicKey {
    level: MlDsaLevel,
    inner: PublicKeyInner,
}

impl MlDsaPublicKey {
    /// Parse an ML-DSA public key from raw FIPS 204 encoded bytes.
    pub fn from_bytes(level: MlDsaLevel, bytes: &[u8]) -> Result<Self, CryptoError> {
        if bytes.len() != level.pk_len() {
            return Err(CryptoError::InvalidKey(format!(
                "{level} public key: expected {} bytes, got {}",
                level.pk_len(),
                bytes.len()
            )));
        }
        let inner = match level {
            MlDsaLevel::MlDsa44 => {
                let arr: [u8; ml_dsa_44::PK_LEN] = bytes.try_into().map_err(|_| {
                    CryptoError::InvalidKey("ML-DSA-44 public key length mismatch".to_owned())
                })?;
                let parsed = ml_dsa_44::PublicKey::try_from_bytes(arr)
                    .map_err(|e| CryptoError::InvalidKey(format!("ML-DSA-44 pk: {e}")))?;
                PublicKeyInner::MlDsa44(Box::new(parsed))
            }
            MlDsaLevel::MlDsa65 => {
                let arr: [u8; ml_dsa_65::PK_LEN] = bytes.try_into().map_err(|_| {
                    CryptoError::InvalidKey("ML-DSA-65 public key length mismatch".to_owned())
                })?;
                let parsed = ml_dsa_65::PublicKey::try_from_bytes(arr)
                    .map_err(|e| CryptoError::InvalidKey(format!("ML-DSA-65 pk: {e}")))?;
                PublicKeyInner::MlDsa65(Box::new(parsed))
            }
            MlDsaLevel::MlDsa87 => {
                let arr: [u8; ml_dsa_87::PK_LEN] = bytes.try_into().map_err(|_| {
                    CryptoError::InvalidKey("ML-DSA-87 public key length mismatch".to_owned())
                })?;
                let parsed = ml_dsa_87::PublicKey::try_from_bytes(arr)
                    .map_err(|e| CryptoError::InvalidKey(format!("ML-DSA-87 pk: {e}")))?;
                PublicKeyInner::MlDsa87(Box::new(parsed))
            }
        };

        Ok(Self { level, inner })
    }

    /// Security parameter set of this public key.
    #[must_use]
    pub const fn level(&self) -> MlDsaLevel {
        self.level
    }

    /// Encode this public key to its exact FIPS 204 byte representation.
    #[must_use]
    pub fn to_bytes(&self) -> Vec<u8> {
        match &self.inner {
            PublicKeyInner::MlDsa44(pk) => (**pk).clone().into_bytes().to_vec(),
            PublicKeyInner::MlDsa65(pk) => (**pk).clone().into_bytes().to_vec(),
            PublicKeyInner::MlDsa87(pk) => (**pk).clone().into_bytes().to_vec(),
        }
    }

    /// Exact byte length of this public key.
    #[must_use]
    pub const fn len(&self) -> usize {
        self.level.pk_len()
    }

    /// Returns `false` (all FIPS 204 public keys are non-empty).
    #[must_use]
    pub const fn is_empty(&self) -> bool {
        false
    }

    /// Verify `sig` over `msg` with FIPS 204 domain-separation context `ctx`.
    pub fn verify(&self, msg: &[u8], ctx: &[u8], sig: &MlDsaSignature) -> Result<(), CryptoError> {
        if ctx.len() > MAX_CONTEXT_LEN {
            return Err(CryptoError::VerifyFailed);
        }
        if sig.level != self.level || sig.bytes.len() != self.level.sig_len() {
            return Err(CryptoError::VerifyFailed);
        }

        let ok = match (&self.inner, self.level) {
            (PublicKeyInner::MlDsa44(pk), MlDsaLevel::MlDsa44) => {
                let Ok(arr) = <[u8; ml_dsa_44::SIG_LEN]>::try_from(sig.bytes.as_slice()) else {
                    return Err(CryptoError::VerifyFailed);
                };
                pk.verify(msg, &arr, ctx)
            }
            (PublicKeyInner::MlDsa65(pk), MlDsaLevel::MlDsa65) => {
                let Ok(arr) = <[u8; ml_dsa_65::SIG_LEN]>::try_from(sig.bytes.as_slice()) else {
                    return Err(CryptoError::VerifyFailed);
                };
                pk.verify(msg, &arr, ctx)
            }
            (PublicKeyInner::MlDsa87(pk), MlDsaLevel::MlDsa87) => {
                let Ok(arr) = <[u8; ml_dsa_87::SIG_LEN]>::try_from(sig.bytes.as_slice()) else {
                    return Err(CryptoError::VerifyFailed);
                };
                pk.verify(msg, &arr, ctx)
            }
            _ => false,
        };

        if ok {
            Ok(())
        } else {
            Err(CryptoError::VerifyFailed)
        }
    }
}

impl PartialEq for MlDsaPublicKey {
    fn eq(&self, other: &Self) -> bool {
        self.level == other.level && self.to_bytes() == other.to_bytes()
    }
}

impl Eq for MlDsaPublicKey {}

impl fmt::Debug for MlDsaPublicKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MlDsaPublicKey")
            .field("level", &self.level)
            .field("bytes_len", &self.len())
            .finish()
    }
}

/// ML-DSA detached signature.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MlDsaSignature {
    level: MlDsaLevel,
    bytes: Vec<u8>,
}

impl MlDsaSignature {
    /// Parse an ML-DSA signature from raw FIPS 204 encoded bytes.
    pub fn from_bytes(level: MlDsaLevel, bytes: &[u8]) -> Result<Self, CryptoError> {
        if bytes.len() != level.sig_len() {
            return Err(CryptoError::Signing(format!(
                "{level} signature: expected {} bytes, got {}",
                level.sig_len(),
                bytes.len()
            )));
        }
        Ok(Self {
            level,
            bytes: bytes.to_vec(),
        })
    }

    /// Security parameter set of this signature.
    #[must_use]
    pub const fn level(&self) -> MlDsaLevel {
        self.level
    }

    /// Clone signature bytes into a `Vec<u8>`.
    #[must_use]
    pub fn to_bytes(&self) -> Vec<u8> {
        self.bytes.clone()
    }

    /// Borrow the raw signature bytes.
    #[must_use]
    pub fn as_bytes(&self) -> &[u8] {
        &self.bytes
    }

    /// Signature byte length.
    #[must_use]
    pub fn len(&self) -> usize {
        self.bytes.len()
    }

    /// Returns `false` (all FIPS 204 signatures are non-empty).
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.bytes.is_empty()
    }
}

impl fmt::Debug for MlDsaSignature {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MlDsaSignature")
            .field("level", &self.level)
            .field("bytes_len", &self.bytes.len())
            .finish()
    }
}

fn validate_context(ctx: &[u8]) -> Result<(), CryptoError> {
    if ctx.len() > MAX_CONTEXT_LEN {
        return Err(CryptoError::Signing(format!(
            "ML-DSA context length {} exceeds maximum {MAX_CONTEXT_LEN}",
            ctx.len()
        )));
    }
    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;

    const ALL_LEVELS: [MlDsaLevel; 3] = [
        MlDsaLevel::MlDsa44,
        MlDsaLevel::MlDsa65,
        MlDsaLevel::MlDsa87,
    ];

    #[test]
    fn exact_fips204_byte_lengths() {
        assert_eq!(MlDsaLevel::MlDsa44.pk_len(), 1312);
        assert_eq!(MlDsaLevel::MlDsa44.sk_len(), 2560);
        assert_eq!(MlDsaLevel::MlDsa44.sig_len(), 2420);

        assert_eq!(MlDsaLevel::MlDsa65.pk_len(), 1952);
        assert_eq!(MlDsaLevel::MlDsa65.sk_len(), 4032);
        assert_eq!(MlDsaLevel::MlDsa65.sig_len(), 3309);

        assert_eq!(MlDsaLevel::MlDsa87.pk_len(), 2592);
        assert_eq!(MlDsaLevel::MlDsa87.sk_len(), 4896);
        assert_eq!(MlDsaLevel::MlDsa87.sig_len(), 4627);
    }

    #[test]
    fn sign_and_verify_roundtrip_all_levels() {
        let msg = b"zekko fips 204 ml-dsa";
        let ctx = b"zekko-v1";
        for level in ALL_LEVELS {
            let kp = MlDsaKeypair::generate(level).unwrap();
            assert_eq!(kp.public_key().to_bytes().len(), level.pk_len());
            assert_eq!(kp.to_secret_bytes().len(), level.sk_len());

            let sig = kp.sign(msg, ctx).unwrap();
            assert_eq!(sig.len(), level.sig_len());
            assert!(kp.public_key().verify(msg, ctx, &sig).is_ok());

            let sig_det = kp.sign_deterministic(msg, ctx).unwrap();
            assert_eq!(sig_det.len(), level.sig_len());
            assert!(kp.public_key().verify(msg, ctx, &sig_det).is_ok());

            // Deterministic signatures with same key/msg/ctx are identical.
            let sig_det2 = kp.sign_deterministic(msg, ctx).unwrap();
            assert_eq!(sig_det.as_bytes(), sig_det2.as_bytes());
        }
    }

    #[test]
    fn deterministic_keygen_from_seed_is_reproducible() {
        let seed = [42u8; 32];
        let msg = b"recovery test";
        let ctx = b"zekko-seed";
        for level in ALL_LEVELS {
            let kp1 = MlDsaKeypair::from_seed(level, seed).unwrap();
            let kp2 = MlDsaKeypair::from_seed(level, seed).unwrap();
            assert_eq!(kp1.public_key().to_bytes(), kp2.public_key().to_bytes());
            assert_eq!(kp1.to_secret_bytes(), kp2.to_secret_bytes());

            let sig = kp1.sign_deterministic(msg, ctx).unwrap();
            assert!(kp2.public_key().verify(msg, ctx, &sig).is_ok());
        }
    }

    #[test]
    fn keypair_from_bytes_roundtrip() {
        for level in ALL_LEVELS {
            let kp = MlDsaKeypair::generate(level).unwrap();
            let pk_bytes = kp.public_key().to_bytes();
            let sk_bytes = kp.to_secret_bytes();

            let restored = MlDsaKeypair::from_bytes(level, &pk_bytes, &sk_bytes).unwrap();
            let sig = restored.sign(b"restored", b"ctx").unwrap();
            assert!(kp.public_key().verify(b"restored", b"ctx", &sig).is_ok());
        }
    }

    #[test]
    fn context_mismatch_fails_verification() {
        for level in ALL_LEVELS {
            let kp = MlDsaKeypair::generate(level).unwrap();
            let sig = kp.sign(b"payload", b"zekko-v1").unwrap();
            assert!(kp
                .public_key()
                .verify(b"payload", b"zekko-v2", &sig)
                .is_err());
        }
    }

    #[test]
    fn context_over_255_bytes_is_rejected() {
        let long_ctx = [0xAAu8; 256];
        let kp = MlDsaKeypair::generate(MlDsaLevel::MlDsa65).unwrap();
        let err = kp.sign(b"msg", &long_ctx).unwrap_err();
        assert!(matches!(err, CryptoError::Signing(_)));

        let err_det = kp.sign_deterministic(b"msg", &long_ctx).unwrap_err();
        assert!(matches!(err_det, CryptoError::Signing(_)));
    }

    #[test]
    fn tampered_message_signature_wrong_key_and_wrong_level_fail() {
        let kp1 = MlDsaKeypair::generate(MlDsaLevel::MlDsa65).unwrap();
        let kp2 = MlDsaKeypair::generate(MlDsaLevel::MlDsa65).unwrap();
        let kp44 = MlDsaKeypair::generate(MlDsaLevel::MlDsa44).unwrap();

        let sig = kp1.sign(b"original", b"ctx").unwrap();

        // Tampered message
        assert!(kp1.public_key().verify(b"tampered", b"ctx", &sig).is_err());

        // Wrong public key
        assert!(kp2.public_key().verify(b"original", b"ctx", &sig).is_err());

        // Wrong level
        assert!(kp44.public_key().verify(b"original", b"ctx", &sig).is_err());

        // Tampered signature byte
        let mut bad_bytes = sig.to_bytes();
        bad_bytes[0] ^= 0xFF;
        let bad_sig = MlDsaSignature::from_bytes(MlDsaLevel::MlDsa65, &bad_bytes).unwrap();
        assert!(kp1
            .public_key()
            .verify(b"original", b"ctx", &bad_sig)
            .is_err());

        // Wrong level byte length
        assert!(
            MlDsaPublicKey::from_bytes(MlDsaLevel::MlDsa44, &kp1.public_key().to_bytes()).is_err()
        );
        assert!(MlDsaSignature::from_bytes(MlDsaLevel::MlDsa87, sig.as_bytes()).is_err());
    }

    #[test]
    fn debug_redacts_secret_key() {
        let kp = MlDsaKeypair::generate(MlDsaLevel::MlDsa65).unwrap();
        let dbg = format!("{kp:?}");
        assert!(dbg.contains("[REDACTED]"));
    }

    #[test]
    fn keypair_from_bytes_rejects_mismatched_pk_and_sk() {
        for level in ALL_LEVELS {
            let kp1 = MlDsaKeypair::generate(level).unwrap();
            let kp2 = MlDsaKeypair::generate(level).unwrap();
            let err = MlDsaKeypair::from_bytes(
                level,
                &kp2.public_key().to_bytes(),
                &kp1.to_secret_bytes(),
            )
            .unwrap_err();
            assert!(matches!(err, CryptoError::InvalidKey(_)));
        }
    }

    #[cfg(feature = "std")]
    #[test]
    fn load_or_generate_persists_and_reloads() {
        let dir = std::env::temp_dir().join(format!("zekko-mldsa-persist-{}", std::process::id()));
        let path = dir.join("validator-mldsa65.key");
        let _ = std::fs::remove_dir_all(&dir);

        let kp1 = MlDsaKeypair::load_or_generate(&path, MlDsaLevel::MlDsa65).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        let kp2 = MlDsaKeypair::load_or_generate(&path, MlDsaLevel::MlDsa65).unwrap();
        assert_eq!(kp1.public_key().to_bytes(), kp2.public_key().to_bytes());
        assert_eq!(kp1.to_secret_bytes(), kp2.to_secret_bytes());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
