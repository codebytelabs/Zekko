// SPDX-License-Identifier: MIT OR Apache-2.0
//! Hybrid post-quantum signatures: Ed25519 + ML-DSA-65 / ML-DSA-87 (FIPS 204).
//!
//! Every message is signed by BOTH schemes. Verifier requires BOTH signatures
//! to be valid. A hostile actor must break Ed25519 (classical) AND
//! ML-DSA (post-quantum) to forge a signature.
//!
//! Address derivation: `BLAKE3(ed25519_pk || mldsa_pk)`.

use crate::CryptoError;
use std::fmt;
use zekko_types::envelope::{ENVELOPE_VERSION, MAX_DOMAIN_LEN, MAX_PAYLOAD_LEN};
use zekko_types::{Address, CryptoScheme, HybridEnvelope};
use zeroize::{ZeroizeOnDrop, Zeroizing};

use crate::mldsa::{MlDsaKeypair, MlDsaLevel, MlDsaPublicKey, MlDsaSignature};
use crate::signing::{Keypair as EdKeypair, PublicKey as EdPublicKey, Signature as EdSignature};

const HYBRID_KEY_ID_CONTEXT: &str = "ZEKKO_HYBRID_ID_v1";

/// Hybrid keypair: owns an Ed25519 keypair and an ML-DSA-65 keypair.
///
/// Secret key material is never serialized in `Debug`.
pub struct Keypair {
    ed: EdKeypair,
    mldsa: MlDsaKeypair,
}

impl Keypair {
    /// Generate a fresh hybrid keypair (Ed25519 + ML-DSA-65).
    pub fn generate() -> Result<Self, CryptoError> {
        Ok(Self {
            ed: EdKeypair::generate(),
            mldsa: MlDsaKeypair::generate(MlDsaLevel::MlDsa65)?,
        })
    }

    /// Construct from existing Ed25519 and ML-DSA keypairs.
    pub fn from_keypairs(ed: EdKeypair, mldsa: MlDsaKeypair) -> Self {
        Self { ed, mldsa }
    }

    /// Reconstruct from exported Ed25519 seed + ML-DSA-65 key material.
    pub fn from_export(
        ed_seed: [u8; 32],
        mldsa_pk: &[u8],
        mldsa_sk: &[u8],
    ) -> Result<Self, CryptoError> {
        let ed_seed = Zeroizing::new(ed_seed);
        Ok(Self {
            ed: EdKeypair::from_seed(*ed_seed),
            mldsa: MlDsaKeypair::from_bytes(MlDsaLevel::MlDsa65, mldsa_pk, mldsa_sk)?,
        })
    }

    /// Export Ed25519 seed (32 bytes). Devnet / key-export only.
    pub fn ed25519_seed(&self) -> [u8; 32] {
        self.ed.to_seed()
    }

    /// Export ML-DSA-65 secret key bytes (4032 bytes). Devnet / key-export only.
    pub fn mldsa_sk(&self) -> Vec<u8> {
        self.mldsa.to_secret_bytes()
    }

    /// Ed25519 public key component.
    pub fn ed25519_pk(&self) -> Vec<u8> {
        self.ed.verifying().to_bytes().to_vec()
    }

    /// ML-DSA-65 public key component (1952 bytes).
    pub fn mldsa_pk(&self) -> Vec<u8> {
        self.mldsa.verifying().to_bytes()
    }

    /// Derive the hybrid on-chain address.
    ///
    /// `addr = bech32m_zk(BLAKE3(ed25519_pk || mldsa_pk))`
    pub fn address(&self) -> Address {
        let mut buf = Vec::with_capacity(32 + MlDsaLevel::ML_DSA_65_PK_LEN);
        buf.extend_from_slice(&self.ed25519_pk());
        buf.extend_from_slice(&self.mldsa_pk());
        Address::from_pubkey(&buf)
    }

    /// Sign a message with BOTH Ed25519 and ML-DSA-65.
    pub fn sign(&self, msg: &[u8]) -> Result<Signature, CryptoError> {
        Ok(Signature {
            ed: self.ed.sign(msg),
            mldsa: self.mldsa.sign(msg, b"")?,
        })
    }
}

impl fmt::Debug for Keypair {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("HybridKeypair")
            .field("address", &self.address())
            .finish_non_exhaustive()
    }
}

