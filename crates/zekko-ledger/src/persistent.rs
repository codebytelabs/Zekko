//! `redb`-backed persistent ledger (feature-gated behind `persistent`).
//!
//! Stores the live UTXO set and chain head in a single `redb` database file.
//! The `Ledger` trait surface is identical to [`InMemoryLedger`](crate::InMemoryLedger),
//! enabling drop-in replacement for devnet → production transitions.

#![cfg(feature = "persistent")]

use crate::{
    block_coinbase_reward, block_reward, BlockDelta, Head, Ledger, LedgerError, UtxoEntry,
};
use parking_lot::RwLock;
use redb::{Database, ReadableTable, ReadableTableMetadata, TableDefinition};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Arc;
use tracing::{debug, info, warn};
use zekko_types::{Amount, Block, Hash, TxKind, Utxo};

// Table definitions ---------------------------------------------------------

/// Key = hex-encoded Utxo (`"txid:idx"` as utf-8 bytes).
/// Value = bincode-serialized [`UtxoEntry`].
const UTXO_TABLE: TableDefinition<&[u8], &[u8]> = TableDefinition::new("utxos");

/// Singleton head record: key is always `b"head"`.
/// Value = bincode-serialized [`Head`].
const HEAD_TABLE: TableDefinition<&[u8], &[u8]> = TableDefinition::new("head");

// ---------------------------------------------------------------------------
// PersistentLedger
// ---------------------------------------------------------------------------

/// A `redb`-backed ledger that satisfies the [`Ledger`] trait.
///
/// All mutation happens inside a single write transaction per block, so the
/// database is always consistent on crash.  Reads use independent read
/// transactions and are therefore safe concurrent with writes (writes block
/// each other via an internal mutex inside redb).
#[derive(Debug)]
pub struct PersistentLedger {
    db: RwLock<Database>,
}

impl PersistentLedger {
    /// Open or create a ledger at `path`.  If the file does not exist a fresh
    /// genesis ledger (height 0, empty UTXO set) is initialised.
    pub fn open(path: &Path) -> Result<Arc<Self>, crate::LedgerError> {
        let db = Database::create(path)
            .map_err(|e| LedgerError::Internal(format!("redb open failed: {e}")))?;

        // Ensure tables exist.
        {
            let tx = db
                .begin_write()
                .map_err(|e| LedgerError::Internal(format!("redb write tx: {e}")))?;
            let _ = tx.open_table(UTXO_TABLE);
            let _ = tx.open_table(HEAD_TABLE);
            tx.commit()
                .map_err(|e| LedgerError::Internal(format!("redb commit: {e}")))?;
        }

        let ledger = Arc::new(Self {
            db: RwLock::new(db),
        });

        // If head is absent, seed genesis state.
        if ledger.read_head().is_none() {
            ledger.write_head(&Head::default())?;
            info!(target = "zekko-ledger", path = %path.display(), "initialised genesis head");
        }

        Ok(ledger)
    }

    // -- redb helpers ------------------------------------------------------

    fn read_head(&self) -> Option<Head> {
        let db = self.db.read();
        let tx = db.begin_read().ok()?;
        let table = tx.open_table(HEAD_TABLE).ok()?;
        let bytes = table.get(Self::HEAD_KEY).ok()??;
        bincode::deserialize(bytes.value()).ok()
    }

    fn write_head(&self, head: &Head) -> Result<(), LedgerError> {
        let db = self.db.read();
        let tx = db
            .begin_write()
            .map_err(|e| LedgerError::Internal(format!("redb write tx: {e}")))?;
        {
            let mut table = tx
                .open_table(HEAD_TABLE)
                .map_err(|e| LedgerError::Internal(format!("redb open head: {e}")))?;
            let bytes = bincode::serialize(head)
                .map_err(|e| LedgerError::Internal(format!("serialize head: {e}")))?;
            table
                .insert(Self::HEAD_KEY, bytes.as_slice())
                .map_err(|e| LedgerError::Internal(format!("redb insert head: {e}")))?;
        }
        tx.commit()
            .map_err(|e| LedgerError::Internal(format!("redb commit: {e}")))?;
        Ok(())
    }

    fn utxo_key(u: &Utxo) -> Vec<u8> {
        format!("{}:{:08x}", u.tx.to_hex(), u.idx).into_bytes()
    }

    const HEAD_KEY: &[u8] = b"head";

    fn read_utxo(&self, utxo: &Utxo) -> Option<UtxoEntry> {
        let db = self.db.read();
        let tx = db.begin_read().ok()?;
        let table = tx.open_table(UTXO_TABLE).ok()?;
        let key = Self::utxo_key(utxo);
        let bytes = table.get(key.as_slice()).ok()??;
        bincode::deserialize(bytes.value()).ok()
    }

