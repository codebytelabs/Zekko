// SPDX-License-Identifier: MIT OR Apache-2.0
//! Enterprise signer abstraction and tamper-evident BLAKE3 audit log.
//!
//! Provides the [`HybridSigner`] trait (enabling HSM, MPC, KMS, and in-memory
//! custody backends to share one uniform interface), [`InMemoryHybridSigner`]
//! backed by [`AgileKeypair`], and [`AuditedSigner`] which records every signing
//! attempt in a hash-chained [`AuditLogEntry`] sequence.

use crate::agility::AgileKeypair;
use crate::CryptoError;
use serde::{Deserialize, Serialize};
use std::fmt;
use std::sync::Mutex;
use zekko_types::{CryptoScheme, HybridEnvelope, HybridPublicKeyBytes};

/// Domain-separation prefix for [`AuditLogEntry`] hash computation.
const AUDIT_LOG_DOMAIN_TAG: &[u8] = b"ZEKKO_AUDIT_V1";

/// Unified signing interface for classical, post-quantum, and hybrid custody backends.
///
/// Implementations may hold keys in memory ([`InMemoryHybridSigner`]), delegate to
/// an HSM/KMS, or wrap another signer with policy/audit hooks ([`AuditedSigner`]).
pub trait HybridSigner: Send + Sync {
    /// Return the [`CryptoScheme`] enforced by this signer.
    fn scheme(&self) -> CryptoScheme;

    /// Return the 32-byte key identifier (`ZEKKO_HYBRID_ID_v1`) for this signer.
    fn key_id(&self) -> [u8; 32];

    /// Return the tagged [`HybridPublicKeyBytes`] corresponding to this signer's keypair.
    fn public_key_bytes(&self) -> HybridPublicKeyBytes;

    /// Sign `payload` under domain separation `domain` into a versioned [`HybridEnvelope`].
    fn sign_envelope(&self, domain: &str, payload: &[u8]) -> Result<HybridEnvelope, CryptoError>;
}

/// In-memory [`HybridSigner`] backed by a zeroize-on-drop [`AgileKeypair`].
pub struct InMemoryHybridSigner {
    keypair: AgileKeypair,
}

impl InMemoryHybridSigner {
    /// Generate a fresh in-memory signer for `scheme` using the platform CSPRNG.
    pub fn generate(scheme: CryptoScheme) -> Result<Self, CryptoError> {
        Ok(Self {
            keypair: AgileKeypair::generate(scheme)?,
        })
    }

    /// Deterministically derive an in-memory signer for `scheme` from a 32-byte master seed.
    pub fn from_master_seed(scheme: CryptoScheme, seed: &[u8; 32]) -> Result<Self, CryptoError> {
        Ok(Self {
            keypair: AgileKeypair::from_master_seed(scheme, *seed)?,
        })
    }

    /// Wrap an existing [`AgileKeypair`] in an [`InMemoryHybridSigner`].
    #[must_use]
    pub const fn from_keypair(keypair: AgileKeypair) -> Self {
        Self { keypair }
    }

    /// Borrow the underlying [`AgileKeypair`].
    #[must_use]
    pub const fn keypair(&self) -> &AgileKeypair {
        &self.keypair
    }
}

impl HybridSigner for InMemoryHybridSigner {
    fn scheme(&self) -> CryptoScheme {
        self.keypair.scheme()
    }

    fn key_id(&self) -> [u8; 32] {
        self.keypair.hybrid_key_id()
    }

    fn public_key_bytes(&self) -> HybridPublicKeyBytes {
        self.keypair.public_key_bytes()
    }

    fn sign_envelope(&self, domain: &str, payload: &[u8]) -> Result<HybridEnvelope, CryptoError> {
        self.keypair.sign_envelope(domain, payload)
    }
}

impl fmt::Debug for InMemoryHybridSigner {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("InMemoryHybridSigner")
            .field("scheme", &self.keypair.scheme())
            .field("key_id", &hex::encode(self.keypair.hybrid_key_id()))
            .field("keypair", &"[REDACTED]")
            .finish()
    }
}

/// Outcome recorded for a signing invocation in [`AuditLogEntry`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum AuditOutcome {
    /// Signing succeeded and produced a [`HybridEnvelope`].
    Signed,
    /// Signing was rejected or failed with a [`CryptoError`].
    Rejected,
}

impl AuditOutcome {
    const fn as_byte(self) -> u8 {
        match self {
            Self::Signed => 1,
            Self::Rejected => 0,
        }
    }
}

