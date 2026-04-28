//! `redb`-backed persistent ledger (feature-gated behind `persistent`).
//!
//! Stores the live UTXO set and chain head in a single `redb` database file.
//! The `Ledger` trait surface is identical to [`InMemoryLedger`](crate::InMemoryLedger),
//! enabling drop-in replacement for devnet → production transitions.

use crate::{BlockDelta, Head, Ledger, LedgerError, UtxoEntry};
use parking_lot::RwLock;
use redb::{Database, ReadableTable, ReadableTableMetadata, TableDefinition};
use std::collections::HashSet;
use std::path::Path;
use std::sync::Arc;
use tracing::{debug, info};
use zekko_types::{Address, Block, Hash, Utxo};

// Table definitions ---------------------------------------------------------

/// Key = hex-encoded Utxo (`"txid:idx"` as utf-8 bytes).
/// Value = bincode-serialized [`UtxoEntry`].
const UTXO_TABLE: TableDefinition<'static, &[u8], &[u8]> = TableDefinition::new("utxos");

/// Singleton head record: key is always `b"head"`.
/// Value = bincode-serialized [`Head`].
const HEAD_TABLE: TableDefinition<'static, &[u8], &[u8]> = TableDefinition::new("head");

// Explorer index tables -----------------------------------------------------

/// Key = 8-byte little-endian block height.
/// Value = bincode-serialized [`Block`].
const BLOCKS_TABLE: TableDefinition<'static, &[u8], &[u8]> = TableDefinition::new("blocks");

/// Key = 32-byte block hash.
/// Value = 8-byte little-endian height.
const BLOCK_HASH_TABLE: TableDefinition<'static, &[u8], &[u8]> =
    TableDefinition::new("block_hashes");

/// Key = 32-byte txid.
/// Value = bincode-serialized `(height: u64, tx_index: usize)`.
const TX_INDEX_TABLE: TableDefinition<'static, &[u8], &[u8]> = TableDefinition::new("tx_index");

