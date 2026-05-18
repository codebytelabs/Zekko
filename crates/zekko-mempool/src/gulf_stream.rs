//! Gulf-Stream-style mempool: forward transactions to upcoming leaders.
//!
//! Solana's Gulf Stream pushes transactions directly to the validator that
//! will produce the next block, rather than gossiping to the entire network.
//! This reduces mempool duplication and propagation latency.

use dashmap::DashMap;
use parking_lot::RwLock;
use std::collections::VecDeque;
use std::sync::Arc;
use zekko_types::{Hash, Tx};

/// A leader-schedule entry: which validator is leader for which slot.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LeaderEntry {
    /// Slot / round number.
    pub slot: u64,
    /// Validator public key (or identifier).
    pub leader_pubkey: Vec<u8>,
}

/// Gulf Stream mempool that routes transactions to upcoming leaders.
#[derive(Debug)]
pub struct GulfStreamMempool {
    /// Pending transactions keyed by tx id.
    pending: DashMap<Hash, Tx>,
    /// Leader schedule: slot -> leader pubkey.
    schedule: RwLock<VecDeque<LeaderEntry>>,
    /// Current slot.
    current_slot: RwLock<u64>,
    /// Max transactions to forward per leader.
    max_forward: usize,
}

impl GulfStreamMempool {
    /// Create a new Gulf Stream mempool.
    pub fn new(max_forward: usize) -> Arc<Self> {
        Arc::new(Self {
            pending: DashMap::new(),
            schedule: RwLock::new(VecDeque::new()),
            current_slot: RwLock::new(0),
            max_forward,
        })
    }

    /// Submit a transaction to the mempool.
    pub fn submit(&self, tx: Tx) -> Hash {
        let id = tx.id();
        self.pending.insert(id, tx);
        id
    }

    /// Advance to the next slot and return the outgoing leader's tx batch.
    ///
    /// Transactions are assigned to the leader for the *current* slot;
    /// after this call, the slot increments and a new leader takes over.
    pub fn advance_slot(&self) -> Option<(u64, Vec<u8>, Vec<Tx>)> {
        let mut schedule = self.schedule.write();
        let entry = schedule.pop_front()?;

        let mut slot = self.current_slot.write();
        *slot = entry.slot;

        let txs = self.drain_for_leader(self.max_forward);
        Some((entry.slot, entry.leader_pubkey, txs))
    }

    /// Set the leader schedule (e.g., after a stake-weighted election).
    pub fn set_schedule(&self, entries: Vec<LeaderEntry>) {
        let mut schedule = self.schedule.write();
        *schedule = entries.into();
    }

    /// Peek at the next N leaders without modifying state.
    pub fn upcoming_leaders(&self, n: usize) -> Vec<LeaderEntry> {
        let schedule = self.schedule.read();
        schedule.iter().take(n).cloned().collect()
    }

    /// Current slot number.
    pub fn current_slot(&self) -> u64 {
        *self.current_slot.read()
    }

    /// Number of pending transactions.
    pub fn pending_count(&self) -> usize {
        self.pending.len()
    }

    /// Drain up to `max` pending transactions for the current leader.
    fn drain_for_leader(&self, max: usize) -> Vec<Tx> {
        let keys: Vec<_> = self.pending.iter().take(max).map(|e| *e.key()).collect();
        let mut out = Vec::with_capacity(keys.len());
        for key in keys {
            if let Some((_, tx)) = self.pending.remove(&key) {
                out.push(tx);
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use zekko_types::{Address, Amount, TxKind, TxOut};

    fn sample_tx(fee: u128) -> Tx {
        Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![],
            outputs: vec![TxOut {
                value: Amount::from_zek(10),
                owner: Address([1u8; 32]),
            }],
            fee: Amount::from_zek(fee),
            valid_until: 1000,
        }
    }

    #[test]
    fn submit_and_advance() {
        let mp = GulfStreamMempool::new(10);
        mp.set_schedule(vec![
            LeaderEntry { slot: 1, leader_pubkey: vec![1] },
            LeaderEntry { slot: 2, leader_pubkey: vec![2] },
        ]);

        let tx1 = sample_tx(1);
        let tx2 = sample_tx(2);
        mp.submit(tx1.clone());
        mp.submit(tx2.clone());
        assert_eq!(mp.pending_count(), 2);

        let (slot, leader, txs) = mp.advance_slot().unwrap();
        assert_eq!(slot, 1);
        assert_eq!(leader, vec![1]);
        assert_eq!(txs.len(), 2);
        assert_eq!(mp.pending_count(), 0);
    }

    #[test]
    fn respects_max_forward() {
        let mp = GulfStreamMempool::new(2);
        mp.set_schedule(vec![LeaderEntry { slot: 1, leader_pubkey: vec![1] }]);

        mp.submit(sample_tx(1));
        mp.submit(sample_tx(2));
        mp.submit(sample_tx(3));

        let (_, _, txs) = mp.advance_slot().unwrap();
        assert_eq!(txs.len(), 2);
        assert_eq!(mp.pending_count(), 1);
    }

    #[test]
    fn upcoming_leaders_preview() {
        let mp = GulfStreamMempool::new(10);
        mp.set_schedule(vec![
            LeaderEntry { slot: 1, leader_pubkey: vec![1] },
            LeaderEntry { slot: 2, leader_pubkey: vec![2] },
            LeaderEntry { slot: 3, leader_pubkey: vec![3] },
        ]);

        let upcoming = mp.upcoming_leaders(2);
        assert_eq!(upcoming.len(), 2);
        assert_eq!(upcoming[0].slot, 1);
        assert_eq!(upcoming[1].slot, 2);
    }

    #[test]
    fn advance_without_schedule_returns_none() {
        let mp = GulfStreamMempool::new(10);
        assert!(mp.advance_slot().is_none());
    }
}
