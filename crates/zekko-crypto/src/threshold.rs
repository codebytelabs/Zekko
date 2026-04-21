//! Threshold cryptography scaffolding for the encrypted mempool (M4).
//!
//! **Status:** this is a compile-complete stub that exercises the t-of-n API
//! shape the rest of the stack uses. It is **not cryptographically secure** —
//! ciphertexts are merely XOR‑obfuscated with a committee‑shared seed. A real
//! implementation (BLS DKG + ElGamal / Shoup-style encryption) lands in a
//! future sprint; see `SPRINT_PLAN.md` sprint S9.
//!
//! The trait surface is deliberately the one we expect the production path to
//! honour so that swapping in the real backend is a drop-in change.

use crate::CryptoError;
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};

/// A ciphertext produced under the committee public key.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Ciphertext {
    /// Opaque encrypted bytes.
    pub bytes: Vec<u8>,
    /// Scheme tag, so future upgrades can coexist on the wire.
    pub scheme: String,
}

/// A decryption share contributed by one committee member.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct DecryptionShare {
    /// 0-based index of the contributing committee member.
    pub index: u32,
    /// Opaque share bytes.
    pub bytes: Vec<u8>,
}

/// A committee capable of threshold encryption and decryption.
pub trait Committee: Send + Sync {
    /// Encrypt a plaintext under the committee's public key.
    fn encrypt(&self, plaintext: &[u8]) -> Result<Ciphertext, CryptoError>;

    /// Produce this member's decryption share for a given ciphertext.
    fn share_decrypt(&self, member: u32, ct: &Ciphertext) -> Result<DecryptionShare, CryptoError>;

    /// Combine `t` or more valid shares to recover plaintext.
    fn combine(&self, ct: &Ciphertext, shares: &[DecryptionShare]) -> Result<Vec<u8>, CryptoError>;

    /// Number of committee members.
    fn n(&self) -> u32;

    /// Threshold (minimum shares to decrypt).
    fn t(&self) -> u32;
}

/// In‑memory, **non‑secure** committee used for tests and integration scaffolding.
///
/// Every member knows the shared seed; every "share" is a tag asserting the
/// member participated. Combination verifies `>= t` distinct shares and returns
/// the plaintext directly. Replace with a real DKG-backed committee in prod.
#[derive(Debug, Clone)]
pub struct InMemoryCommittee {
    /// Committee size.
    n: u32,
    /// Threshold.
    t: u32,
    /// Shared obfuscation seed (32 bytes).
    seed: [u8; 32],
}

impl InMemoryCommittee {
    /// Create a committee of size `n` with threshold `t`. `1 <= t <= n`.
    pub fn new(n: u32, t: u32) -> Result<Self, CryptoError> {
        if !(1..=n).contains(&t) {
            return Err(CryptoError::Threshold(format!(
                "invalid threshold: 1 <= t <= n violated for n={n} t={t}"
            )));
        }
        let mut seed = [0u8; 32];
        OsRng.fill_bytes(&mut seed);
        Ok(Self { n, t, seed })
    }

    /// Deterministic constructor for tests; no OS randomness used.
    pub fn deterministic(n: u32, t: u32, seed: [u8; 32]) -> Result<Self, CryptoError> {
        if !(1..=n).contains(&t) {
            return Err(CryptoError::Threshold(format!(
                "invalid threshold: 1 <= t <= n violated for n={n} t={t}"
            )));
        }
        Ok(Self { n, t, seed })
    }

    /// XOR stream keyed by the seed. Not secure; sufficient for tests.
    fn stream(&self, len: usize) -> Vec<u8> {
        use blake3::Hasher;
        let mut out = Vec::with_capacity(len);
        let mut counter: u64 = 0;
        while out.len() < len {
            let mut h = Hasher::new();
            h.update(&self.seed);
            h.update(&counter.to_le_bytes());
            out.extend_from_slice(h.finalize().as_bytes());
            counter += 1;
        }
        out.truncate(len);
        out
    }
}

impl Committee for InMemoryCommittee {
    fn encrypt(&self, plaintext: &[u8]) -> Result<Ciphertext, CryptoError> {
        let stream = self.stream(plaintext.len());
        let bytes = plaintext.iter().zip(stream).map(|(a, b)| a ^ b).collect();
        Ok(Ciphertext {
            bytes,
            scheme: "in-memory-xor".into(),
        })
    }

    fn share_decrypt(&self, member: u32, _ct: &Ciphertext) -> Result<DecryptionShare, CryptoError> {
        if member >= self.n {
            return Err(CryptoError::Threshold(format!(
                "member index {member} >= n={}",
                self.n
            )));
        }
        // Share is just a tagged acknowledgement in this stub.
        Ok(DecryptionShare {
            index: member,
            bytes: vec![0xA5; 1],
        })
    }

    fn combine(&self, ct: &Ciphertext, shares: &[DecryptionShare]) -> Result<Vec<u8>, CryptoError> {
        if ct.scheme != "in-memory-xor" {
            return Err(CryptoError::Threshold(format!(
                "unknown scheme {}",
                ct.scheme
            )));
        }
        let unique: std::collections::BTreeSet<u32> = shares.iter().map(|s| s.index).collect();
        if (unique.len() as u32) < self.t {
            return Err(CryptoError::Threshold(format!(
                "insufficient shares: have {}, need t={}",
                unique.len(),
                self.t
            )));
        }
        let stream = self.stream(ct.bytes.len());
        let plaintext = ct.bytes.iter().zip(stream).map(|(a, b)| a ^ b).collect();
        Ok(plaintext)
    }

    fn n(&self) -> u32 {
        self.n
    }

    fn t(&self) -> u32 {
        self.t
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypt_then_threshold_decrypt_roundtrips() {
        let committee = InMemoryCommittee::deterministic(5, 3, [11u8; 32]).unwrap();
        let plaintext = b"sell 42 ZKO at market";

        let ct = committee.encrypt(plaintext).unwrap();
        assert_ne!(&ct.bytes[..], &plaintext[..]);

        let shares: Vec<_> = (0..3)
            .map(|i| committee.share_decrypt(i, &ct).unwrap())
            .collect();
        let recovered = committee.combine(&ct, &shares).unwrap();
        assert_eq!(recovered, plaintext);
    }

    #[test]
    fn below_threshold_shares_do_not_decrypt() {
        let committee = InMemoryCommittee::deterministic(5, 3, [22u8; 32]).unwrap();
        let ct = committee.encrypt(b"front-runnable").unwrap();

        let shares: Vec<_> = (0..2)
            .map(|i| committee.share_decrypt(i, &ct).unwrap())
            .collect();
        assert!(committee.combine(&ct, &shares).is_err());
    }

    #[test]
    fn duplicate_shares_do_not_count() {
        let committee = InMemoryCommittee::deterministic(5, 3, [33u8; 32]).unwrap();
        let ct = committee.encrypt(b"x").unwrap();
        let dup = committee.share_decrypt(0, &ct).unwrap();
        let shares = vec![dup.clone(), dup.clone(), dup];
        assert!(committee.combine(&ct, &shares).is_err());
    }

    #[test]
    fn threshold_validation_rejects_zero_or_oversized() {
        assert!(InMemoryCommittee::new(5, 0).is_err());
        assert!(InMemoryCommittee::new(5, 6).is_err());
        assert!(InMemoryCommittee::new(5, 3).is_ok());
    }
}