/// Key = 20-byte address.
/// Value = bincode-serialized `Vec<(height: u64, tx_index: usize)>`.
const ADDR_TX_TABLE: TableDefinition<'static, &[u8], &[u8]> = TableDefinition::new("addr_txs");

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
            let _ = tx.open_table(BLOCKS_TABLE);
            let _ = tx.open_table(BLOCK_HASH_TABLE);
            let _ = tx.open_table(TX_INDEX_TABLE);
            let _ = tx.open_table(ADDR_TX_TABLE);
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
        post_head.tip_hash = block.hash();
        let root = post_head.state_root;

        // ---- Explorer indexes (read consumed owners before write tx) ----
        let mut consumed_owners = std::collections::HashMap::<Utxo, UtxoEntry>::new();
        for u in &consumed {
            if let Some(entry) = self.read_utxo(u) {
                consumed_owners.insert(*u, entry);
            }
        }
        let height = block.header.height;
        let height_key = height.to_le_bytes();
        let block_bytes = bincode::serialize(block)
            .map_err(|e| LedgerError::Internal(format!("serialize block: {e}")))?;
        let hash_key = block.hash().0;

        // Apply mutations + indexes inside a single write transaction.
        let db = self.db.read();
        let tx = db
            .begin_write()
            .map_err(|e| LedgerError::Internal(format!("redb write tx: {e}")))?;
        {
            // -- UTXO mutations --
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

            // -- Head --
            let head_bytes = bincode::serialize(&post_head)
                .map_err(|e| LedgerError::Internal(format!("serialize head: {e}")))?;
            let mut head_table = tx
                .open_table(HEAD_TABLE)
                .map_err(|e| LedgerError::Internal(format!("redb open head: {e}")))?;
            head_table
                .insert(Self::HEAD_KEY, head_bytes.as_slice())
                .map_err(|e| LedgerError::Internal(format!("redb insert head: {e}")))?;

            // -- Block indexes --
            let mut blocks_table = tx
                .open_table(BLOCKS_TABLE)
                .map_err(|e| LedgerError::Internal(format!("redb open blocks: {e}")))?;
            blocks_table
                .insert(height_key.as_slice(), block_bytes.as_slice())
                .map_err(|e| LedgerError::Internal(format!("redb insert block: {e}")))?;

            let mut block_hash_table = tx
                .open_table(BLOCK_HASH_TABLE)
                .map_err(|e| LedgerError::Internal(format!("redb open block_hashes: {e}")))?;
            block_hash_table
                .insert(hash_key.as_slice(), height_key.as_slice())
                .map_err(|e| LedgerError::Internal(format!("redb insert block_hash: {e}")))?;

            // -- Tx + address indexes --
            let mut tx_index_table = tx
                .open_table(TX_INDEX_TABLE)
                .map_err(|e| LedgerError::Internal(format!("redb open tx_index: {e}")))?;
            let mut addr_tx_table = tx
                .open_table(ADDR_TX_TABLE)
                .map_err(|e| LedgerError::Internal(format!("redb open addr_txs: {e}")))?;

            for (tx_idx, tx) in block.txs.iter().enumerate() {
                let txid = tx.id();
                let tx_idx_val = bincode::serialize(&(height, tx_idx))
                    .map_err(|e| LedgerError::Internal(format!("serialize tx_index: {e}")))?;
                tx_index_table
                    .insert(txid.0.as_slice(), tx_idx_val.as_slice())
                    .map_err(|e| LedgerError::Internal(format!("redb insert tx_index: {e}")))?;

                let mut addrs = HashSet::new();
                for input in &tx.inputs {
                    let u = Utxo {
                        tx: input.prev_tx,
                        idx: input.prev_idx,
                    };
                    if let Some(entry) = consumed_owners.get(&u) {
                        addrs.insert(entry.owner);
                    }
                }
                for out in &tx.outputs {
                    addrs.insert(out.owner);
                }
                for addr in addrs {
                    let key = addr.0.as_slice();
                    let mut vec: Vec<(u64, usize)> = {
                        let existing = addr_tx_table.get(key).ok().flatten();
                        if let Some(bytes) = existing {
                            bincode::deserialize(bytes.value()).map_err(|e| {
                                LedgerError::Internal(format!("deserialize addr_tx: {e}"))
                            })?
                        } else {
                            Vec::new()
                        }
                    };
                    vec.push((height, tx_idx));
                    let bytes = bincode::serialize(&vec)
                        .map_err(|e| LedgerError::Internal(format!("serialize addr_tx: {e}")))?;
                    addr_tx_table
                        .insert(key, bytes.as_slice())
                        .map_err(|e| LedgerError::Internal(format!("redb insert addr_tx: {e}")))?;
                }
            }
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

    fn tip_hash(&self) -> Hash {
        self.read_head().map(|h| h.tip_hash).unwrap_or_default()
    }

    fn get_utxo(&self, utxo: &Utxo) -> Option<UtxoEntry> {
        self.read_utxo(utxo)
    }

    fn live_utxos(&self) -> Result<Vec<(Utxo, UtxoEntry)>, LedgerError> {
        self.all_utxos()
    }

    // -- Explorer indexes (PersistentLedger) --------------------------------

    fn index_block(&self, _block: &Block) -> Result<(), LedgerError> {
        // apply_block already indexes; no-op.
        Ok(())
    }

    fn block_by_height(&self, height: u64) -> Option<Arc<Block>> {
        let db = self.db.read();
        let tx = db.begin_read().ok()?;
        let table = tx.open_table(BLOCKS_TABLE).ok()?;
        let key = height.to_le_bytes();
        let bytes = table.get(key.as_slice()).ok()??;
        bincode::deserialize(bytes.value()).ok().map(Arc::new)
    }

    fn block_by_hash(&self, hash: &Hash) -> Option<Arc<Block>> {
        let db = self.db.read();
        let tx = db.begin_read().ok()?;
        let hash_table = tx.open_table(BLOCK_HASH_TABLE).ok()?;
        let height_bytes = hash_table.get(hash.0.as_slice()).ok()??;
        let height = u64::from_le_bytes(height_bytes.value().try_into().ok()?);
        drop(hash_table);
        drop(tx);
        self.block_by_height(height)
    }

    fn recent_blocks(&self, n: usize) -> Vec<Arc<Block>> {
        let height = self.height();
        let mut out = Vec::with_capacity(n);
        for h in (0..=height).rev().take(n) {
            if let Some(b) = self.block_by_height(h) {
                out.push(b);
            }
        }
        out
    }

    fn tx_by_id(&self, txid: &Hash) -> Option<(Arc<Block>, usize)> {
        let db = self.db.read();
        let tx = db.begin_read().ok()?;
        let table = tx.open_table(TX_INDEX_TABLE).ok()?;
        let bytes = table.get(txid.0.as_slice()).ok()??;
        let (height, tx_idx): (u64, usize) = bincode::deserialize(bytes.value()).ok()?;
        drop(table);
        drop(tx);
        self.block_by_height(height).map(|b| (b, tx_idx))
    }

    fn address_txs(
        &self,
        address: &Address,
        limit: usize,
        offset: usize,
    ) -> Vec<(Arc<Block>, usize)> {
        let db = self.db.read();
        let tx = match db.begin_read() {
            Ok(t) => t,
            Err(_) => return Vec::new(),
        };
        let table = match tx.open_table(ADDR_TX_TABLE) {
            Ok(t) => t,
            Err(_) => return Vec::new(),
        };
        let bytes = match table.get(address.0.as_slice()) {
            Ok(Some(v)) => v,
            _ => return Vec::new(),
        };
        let vec: Vec<(u64, usize)> = match bincode::deserialize(bytes.value()) {
            Ok(v) => v,
            Err(_) => return Vec::new(),
        };
        vec.into_iter()
            .rev()
            .skip(offset)
            .take(limit)
            .filter_map(|(h, i)| self.block_by_height(h).map(|b| (b, i)))
            .collect()
    }

    fn address_tx_count(&self, address: &Address) -> usize {
        let db = self.db.read();
        let tx = match db.begin_read() {
            Ok(t) => t,
            Err(_) => return 0,
        };
        let table = match tx.open_table(ADDR_TX_TABLE) {
            Ok(t) => t,
            Err(_) => return 0,
        };
        match table.get(address.0.as_slice()) {
            Ok(Some(v)) => {
                let vec: Vec<(u64, usize)> = bincode::deserialize(v.value()).unwrap_or_default();
                vec.len()
            }
            _ => 0,
        }
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use zekko_types::{Address, Amount, BlockHeader, Tx, TxKind, TxOut};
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

        let beneficiary = Address([42u8; 32]);
        let block = dummy_block(
            0,
            vec![coinbase_tx(0, beneficiary, crate::GENESIS_REWARD_ZEK)],
        );
        let root = ledger.apply_block(&block).unwrap();
        assert_ne!(root, Hash::ZERO);
        assert_eq!(ledger.height(), 0);
        assert_eq!(ledger.total_issued(), crate::GENESIS_REWARD_ZEK);
        assert_eq!(ledger.tip_hash(), block.hash());

        // Drop the ledger to release the file lock before reopening.
        drop(ledger);

        // Re-open and verify persistence.
        let reopened = PersistentLedger::open(&path).unwrap();
        assert_eq!(reopened.height(), 0);
        assert_eq!(reopened.total_issued(), crate::GENESIS_REWARD_ZEK);
        assert_eq!(reopened.tip_hash(), block.hash());
    }

    #[test]
    fn preview_matches_apply_root() {
        let (ledger, _path) = temp_db();
        let beneficiary = Address([42u8; 32]);
        let block = dummy_block(
            0,
            vec![coinbase_tx(0, beneficiary, crate::GENESIS_REWARD_ZEK)],
        );
        let preview = ledger.preview_block(&block).unwrap();
        let applied = ledger.apply_block(&block).unwrap();
        assert_eq!(preview, applied, "preview root must match applied root");
    }
}