/// Single tamper-evident record in an [`AuditedSigner`] BLAKE3 hash chain.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuditLogEntry {
    /// Monotonic zero-based sequence number (`0, 1, 2, ...`).
    pub seq: u64,
    /// Previous entry's `entry_hash` (`[0u8; 32]` for `seq == 0`).
    pub prev_hash: [u8; 32],
    /// BLAKE3 digest committing to every field in this entry and `prev_hash`.
    pub entry_hash: [u8; 32],
    /// Numeric [`CryptoScheme::id`] used by the signer.
    pub scheme_id: u8,
    /// 32-byte key identifier (`ZEKKO_HYBRID_ID_v1`) of the signer.
    pub key_id: [u8; 32],
    /// Domain-separation string passed to `sign_envelope`.
    pub domain: String,
    /// BLAKE3 digest of the raw payload bytes (never stores sensitive payload directly).
    pub payload_hash: [u8; 32],
    /// Whether the signing request succeeded or was rejected.
    pub outcome: AuditOutcome,
}

fn compute_audit_entry_hash(
    seq: u64,
    prev_hash: &[u8; 32],
    scheme_id: u8,
    key_id: &[u8; 32],
    domain: &str,
    payload_hash: &[u8; 32],
    outcome: AuditOutcome,
) -> [u8; 32] {
    let domain_len = u32::try_from(domain.len()).unwrap_or(u32::MAX);
    let mut hasher = blake3::Hasher::new();
    hasher.update(AUDIT_LOG_DOMAIN_TAG);
    hasher.update(&seq.to_le_bytes());
    hasher.update(prev_hash);
    hasher.update(&[scheme_id]);
    hasher.update(key_id);
    hasher.update(&domain_len.to_le_bytes());
    hasher.update(domain.as_bytes());
    hasher.update(payload_hash);
    hasher.update(&[outcome.as_byte()]);
    *hasher.finalize().as_bytes()
}

/// Wrapper around any [`HybridSigner`] that maintains a tamper-evident BLAKE3 audit hash chain.
///
/// Every call to [`HybridSigner::sign_envelope`] appends an [`AuditLogEntry`] covering both
/// successful signatures ([`AuditOutcome::Signed`]) and failures ([`AuditOutcome::Rejected`]).
pub struct AuditedSigner<S: HybridSigner> {
    inner: S,
    log: Mutex<Vec<AuditLogEntry>>,
}

impl<S: HybridSigner> AuditedSigner<S> {
    /// Wrap `inner` with an empty tamper-evident audit log.
    #[must_use]
    pub fn new(inner: S) -> Self {
        Self {
            inner,
            log: Mutex::new(Vec::new()),
        }
    }

    /// Borrow the wrapped signer.
    #[must_use]
    pub const fn inner(&self) -> &S {
        &self.inner
    }

    /// Return a cloned snapshot of all recorded [`AuditLogEntry`] items.
    ///
    /// Returns an error if the internal mutex is poisoned.
    pub fn audit_log(&self) -> Result<Vec<AuditLogEntry>, CryptoError> {
        let guard = self
            .log
            .lock()
            .map_err(|_| CryptoError::Signing("audit log mutex poisoned".to_owned()))?;
        Ok(guard.clone())
    }

    /// Verify sequence continuity, `prev_hash` linkage from `[0u8; 32]`, and recomputed
    /// BLAKE3 `entry_hash` digests across `entries`.
    ///
    /// Returns `false` if any entry is tampered, reordered, duplicated, or missing its genesis link.
    #[must_use]
    pub fn verify_audit_chain(entries: &[AuditLogEntry]) -> bool {
        let mut expected_prev_hash = [0u8; 32];
        for (idx, entry) in entries.iter().enumerate() {
            let Ok(expected_seq) = u64::try_from(idx) else {
                return false;
            };
            if entry.seq != expected_seq {
                return false;
            }
            if entry.prev_hash != expected_prev_hash {
                return false;
            }
            let recomputed = compute_audit_entry_hash(
                entry.seq,
                &entry.prev_hash,
                entry.scheme_id,
                &entry.key_id,
                &entry.domain,
                &entry.payload_hash,
                entry.outcome,
            );
            if entry.entry_hash != recomputed {
                return false;
            }
            expected_prev_hash = entry.entry_hash;
        }
        true
    }
}

impl<S: HybridSigner> HybridSigner for AuditedSigner<S> {
    fn scheme(&self) -> CryptoScheme {
        self.inner.scheme()
    }