    fn all_utxos(&self) -> Result<Vec<(Utxo, UtxoEntry)>, LedgerError> {
        let db = self.db.read();
        let tx = db
            .begin_read()
            .map_err(|e| LedgerError::Internal(format!("redb read tx: {e}")))?;
        let table = tx
            .open_table(UTXO_TABLE)
            .map_err(|e| LedgerError::Internal(format!("redb open utxos: {e}")))?;
        let mut out = Vec::with_capacity(table.len().unwrap_or(0) as usize);
        for row in table
            .iter()
            .map_err(|e| LedgerError::Internal(format!("redb utxo iter: {e}")))?
        {
            let (k, v) = row.map_err(|e| LedgerError::Internal(format!("redb utxo row: {e}")))?;
            let key_bytes = k.value();
            let entry: UtxoEntry = bincode::deserialize(v.value())
                .map_err(|e| LedgerError::Internal(format!("deserialize utxo entry: {e}")))?;
            let utxo = Self::parse_utxo_key(key_bytes).ok_or_else(|| {
                let key_str = String::from_utf8_lossy(key_bytes);
                LedgerError::Internal(format!("bad utxo key: {key_str}"))
            })?;
            out.push((utxo, entry));
        }
        Ok(out)
    }

    fn parse_utxo_key(bytes: &[u8]) -> Option<Utxo> {
        let s = std::str::from_utf8(bytes).ok()?;
        let (tx_hex, idx_hex) = s.split_once(':')?;
        let tx_bytes = hex::decode(tx_hex).ok()?;
        let tx_arr: [u8; 32] = tx_bytes.try_into().ok()?;
        let idx = u32::from_str_radix(idx_hex, 16).ok()?;
        Some(Utxo {
            tx: Hash(tx_arr),
            idx,
        })
    }

    // -- validation (shared with InMemoryLedger via free function) --------

    fn validate_and_delta(&self, block: &Block, head: &Head) -> Result<BlockDelta, LedgerError> {
        crate::validate_and_delta(block, head, |u| self.read_utxo(u))
    }

    // -- root computation ---------------------------------------------------

    fn recompute_root(&self, head: &Head) -> Hash {
        let entries = self.all_utxos().unwrap_or_default();
        crate::recompute_root_from_entries(&entries, head)
    }
}

impl Ledger for PersistentLedger {
    fn apply_block(&self, block: &Block) -> Result<Hash, LedgerError> {
        let head = self.read_head().unwrap_or_default();
        let BlockDelta {
            mut post_head,
            consumed,
            created,
        } = self.validate_and_delta(block, &head)?;

        // Compute the state root from a temporary post-apply view *before*
        // opening the write transaction. We cannot use `self.recompute_root`
        // inside the write transaction because redb read transactions see the
        // last committed snapshot, not the uncommitted writes.
        let consumed_set: HashSet<Utxo> = consumed.iter().cloned().collect();
        let mut entries: Vec<_> = self
            .all_utxos()?
            .into_iter()
            .filter(|(u, _)| !consumed_set.contains(u))
            .collect();
        for (u, entry) in &created {
            entries.push((*u, entry.clone()));
        }
        post_head.state_root = crate::recompute_root_from_entries(&entries, &post_head);
        let root = post_head.state_root;

        // Apply mutations inside a single write transaction.
        let db = self.db.read();
        let tx = db
            .begin_write()
            .map_err(|e| LedgerError::Internal(format!("redb write tx: {e}")))?;
        {
            let mut utxo_table = tx
                .open_table(UTXO_TABLE)
                .map_err(|e| LedgerError::Internal(format!("redb open utxos: {e}")))?;
            for u in &consumed {
                utxo_table
                    .remove(Self::utxo_key(u).as_slice())
                    .map_err(|e| LedgerError::Internal(format!("redb remove utxo: {e}")))?;
            }
            for (u, entry) in &created {
                let bytes = bincode::serialize(entry)
                    .map_err(|e| LedgerError::Internal(format!("serialize utxo entry: {e}")))?;
                utxo_table
                    .insert(Self::utxo_key(u).as_slice(), bytes.as_slice())
                    .map_err(|e| LedgerError::Internal(format!("redb insert utxo: {e}")))?;
            }

            // Update head.
            let head_bytes = bincode::serialize(&post_head)
                .map_err(|e| LedgerError::Internal(format!("serialize head: {e}")))?;
            let mut head_table = tx
                .open_table(HEAD_TABLE)
                .map_err(|e| LedgerError::Internal(format!("redb open head: {e}")))?;
            head_table
                .insert(Self::HEAD_KEY, head_bytes.as_slice())
                .map_err(|e| LedgerError::Internal(format!("redb insert head: {e}")))?;
        }
        tx.commit()
            .map_err(|e| LedgerError::Internal(format!("redb commit: {e}")))?;

        debug!(
            target = "zekko-ledger",
            height = post_head.height,
            total_issued_zek = post_head.total_issued,
            root = %root,
            "applied block (persistent)"
        );
        Ok(root)
    }