/// Hybrid signature: Ed25519 signature + ML-DSA-65 signature.
#[derive(Clone, Debug)]
pub struct Signature {
    /// Ed25519 signature (64 bytes).
    pub ed: EdSignature,
    /// ML-DSA-65 signature (3309 bytes).
    pub mldsa: MlDsaSignature,
}

impl Signature {
    /// Total encoded size (Ed25519 sig + ML-DSA sig).
    pub fn encoded_len(&self) -> usize {
        self.ed.to_bytes().len() + self.mldsa.len()
    }
}

/// Hybrid public key: Ed25519 public key + ML-DSA-65 public key.
#[derive(Clone, Debug)]
pub struct PublicKey {
    /// Ed25519 public key (32 bytes).
    pub ed: EdPublicKey,
    /// ML-DSA-65 public key (1952 bytes).
    pub mldsa: MlDsaPublicKey,
}

impl PublicKey {
    /// Construct from raw components.
    pub fn from_components(ed: EdPublicKey, mldsa: MlDsaPublicKey) -> Self {
        Self { ed, mldsa }
    }

    /// Derive the hybrid address from this public key.
    pub fn address(&self) -> Address {
        let mut buf = Vec::with_capacity(32 + MlDsaLevel::ML_DSA_65_PK_LEN);
        buf.extend_from_slice(&self.ed.to_bytes());
        buf.extend_from_slice(&self.mldsa.to_bytes());
        Address::from_pubkey(&buf)
    }

    /// Ed25519 public key as bytes.
    pub fn ed25519_pk_bytes(&self) -> [u8; 32] {
        self.ed.to_bytes()
    }

    /// ML-DSA-65 public key as bytes.
    pub fn mldsa_pk_bytes(&self) -> Vec<u8> {
        self.mldsa.to_bytes()
    }

    /// Verify a hybrid signature: BOTH components must pass.
    pub fn verify(&self, msg: &[u8], sig: &Signature) -> Result<(), CryptoError> {
        // Ed25519 check
        self.ed
            .verify(msg, &sig.ed)
            .map_err(|_| CryptoError::VerifyFailed)?;

        // ML-DSA-65 check
        self.mldsa
            .verify(msg, b"", &sig.mldsa)
            .map_err(|_| CryptoError::VerifyFailed)?;

        Ok(())
    }
}

// ---------------------------------------------------------------------------
// W2-01: Multi-level Ed25519 + ML-DSA-65 / ML-DSA-87 Hybrid Signer & Envelopes
// ---------------------------------------------------------------------------

/// Derive scheme-separated classical and ML-DSA 32-byte sub-seeds from a master seed.
pub(crate) fn derive_hybrid_subseeds(
    scheme: CryptoScheme,
    master_seed: &[u8; 32],
) -> (Zeroizing<[u8; 32]>, Zeroizing<[u8; 32]>) {
    let classical = Zeroizing::new(crate::agility::derive_classical_seed(scheme, master_seed));
    let pq = Zeroizing::new(crate::agility::derive_pq_seed(scheme, master_seed));
    (classical, pq)
}

/// Compute `BLAKE3("ZEKKO_HYBRID_ID_v1" || scheme.id() || classical_pk || pq_pk)`.
pub(crate) fn compute_hybrid_key_id(
    scheme: CryptoScheme,
    classical_pk: &[u8],
    pq_pk: &[u8],
) -> [u8; 32] {
    let mut hasher = blake3::Hasher::new();
    hasher.update(HYBRID_KEY_ID_CONTEXT.as_bytes());
    hasher.update(&[scheme.id()]);
    hasher.update(classical_pk);
    hasher.update(pq_pk);
    *hasher.finalize().as_bytes()
}

/// Map an [`MlDsaLevel`] to the corresponding Ed25519 hybrid [`CryptoScheme`].
fn ed_hybrid_scheme(level: MlDsaLevel) -> Result<CryptoScheme, CryptoError> {
    match level {
        MlDsaLevel::MlDsa65 => Ok(CryptoScheme::HybridEd25519MlDsa65),
        MlDsaLevel::MlDsa87 => Ok(CryptoScheme::HybridEd25519MlDsa87),
        MlDsaLevel::MlDsa44 => Err(CryptoError::InvalidKey(
            "Ed25519 hybrid only supports ML-DSA-65 and ML-DSA-87".to_owned(),
        )),
    }
}

