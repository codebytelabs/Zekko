//! Module M6 — Decentralized Prover Market.
//!
//! Decouples **proof generation** from **block validation**. Validators post
//! proving jobs with an escrowed fee; registered provers (with staked ZKO)
//! compete to submit correct proofs. The first valid proof wins the fee;
//! invalid proofs slash the submitter's stake.
//!
//! The implementation here is an in-memory, single-process reference — enough
//! to exercise the full job lifecycle in tests and integration scenarios. A
//! P2P-backed marketplace (bidding broadcast over libp2p, on-chain settlement)
//! lands in a later sprint; the [`Market`] trait is designed to be swappable.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use thiserror::Error;
use tracing::debug;
use zekko_stark::{MockProver, Statement, Verifier as _};
use zekko_types::Proof;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors raised by the prover market.
#[derive(Debug, Error)]
pub enum MarketError {
    /// Duplicate prover registration.
    #[error("prover already registered: {0}")]
    AlreadyRegistered(ProverId),

    /// Prover attempts an action without being registered.
    #[error("prover not registered: {0}")]
    NotRegistered(ProverId),

    /// Job id missing or closed.
    #[error("unknown job id: {0}")]
    UnknownJob(JobId),

    /// Proof submitted does not verify.
    #[error("proof rejected by verifier")]
    ProofRejected,

    /// Stake too low to perform the requested action (e.g. slashing).
    #[error("insufficient stake: have {have}, need {need}")]
    InsufficientStake {
        /// Current stake.
        have: u128,
        /// Required stake.
        need: u128,
    },
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/// Identifier for a registered prover. In production this would be a BLS pubkey;
/// here we use a human-friendly string for test readability.
pub type ProverId = String;

/// Monotonic identifier for proving jobs.
pub type JobId = u64;

/// A single proving job posted by a validator.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Job {
    /// Unique id.
    pub id: JobId,
    /// Public statement the prover must produce a proof for.
    pub statement: Statement,
    /// Fee in base units offered to the first valid prover.
    pub fee: u128,
}

/// Outcome of a proof submission.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Settlement {
    /// Winning prover.
    pub winner: ProverId,
    /// Job id that closed.
    pub job: JobId,
    /// Fee released.
    pub fee: u128,
    /// Accepted proof.
    pub proof: Proof,
}

// ---------------------------------------------------------------------------
// Trait
// ---------------------------------------------------------------------------

/// The canonical prover-market interface.
pub trait Market: Send + Sync {
    /// Register a prover by staking at least `stake` base units.
    fn register(&self, prover: ProverId, stake: u128) -> Result<(), MarketError>;

    /// Post a proving job. Returns the assigned job id.
    fn post_job(&self, statement: Statement, fee: u128) -> JobId;

    /// Submit a proof for a job. The first verifying proof wins.
    fn submit_proof(
        &self,
        job: JobId,
        prover: ProverId,
        proof: Proof,
    ) -> Result<Settlement, MarketError>;

    /// Slash a prover's stake (called by consensus on observed equivocation).
    fn slash(&self, prover: ProverId, amount: u128) -> Result<(), MarketError>;

    /// Current stake for a prover (0 if unregistered).
    fn stake_of(&self, prover: &ProverId) -> u128;

    /// Number of currently open jobs.
    fn open_jobs(&self) -> usize;
}

// ---------------------------------------------------------------------------
// In-memory implementation
// ---------------------------------------------------------------------------

/// Default single-process market implementation.
pub struct InMemoryMarket {
    /// Registered provers → stake in zek.
    stakes: RwLock<HashMap<ProverId, u128>>,
    /// Open jobs.
    jobs: RwLock<HashMap<JobId, Job>>,
    /// Monotonic job id counter.
    next_job: RwLock<JobId>,
}

impl std::fmt::Debug for InMemoryMarket {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("InMemoryMarket")
            .field("provers", &self.stakes.read().len())
            .field("open_jobs", &self.jobs.read().len())
            .finish()
    }
}

impl InMemoryMarket {
    /// Construct an empty market.
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            stakes: RwLock::new(HashMap::new()),
            jobs: RwLock::new(HashMap::new()),
            next_job: RwLock::new(1),
        })
    }
}

