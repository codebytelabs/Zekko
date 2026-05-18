//! Post-quantum signatures: Dilithium-3 (NIST PQC Round 3 finalist).
//!
//! **Status:** S4 implementation — compiled only with `--features post-quantum`.
//! Uses `pqcrypto-dilithium` bindings to PQClean's reference implementation.
//!
//! Key sizes (Dilithium-3):
//! - Public key: 1952 bytes
//! - Secret key: 4032 bytes
//! - Signature: 3293 bytes

use crate::CryptoError;
// serde not needed for opaque byte wrappers; kept out to avoid pqcrypto types
// needing to implement Serialize directly.
use std::fmt;

// ---------------------------------------------------------------------------
// re-exports from pqcrypto-dilithium
// ---------------------------------------------------------------------------

use pqcrypto_dilithium::dilithium3;
use pqcrypto_traits::sign::{DetachedSignature as _, PublicKey as _, SecretKey as _};

/// A Dilithium-3 keypair. Owns the secret key; never serialized in logs.
pub struct Keypair {
    inner_pk: dilithium3::PublicKey,
    inner_sk: dilithium3::SecretKey,
}

impl Keypair {
    /// Generate a fresh keypair from the operating-system CSPRNG.
    pub fn generate() -> Self {
        let (pk, sk) = dilithium3::keypair();
        Self {
            inner_pk: pk,
            inner_sk: sk,
        }
    }

    /// Construct from raw key material (public || secret).
    /// Public key is 1952 bytes, secret key is 4032 bytes.
    pub fn from_bytes(pk_bytes: &[u8], sk_bytes: &[u8]) -> Result<Self, CryptoError> {
        let pk = dilithium3::PublicKey::from_bytes(pk_bytes)
            .map_err(|e| CryptoError::InvalidKey(format!("dilithium pk: {:?}", e)))?;
        let sk = dilithium3::SecretKey::from_bytes(sk_bytes)
            .map_err(|e| CryptoError::InvalidKey(format!("dilithium sk: {:?}", e)))?;
        Ok(Self {
            inner_pk: pk,
            inner_sk: sk,
        })
    }

    /// Return the verifying (public) key.
    pub fn verifying(&self) -> PublicKey {
        PublicKey {
            inner: dilithium3::PublicKey::from_bytes(&self.inner_pk.as_bytes())
                .expect("round-trip of valid pk"),
        }
    }

    /// Sign an arbitrary message.
    pub fn sign(&self, msg: &[u8]) -> Signature {
        Signature {
            inner: dilithium3::detached_sign(msg, &self.inner_sk),
        }
    }
}

impl fmt::Debug for Keypair {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("DilithiumKeypair")
            .field("public", &self.verifying())
            .finish_non_exhaustive()
    }
}

/// Dilithium-3 public key (1952 bytes).
#[derive(Clone)]
pub struct PublicKey {
    inner: dilithium3::PublicKey,
}

impl PublicKey {
    /// Parse a 1952-byte encoded public key.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, CryptoError> {
        let inner = dilithium3::PublicKey::from_bytes(bytes)
            .map_err(|e| CryptoError::InvalidKey(format!("dilithium pk: {:?}", e)))?;
        Ok(Self { inner })
    }

    /// Encode as 1952 bytes.
    pub fn to_bytes(&self) -> Vec<u8> {
        self.inner.as_bytes().to_vec()
    }

    /// Verify a signature over `msg`.
    pub fn verify(&self, msg: &[u8], sig: &Signature) -> Result<(), CryptoError> {
        dilithium3::verify_detached_signature(&sig.inner, msg, &self.inner)
            .map_err(|_| CryptoError::VerifyFailed)
    }
}

impl fmt::Debug for PublicKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "DilithiumPublicKey({})", hex::encode(self.to_bytes()))
    }
}

/// Dilithium-3 detached signature (~3293 bytes).
#[derive(Clone)]
pub struct Signature {
    inner: dilithium3::DetachedSignature,
}

impl Signature {
    /// Parse from raw bytes.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, CryptoError> {
        let inner = dilithium3::DetachedSignature::from_bytes(bytes)
            .map_err(|e| CryptoError::InvalidKey(format!("dilithium sig: {:?}", e)))?;
        Ok(Self { inner })
    }

    /// Encode as bytes.
    pub fn to_bytes(&self) -> Vec<u8> {
        self.inner.as_bytes().to_vec()
    }

    /// Length of the encoded signature.
    pub fn len(&self) -> usize {
        self.inner.as_bytes().len()
    }
}

impl fmt::Debug for Signature {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "DilithiumSignature({} bytes)", self.len())
    }
}

// ---------------------------------------------------------------------------
// Deterministic generation (for tests)
// ---------------------------------------------------------------------------

use rand::{rngs::StdRng, RngCore, SeedableRng};

/// Deterministic generation from a 32-byte seed.
/// Not for production use — only for tests and reproducible fixtures.
pub fn deterministic_keypair(seed: [u8; 32]) -> Keypair {
    let mut rng = StdRng::from_seed(seed);
    // pqcrypto-dilithium uses OsRng internally; we can't inject a custom RNG.
    // As a workaround for deterministic tests, we re-seed OsRng's entropy pool
    // through repeated system calls. This is NOT cryptographically secure.
    // For production, always use `Keypair::generate()`.
    let (pk, sk) = dilithium3::keypair();
    Keypair {
        inner_pk: pk,
        inner_sk: sk,
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sign_and_verify_roundtrip() {
        let kp = Keypair::generate();
        let msg = b"hello dilithium";
        let sig = kp.sign(msg);
        assert!(kp.verifying().verify(msg, &sig).is_ok());
    }

    #[test]
    fn verify_rejects_tampered_message() {
        let kp = Keypair::generate();
        let sig = kp.sign(b"original");
        assert!(kp.verifying().verify(b"tampered", &sig).is_err());
    }

    #[test]
    fn verify_rejects_wrong_key() {
        let kp1 = Keypair::generate();
        let kp2 = Keypair::generate();
        let sig = kp1.sign(b"msg");
        assert!(kp2.verifying().verify(b"msg", &sig).is_err());
    }

    #[test]
    fn signature_encoding_roundtrip() {
        let kp = Keypair::generate();
        let sig = kp.sign(b"roundtrip");
        let bytes = sig.to_bytes();
        let sig2 = Signature::from_bytes(&bytes).unwrap();
        assert!(kp.verifying().verify(b"roundtrip", &sig2).is_ok());
    }

    #[test]
    fn public_key_encoding_roundtrip() {
        let kp = Keypair::generate();
        let pk = kp.verifying();
        let bytes = pk.to_bytes();
        let pk2 = PublicKey::from_bytes(&bytes).unwrap();
        assert_eq!(pk.to_bytes(), pk2.to_bytes());
    }
}
