// SPDX-License-Identifier: MIT OR Apache-2.0
//! Hybrid post-quantum signatures: secp256k1 ECDSA + ML-DSA-65 / ML-DSA-87 (FIPS 204).
//!
//! Designed for Bitcoin / Ethereum (EVM) custody and cross-chain post-quantum migration.
//! Uses pure-Rust `k256` with strict low-S signature normalization (preventing ECDSA
//! malleability) and 33-byte SEC1 compressed public keys.

use crate::hybrid::{compute_hybrid_key_id, derive_hybrid_subseeds};
use crate::mldsa::{MlDsaKeypair, MlDsaLevel, MlDsaPublicKey, MlDsaSignature};
use crate::{hash::keccak256, CryptoError};
use k256::ecdsa::{
    signature::{Signer as _, Verifier as _},
    Signature as SecpSignature, SigningKey as SecpSigningKey, VerifyingKey as SecpVerifyingKey,
};
use rand::{rngs::OsRng, RngCore as _};
use std::fmt;
use zekko_types::envelope::{ENVELOPE_VERSION, MAX_DOMAIN_LEN, MAX_PAYLOAD_LEN};
use zekko_types::{CryptoScheme, HybridEnvelope};
use zeroize::{ZeroizeOnDrop, Zeroizing};

/// 33-byte SEC1 compressed secp256k1 public key length.
pub const SECP256K1_PK_LEN: usize = 33;

/// 64-byte compact `r || s` secp256k1 ECDSA signature length.
pub const SECP256K1_SIG_LEN: usize = 64;

/// Map an [`MlDsaLevel`] to the corresponding secp256k1 hybrid [`CryptoScheme`].
fn secp_hybrid_scheme(level: MlDsaLevel) -> Result<CryptoScheme, CryptoError> {
    match level {
        MlDsaLevel::MlDsa65 => Ok(CryptoScheme::HybridSecp256k1MlDsa65),
        MlDsaLevel::MlDsa87 => Ok(CryptoScheme::HybridSecp256k1MlDsa87),
        MlDsaLevel::MlDsa44 => Err(CryptoError::InvalidKey(
            "secp256k1 hybrid only supports ML-DSA-65 and ML-DSA-87".to_owned(),
        )),
    }
}

/// Hybrid secp256k1 ECDSA + ML-DSA (65 or 87) keypair.
///
/// Secret key material is zeroized on drop and redacted in [`fmt::Debug`].
#[derive(ZeroizeOnDrop)]
pub struct HybridSecp256k1Keypair {
    #[zeroize(skip)]
    level: MlDsaLevel,
    #[zeroize(skip)]
    ecdsa: SecpSigningKey,
    mldsa: MlDsaKeypair,
}

impl HybridSecp256k1Keypair {
    /// Generate a fresh secp256k1 ECDSA + ML-DSA hybrid keypair (`MlDsa65` or `MlDsa87`).
    pub fn generate(level: MlDsaLevel) -> Result<Self, CryptoError> {
        let _scheme = secp_hybrid_scheme(level)?;
        let mut raw = Zeroizing::new([0u8; 32]);
        let ecdsa = loop {
            OsRng.fill_bytes(raw.as_mut());
            if let Ok(sk) = SecpSigningKey::from_slice(raw.as_ref()) {
                break sk;
            }
        };

        Ok(Self {
            level,
            ecdsa,
            mldsa: MlDsaKeypair::generate(level)?,
        })
    }

    /// Deterministically derive a secp256k1 ECDSA + ML-DSA hybrid keypair from a 32-byte master seed.
    ///
    /// Uses scheme-separated BLAKE3 key derivation (`"zekko-pq-v1 classical-key"` and
    /// `"zekko-pq-v1 mldsa-key"` mixed with `scheme.id()`).
    pub fn from_master_seed(level: MlDsaLevel, seed: [u8; 32]) -> Result<Self, CryptoError> {
        let seed = Zeroizing::new(seed);
        let scheme = secp_hybrid_scheme(level)?;
        let (classical_seed, pq_seed) = derive_hybrid_subseeds(scheme, &seed);
        let ecdsa = SecpSigningKey::from_slice(classical_seed.as_ref())
            .map_err(|e| CryptoError::InvalidKey(format!("secp256k1 derived key invalid: {e}")))?;

        Ok(Self {
            level,
            ecdsa,
            mldsa: MlDsaKeypair::from_seed(level, *pq_seed)?,
        })
    }