    fn preview_block(&self, block: &Block) -> Result<Hash, LedgerError> {
        let head = self.read_head().unwrap_or_default();
        let BlockDelta {
            mut post_head,
            consumed,
            created,
        } = self.validate_and_delta(block, &head)?;

        // Build a temporary post-apply view of the UTXO set.
        let consumed_set: HashSet<Utxo> = consumed.into_iter().collect();
        let mut entries: Vec<_> = self
            .all_utxos()?
            .into_iter()
            .filter(|(u, _)| !consumed_set.contains(u))
            .collect();
        for (u, entry) in created {
            entries.push((u, entry));
        }

        post_head.state_root = crate::recompute_root_from_entries(&entries, &post_head);
        Ok(post_head.state_root)
    }

    fn state_root(&self) -> Hash {
        self.read_head().map(|h| h.state_root).unwrap_or_default()
    }

    fn total_issued(&self) -> u128 {
        self.read_head().map(|h| h.total_issued).unwrap_or(0)
    }

    fn height(&self) -> u64 {
        self.read_head().map(|h| h.height).unwrap_or(0)
    }

    fn get_utxo(&self, utxo: &Utxo) -> Option<UtxoEntry> {
        self.read_utxo(utxo)
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use zekko_types::{Address, BlockHeader, Tx, TxIn, TxOut};

    fn temp_db() -> (Arc<PersistentLedger>, std::path::PathBuf) {
        use std::sync::atomic::{AtomicU64, Ordering};
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir();
        let path = dir.join(format!(
            "zekko-test-{}-{}.redb",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        // Clean up any previous run.
        let _ = std::fs::remove_file(&path);
        (PersistentLedger::open(&path).unwrap(), path)
    }

    fn dummy_block(height: u64, txs: Vec<Tx>) -> Block {
        Block {
            header: BlockHeader {
                version: 1,
                height,
                timestamp: 0,
                parent: Hash::ZERO,
                state_root: Hash::ZERO,
                txs_root: Hash::ZERO,
                validators_root: Hash::ZERO,
                proof_hash: Hash::ZERO,
            },
            txs,
            proof: zekko_types::Proof::default(),
        }
    }

    fn coinbase_tx(_height: u64, to: Address, value_zek: u128) -> Tx {
        Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![],
            outputs: vec![TxOut {
                owner: to,
                value: Amount::from_zek(value_zek),
            }],
            fee: Amount::from_zek(0),
            valid_until: 1_000,
        }
    }

    #[test]
    fn persistent_genesis_applies_and_reads_back() {
        let (ledger, path) = temp_db();
        assert_eq!(ledger.height(), 0);
        assert_eq!(ledger.total_issued(), 0);
        assert_eq!(ledger.state_root(), Hash::ZERO);

        let beneficiary = Address([42u8; 20]);
        let block = dummy_block(
            0,
            vec![coinbase_tx(0, beneficiary, crate::GENESIS_REWARD_ZEK)],
        );
        let root = ledger.apply_block(&block).unwrap();
        assert_ne!(root, Hash::ZERO);
        assert_eq!(ledger.height(), 0);
        assert_eq!(ledger.total_issued(), crate::GENESIS_REWARD_ZEK);

        // Drop the ledger to release the file lock before reopening.
        drop(ledger);

        // Re-open and verify persistence.
        let reopened = PersistentLedger::open(&path).unwrap();
        assert_eq!(reopened.height(), 0);
        assert_eq!(reopened.total_issued(), crate::GENESIS_REWARD_ZEK);
    }

    #[test]
    fn preview_matches_apply_root() {
        let (ledger, _path) = temp_db();
        let beneficiary = Address([42u8; 20]);
        let block = dummy_block(
            0,
            vec![coinbase_tx(0, beneficiary, crate::GENESIS_REWARD_ZEK)],
        );
        let preview = ledger.preview_block(&block).unwrap();
        let applied = ledger.apply_block(&block).unwrap();
        assert_eq!(preview, applied, "preview root must match applied root");
    }
}