impl Market for InMemoryMarket {
    fn register(&self, prover: ProverId, stake: u128) -> Result<(), MarketError> {
        let mut s = self.stakes.write();
        if s.contains_key(&prover) {
            return Err(MarketError::AlreadyRegistered(prover));
        }
        s.insert(prover.clone(), stake);
        debug!(target = "zekko-prover-market", %prover, stake, "registered prover");
        Ok(())
    }

    fn post_job(&self, statement: Statement, fee: u128) -> JobId {
        let mut next = self.next_job.write();
        let id = *next;
        *next += 1;
        let job = Job { id, statement, fee };
        self.jobs.write().insert(id, job);
        debug!(target = "zekko-prover-market", job = id, fee, "posted job");
        id
    }

    fn submit_proof(
        &self,
        job: JobId,
        prover: ProverId,
        proof: Proof,
    ) -> Result<Settlement, MarketError> {
        if !self.stakes.read().contains_key(&prover) {
            return Err(MarketError::NotRegistered(prover));
        }

        let removed = self
            .jobs
            .write()
            .remove(&job)
            .ok_or(MarketError::UnknownJob(job))?;
        if MockProver.verify(&removed.statement, &proof).is_err() {
            // Re-insert the job so a different prover can try.
            self.jobs.write().insert(removed.id, removed);
            return Err(MarketError::ProofRejected);
        }

        debug!(target = "zekko-prover-market", job, %prover, "accepted proof");
        Ok(Settlement {
            winner: prover,
            job,
            fee: removed.fee,
            proof,
        })
    }

    fn slash(&self, prover: ProverId, amount: u128) -> Result<(), MarketError> {
        let mut s = self.stakes.write();
        let current = s.get(&prover).copied().unwrap_or(0);
        if current < amount {
            return Err(MarketError::InsufficientStake {
                have: current,
                need: amount,
            });
        }
        s.insert(prover.clone(), current - amount);
        debug!(target = "zekko-prover-market", %prover, amount, "slashed");
        Ok(())
    }

    fn stake_of(&self, prover: &ProverId) -> u128 {
        self.stakes.read().get(prover).copied().unwrap_or(0)
    }

    fn open_jobs(&self) -> usize {
        self.jobs.read().len()
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use zekko_stark::{Prover as _, Witness};

    fn stmt(tag: &str, bytes: &[u8]) -> Statement {
        Statement {
            kind: tag.into(),
            public_inputs: bytes.to_vec(),
        }
    }

    #[test]
    fn full_happy_path_lifecycle() {
        let m = InMemoryMarket::new();
        m.register("alice".into(), 1_000_000).unwrap();

        let s = stmt("block.v1", b"height=0");
        let jid = m.post_job(s.clone(), 100);
        assert_eq!(m.open_jobs(), 1);

        let p = MockProver.prove(&s, &Witness::default()).unwrap();
        let settlement = m.submit_proof(jid, "alice".into(), p).unwrap();
        assert_eq!(settlement.winner, "alice");
        assert_eq!(m.open_jobs(), 0);
    }

    #[test]
    fn bad_proof_does_not_close_job() {
        let m = InMemoryMarket::new();
        m.register("alice".into(), 1).unwrap();
        let jid = m.post_job(stmt("block.v1", b"x"), 10);

        let wrong = MockProver
            .prove(&stmt("block.v1", b"y"), &Witness::default())
            .unwrap();
        assert!(m.submit_proof(jid, "alice".into(), wrong).is_err());
        assert_eq!(m.open_jobs(), 1);
    }

    #[test]
    fn unregistered_prover_rejected() {
        let m = InMemoryMarket::new();
        let jid = m.post_job(stmt("s", b""), 1);
        let p = MockProver
            .prove(&stmt("s", b""), &Witness::default())
            .unwrap();
        assert!(matches!(
            m.submit_proof(jid, "bob".into(), p),
            Err(MarketError::NotRegistered(_))
        ));
    }

    #[test]
    fn slash_reduces_stake_and_rejects_overdraft() {
        let m = InMemoryMarket::new();
        m.register("carol".into(), 500).unwrap();
        m.slash("carol".into(), 200).unwrap();
        assert_eq!(m.stake_of(&"carol".into()), 300);
        assert!(m.slash("carol".into(), 10_000).is_err());
    }
}
