//! BLS12-381 validator signatures (feature-gated behind `bls`).
//!
//! Uses `blst` — the same implementation Ethereum consensus clients use.
//! This module is compiled only when the `bls` feature is enabled because
//! `blst` links native C code and increases build time substantially.

use crate::CryptoError;
use blst::min_pk::{PublicKey, SecretKey, Signature};
use blst::BLST_ERROR;

/// Domain separation tag — MUST match across all Zekko implementations.
pub const DST: &[u8] = b"ZEKKO_BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_";

/// BLS private key.
pub struct BlsSecretKey {
    inner: SecretKey,
}

impl BlsSecretKey {
    /// Generate a fresh key from raw entropy. Provide 32 bytes of ikm.
    pub fn from_ikm(ikm: &[u8]) -> Result<Self, CryptoError> {
        SecretKey::key_gen(ikm, &[])
            .map(|inner| Self { inner })
            .map_err(|e| CryptoError::InvalidKey(format!("{e:?}")))
    }

    /// Public key for this private key.
    pub fn public(&self) -> BlsPublicKey {
        BlsPublicKey {
            inner: self.inner.sk_to_pk(),
        }
    }

    /// Sign a message.
    pub fn sign(&self, msg: &[u8]) -> BlsSignature {
        BlsSignature {
            inner: self.inner.sign(msg, DST, &[]),
        }
    }
}

/// BLS public key.
#[derive(Clone)]
pub struct BlsPublicKey {
    inner: PublicKey,
}

impl BlsPublicKey {
    /// Serialize to compressed 48 bytes.
    pub fn to_bytes(&self) -> [u8; 48] {
        self.inner.compress()
    }

    /// Parse from compressed bytes.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, CryptoError> {
        PublicKey::from_bytes(bytes)
            .map(|inner| Self { inner })
            .map_err(|e| CryptoError::InvalidKey(format!("{e:?}")))
    }

    /// Verify a signature over a message.
    pub fn verify(&self, msg: &[u8], sig: &BlsSignature) -> Result<(), CryptoError> {
        let err = sig.inner.verify(true, msg, DST, &[], &self.inner, true);
        if err == BLST_ERROR::BLST_SUCCESS {
            Ok(())
        } else {
            Err(CryptoError::VerifyFailed)
        }
    }
}

/// BLS signature.
#[derive(Clone)]
pub struct BlsSignature {
    inner: Signature,
}

impl BlsSignature {
    /// Serialize to compressed 96 bytes.
    pub fn to_bytes(&self) -> [u8; 96] {
        self.inner.compress()
    }

    /// Parse from compressed bytes.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, CryptoError> {
        Signature::from_bytes(bytes)
            .map(|inner| Self { inner })
            .map_err(|e| CryptoError::Signing(format!("{e:?}")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sign_verify_roundtrip() {
        let sk = BlsSecretKey::from_ikm(&[7u8; 32]).unwrap();
        let pk = sk.public();
        let msg = b"zekko-bls";
        let sig = sk.sign(msg);
        assert!(pk.verify(msg, &sig).is_ok());
        assert!(pk.verify(b"different", &sig).is_err());
    }

    #[test]
    fn pubkey_roundtrip_bytes() {
        let sk = BlsSecretKey::from_ikm(&[9u8; 32]).unwrap();
        let pk = sk.public();
        let bytes = pk.to_bytes();
        let parsed = BlsPublicKey::from_bytes(&bytes).unwrap();
        assert_eq!(pk.to_bytes(), parsed.to_bytes());
    }
}
