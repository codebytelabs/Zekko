// SPDX-License-Identifier: MIT OR Apache-2.0
//! Crypto-agile unified signing and verification layer.
//!
//! Provides [`AgileKeypair`] and [`verify_envelope`] as a single entry point across all 9
//! [`CryptoScheme`] variants (`Ed25519`, `Secp256k1Ecdsa`, `MlDsa44/65/87`,
//! `HybridEd25519MlDsa65/87`, `HybridSecp256k1MlDsa65/87`).

use crate::signing::{Keypair as EdKeypair, PublicKey as EdPublicKey, Signature as EdSignature};
use crate::CryptoError;
use std::fmt;
use zekko_types::envelope::{ENVELOPE_VERSION, MAX_DOMAIN_LEN, MAX_PAYLOAD_LEN};
use zekko_types::{CryptoScheme, HybridEnvelope, HybridPublicKeyBytes};
use zeroize::{ZeroizeOnDrop, Zeroizing};

#[cfg(feature = "ml-dsa")]
use crate::hybrid::{compute_hybrid_key_id, verify_ed_hybrid_envelope, HybridEdKeypair};
#[cfg(feature = "ml-dsa")]
use crate::mldsa::{MlDsaKeypair, MlDsaLevel, MlDsaPublicKey, MlDsaSignature};

#[cfg(all(feature = "secp256k1", feature = "ml-dsa"))]
use crate::hybrid_secp256k1::{self, HybridSecp256k1Keypair};

#[cfg(feature = "secp256k1")]
use crate::hash::keccak256;
#[cfg(feature = "secp256k1")]
use k256::ecdsa::{
    signature::{Signer as _, Verifier as _},
    Signature as SecpSignature, SigningKey as SecpSigningKey, VerifyingKey as SecpVerifyingKey,
};
#[cfg(feature = "secp256k1")]
use rand::{rngs::OsRng, RngCore as _};

/// Derive the 32-byte scheme- and domain-separated classical sub-seed from a master seed.
///
/// Mixes `scheme.id() || master_seed` into BLAKE3 key derivation so different
/// [`CryptoScheme`] variants derived from the same master seed never share private keys.
#[must_use]
pub fn derive_classical_seed(scheme: CryptoScheme, master_seed: &[u8; 32]) -> [u8; 32] {
    let mut input = Zeroizing::new([0u8; 33]);
    input[0] = scheme.id();
    input[1..].copy_from_slice(master_seed);
    blake3::derive_key("zekko-pq-v1 classical-key", input.as_ref())
}

/// Derive the 32-byte scheme- and domain-separated ML-DSA sub-seed from a master seed.
///
/// Mixes `scheme.id() || master_seed` into BLAKE3 key derivation so different
/// [`CryptoScheme`] variants derived from the same master seed never share private keys.
#[must_use]
pub fn derive_pq_seed(scheme: CryptoScheme, master_seed: &[u8; 32]) -> [u8; 32] {
    let mut input = Zeroizing::new([0u8; 33]);
    input[0] = scheme.id();
    input[1..].copy_from_slice(master_seed);
    blake3::derive_key("zekko-pq-v1 mldsa-key", input.as_ref())
}

#[cfg(not(feature = "ml-dsa"))]
fn compute_key_id(scheme: CryptoScheme, classical_pk: &[u8], pq_pk: &[u8]) -> [u8; 32] {
    let mut hasher = blake3::Hasher::new();
    hasher.update(b"ZEKKO_HYBRID_ID_v1");
    hasher.update(&[scheme.id()]);
    hasher.update(classical_pk);
    hasher.update(pq_pk);
    *hasher.finalize().as_bytes()
}

#[cfg(feature = "ml-dsa")]
fn compute_key_id(scheme: CryptoScheme, classical_pk: &[u8], pq_pk: &[u8]) -> [u8; 32] {
    compute_hybrid_key_id(scheme, classical_pk, pq_pk)
}