/// Multi-level Ed25519 + ML-DSA (65 or 87) hybrid keypair for crypto-agile envelopes.
///
/// Secret key material is zeroized on drop and redacted in [`fmt::Debug`].
#[derive(ZeroizeOnDrop)]
pub struct HybridEdKeypair {
    #[zeroize(skip)]
    level: MlDsaLevel,
    #[zeroize(skip)]
    ed: EdKeypair,
    mldsa: MlDsaKeypair,
}

impl HybridEdKeypair {
    /// Generate a fresh Ed25519 + ML-DSA hybrid keypair (`MlDsa65` or `MlDsa87`).
    pub fn generate(level: MlDsaLevel) -> Result<Self, CryptoError> {
        let _scheme = ed_hybrid_scheme(level)?;
        Ok(Self {
            level,
            ed: EdKeypair::generate(),
            mldsa: MlDsaKeypair::generate(level)?,
        })
    }

    /// Deterministically derive an Ed25519 + ML-DSA hybrid keypair from a 32-byte master seed.
    ///
    /// Uses scheme-separated BLAKE3 key derivation (`"zekko-pq-v1 classical-key"` and
    /// `"zekko-pq-v1 mldsa-key"` mixed with `scheme.id()`).
    pub fn from_master_seed(level: MlDsaLevel, seed: [u8; 32]) -> Result<Self, CryptoError> {
        let seed = Zeroizing::new(seed);
        let scheme = ed_hybrid_scheme(level)?;
        let (classical_seed, pq_seed) = derive_hybrid_subseeds(scheme, &seed);
        Ok(Self {
            level,
            ed: EdKeypair::from_seed(*classical_seed),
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
            MlDsaLevel::MlDsa87 => CryptoScheme::HybridEd25519MlDsa87,
            MlDsaLevel::MlDsa44 | MlDsaLevel::MlDsa65 => CryptoScheme::HybridEd25519MlDsa65,
        }
    }

    /// Return the 32-byte Ed25519 public key.
    #[must_use]
    pub fn classical_pk_bytes(&self) -> [u8; 32] {
        self.ed.verifying().to_bytes()
    }

    /// Return the ML-DSA public key bytes (`1952` or `2592` bytes).
    #[must_use]
    pub fn pq_pk_bytes(&self) -> Vec<u8> {
        self.mldsa.verifying().to_bytes()
    }

    /// Derive the hybrid on-chain address: `bech32m_zk(BLAKE3(ed25519_pk || mldsa_pk))`.
    #[must_use]
    pub fn address(&self) -> Address {
        let pq_pk = self.pq_pk_bytes();
        let mut buf = Vec::with_capacity(32 + pq_pk.len());
        buf.extend_from_slice(&self.classical_pk_bytes());
        buf.extend_from_slice(&pq_pk);
        Address::from_pubkey(&buf)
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
    /// Both Ed25519 and ML-DSA sign `envelope.signing_preimage()`, and ML-DSA binds
    /// `domain.as_bytes()` as its FIPS 204 context string.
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
        let ed_sig = self.ed.sign(&preimage);
        let pq_sig = self.mldsa.sign(&preimage, domain.as_bytes())?;

        env.classical_sig = ed_sig.to_bytes().to_vec();
        env.pq_sig = pq_sig.to_bytes();
        Ok(env)
    }
}

impl fmt::Debug for HybridEdKeypair {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("HybridEdKeypair")
            .field("level", &self.level)
            .field("scheme", &self.scheme())
            .field("address", &self.address())
            .field("secret_key", &"[REDACTED]")
            .finish()
    }
}