    /// Return the [`MlDsaLevel`] of this hybrid keypair.
    #[must_use]
    pub const fn level(&self) -> MlDsaLevel {
        self.level
    }

    /// Return the [`CryptoScheme`] for this hybrid keypair.
    #[must_use]
    pub const fn scheme(&self) -> CryptoScheme {
        match self.level {
            MlDsaLevel::MlDsa87 => CryptoScheme::HybridSecp256k1MlDsa87,
            MlDsaLevel::MlDsa44 | MlDsaLevel::MlDsa65 => CryptoScheme::HybridSecp256k1MlDsa65,
        }
    }

    /// Return the 33-byte SEC1 compressed secp256k1 public key.
    #[must_use]
    pub fn classical_pk_bytes(&self) -> [u8; SECP256K1_PK_LEN] {
        let vk = self.ecdsa.verifying_key();
        let point = vk.to_sec1_point(true);
        let mut out = [0u8; SECP256K1_PK_LEN];
        let src = point.as_bytes();
        if src.len() == SECP256K1_PK_LEN {
            out.copy_from_slice(src);
        }
        out
    }

    /// Return the ML-DSA public key bytes (`1952` or `2592` bytes).
    #[must_use]
    pub fn pq_pk_bytes(&self) -> Vec<u8> {
        self.mldsa.verifying().to_bytes()
    }

    /// Derive the 20-byte Ethereum / EVM EOA address (`Keccak256(uncompressed_pk[1..65])[12..32]`).
    #[must_use]
    pub fn ethereum_address(&self) -> [u8; 20] {
        let vk = self.ecdsa.verifying_key();
        let uncompressed = vk.to_sec1_point(false);
        let bytes = uncompressed.as_bytes();
        if bytes.len() != 65 {
            return [0u8; 20];
        }
        let digest = keccak256(&bytes[1..65]);
        let mut addr = [0u8; 20];
        addr.copy_from_slice(&digest[12..32]);
        addr
    }

    /// Compute the 32-byte hybrid key identifier:
    /// `BLAKE3("ZEKKO_HYBRID_ID_v1" || scheme.id() || classical_pk || pq_pk)`.
    #[must_use]
    pub fn hybrid_key_id(&self) -> [u8; 32] {
        compute_hybrid_key_id(
            self.scheme(),
            &self.classical_pk_bytes(),
            &self.pq_pk_bytes(),
        )
    }

    /// Sign `payload` under domain-separation `domain` into a versioned [`HybridEnvelope`].
    ///
    /// Both secp256k1 ECDSA (normalized low-S) and ML-DSA sign `envelope.signing_preimage()`,
    /// and ML-DSA binds `domain.as_bytes()` as its FIPS 204 context string.
    pub fn sign_envelope(
        &self,
        domain: &str,
        payload: &[u8],
    ) -> Result<HybridEnvelope, CryptoError> {
        if domain.len() > MAX_DOMAIN_LEN {
            return Err(CryptoError::Signing(format!(
                "domain exceeds maximum length of {MAX_DOMAIN_LEN} bytes: got {}",
                domain.len()
            )));
        }
        if payload.len() > MAX_PAYLOAD_LEN {
            return Err(CryptoError::Signing(format!(
                "payload exceeds maximum length of {MAX_PAYLOAD_LEN} bytes: got {}",
                payload.len()
            )));
        }

        let scheme = self.scheme();
        let mut env = HybridEnvelope {
            version: ENVELOPE_VERSION,
            scheme,
            domain: domain.to_owned(),
            payload: payload.to_vec(),
            classical_pk: self.classical_pk_bytes().to_vec(),
            pq_pk: self.pq_pk_bytes(),
            classical_sig: Vec::new(),
            pq_sig: Vec::new(),
        };

        let preimage = env.signing_preimage();

        let raw_sig: SecpSignature = self
            .ecdsa
            .try_sign(&preimage)
            .map_err(|e| CryptoError::Signing(format!("secp256k1 sign: {e}")))?;
        let low_s_sig = raw_sig.normalize_s();
        let pq_sig = self.mldsa.sign(&preimage, domain.as_bytes())?;

        env.classical_sig = low_s_sig.to_bytes().to_vec();
        env.pq_sig = pq_sig.to_bytes();
        Ok(env)
    }
}

impl fmt::Debug for HybridSecp256k1Keypair {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("HybridSecp256k1Keypair")
            .field("level", &self.level)
            .field("scheme", &self.scheme())
            .field("eth_address", &hex::encode(self.ethereum_address()))
            .field("secret_key", &"[REDACTED]")
            .finish()
    }
}