    fn key_id(&self) -> [u8; 32] {
        self.inner.key_id()
    }

    fn public_key_bytes(&self) -> HybridPublicKeyBytes {
        self.inner.public_key_bytes()
    }

    fn sign_envelope(&self, domain: &str, payload: &[u8]) -> Result<HybridEnvelope, CryptoError> {
        let outcome_res = self.inner.sign_envelope(domain, payload);
        let outcome = if outcome_res.is_ok() {
            AuditOutcome::Signed
        } else {
            AuditOutcome::Rejected
        };
        let payload_hash = *blake3::hash(payload).as_bytes();
        let scheme_id = self.inner.scheme().id();
        let key_id = self.inner.key_id();

        let mut guard = self
            .log
            .lock()
            .map_err(|_| CryptoError::Signing("audit log mutex poisoned".to_owned()))?;
        let seq = u64::try_from(guard.len())
            .map_err(|_| CryptoError::Signing("audit log sequence overflow".to_owned()))?;
        let prev_hash = guard.last().map_or([0u8; 32], |last| last.entry_hash);
        let entry_hash = compute_audit_entry_hash(
            seq,
            &prev_hash,
            scheme_id,
            &key_id,
            domain,
            &payload_hash,
            outcome,
        );

        guard.push(AuditLogEntry {
            seq,
            prev_hash,
            entry_hash,
            scheme_id,
            key_id,
            domain: domain.to_owned(),
            payload_hash,
            outcome,
        });

        outcome_res
    }
}