#[derive(ZeroizeOnDrop)]
enum AgileInner {
    Ed25519(#[zeroize(skip)] EdKeypair),
    #[cfg(feature = "secp256k1")]
    Secp256k1Ecdsa(#[zeroize(skip)] SecpSigningKey),
    #[cfg(feature = "ml-dsa")]
    MlDsa(MlDsaKeypair),
    #[cfg(feature = "ml-dsa")]
    HybridEd(HybridEdKeypair),
    #[cfg(all(feature = "secp256k1", feature = "ml-dsa"))]
    HybridSecp(HybridSecp256k1Keypair),
}

/// Crypto-agile keypair supporting all classical, pure-PQ, and hybrid [`CryptoScheme`] variants.
///
/// Secret key material is zeroized on drop and redacted in [`fmt::Debug`].
#[derive(ZeroizeOnDrop)]
pub struct AgileKeypair {
    #[zeroize(skip)]
    scheme: CryptoScheme,
    inner: AgileInner,
}

impl AgileKeypair {
    /// Generate a fresh keypair for `scheme` using the platform CSPRNG.
    pub fn generate(scheme: CryptoScheme) -> Result<Self, CryptoError> {
        let inner = match scheme {
            CryptoScheme::Ed25519 => AgileInner::Ed25519(EdKeypair::generate()),
            #[cfg(feature = "secp256k1")]
            CryptoScheme::Secp256k1Ecdsa => {
                let mut raw = Zeroizing::new([0u8; 32]);
                let sk = loop {
                    OsRng.fill_bytes(raw.as_mut());
                    if let Ok(sk) = SecpSigningKey::from_slice(raw.as_ref()) {
                        break sk;
                    }
                };
                AgileInner::Secp256k1Ecdsa(sk)
            }
            #[cfg(not(feature = "secp256k1"))]
            CryptoScheme::Secp256k1Ecdsa => {
                return Err(CryptoError::InvalidKey(
                    "secp256k1 feature is not enabled".to_owned(),
                ));
            }
            #[cfg(feature = "ml-dsa")]
            CryptoScheme::MlDsa44 => {
                AgileInner::MlDsa(MlDsaKeypair::generate(MlDsaLevel::MlDsa44)?)
            }
            #[cfg(feature = "ml-dsa")]
            CryptoScheme::MlDsa65 => {
                AgileInner::MlDsa(MlDsaKeypair::generate(MlDsaLevel::MlDsa65)?)
            }
            #[cfg(feature = "ml-dsa")]
            CryptoScheme::MlDsa87 => {
                AgileInner::MlDsa(MlDsaKeypair::generate(MlDsaLevel::MlDsa87)?)
            }
            #[cfg(feature = "ml-dsa")]
            CryptoScheme::HybridEd25519MlDsa65 => {
                AgileInner::HybridEd(HybridEdKeypair::generate(MlDsaLevel::MlDsa65)?)
            }
            #[cfg(feature = "ml-dsa")]
            CryptoScheme::HybridEd25519MlDsa87 => {
                AgileInner::HybridEd(HybridEdKeypair::generate(MlDsaLevel::MlDsa87)?)
            }
            #[cfg(all(feature = "secp256k1", feature = "ml-dsa"))]
            CryptoScheme::HybridSecp256k1MlDsa65 => {
                AgileInner::HybridSecp(HybridSecp256k1Keypair::generate(MlDsaLevel::MlDsa65)?)
            }
            #[cfg(all(feature = "secp256k1", feature = "ml-dsa"))]
            CryptoScheme::HybridSecp256k1MlDsa87 => {
                AgileInner::HybridSecp(HybridSecp256k1Keypair::generate(MlDsaLevel::MlDsa87)?)
            }
            #[cfg(not(all(feature = "secp256k1", feature = "ml-dsa")))]
            CryptoScheme::HybridSecp256k1MlDsa65 | CryptoScheme::HybridSecp256k1MlDsa87 => {
                return Err(CryptoError::InvalidKey(
                    "secp256k1 and ml-dsa features are required".to_owned(),
                ));
            }
            #[cfg(not(feature = "ml-dsa"))]
            CryptoScheme::MlDsa44
            | CryptoScheme::MlDsa65
            | CryptoScheme::MlDsa87
            | CryptoScheme::HybridEd25519MlDsa65
            | CryptoScheme::HybridEd25519MlDsa87 => {
                return Err(CryptoError::InvalidKey(
                    "ml-dsa feature is not enabled".to_owned(),
                ));
            }
        };

        Ok(Self { scheme, inner })
    }

    /// Deterministically derive a keypair for `scheme` from a 32-byte master seed.
    pub fn from_master_seed(scheme: CryptoScheme, seed: [u8; 32]) -> Result<Self, CryptoError> {
        let seed = Zeroizing::new(seed);
        let inner = match scheme {
            CryptoScheme::Ed25519 => {
                let classical_seed = Zeroizing::new(derive_classical_seed(scheme, &seed));
                let kp = EdKeypair::from_seed(*classical_seed);
                AgileInner::Ed25519(kp)
            }
            #[cfg(feature = "secp256k1")]
            CryptoScheme::Secp256k1Ecdsa => {
                let classical_seed = Zeroizing::new(derive_classical_seed(scheme, &seed));
                let sk = SecpSigningKey::from_slice(classical_seed.as_ref()).map_err(|e| {
                    CryptoError::InvalidKey(format!("secp256k1 derived key invalid: {e}"))
                })?;
                AgileInner::Secp256k1Ecdsa(sk)
            }
            #[cfg(not(feature = "secp256k1"))]
            CryptoScheme::Secp256k1Ecdsa => {
                return Err(CryptoError::InvalidKey(
                    "secp256k1 feature is not enabled".to_owned(),
                ));
            }
            #[cfg(feature = "ml-dsa")]
            CryptoScheme::MlDsa44 => {
                let pq_seed = Zeroizing::new(derive_pq_seed(scheme, &seed));
                AgileInner::MlDsa(MlDsaKeypair::from_seed(MlDsaLevel::MlDsa44, *pq_seed)?)
            }
            #[cfg(feature = "ml-dsa")]
            CryptoScheme::MlDsa65 => {
                let pq_seed = Zeroizing::new(derive_pq_seed(scheme, &seed));
                AgileInner::MlDsa(MlDsaKeypair::from_seed(MlDsaLevel::MlDsa65, *pq_seed)?)
            }
            #[cfg(feature = "ml-dsa")]
            CryptoScheme::MlDsa87 => {
                let pq_seed = Zeroizing::new(derive_pq_seed(scheme, &seed));
                AgileInner::MlDsa(MlDsaKeypair::from_seed(MlDsaLevel::MlDsa87, *pq_seed)?)
            }
            #[cfg(feature = "ml-dsa")]
            CryptoScheme::HybridEd25519MlDsa65 => AgileInner::HybridEd(
                HybridEdKeypair::from_master_seed(MlDsaLevel::MlDsa65, *seed)?,
            ),
            #[cfg(feature = "ml-dsa")]
            CryptoScheme::HybridEd25519MlDsa87 => AgileInner::HybridEd(
                HybridEdKeypair::from_master_seed(MlDsaLevel::MlDsa87, *seed)?,
            ),
            #[cfg(all(feature = "secp256k1", feature = "ml-dsa"))]
            CryptoScheme::HybridSecp256k1MlDsa65 => AgileInner::HybridSecp(
                HybridSecp256k1Keypair::from_master_seed(MlDsaLevel::MlDsa65, *seed)?,
            ),
            #[cfg(all(feature = "secp256k1", feature = "ml-dsa"))]
            CryptoScheme::HybridSecp256k1MlDsa87 => AgileInner::HybridSecp(
                HybridSecp256k1Keypair::from_master_seed(MlDsaLevel::MlDsa87, *seed)?,
            ),
            #[cfg(not(all(feature = "secp256k1", feature = "ml-dsa")))]
            CryptoScheme::HybridSecp256k1MlDsa65 | CryptoScheme::HybridSecp256k1MlDsa87 => {
                return Err(CryptoError::InvalidKey(
                    "secp256k1 and ml-dsa features are required".to_owned(),
                ));
            }
            #[cfg(not(feature = "ml-dsa"))]
            CryptoScheme::MlDsa44
            | CryptoScheme::MlDsa65
            | CryptoScheme::MlDsa87
            | CryptoScheme::HybridEd25519MlDsa65
            | CryptoScheme::HybridEd25519MlDsa87 => {
                return Err(CryptoError::InvalidKey(
                    "ml-dsa feature is not enabled".to_owned(),
                ));
            }
        };

        Ok(Self { scheme, inner })
    }

    /// Return the [`CryptoScheme`] of this keypair.
    #[must_use]
    pub const fn scheme(&self) -> CryptoScheme {
        self.scheme
    }

    /// Return the classical public key bytes (empty for pure ML-DSA schemes).
    #[must_use]
    pub fn classical_pk_bytes(&self) -> Vec<u8> {
        match &self.inner {
            AgileInner::Ed25519(kp) => kp.verifying().to_bytes().to_vec(),
            #[cfg(feature = "secp256k1")]
            AgileInner::Secp256k1Ecdsa(sk) => {
                sk.verifying_key().to_sec1_point(true).as_bytes().to_vec()
            }
            #[cfg(feature = "ml-dsa")]
            AgileInner::MlDsa(_) => Vec::new(),
            #[cfg(feature = "ml-dsa")]
            AgileInner::HybridEd(kp) => kp.classical_pk_bytes().to_vec(),
            #[cfg(all(feature = "secp256k1", feature = "ml-dsa"))]
            AgileInner::HybridSecp(kp) => kp.classical_pk_bytes().to_vec(),
        }
    }

    /// Return the post-quantum public key bytes (empty for pure classical schemes).
    #[must_use]
    pub fn pq_pk_bytes(&self) -> Vec<u8> {
        match &self.inner {
            AgileInner::Ed25519(_) => Vec::new(),
            #[cfg(feature = "secp256k1")]
            AgileInner::Secp256k1Ecdsa(_) => Vec::new(),
            #[cfg(feature = "ml-dsa")]
            AgileInner::MlDsa(kp) => kp.verifying().to_bytes(),
            #[cfg(feature = "ml-dsa")]
            AgileInner::HybridEd(kp) => kp.pq_pk_bytes(),
            #[cfg(all(feature = "secp256k1", feature = "ml-dsa"))]
            AgileInner::HybridSecp(kp) => kp.pq_pk_bytes(),
        }
    }

    /// Return the tagged [`HybridPublicKeyBytes`] representation.
    #[must_use]
    pub fn public_key_bytes(&self) -> HybridPublicKeyBytes {
        HybridPublicKeyBytes {
            scheme: self.scheme,
            classical: self.classical_pk_bytes(),
            pq: self.pq_pk_bytes(),
        }
    }

    /// Compute the 32-byte key identifier:
    /// `BLAKE3("ZEKKO_HYBRID_ID_v1" || scheme.id() || classical_pk || pq_pk)`.
    #[must_use]
    pub fn hybrid_key_id(&self) -> [u8; 32] {
        compute_key_id(self.scheme, &self.classical_pk_bytes(), &self.pq_pk_bytes())
    }

    /// Derive the 20-byte Ethereum / EVM EOA address if this scheme includes a `secp256k1` key.
    #[must_use]
    pub fn ethereum_address(&self) -> Option<[u8; 20]> {
        match &self.inner {
            #[cfg(feature = "secp256k1")]
            AgileInner::Secp256k1Ecdsa(sk) => {
                let uncompressed = sk.verifying_key().to_sec1_point(false);
                let bytes = uncompressed.as_bytes();
                if bytes.len() != 65 {
                    return None;
                }
                let digest = keccak256(&bytes[1..65]);
                let mut addr = [0u8; 20];
                addr.copy_from_slice(&digest[12..32]);
                Some(addr)
            }
            #[cfg(all(feature = "secp256k1", feature = "ml-dsa"))]
            AgileInner::HybridSecp(kp) => Some(kp.ethereum_address()),
            _ => None,
        }
    }

    /// Sign `payload` under domain-separation `domain` into a versioned [`HybridEnvelope`].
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

        match &self.inner {
            AgileInner::Ed25519(kp) => {
                let mut env = HybridEnvelope {
                    version: ENVELOPE_VERSION,
                    scheme: self.scheme,
                    domain: domain.to_owned(),
                    payload: payload.to_vec(),
                    classical_pk: kp.verifying().to_bytes().to_vec(),
                    pq_pk: Vec::new(),
                    classical_sig: Vec::new(),
                    pq_sig: Vec::new(),
                };
                let preimage = env.signing_preimage();
                env.classical_sig = kp.sign(&preimage).to_bytes().to_vec();
                Ok(env)
            }
            #[cfg(feature = "secp256k1")]
            AgileInner::Secp256k1Ecdsa(sk) => {
                let mut env = HybridEnvelope {
                    version: ENVELOPE_VERSION,
                    scheme: self.scheme,
                    domain: domain.to_owned(),
                    payload: payload.to_vec(),
                    classical_pk: sk.verifying_key().to_sec1_point(true).as_bytes().to_vec(),
                    pq_pk: Vec::new(),
                    classical_sig: Vec::new(),
                    pq_sig: Vec::new(),
                };
                let preimage = env.signing_preimage();
                let raw_sig: SecpSignature = sk
                    .try_sign(&preimage)
                    .map_err(|e| CryptoError::Signing(format!("secp256k1 sign: {e}")))?;
                let low_s = raw_sig.normalize_s();
                env.classical_sig = low_s.to_bytes().to_vec();
                Ok(env)
            }
            #[cfg(feature = "ml-dsa")]
            AgileInner::MlDsa(kp) => {
                let mut env = HybridEnvelope {
                    version: ENVELOPE_VERSION,
                    scheme: self.scheme,
                    domain: domain.to_owned(),
                    payload: payload.to_vec(),
                    classical_pk: Vec::new(),
                    pq_pk: kp.verifying().to_bytes(),
                    classical_sig: Vec::new(),
                    pq_sig: Vec::new(),
                };
                let preimage = env.signing_preimage();
                let sig = kp.sign(&preimage, domain.as_bytes())?;
                env.pq_sig = sig.to_bytes();
                Ok(env)
            }
            #[cfg(feature = "ml-dsa")]
            AgileInner::HybridEd(kp) => kp.sign_envelope(domain, payload),
            #[cfg(all(feature = "secp256k1", feature = "ml-dsa"))]
            AgileInner::HybridSecp(kp) => kp.sign_envelope(domain, payload),
        }
    }
}

impl fmt::Debug for AgileKeypair {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AgileKeypair")
            .field("scheme", &self.scheme)
            .field("key_id", &hex::encode(self.hybrid_key_id()))
            .field("secret_key", &"[REDACTED]")
            .finish()
    }
}

