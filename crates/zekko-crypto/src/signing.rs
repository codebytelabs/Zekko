//! Ed25519 user-key signing.
//!
//! The standard signature scheme for Zekko wallets, CLI keys, and tx inputs.
//! Uses `ed25519-dalek` v2.

use crate::CryptoError;
use ed25519_dalek::{Signature, Signer as _, SigningKey, Verifier as _, VerifyingKey};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use std::fmt;
use zekko_types::Address;

/// A Zekko keypair. Owns the secret key; never serialized in logs.
pub struct Keypair {
    inner: SigningKey,
}

impl Keypair {
    /// Generate a fresh keypair from the operating‑system CSPRNG.
    pub fn generate() -> Self {
        let mut bytes = [0u8; 32];
        OsRng.fill_bytes(&mut bytes);
        Self {
            inner: SigningKey::from_bytes(&bytes),
        }
    }

    /// Construct from a 32‑byte secret seed. Primarily for tests / key import.
    pub fn from_seed(seed: [u8; 32]) -> Self {
        Self {
            inner: SigningKey::from_bytes(&seed),
        }
    }

    /// Return the verifying (public) key.
    pub fn verifying(&self) -> PublicKey {
        PublicKey {
            inner: self.inner.verifying_key(),
        }
    }

    /// Derive the on‑chain address for this keypair.
    pub fn address(&self) -> Address {
        self.verifying().address()
    }

    /// Sign an arbitrary message.
    pub fn sign(&self, msg: &[u8]) -> Signatur {
        Signatur {
            inner: self.inner.sign(msg),
        }
    }
}

impl fmt::Debug for Keypair {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Never leak secret material in Debug.
        f.debug_struct("Keypair")
            .field("public", &self.verifying())
            .finish_non_exhaustive()
    }
}

/// Ed25519 public key.
#[derive(Clone)]
pub struct PublicKey {
    inner: VerifyingKey,
}

impl PublicKey {
    /// Parse a 32‑byte encoded public key.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, CryptoError> {
        if bytes.len() != 32 {
            return Err(CryptoError::InvalidKey(format!(
                "expected 32 bytes, got {}",
                bytes.len()
            )));
        }
        let mut arr = [0u8; 32];
        arr.copy_from_slice(bytes);
        let inner =
            VerifyingKey::from_bytes(&arr).map_err(|e| CryptoError::InvalidKey(e.to_string()))?;
        Ok(Self { inner })
    }

    /// Raw 32‑byte encoding.
    pub fn to_bytes(&self) -> [u8; 32] {
        self.inner.to_bytes()
    }

    /// Address derived from this public key.
    pub fn address(&self) -> Address {
        Address::from_pubkey(&self.to_bytes())
    }

    /// Verify a signature against a message.
    pub fn verify(&self, msg: &[u8], sig: &Signatur) -> Result<(), CryptoError> {
        self.inner
            .verify(msg, &sig.inner)
            .map_err(|_| CryptoError::VerifyFailed)
    }
}

impl fmt::Debug for PublicKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PublicKey")
            .field("hex", &hex::encode(self.to_bytes()))
            .finish()
    }
}

/// Ed25519 signature (wrapper so we control Serde encoding).
///
/// Named `Signatur` (German spelling) to avoid collision with `ed25519_dalek::Signature`
/// when glob‑imported downstream.
#[derive(Clone)]
pub struct Signatur {
    inner: Signature,
}

impl Signatur {
    /// 64‑byte serialization.
    pub fn to_bytes(&self) -> [u8; 64] {
        self.inner.to_bytes()
    }

    /// Parse from a 64‑byte buffer.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, CryptoError> {
        if bytes.len() != 64 {
            return Err(CryptoError::Signing(format!(
                "expected 64 bytes, got {}",
                bytes.len()
            )));
        }
        let mut arr = [0u8; 64];
        arr.copy_from_slice(bytes);
        Ok(Self {
            inner: Signature::from_bytes(&arr),
        })
    }
}

impl fmt::Debug for Signatur {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Signatur")
            .field("hex", &hex::encode(self.to_bytes()))
            .finish()
    }
}

impl Serialize for Signatur {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        // Serde's generic `[T; N]` impl covers up to N = 32. For our 64-byte
        // signature we serialize as a length-prefixed byte vector instead.
        self.to_bytes().as_slice().to_vec().serialize(s)
    }
}

impl<'de> Deserialize<'de> for Signatur {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        use serde::de::Error as _;
        let bytes: Vec<u8> = Vec::<u8>::deserialize(d)?;
        if bytes.len() != 64 {
            return Err(D::Error::custom(format!(
                "expected 64-byte signature, got {}",
                bytes.len()
            )));
        }
        let mut arr = [0u8; 64];
        arr.copy_from_slice(&bytes);
        Ok(Self {
            inner: Signature::from_bytes(&arr),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sign_and_verify_roundtrip() {
        let kp = Keypair::generate();
        let msg = b"hello zekko";
        let sig = kp.sign(msg);
        assert!(kp.verifying().verify(msg, &sig).is_ok());
    }

    #[test]
    fn verify_fails_for_wrong_message() {
        let kp = Keypair::generate();
        let sig = kp.sign(b"a");
        assert!(kp.verifying().verify(b"b", &sig).is_err());
    }

    #[test]
    fn keypair_address_is_derived_from_pubkey() {
        let kp = Keypair::from_seed([7u8; 32]);
        let expected = Address::from_pubkey(&kp.verifying().to_bytes());
        assert_eq!(kp.address(), expected);
    }

    #[test]
    fn public_key_roundtrip_bytes() {
        let kp = Keypair::generate();
        let pk = kp.verifying();
        let bytes = pk.to_bytes();
        let parsed = PublicKey::from_bytes(&bytes).unwrap();
        assert_eq!(pk.to_bytes(), parsed.to_bytes());
    }

    #[test]
    fn signature_bincode_roundtrip() {
        let kp = Keypair::from_seed([9u8; 32]);
        let sig = kp.sign(b"zekko");
        let bytes = bincode::serialize(&sig).unwrap();
        let decoded: Signatur = bincode::deserialize(&bytes).unwrap();
        assert_eq!(sig.to_bytes(), decoded.to_bytes());
    }
}