/// Verify an Ed25519 + ML-DSA [`HybridEnvelope`].
///
/// Validates envelope structure and requires **BOTH** the Ed25519 signature and the
/// ML-DSA signature over `env.signing_preimage()` to be valid.
pub fn verify_ed_hybrid_envelope(env: &HybridEnvelope) -> Result<(), CryptoError> {
    env.validate_structure()
        .map_err(|_| CryptoError::VerifyFailed)?;

    let level = match env.scheme {
        CryptoScheme::HybridEd25519MlDsa65 => MlDsaLevel::MlDsa65,
        CryptoScheme::HybridEd25519MlDsa87 => MlDsaLevel::MlDsa87,
        _ => return Err(CryptoError::VerifyFailed),
    };

    let preimage = env.signing_preimage();

    let ed_pk =
        EdPublicKey::from_bytes(&env.classical_pk).map_err(|_| CryptoError::VerifyFailed)?;
    let ed_sig =
        EdSignature::from_bytes(&env.classical_sig).map_err(|_| CryptoError::VerifyFailed)?;
    ed_pk
        .verify(&preimage, &ed_sig)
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

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;

    #[test]
    fn hybrid_sign_and_verify() {
        let kp = Keypair::generate().unwrap();
        let msg = b"hybrid hello";
        let sig = kp.sign(msg).unwrap();
        let pk = PublicKey::from_components(kp.ed.verifying(), kp.mldsa.verifying());
        assert!(pk.verify(msg, &sig).is_ok());
    }

    #[test]
    fn hybrid_address_derivation_is_stable() {
        let kp = Keypair::generate().unwrap();
        let addr1 = kp.address();
        let pk = PublicKey::from_components(kp.ed.verifying(), kp.mldsa.verifying());
        let addr2 = pk.address();
        assert_eq!(addr1, addr2);
    }

    #[test]
    fn hybrid_rejects_tampered_ed_sig() {
        let kp = Keypair::generate().unwrap();
        let mut sig = kp.sign(b"msg").unwrap();
        // Corrupt the Ed25519 portion
        let mut ed_bytes = sig.ed.to_bytes();
        ed_bytes[0] ^= 0xFF;
        sig.ed = EdSignature::from_bytes(&ed_bytes).unwrap();
        let pk = PublicKey::from_components(kp.ed.verifying(), kp.mldsa.verifying());
        assert!(pk.verify(b"msg", &sig).is_err());
    }

    #[test]
    fn hybrid_rejects_tampered_mldsa_sig() {
        let kp = Keypair::generate().unwrap();
        let mut sig = kp.sign(b"msg").unwrap();
        // Corrupt the ML-DSA portion
        let mut mldsa_bytes = sig.mldsa.to_bytes();
        mldsa_bytes[0] ^= 0xFF;
        sig.mldsa = MlDsaSignature::from_bytes(MlDsaLevel::MlDsa65, &mldsa_bytes).unwrap();
        let pk = PublicKey::from_components(kp.ed.verifying(), kp.mldsa.verifying());
        assert!(pk.verify(b"msg", &sig).is_err());
    }

    #[test]
    fn hybrid_rejects_wrong_key() {
        let kp1 = Keypair::generate().unwrap();
        let kp2 = Keypair::generate().unwrap();
        let sig = kp1.sign(b"msg").unwrap();
        let pk = PublicKey::from_components(kp2.ed.verifying(), kp2.mldsa.verifying());
        assert!(pk.verify(b"msg", &sig).is_err());
    }

    #[test]
    fn hybrid_ed_keypair_envelope_roundtrip_65_and_87() {
        for level in [MlDsaLevel::MlDsa65, MlDsaLevel::MlDsa87] {
            let kp = HybridEdKeypair::generate(level).unwrap();
            let env = kp.sign_envelope("zekko-sol-v1", b"sol-payload").unwrap();
            assert!(verify_ed_hybrid_envelope(&env).is_ok());
        }
    }

    #[test]
    fn hybrid_ed_keypair_from_master_seed_is_deterministic() {
        let seed = [0x33u8; 32];
        let kp1 = HybridEdKeypair::from_master_seed(MlDsaLevel::MlDsa65, seed).unwrap();
        let kp2 = HybridEdKeypair::from_master_seed(MlDsaLevel::MlDsa65, seed).unwrap();
        assert_eq!(kp1.classical_pk_bytes(), kp2.classical_pk_bytes());
        assert_eq!(kp1.pq_pk_bytes(), kp2.pq_pk_bytes());
        assert_eq!(kp1.address(), kp2.address());
        assert_eq!(kp1.hybrid_key_id(), kp2.hybrid_key_id());
    }

    #[test]
    fn hybrid_ed_keypair_rejects_mldsa44() {
        assert!(HybridEdKeypair::generate(MlDsaLevel::MlDsa44).is_err());
        assert!(HybridEdKeypair::from_master_seed(MlDsaLevel::MlDsa44, [0u8; 32]).is_err());
    }

    #[test]
    fn hybrid_ed_keypair_debug_redacts_secrets() {
        let kp = HybridEdKeypair::from_master_seed(MlDsaLevel::MlDsa65, [5u8; 32]).unwrap();
        let dbg = format!("{kp:?}");
        assert!(dbg.contains("[REDACTED]"));
    }
}