/// Verify any [`HybridEnvelope`] across all supported [`CryptoScheme`] variants.
///
/// 1. Validates envelope structure (`version`, `domain` length, exact component byte lengths).
/// 2. Recomputes the domain-separated `env.signing_preimage()`.
/// 3. Verifies the classical signature (if required by `env.scheme`, enforcing low-S on secp256k1)
///    **AND** the post-quantum signature (if required by `env.scheme`).
/// 4. Blocks scheme downgrade attacks because `env.scheme.id()` is bound into `signing_preimage()`.
pub fn verify_envelope(env: &HybridEnvelope) -> Result<(), CryptoError> {
    env.validate_structure()
        .map_err(|_| CryptoError::VerifyFailed)?;

    let preimage = env.signing_preimage();

    match env.scheme {
        CryptoScheme::Ed25519 => {
            let pk = EdPublicKey::from_bytes(&env.classical_pk)
                .map_err(|_| CryptoError::VerifyFailed)?;
            let sig = EdSignature::from_bytes(&env.classical_sig)
                .map_err(|_| CryptoError::VerifyFailed)?;
            pk.verify(&preimage, &sig)
                .map_err(|_| CryptoError::VerifyFailed)
        }
        #[cfg(feature = "secp256k1")]
        CryptoScheme::Secp256k1Ecdsa => {
            let vk = SecpVerifyingKey::from_sec1_bytes(&env.classical_pk)
                .map_err(|_| CryptoError::VerifyFailed)?;
            let sig = SecpSignature::from_slice(&env.classical_sig)
                .map_err(|_| CryptoError::VerifyFailed)?;
            if sig.normalize_s() != sig {
                return Err(CryptoError::VerifyFailed);
            }
            vk.verify(&preimage, &sig)
                .map_err(|_| CryptoError::VerifyFailed)
        }
        #[cfg(not(feature = "secp256k1"))]
        CryptoScheme::Secp256k1Ecdsa => Err(CryptoError::VerifyFailed),
        #[cfg(feature = "ml-dsa")]
        CryptoScheme::MlDsa44 | CryptoScheme::MlDsa65 | CryptoScheme::MlDsa87 => {
            let level = match env.scheme {
                CryptoScheme::MlDsa44 => MlDsaLevel::MlDsa44,
                CryptoScheme::MlDsa65 => MlDsaLevel::MlDsa65,
                CryptoScheme::MlDsa87 => MlDsaLevel::MlDsa87,
                _ => return Err(CryptoError::VerifyFailed),
            };
            let pk = MlDsaPublicKey::from_bytes(level, &env.pq_pk)
                .map_err(|_| CryptoError::VerifyFailed)?;
            let sig = MlDsaSignature::from_bytes(level, &env.pq_sig)
                .map_err(|_| CryptoError::VerifyFailed)?;
            pk.verify(&preimage, env.domain.as_bytes(), &sig)
                .map_err(|_| CryptoError::VerifyFailed)
        }
        #[cfg(feature = "ml-dsa")]
        CryptoScheme::HybridEd25519MlDsa65 | CryptoScheme::HybridEd25519MlDsa87 => {
            verify_ed_hybrid_envelope(env)
        }
        #[cfg(all(feature = "secp256k1", feature = "ml-dsa"))]
        CryptoScheme::HybridSecp256k1MlDsa65 | CryptoScheme::HybridSecp256k1MlDsa87 => {
            hybrid_secp256k1::verify_envelope(env)
        }
        #[cfg(not(all(feature = "secp256k1", feature = "ml-dsa")))]
        CryptoScheme::HybridSecp256k1MlDsa65 | CryptoScheme::HybridSecp256k1MlDsa87 => {
            Err(CryptoError::VerifyFailed)
        }
        #[cfg(not(feature = "ml-dsa"))]
        CryptoScheme::MlDsa44
        | CryptoScheme::MlDsa65
        | CryptoScheme::MlDsa87
        | CryptoScheme::HybridEd25519MlDsa65
        | CryptoScheme::HybridEd25519MlDsa87 => Err(CryptoError::VerifyFailed),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;

    #[cfg(all(feature = "ml-dsa", feature = "secp256k1"))]
    #[test]
    fn roundtrip_sign_and_verify_all_9_schemes() {
        for scheme in CryptoScheme::ALL {
            let kp = AgileKeypair::generate(scheme).unwrap();
            assert_eq!(kp.scheme(), scheme);
            let env = kp.sign_envelope("zekko-custody-v1", b"hello-pq").unwrap();
            assert_eq!(env.scheme, scheme);
            assert!(env.validate_structure().is_ok());
            assert!(
                verify_envelope(&env).is_ok(),
                "verify_envelope failed for {scheme:?}"
            );
        }
    }

    #[cfg(all(feature = "ml-dsa", feature = "secp256k1"))]
    #[test]
    fn deterministic_from_master_seed_all_9_schemes() {
        let seed = [0xA5u8; 32];
        for scheme in CryptoScheme::ALL {
            let kp1 = AgileKeypair::from_master_seed(scheme, seed).unwrap();
            let kp2 = AgileKeypair::from_master_seed(scheme, seed).unwrap();
            assert_eq!(kp1.classical_pk_bytes(), kp2.classical_pk_bytes());
            assert_eq!(kp1.pq_pk_bytes(), kp2.pq_pk_bytes());
            assert_eq!(kp1.hybrid_key_id(), kp2.hybrid_key_id());
            assert_eq!(kp1.ethereum_address(), kp2.ethereum_address());
        }
    }

    #[cfg(all(feature = "ml-dsa", feature = "secp256k1"))]
    #[test]
    fn downgrade_attack_is_blocked() {
        let kp = AgileKeypair::generate(CryptoScheme::HybridSecp256k1MlDsa65).unwrap();
        let mut env = kp.sign_envelope("zekko-evm-v1", b"transfer-100").unwrap();
        assert!(verify_envelope(&env).is_ok());

        // Attempt downgrade: strip PQ key & signature and switch scheme to Secp256k1Ecdsa.
        env.scheme = CryptoScheme::Secp256k1Ecdsa;
        env.pq_pk.clear();
        env.pq_sig.clear();

        assert!(matches!(
            verify_envelope(&env),
            Err(CryptoError::VerifyFailed)
        ));
    }

    #[cfg(all(feature = "ml-dsa", feature = "secp256k1"))]
    #[test]
    fn tamper_tests_classical_pq_domain_and_payload() {
        let kp = AgileKeypair::generate(CryptoScheme::HybridEd25519MlDsa65).unwrap();
        let orig = kp
            .sign_envelope("zekko-custody-v1", b"payload-data")
            .unwrap();

        // 1. Tamper classical_sig
        let mut env = orig.clone();
        env.classical_sig[0] ^= 0x01;
        assert!(matches!(
            verify_envelope(&env),
            Err(CryptoError::VerifyFailed)
        ));

        // 2. Tamper pq_sig
        let mut env = orig.clone();
        env.pq_sig[0] ^= 0x01;
        assert!(matches!(
            verify_envelope(&env),
            Err(CryptoError::VerifyFailed)
        ));

        // 3. Tamper domain
        let mut env = orig.clone();
        env.domain = "zekko-custody-v2".to_owned();
        assert!(matches!(
            verify_envelope(&env),
            Err(CryptoError::VerifyFailed)
        ));

        // 4. Tamper payload
        let mut env = orig;
        env.payload[0] ^= 0x01;
        assert!(matches!(
            verify_envelope(&env),
            Err(CryptoError::VerifyFailed)
        ));
    }

    #[cfg(feature = "ml-dsa")]
    #[test]
    fn ed_hybrid_sign_and_verify_65_and_87() {
        for scheme in [
            CryptoScheme::HybridEd25519MlDsa65,
            CryptoScheme::HybridEd25519MlDsa87,
        ] {
            let kp = AgileKeypair::from_master_seed(scheme, [0x11u8; 32]).unwrap();
            let env = kp.sign_envelope("zekko-sol-v1", b"solana-tx").unwrap();
            assert!(verify_envelope(&env).is_ok());
        }
    }

    #[cfg(all(feature = "ml-dsa", feature = "secp256k1"))]
    #[test]
    fn hybrid_rejects_cross_leg_key_substitution() {
        let domain = "zekko-custody-v1";
        let payload = b"transfer-1000-usdc";

        for scheme in [
            CryptoScheme::HybridEd25519MlDsa65,
            CryptoScheme::HybridSecp256k1MlDsa65,
        ] {
            let alice = AgileKeypair::generate(scheme).unwrap();
            let alice_env = alice.sign_envelope(domain, payload).unwrap();
            assert!(verify_envelope(&alice_env).is_ok());

            let bob_pq = MlDsaKeypair::generate(MlDsaLevel::MlDsa65).unwrap();

            // Attack A: Bob signs Alice's original preimage and replaces pq_pk + pq_sig.
            let mut substituted_a = alice_env.clone();
            let bob_sig_orig = bob_pq
                .sign(&alice_env.signing_preimage(), domain.as_bytes())
                .unwrap();
            substituted_a.pq_pk = bob_pq.public_key().to_bytes();
            substituted_a.pq_sig = bob_sig_orig.to_bytes();
            assert!(
                matches!(
                    verify_envelope(&substituted_a),
                    Err(CryptoError::VerifyFailed)
                ),
                "cross-leg substitution (original preimage) must fail for {scheme:?}"
            );

            // Attack B: Bob signs the NEW preimage (with Alice's classical_pk + Bob's pq_pk)
            // so Bob's ML-DSA signature verifies on its own, while Alice's classical_sig
            // remains bound to Alice's original pq_pk. Must STILL fail!
            let mut substituted_b = alice_env;
            substituted_b.pq_pk = bob_pq.public_key().to_bytes();
            let new_preimage = substituted_b.signing_preimage();
            let bob_sig_new = bob_pq.sign(&new_preimage, domain.as_bytes()).unwrap();
            assert!(bob_pq
                .public_key()
                .verify(&new_preimage, domain.as_bytes(), &bob_sig_new)
                .is_ok());
            substituted_b.pq_sig = bob_sig_new.to_bytes();
            assert!(
                matches!(
                    verify_envelope(&substituted_b),
                    Err(CryptoError::VerifyFailed)
                ),
                "cross-leg substitution (re-signed pq leg) must fail for {scheme:?}"
            );
        }
    }

    #[cfg(all(feature = "ml-dsa", feature = "secp256k1"))]
    #[test]
    fn kdf_domain_separates_keys_across_schemes() {
        let seed = [0x7Bu8; 32];

        let ed_only = AgileKeypair::from_master_seed(CryptoScheme::Ed25519, seed).unwrap();
        let secp_only = AgileKeypair::from_master_seed(CryptoScheme::Secp256k1Ecdsa, seed).unwrap();
        let mldsa65 = AgileKeypair::from_master_seed(CryptoScheme::MlDsa65, seed).unwrap();
        let hybrid_ed65 =
            AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, seed).unwrap();
        let hybrid_secp65 =
            AgileKeypair::from_master_seed(CryptoScheme::HybridSecp256k1MlDsa65, seed).unwrap();
        let hybrid_ed87 =
            AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa87, seed).unwrap();
        let hybrid_secp87 =
            AgileKeypair::from_master_seed(CryptoScheme::HybridSecp256k1MlDsa87, seed).unwrap();

        // Hybrid Ed25519+ML-DSA-65 and Hybrid secp256k1+ML-DSA-65 MUST NOT reuse pq_pk.
        assert_ne!(hybrid_ed65.pq_pk_bytes(), hybrid_secp65.pq_pk_bytes());
        assert_ne!(hybrid_ed65.pq_pk_bytes(), mldsa65.pq_pk_bytes());
        assert_ne!(hybrid_secp65.pq_pk_bytes(), mldsa65.pq_pk_bytes());

        // Classical keys MUST NOT be reused across pure and hybrid schemes.
        assert_ne!(
            ed_only.classical_pk_bytes(),
            hybrid_ed65.classical_pk_bytes()
        );
        assert_ne!(
            ed_only.classical_pk_bytes(),
            hybrid_ed87.classical_pk_bytes()
        );
        assert_ne!(
            hybrid_ed65.classical_pk_bytes(),
            hybrid_ed87.classical_pk_bytes()
        );
        assert_ne!(
            secp_only.classical_pk_bytes(),
            hybrid_secp65.classical_pk_bytes()
        );
        assert_ne!(
            secp_only.classical_pk_bytes(),
            hybrid_secp87.classical_pk_bytes()
        );
        assert_ne!(
            hybrid_secp65.classical_pk_bytes(),
            hybrid_secp87.classical_pk_bytes()
        );
    }
}
