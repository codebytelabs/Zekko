// SPDX-License-Identifier: MIT OR Apache-2.0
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

impl std::fmt::Debug for BlsSecretKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BlsSecretKey")
            .field("inner", &"<redacted>")
            .finish()
    }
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
#[derive(Clone, Debug)]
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
#[derive(Clone, Debug)]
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

    /// Aggregate multiple signatures into a single signature.
    /// Returns an error if the slice is empty.
    pub fn aggregate(signatures: &[BlsSignature]) -> Result<Self, CryptoError> {
        if signatures.is_empty() {
            return Err(CryptoError::Signing(
                "cannot aggregate empty signature list".into(),
            ));
        }

        // blst uses AggregateSignature for aggregation
        use blst::min_pk::AggregateSignature;
        let sig_refs: Vec<&Signature> = signatures.iter().map(|s| &s.inner).collect();

        let mut agg = AggregateSignature::from_signature(sig_refs[0]);
        for sig in sig_refs.iter().skip(1) {
            agg.add_signature(sig, false)
                .map_err(|e| CryptoError::Signing(format!("aggregate failed: {e:?}")))?;
        }

        let final_sig = Signature::from_aggregate(&agg);
        Ok(Self { inner: final_sig })
    }

    /// Verify an aggregated signature against a set of public keys and messages.
    /// This is more efficient than verifying each signature individually.
    pub fn aggregate_verify(
        msgs: &[&[u8]],
        pks: &[BlsPublicKey],
        aggregated_sig: &BlsSignature,
    ) -> Result<(), CryptoError> {
        if pks.is_empty() {
            return Err(CryptoError::Signing(
                "cannot verify with empty public key list".into(),
            ));
        }
        if msgs.is_empty() {
            return Err(CryptoError::Signing(
                "cannot verify with empty message list".into(),
            ));
        }
        if msgs.len() != pks.len() {
            return Err(CryptoError::Signing(
                "messages and public keys must have same length".into(),
            ));
        }

        let pk_refs: Vec<&PublicKey> = pks.iter().map(|pk| &pk.inner).collect();
        let err = aggregated_sig
            .inner
            .aggregate_verify(true, msgs, DST, &pk_refs, true);

        if err == BLST_ERROR::BLST_SUCCESS {
            Ok(())
        } else {
            Err(CryptoError::VerifyFailed)
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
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

    #[test]
    fn signature_aggregation() {
        let sk1 = BlsSecretKey::from_ikm(&[1u8; 32]).unwrap();
        let sk2 = BlsSecretKey::from_ikm(&[2u8; 32]).unwrap();
        let pk1 = sk1.public();
        let pk2 = sk2.public();
        let msg = b"test message";

        let sig1 = sk1.sign(msg);
        let sig2 = sk2.sign(msg);

        let agg_sig = BlsSignature::aggregate(&[sig1.clone(), sig2.clone()]).unwrap();

        // Verify aggregated signature against both public keys with same message
        BlsSignature::aggregate_verify(&[msg, msg], &[pk1, pk2], &agg_sig).unwrap();
    }

    #[test]
    fn aggregate_verify_rejects_invalid() {
        let sk1 = BlsSecretKey::from_ikm(&[1u8; 32]).unwrap();
        let sk2 = BlsSecretKey::from_ikm(&[2u8; 32]).unwrap();
        let pk1 = sk1.public();
        let pk2 = sk2.public();
        let msg1 = b"test message";
        let msg2 = b"different message";

        let sig1 = sk1.sign(msg1);
        let sig2 = sk2.sign(msg2);

        let agg_sig = BlsSignature::aggregate(&[sig1, sig2]).unwrap();

        // Should fail because we're verifying with wrong messages
        assert!(BlsSignature::aggregate_verify(&[msg1, msg1], &[pk1, pk2], &agg_sig).is_err());
    }

    #[test]
    fn aggregate_empty_signatures_fails() {
        let result = BlsSignature::aggregate(&[]);
        assert!(result.is_err());
    }

    #[test]
    fn aggregate_verify_empty_keys_fails() {
        let sk = BlsSecretKey::from_ikm(&[1u8; 32]).unwrap();
        let sig = sk.sign(b"test");
        let result = BlsSignature::aggregate_verify(&[], &[], &sig);
        assert!(result.is_err());
    }

    #[test]
    fn aggregate_verify_length_mismatch_fails() {
        let sk1 = BlsSecretKey::from_ikm(&[1u8; 32]).unwrap();
        let sk2 = BlsSecretKey::from_ikm(&[2u8; 32]).unwrap();
        let pk1 = sk1.public();
        let pk2 = sk2.public();
        let msg = b"test message";

        let sig1 = sk1.sign(msg);
        let sig2 = sk2.sign(msg);
        let agg_sig = BlsSignature::aggregate(&[sig1, sig2]).unwrap();

        // Should fail because messages and public keys have different lengths
        assert!(BlsSignature::aggregate_verify(&[msg], &[pk1, pk2], &agg_sig).is_err());
    }
}