impl<S: HybridSigner> fmt::Debug for AuditedSigner<S> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let count_display = match self.log.lock() {
            Ok(guard) => guard.len().to_string(),
            Err(_) => "[POISONED]".to_owned(),
        };
        f.debug_struct("AuditedSigner")
            .field("scheme", &self.inner.scheme())
            .field("key_id", &hex::encode(self.inner.key_id()))
            .field("audit_entries", &count_display)
            .field("inner", &"[REDACTED]")
            .finish()
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use crate::agility::verify_envelope;
    use zekko_types::envelope::MAX_DOMAIN_LEN;

    #[test]
    fn roundtrip_sign_and_verify_hybrid_schemes() {
        let seed = [0x42u8; 32];
        for scheme in [
            CryptoScheme::HybridSecp256k1MlDsa65,
            CryptoScheme::HybridEd25519MlDsa65,
        ] {
            let mem = InMemoryHybridSigner::from_master_seed(scheme, &seed).unwrap();
            assert_eq!(mem.scheme(), scheme);
            assert_eq!(mem.public_key_bytes().scheme, scheme);
            assert!(mem.public_key_bytes().validate().is_ok());

            let env = mem
                .sign_envelope("zekko-custody-v1", b"enterprise-transfer-1")
                .unwrap();
            assert!(verify_envelope(&env).is_ok());

            let audited = AuditedSigner::new(mem);
            assert_eq!(audited.scheme(), scheme);
            assert_eq!(audited.key_id(), audited.inner().key_id());

            let env2 = audited
                .sign_envelope("zekko-custody-v1", b"enterprise-transfer-2")
                .unwrap();
            assert!(verify_envelope(&env2).is_ok());

            let log = audited.audit_log().unwrap();
            assert_eq!(log.len(), 1);
            assert_eq!(log[0].seq, 0);
            assert_eq!(log[0].prev_hash, [0u8; 32]);
            assert_eq!(log[0].outcome, AuditOutcome::Signed);
            assert_eq!(log[0].scheme_id, scheme.id());
            assert_eq!(log[0].key_id, audited.key_id());
            assert!(AuditedSigner::<InMemoryHybridSigner>::verify_audit_chain(
                &log
            ));
        }
    }

    #[test]
    fn audit_chain_verification_across_multiple_operations() {
        let signer = AuditedSigner::new(
            InMemoryHybridSigner::generate(CryptoScheme::HybridEd25519MlDsa65).unwrap(),
        );
        assert!(AuditedSigner::<InMemoryHybridSigner>::verify_audit_chain(
            &signer.audit_log().unwrap()
        ));

        for idx in 0..5 {
            let payload = format!("tx-{idx}");
            let env = signer
                .sign_envelope("zekko-batch-v1", payload.as_bytes())
                .unwrap();
            assert!(verify_envelope(&env).is_ok());
        }

        let log = signer.audit_log().unwrap();
        assert_eq!(log.len(), 5);
        assert!(AuditedSigner::<InMemoryHybridSigner>::verify_audit_chain(
            &log
        ));
        for idx in 1..log.len() {
            assert_eq!(log[idx].seq, idx as u64);
            assert_eq!(log[idx].prev_hash, log[idx - 1].entry_hash);
        }
    }

    #[test]
    fn audit_chain_detects_any_tampering_or_reordering() {
        let signer = AuditedSigner::new(
            InMemoryHybridSigner::from_master_seed(
                CryptoScheme::HybridSecp256k1MlDsa65,
                &[0x19u8; 32],
            )
            .unwrap(),
        );
        signer.sign_envelope("zekko-op-v1", b"payload-0").unwrap();
        signer.sign_envelope("zekko-op-v1", b"payload-1").unwrap();
        signer.sign_envelope("zekko-op-v1", b"payload-2").unwrap();

        let valid = signer.audit_log().unwrap();
        assert!(AuditedSigner::<InMemoryHybridSigner>::verify_audit_chain(
            &valid
        ));

        // 1. Modified domain
        let mut bad_domain = valid.clone();
        bad_domain[1].domain = "zekko-op-v2".to_owned();
        assert!(!AuditedSigner::<InMemoryHybridSigner>::verify_audit_chain(
            &bad_domain
        ));

        // 2. Modified seq
        let mut bad_seq = valid.clone();
        bad_seq[1].seq = 99;
        assert!(!AuditedSigner::<InMemoryHybridSigner>::verify_audit_chain(
            &bad_seq
        ));

        // 3. Modified payload_hash
        let mut bad_payload = valid.clone();
        bad_payload[0].payload_hash[0] ^= 0x01;
        assert!(!AuditedSigner::<InMemoryHybridSigner>::verify_audit_chain(
            &bad_payload
        ));

        // 4. Modified prev_hash
        let mut bad_prev = valid.clone();
        bad_prev[2].prev_hash[0] ^= 0xFF;
        assert!(!AuditedSigner::<InMemoryHybridSigner>::verify_audit_chain(
            &bad_prev
        ));

        // 5. Modified outcome
        let mut bad_outcome = valid.clone();
        bad_outcome[0].outcome = AuditOutcome::Rejected;
        assert!(!AuditedSigner::<InMemoryHybridSigner>::verify_audit_chain(
            &bad_outcome
        ));

        // 6. Reordered entries
        let mut reordered = valid.clone();
        reordered.swap(0, 1);
        assert!(!AuditedSigner::<InMemoryHybridSigner>::verify_audit_chain(
            &reordered
        ));

        // 7. Truncated genesis entry
        assert!(!AuditedSigner::<InMemoryHybridSigner>::verify_audit_chain(
            &valid[1..]
        ));
    }

    #[test]
    fn rejected_domain_is_logged_and_chain_remains_valid() {
        let signer = AuditedSigner::new(
            InMemoryHybridSigner::from_master_seed(
                CryptoScheme::HybridEd25519MlDsa65,
                &[0x77u8; 32],
            )
            .unwrap(),
        );

        let oversized_domain = "d".repeat(MAX_DOMAIN_LEN + 1);
        let err = signer
            .sign_envelope(&oversized_domain, b"rejected-payload")
            .unwrap_err();
        assert!(matches!(err, CryptoError::Signing(_)));

        let env = signer
            .sign_envelope("zekko-valid-v1", b"accepted-payload")
            .unwrap();
        assert!(verify_envelope(&env).is_ok());

        let log = signer.audit_log().unwrap();
        assert_eq!(log.len(), 2);
        assert_eq!(log[0].outcome, AuditOutcome::Rejected);
        assert_eq!(log[0].domain, oversized_domain);
        assert_eq!(
            log[0].payload_hash,
            *blake3::hash(b"rejected-payload").as_bytes()
        );
        assert_eq!(log[1].outcome, AuditOutcome::Signed);
        assert!(AuditedSigner::<InMemoryHybridSigner>::verify_audit_chain(
            &log
        ));
    }

    #[test]
    fn debug_redacts_secrets_on_signers() {
        let seed = [0xABu8; 32];
        let mem = InMemoryHybridSigner::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, &seed)
            .unwrap();
        let mem_dbg = format!("{mem:?}");
        assert!(mem_dbg.contains("[REDACTED]"));
        assert!(!mem_dbg.contains(&hex::encode(seed)));

        let audited = AuditedSigner::new(mem);
        let aud_dbg = format!("{audited:?}");
        assert!(aud_dbg.contains("[REDACTED]"));
        assert!(!aud_dbg.contains(&hex::encode(seed)));
    }
}