/// Verify a secp256k1 ECDSA + ML-DSA [`HybridEnvelope`].
///
/// Validates envelope structure, rejects malleable high-S ECDSA signatures, and
/// requires **BOTH** the secp256k1 ECDSA signature and the ML-DSA signature over
/// `env.signing_preimage()` to be valid.
pub fn verify_envelope(env: &HybridEnvelope) -> Result<(), CryptoError> {
    env.validate_structure()
        .map_err(|_| CryptoError::VerifyFailed)?;

    let level = match env.scheme {
        CryptoScheme::HybridSecp256k1MlDsa65 => MlDsaLevel::MlDsa65,
        CryptoScheme::HybridSecp256k1MlDsa87 => MlDsaLevel::MlDsa87,
        _ => return Err(CryptoError::VerifyFailed),
    };

    let preimage = env.signing_preimage();

    let vk = SecpVerifyingKey::from_sec1_bytes(&env.classical_pk)
        .map_err(|_| CryptoError::VerifyFailed)?;
    let sig =
        SecpSignature::from_slice(&env.classical_sig).map_err(|_| CryptoError::VerifyFailed)?;

    // Reject high-S malleable ECDSA signatures.
    if sig.normalize_s() != sig {
        return Err(CryptoError::VerifyFailed);
    }

    vk.verify(&preimage, &sig)
        .map_err(|_| CryptoError::VerifyFailed)?;

    let pq_pk =
        MlDsaPublicKey::from_bytes(level, &env.pq_pk).map_err(|_| CryptoError::VerifyFailed)?;
    let pq_sig =
        MlDsaSignature::from_bytes(level, &env.pq_sig).map_err(|_| CryptoError::VerifyFailed)?;
    pq_pk
        .verify(&preimage, env.domain.as_bytes(), &pq_sig)
        .map_err(|_| CryptoError::VerifyFailed)?;

    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;

    #[test]
    fn secp256k1_hybrid_roundtrip_65_and_87() {
        for level in [MlDsaLevel::MlDsa65, MlDsaLevel::MlDsa87] {
            let kp = HybridSecp256k1Keypair::generate(level).unwrap();
            assert_eq!(kp.classical_pk_bytes().len(), 33);
            assert_eq!(kp.pq_pk_bytes().len(), level.pk_len());
            let env = kp.sign_envelope("zekko-evm-v1", b"tx-payload").unwrap();
            assert!(env.validate_structure().is_ok());
            assert!(verify_envelope(&env).is_ok());
        }
    }

    #[test]
    fn deterministic_seed_produces_identical_keys_and_eth_address() {
        let seed = [0x42u8; 32];
        let kp1 = HybridSecp256k1Keypair::from_master_seed(MlDsaLevel::MlDsa65, seed).unwrap();
        let kp2 = HybridSecp256k1Keypair::from_master_seed(MlDsaLevel::MlDsa65, seed).unwrap();
        assert_eq!(kp1.classical_pk_bytes(), kp2.classical_pk_bytes());
        assert_eq!(kp1.pq_pk_bytes(), kp2.pq_pk_bytes());
        assert_eq!(kp1.ethereum_address(), kp2.ethereum_address());
        assert_eq!(kp1.hybrid_key_id(), kp2.hybrid_key_id());
    }

    #[test]
    fn rejects_high_s_malleable_ecdsa_signature() {
        let kp = HybridSecp256k1Keypair::from_master_seed(MlDsaLevel::MlDsa65, [7u8; 32]).unwrap();
        let mut env = kp
            .sign_envelope("zekko-evm-v1", b"malleability-test")
            .unwrap();
        let sig = SecpSignature::from_slice(&env.classical_sig).unwrap();
        // Construct the negated (high-S) counterpart `(r, n - s)`.
        let (r, s) = sig.split_scalars();
        let high_s = SecpSignature::from_scalars(r, -s).unwrap();
        assert_ne!(high_s.normalize_s(), high_s);
        env.classical_sig = high_s.to_bytes().to_vec();
        assert!(matches!(
            verify_envelope(&env),
            Err(CryptoError::VerifyFailed)
        ));
    }

    #[test]
    fn debug_redacts_secrets() {
        let kp = HybridSecp256k1Keypair::from_master_seed(MlDsaLevel::MlDsa65, [9u8; 32]).unwrap();
        let dbg = format!("{kp:?}");
        assert!(dbg.contains("[REDACTED]"));
    }
}
