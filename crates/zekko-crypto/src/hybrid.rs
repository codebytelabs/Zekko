//! Hybrid post-quantum signatures: Ed25519 + Dilithium-3.
//!
//! **Status:** S4 implementation — compiled only with `--features post-quantum`.
//!
//! Every message is signed by BOTH schemes. Verifier requires BOTH signatures
//! to be valid. A hostile actor must break Ed25519 (classical) AND
//! Dilithium-3 (post-quantum) to forge a signature.
//!
//! Address derivation: `BLAKE3(ed25519_pk || dilithium_pk)`.

use crate::CryptoError;
use serde::{Deserialize, Serialize};
use std::fmt;
use zekko_types::Address;

use crate::dilithium::{self as dili};
use crate::signing::{Keypair as EdKeypair, PublicKey as EdPublicKey, Signatur as EdSignatur};

/// Hybrid keypair: owns an Ed25519 keypair and a Dilithium-3 keypair.
///
/// Secret key material is never serialized in `Debug`.
pub struct Keypair {
    ed: EdKeypair,
    dil: dili::Keypair,
}

impl Keypair {
    /// Generate a fresh hybrid keypair.
    pub fn generate() -> Self {
        Self {
            ed: EdKeypair::generate(),
            dil: dili::Keypair::generate(),
        }
    }

    /// Construct from existing Ed25519 and Dilithium keypairs.
    pub fn from_keypairs(ed: EdKeypair, dil: dili::Keypair) -> Self {
        Self { ed, dil }
    }

    /// Ed25519 public key component.
    pub fn ed25519_pk(&self) -> Vec<u8> {
        self.ed.verifying().to_bytes().to_vec()
    }

    /// Dilithium-3 public key component (1952 bytes).
    pub fn dilithium_pk(&self) -> Vec<u8> {
        self.dil.verifying().to_bytes()
    }

    /// Derive the hybrid on-chain address.
    ///
    /// `addr = bech32m_zk(BLAKE3(ed25519_pk || dilithium_pk))`
    pub fn address(&self) -> Address {
        let mut buf = Vec::with_capacity(32 + 1952);
        buf.extend_from_slice(&self.ed25519_pk());
        buf.extend_from_slice(&self.dilithium_pk());
        Address::from_pubkey(&buf)
    }

    /// Sign a message with BOTH Ed25519 and Dilithium-3.
    pub fn sign(&self, msg: &[u8]) -> Signature {
        Signature {
            ed: self.ed.sign(msg),
            dil: self.dil.sign(msg),
        }
    }
}

impl fmt::Debug for Keypair {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("HybridKeypair")
            .field("address", &self.address())
            .finish_non_exhaustive()
    }
}

/// Hybrid signature: Ed25519 signature + Dilithium-3 signature.
#[derive(Clone, Debug)]
pub struct Signature {
    /// Ed25519 signature (64 bytes).
    pub ed: EdSignatur,
    /// Dilithium-3 signature (~3293 bytes).
    pub dil: dili::Signature,
}

impl Signature {
    /// Total encoded size (Ed25519 sig + Dilithium sig).
    pub fn encoded_len(&self) -> usize {
        self.ed.to_bytes().len() + self.dil.to_bytes().len()
    }
}

/// Hybrid public key: Ed25519 public key + Dilithium-3 public key.
#[derive(Clone, Debug)]
pub struct PublicKey {
    /// Ed25519 public key (32 bytes).
    pub ed: EdPublicKey,
    /// Dilithium-3 public key (1952 bytes).
    pub dil: dili::PublicKey,
}

impl PublicKey {
    /// Construct from raw components.
    pub fn from_components(ed: EdPublicKey, dil: dili::PublicKey) -> Self {
        Self { ed, dil }
    }

    /// Derive the hybrid address from this public key.
    pub fn address(&self) -> Address {
        let mut buf = Vec::with_capacity(32 + 1952);
        buf.extend_from_slice(&self.ed.to_bytes());
        buf.extend_from_slice(&self.dil.to_bytes());
        Address::from_pubkey(&buf)
    }

    /// Ed25519 public key as bytes.
    pub fn ed25519_pk_bytes(&self) -> [u8; 32] {
        self.ed.to_bytes()
    }

    /// Dilithium-3 public key as bytes.
    pub fn dilithium_pk_bytes(&self) -> Vec<u8> {
        self.dil.to_bytes()
    }

    /// Verify a hybrid signature: BOTH components must pass.
    pub fn verify(&self, msg: &[u8], sig: &Signature) -> Result<(), CryptoError> {
        // Ed25519 check
        self.ed
            .verify(msg, &sig.ed)
            .map_err(|_| CryptoError::VerifyFailed)?;

        // Dilithium-3 check
        self.dil
            .verify(msg, &sig.dil)
            .map_err(|_| CryptoError::VerifyFailed)?;

        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hybrid_sign_and_verify() {
        let kp = Keypair::generate();
        let msg = b"hybrid hello";
        let sig = kp.sign(msg);
        let pk = PublicKey::from_components(kp.ed.verifying(), kp.dil.verifying());
        assert!(pk.verify(msg, &sig).is_ok());
    }

    #[test]
    fn hybrid_address_derivation_is_stable() {
        let kp = Keypair::generate();
        let addr1 = kp.address();
        let pk = PublicKey::from_components(kp.ed.verifying(), kp.dil.verifying());
        let addr2 = pk.address();
        assert_eq!(addr1, addr2);
    }

    #[test]
    fn hybrid_rejects_tampered_ed_sig() {
        let kp = Keypair::generate();
        let mut sig = kp.sign(b"msg");
        // Corrupt the Ed25519 portion
        let mut ed_bytes = sig.ed.to_bytes();
        ed_bytes[0] ^= 0xFF;
        sig.ed = EdSignatur::from_bytes(&ed_bytes).unwrap();
        let pk = PublicKey::from_components(kp.ed.verifying(), kp.dil.verifying());
        assert!(pk.verify(b"msg", &sig).is_err());
    }

    #[test]
    fn hybrid_rejects_tampered_dil_sig() {
        let kp = Keypair::generate();
        let mut sig = kp.sign(b"msg");
        // Corrupt the Dilithium portion
        let mut dil_bytes = sig.dil.to_bytes();
        dil_bytes[0] ^= 0xFF;
        sig.dil = dili::Signature::from_bytes(&dil_bytes).unwrap();
        let pk = PublicKey::from_components(kp.ed.verifying(), kp.dil.verifying());
        assert!(pk.verify(b"msg", &sig).is_err());
    }

    #[test]
    fn hybrid_rejects_wrong_key() {
        let kp1 = Keypair::generate();
        let kp2 = Keypair::generate();
        let sig = kp1.sign(b"msg");
        let pk = PublicKey::from_components(kp2.ed.verifying(), kp2.dil.verifying());
        assert!(pk.verify(b"msg", &sig).is_err());
    }
}
