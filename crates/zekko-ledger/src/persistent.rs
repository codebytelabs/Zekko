// SPDX-License-Identifier: MIT OR Apache-2.0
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
use zekko_types::{Address, Amount, Block, Hash, Utxo};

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

/// Singleton SMT record: key is always `b"smt"`.
/// Value = bincode-serialized `Vec<u8>` representing the SMT leaves.
const SMT_TABLE: TableDefinition<'static, &[u8], &[u8]> = TableDefinition::new("smt");

/// Singleton validator-registry record: key is always `b"validators"`.
/// Value = bincode-serialized `ValidatorRegistry`.
const VALIDATOR_TABLE: TableDefinition<'static, &[u8], &[u8]> = TableDefinition::new("validators");

/// Singleton unbonding-queue record: key is always `b"unbonding"`.
/// Value = bincode-serialized `Vec<UnbondingEntry>`.
const UNBONDING_TABLE: TableDefinition<'static, &[u8], &[u8]> = TableDefinition::new("unbonding");

/// Spent nullifiers table: key is 32-byte nullifier, value is boolean flag.
const NULLIFIER_TABLE: TableDefinition<'static, &[u8], bool> = TableDefinition::new("nullifiers");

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
            let _ = tx.open_table(SMT_TABLE);
            let _ = tx.open_table(VALIDATOR_TABLE);
            let _ = tx.open_table(UNBONDING_TABLE);
            let _ = tx.open_table(NULLIFIER_TABLE);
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

    fn read_head_with_db(db: &Database) -> Option<Head> {
        let tx = db.begin_read().ok()?;
        let table = tx.open_table(HEAD_TABLE).ok()?;
        let guard = table.get(&b"head"[..]).ok()??;
        let value = guard.value();
        bincode::deserialize(value).ok()
    }

    fn read_head(&self) -> Option<Head> {
        let db = self.db.read();
        Self::read_head_with_db(&db)
    }

    fn write_head(&self, head: &Head) -> Result<(), LedgerError> {
        let db = self.db.write();
        let tx = db
            .begin_write()
            .map_err(|e| LedgerError::Internal(format!("redb write tx: {e}")))?;
        {
            let mut table = tx
                .open_table(HEAD_TABLE)
                .map_err(|e| LedgerError::Internal(format!("open head table: {e}")))?;
            let bytes = bincode::serialize(head)
                .map_err(|e| LedgerError::Internal(format!("serialize head: {e}")))?;
            table
                .insert(&b"head"[..], bytes.as_slice())
                .map_err(|e| LedgerError::Internal(format!("insert head: {e}")))?;
        }
        tx.commit()
            .map_err(|e| LedgerError::Internal(format!("commit head: {e}")))
    }

    fn read_smt_with_db(db: &Database) -> crate::smt::SparseMerkleTree {
        if let Ok(tx) = db.begin_read() {
            if let Ok(table) = tx.open_table(SMT_TABLE) {
                if let Some(guard) = table.get(&b"smt"[..]).ok().flatten() {
                    if let Ok(leaves) = bincode::deserialize::<Vec<(Hash, Hash)>>(guard.value()) {
                        let mut smt = crate::smt::SparseMerkleTree::new();
                        for (key, value) in leaves {
                            smt.leaves.insert(key, value);
                        }
                        return smt;
                    }
                }
            }
        }
        crate::smt::SparseMerkleTree::new()
    }

    fn read_smt(&self) -> crate::smt::SparseMerkleTree {
        let db = self.db.read();
        Self::read_smt_with_db(&db)
    }

    #[allow(dead_code)]
    fn write_smt(&self, smt: &crate::smt::SparseMerkleTree) -> Result<(), LedgerError> {
        let db = self.db.write();
        let tx = db
            .begin_write()
            .map_err(|e| LedgerError::Internal(format!("redb write tx: {e}")))?;
        {
            let mut table = tx
                .open_table(SMT_TABLE)
                .map_err(|e| LedgerError::Internal(format!("open smt table: {e}")))?;
            let leaves: Vec<(Hash, Hash)> = smt.leaves.iter().map(|(k, v)| (*k, *v)).collect();
            let bytes = bincode::serialize(&leaves)
                .map_err(|e| LedgerError::Internal(format!("serialize smt: {e}")))?;
            table
                .insert(&b"smt"[..], bytes.as_slice())
                .map_err(|e| LedgerError::Internal(format!("insert smt: {e}")))?;
        }
        tx.commit()
            .map_err(|e| LedgerError::Internal(format!("commit smt: {e}")))
    }

    fn read_validator_registry_with_db(db: &Database) -> crate::ValidatorRegistry {
        if let Ok(tx) = db.begin_read() {
            if let Ok(table) = tx.open_table(VALIDATOR_TABLE) {
                if let Some(guard) = table.get(&b"validators"[..]).ok().flatten() {
                    if let Ok(reg) = bincode::deserialize::<crate::ValidatorRegistry>(guard.value())
                    {
                        return reg;
                    }
                }
            }
        }
        crate::ValidatorRegistry::default()
    }

    fn read_validator_registry(&self) -> crate::ValidatorRegistry {
        let db = self.db.read();
        Self::read_validator_registry_with_db(&db)
    }

    fn write_validator_registry_in_tx(
        tx: &redb::WriteTransaction,
        reg: &crate::ValidatorRegistry,
    ) -> Result<(), LedgerError> {
        let mut table = tx
            .open_table(VALIDATOR_TABLE)
            .map_err(|e| LedgerError::Internal(format!("open validators table: {e}")))?;
        let bytes = bincode::serialize(reg)
            .map_err(|e| LedgerError::Internal(format!("serialize validators: {e}")))?;
        table
            .insert(&b"validators"[..], bytes.as_slice())
            .map_err(|e| LedgerError::Internal(format!("insert validators: {e}")))?;
        Ok(())
    }

    fn read_unbonding_queue_with_db(db: &Database) -> Vec<crate::UnbondingEntry> {
        if let Ok(tx) = db.begin_read() {
            if let Ok(table) = tx.open_table(UNBONDING_TABLE) {
                if let Some(guard) = table.get(&b"unbonding"[..]).ok().flatten() {
                    if let Ok(queue) =
                        bincode::deserialize::<Vec<crate::UnbondingEntry>>(guard.value())
                    {
                        return queue;
                    }
                }
            }
        }
        Vec::new()
    }

    #[cfg(test)]
    fn read_unbonding_queue(&self) -> Vec<crate::UnbondingEntry> {
        let db = self.db.read();
        Self::read_unbonding_queue_with_db(&db)
    }

    fn write_unbonding_queue_in_tx(
        tx: &redb::WriteTransaction,
        queue: &[crate::UnbondingEntry],
    ) -> Result<(), LedgerError> {
        let mut table = tx
            .open_table(UNBONDING_TABLE)
            .map_err(|e| LedgerError::Internal(format!("open unbonding table: {e}")))?;
        let bytes = bincode::serialize(queue)
            .map_err(|e| LedgerError::Internal(format!("serialize unbonding queue: {e}")))?;
        table
            .insert(&b"unbonding"[..], bytes.as_slice())
            .map_err(|e| LedgerError::Internal(format!("insert unbonding queue: {e}")))?;
        Ok(())
    }

    fn utxo_key(u: &Utxo) -> Vec<u8> {
        format!("{}:{:08x}", u.tx.to_hex(), u.idx).into_bytes()
    }

    const HEAD_KEY: &[u8] = b"head";

    fn read_utxo_with_db(db: &Database, utxo: &Utxo) -> Option<UtxoEntry> {
        let tx = db.begin_read().ok()?;
        let table = tx.open_table(UTXO_TABLE).ok()?;
        let key = Self::utxo_key(utxo);
        let bytes = table.get(key.as_slice()).ok()??;
        bincode::deserialize(bytes.value()).ok()
    }

    fn read_utxo(&self, utxo: &Utxo) -> Option<UtxoEntry> {
        let db = self.db.read();
        Self::read_utxo_with_db(&db, utxo)
    }

    fn is_nullifier_spent_with_db(db: &Database, nullifier: &[u8; 32]) -> bool {
        if let Ok(tx) = db.begin_read() {
            if let Ok(table) = tx.open_table(NULLIFIER_TABLE) {
                if let Some(guard) = table.get(nullifier.as_slice()).ok().flatten() {
                    return guard.value();
                }
            }
        }
        false
    }

    fn read_block_by_height_with_db(db: &Database, height: u64) -> Option<Arc<Block>> {
        let tx = db.begin_read().ok()?;
        let table = tx.open_table(BLOCKS_TABLE).ok()?;
        let key = height.to_le_bytes();
        let bytes = table.get(key.as_slice()).ok()??;
        bincode::deserialize(bytes.value()).ok().map(Arc::new)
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

    #[allow(dead_code)]
    fn validate_and_delta(&self, block: &Block, head: &Head) -> Result<BlockDelta, LedgerError> {
        crate::validate_and_delta(
            block,
            head,
            |u| self.read_utxo(u),
            |pk| self.get_stake(pk),
            |nf| self.is_nullifier_spent(nf),
        )
    }

    fn validate_and_delta_parallel_with_db(
        db: &Database,
        block: &Block,
        head: &Head,
        reg: &crate::ValidatorRegistry,
    ) -> Result<BlockDelta, LedgerError> {
        crate::parallel::validate_and_delta_parallel(
            block,
            head,
            |u| Self::read_utxo_with_db(db, u),
            |pk| reg.get_stake(pk),
            |nf| Self::is_nullifier_spent_with_db(db, nf),
        )
    }

    /// Helper method to get stake for a validator pubkey (not part of Ledger trait)
    #[allow(dead_code)]
    fn get_stake(&self, pubkey: &[u8]) -> Amount {
        self.read_validator_registry().get_stake(pubkey)
    }
}

impl Ledger for PersistentLedger {
    fn apply_block(&self, block: &Block) -> Result<Hash, LedgerError> {
        // Acquire a single write lock for the entire read-validate-mutate-commit
        // cycle so concurrent `slash_unbonding` or `apply_block` calls cannot
        // race between state reads and the redb commit (prevents TOCTOU
        // resurrection of slashed unbonding entries).
        let db = self.db.write();

        let head = Self::read_head_with_db(&db).unwrap_or_default();
        let reg = Self::read_validator_registry_with_db(&db);
        let BlockDelta {
            mut post_head,
            consumed,
            created,
            stake_updates,
            unbonding_additions,
            stake_decrements,
            spent_nullifiers,
        } = Self::validate_and_delta_parallel_with_db(&db, block, &head, &reg)?;

        let height = block.header.height;
        let next_reg = crate::in_memory::compute_next_registry(
            &reg,
            &stake_updates,
            &stake_decrements,
            height,
        )?;

        // ---- Process matured unbondings ----
        let mut unbonding_queue = Self::read_unbonding_queue_with_db(&db);
        let mut matured = Vec::new();
        unbonding_queue.retain(|entry| {
            if entry.mature_at_height <= height {
                matured.push(entry.clone());
                false
            } else {
                true
            }
        });

        // Credit matured unbondings as fresh UTXOs.
        let mut extra_utxos = Vec::new();
        for (entry_index, entry) in matured.into_iter().enumerate() {
            let utxo = crate::in_memory::matured_unbonding_utxo(
                height,
                &entry.validator_pubkey,
                entry_index,
            );
            let utxo_entry = UtxoEntry {
                owner: entry.destination,
                value: entry.amount,
                height,
            };
            extra_utxos.push((utxo, utxo_entry));
        }

        // Load SMT and apply mutations to compute new root
        let mut smt = Self::read_smt_with_db(&db);
        for u in &consumed {
            smt.remove(u);
        }
        for (u, entry) in &created {
            smt.insert(u, entry);
        }
        for (u, entry) in &extra_utxos {
            smt.insert(u, entry);
        }
        post_head.state_root = smt.root();
        post_head.tip_hash = block.hash();
        let root = post_head.state_root;

        // ---- Explorer indexes (read consumed owners before write tx) ----
        let mut consumed_owners = std::collections::HashMap::<Utxo, UtxoEntry>::new();
        for u in &consumed {
            if let Some(entry) = Self::read_utxo_with_db(&db, u) {
                consumed_owners.insert(*u, entry);
            }
        }
        let height_key = height.to_le_bytes();
        let block_bytes = bincode::serialize(block)
            .map_err(|e| LedgerError::Internal(format!("serialize block: {e}")))?;
        let hash_key = block.hash().0;

        // Apply mutations + indexes inside a single write transaction under the same write lock.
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
            for (u, entry) in &extra_utxos {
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

            // -- SMT --
            let leaves: Vec<(Hash, Hash)> = smt.leaves.iter().map(|(k, v)| (*k, *v)).collect();
            let smt_bytes = bincode::serialize(&leaves)
                .map_err(|e| LedgerError::Internal(format!("serialize smt: {e}")))?;
            let mut smt_table = tx
                .open_table(SMT_TABLE)
                .map_err(|e| LedgerError::Internal(format!("redb open smt: {e}")))?;
            smt_table
                .insert(&b"smt"[..], smt_bytes.as_slice())
                .map_err(|e| LedgerError::Internal(format!("redb insert smt: {e}")))?;

            // -- Validator registry --
            Self::write_validator_registry_in_tx(&tx, &next_reg)?;

            // -- Unbonding queue --
            unbonding_queue.extend(unbonding_additions);
            Self::write_unbonding_queue_in_tx(&tx, &unbonding_queue)?;

            // -- Nullifiers --
            let mut nullifier_table = tx
                .open_table(NULLIFIER_TABLE)
                .map_err(|e| LedgerError::Internal(format!("redb open nullifiers: {e}")))?;
            for nf in &spent_nullifiers {
                nullifier_table
                    .insert(nf.as_slice(), true)
                    .map_err(|e| LedgerError::Internal(format!("redb insert nullifier: {e}")))?;
            }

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
        drop(db);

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
        let db = self.db.read();
        let head = Self::read_head_with_db(&db).unwrap_or_default();
        let reg = Self::read_validator_registry_with_db(&db);
        let BlockDelta {
            mut post_head,
            consumed,
            created,
            stake_updates: _,
            unbonding_additions: _,
            stake_decrements: _,
            spent_nullifiers: _,
        } = Self::validate_and_delta_parallel_with_db(&db, block, &head, &reg)?;

        // Preview does NOT mutate the UTXO set or indexes — it just returns
        // the would-be state root for the proposer to seal into the block.
        // We clone the current SMT and apply mutations to compute the new root.
        let mut smt = Self::read_smt_with_db(&db);
        let height = block.header.height;
        let unbonding_queue = Self::read_unbonding_queue_with_db(&db);
        drop(db);
        let mut entry_index = 0usize;
        for entry in unbonding_queue {
            if entry.mature_at_height <= height {
                let utxo = crate::in_memory::matured_unbonding_utxo(
                    height,
                    &entry.validator_pubkey,
                    entry_index,
                );
                let utxo_entry = UtxoEntry {
                    owner: entry.destination,
                    value: entry.amount,
                    height,
                };
                smt.insert(&utxo, &utxo_entry);
                entry_index += 1;
            }
        }
        for u in &consumed {
            smt.remove(u);
        }
        for (u, entry) in &created {
            smt.insert(u, entry);
        }
        post_head.state_root = smt.root();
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

    fn get_block(&self, height: u64) -> Option<Block> {
        self.block_by_height(height).map(|b| (*b).clone())
    }

    fn generate_witness(&self, block: &Block) -> Result<Vec<u8>, LedgerError> {
        // R1: Generate witness trace for STARK prover (same as InMemoryLedger)
        let head = self.read_head().unwrap_or_default();
        let prev_state_root = head.state_root;
        let height = block.header.height;
        let block_hash = block.hash();

        // Serialize transactions
        let tx_bytes: Vec<Vec<u8>> = block
            .txs
            .iter()
            .map(|tx| bincode::serialize(tx).map_err(|e| LedgerError::Internal(e.to_string())))
            .collect::<Result<Vec<_>, _>>()?;

        // Encode witness
        let mut buf = Vec::new();
        buf.extend_from_slice(&height.to_le_bytes());
        buf.extend_from_slice(&prev_state_root.0);
        buf.extend_from_slice(&head.state_root.0);
        buf.extend_from_slice(&block_hash.0);
        buf.extend_from_slice(&(tx_bytes.len() as u32).to_le_bytes());
        for tx in &tx_bytes {
            buf.extend_from_slice(&(tx.len() as u32).to_le_bytes());
            buf.extend_from_slice(tx);
        }

        Ok(buf)
    }

    fn get_utxo(&self, utxo: &Utxo) -> Option<UtxoEntry> {
        self.read_utxo(utxo)
    }

    fn live_utxos(&self) -> Result<Vec<(Utxo, UtxoEntry)>, LedgerError> {
        self.all_utxos()
    }

    fn inclusion_proof(&self, utxo: &Utxo) -> Option<crate::smt::InclusionProof> {
        let entry = self.read_utxo(utxo)?;
        let smt = self.read_smt();
        smt.inclusion_proof(utxo, &entry)
    }

    fn verify_inclusion_proof(&self, proof: &crate::smt::InclusionProof) -> bool {
        let root = self.state_root();
        proof.verify(&root)
    }

    // -- Explorer indexes (PersistentLedger) --------------------------------

    fn index_block(&self, _block: &Block) -> Result<(), LedgerError> {
        // apply_block already indexes; no-op.
        Ok(())
    }

    fn block_by_height(&self, height: u64) -> Option<Arc<Block>> {
        let db = self.db.read();
        Self::read_block_by_height_with_db(&db, height)
    }

    fn block_by_hash(&self, hash: &Hash) -> Option<Arc<Block>> {
        let db = self.db.read();
        let tx = db.begin_read().ok()?;
        let hash_table = tx.open_table(BLOCK_HASH_TABLE).ok()?;
        let height_bytes = hash_table.get(hash.0.as_slice()).ok()??;
        let height = u64::from_le_bytes(height_bytes.value().try_into().ok()?);
        drop(hash_table);
        drop(tx);
        Self::read_block_by_height_with_db(&db, height)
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
        Self::read_block_by_height_with_db(&db, height).map(|b| (b, tx_idx))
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
        drop(bytes);
        drop(table);
        drop(tx);
        vec.into_iter()
            .rev()
            .skip(offset)
            .take(limit)
            .filter_map(|(h, i)| Self::read_block_by_height_with_db(&db, h).map(|b| (b, i)))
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

    fn get_validators(&self) -> Vec<(Vec<u8>, Amount, u64)> {
        self.read_validator_registry().validators()
    }

    fn is_nullifier_spent(&self, nullifier: &[u8; 32]) -> bool {
        let db = self.db.read();
        Self::is_nullifier_spent_with_db(&db, nullifier)
    }

    fn mark_nullifiers_spent(&self, nullifiers: &[[u8; 32]]) -> Result<(), LedgerError> {
        let db = self.db.write();
        let tx = db
            .begin_write()
            .map_err(|e| LedgerError::Internal(format!("redb write tx: {e}")))?;
        {
            let mut table = tx
                .open_table(NULLIFIER_TABLE)
                .map_err(|e| LedgerError::Internal(format!("open nullifiers table: {e}")))?;
            for nf in nullifiers {
                table
                    .insert(nf.as_slice(), true)
                    .map_err(|e| LedgerError::Internal(format!("insert nullifier: {e}")))?;
            }
        }
        tx.commit()
            .map_err(|e| LedgerError::Internal(format!("commit nullifiers: {e}")))?;
        Ok(())
    }

    fn slash_unbonding(&self, validator_pubkey: &[u8]) -> Result<usize, LedgerError> {
        let db = self.db.write();
        let txn = db
            .begin_write()
            .map_err(|e| LedgerError::Internal(e.to_string()))?;
        let removed_count = {
            let mut table = txn
                .open_table(UNBONDING_TABLE)
                .map_err(|e| LedgerError::Internal(e.to_string()))?;
            let existing_bytes = table
                .get(&b"unbonding"[..])
                .map_err(|e| LedgerError::Internal(e.to_string()))?
                .map(|guard| guard.value().to_vec());
            if let Some(bytes) = existing_bytes {
                let mut queue: Vec<crate::UnbondingEntry> =
                    bincode::deserialize(&bytes).map_err(|e| {
                        LedgerError::Internal(format!("deserialize unbonding queue: {e}"))
                    })?;
                let initial_len = queue.len();
                queue.retain(|entry| entry.validator_pubkey != validator_pubkey);
                let removed = initial_len - queue.len();
                if removed > 0 {
                    let bytes = bincode::serialize(&queue).map_err(|e| {
                        LedgerError::Internal(format!("serialize unbonding queue: {e}"))
                    })?;
                    table
                        .insert(&b"unbonding"[..], bytes.as_slice())
                        .map_err(|e| LedgerError::Internal(e.to_string()))?;
                }
                removed
            } else {
                0
            }
        };
        txn.commit()
            .map_err(|e| LedgerError::Internal(e.to_string()))?;
        Ok(removed_count)
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use zekko_types::{Address, Amount, BlockHeader, Tx, TxKind, TxOut, GENESIS_REWARD_ZEK};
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
                bls_aggregate_sig: vec![0u8; 96],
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
        let block = dummy_block(0, vec![coinbase_tx(0, beneficiary, GENESIS_REWARD_ZEK)]);
        let root = ledger.apply_block(&block).unwrap();
        assert_ne!(root, Hash::ZERO);
        assert_eq!(ledger.height(), 0);
        assert_eq!(ledger.total_issued(), GENESIS_REWARD_ZEK);
        assert_eq!(ledger.tip_hash(), block.hash());

        // Drop the ledger to release the file lock before reopening.
        drop(ledger);

        // Re-open and verify persistence.
        let reopened = PersistentLedger::open(&path).unwrap();
        assert_eq!(reopened.height(), 0);
        assert_eq!(reopened.total_issued(), GENESIS_REWARD_ZEK);
        assert_eq!(reopened.tip_hash(), block.hash());
    }

    #[test]
    fn preview_matches_apply_root() {
        let (ledger, _path) = temp_db();
        let beneficiary = Address([42u8; 32]);
        let block = dummy_block(0, vec![coinbase_tx(0, beneficiary, GENESIS_REWARD_ZEK)]);
        let preview = ledger.preview_block(&block).unwrap();
        let applied = ledger.apply_block(&block).unwrap();
        assert_eq!(preview, applied, "preview root must match applied root");
    }

    #[test]
    fn persistent_get_validators_empty_at_genesis() {
        let (ledger, _path) = temp_db();
        let validators = ledger.get_validators();
        assert_eq!(validators, vec![], "fresh ledger should have no validators");
    }

    #[test]
    fn persistent_validator_registry_survives_restart() {
        let (ledger, path) = temp_db();

        // Manually write a validator registry to test persistence
        let validator_pubkey = vec![1u8; 48];
        let stake_amount = Amount::from_zek(1000);

        let db = ledger.db.write();
        let tx = db.begin_write().unwrap();
        {
            let mut reg = crate::ValidatorRegistry::default();
            reg.update_stake(validator_pubkey.clone(), stake_amount, 0);

            let mut table = tx.open_table(VALIDATOR_TABLE).unwrap();
            let bytes = bincode::serialize(&reg).unwrap();
            table.insert(&b"validators"[..], bytes.as_slice()).unwrap();
        }
        tx.commit().unwrap();
        drop(db);

        // Verify validator is present
        let validators = ledger.get_validators();
        assert_eq!(validators.len(), 1, "should have one validator");
        assert_eq!(
            validators[0].0, validator_pubkey,
            "validator pubkey should match"
        );
        assert_eq!(validators[0].1, stake_amount, "stake amount should match");

        // Drop and reopen the ledger
        drop(ledger);
        let reopened = PersistentLedger::open(&path).unwrap();

        // Verify validator still present after restart
        let validators = reopened.get_validators();
        assert_eq!(
            validators.len(),
            1,
            "should still have one validator after restart"
        );
        assert_eq!(
            validators[0].0, validator_pubkey,
            "validator pubkey should persist"
        );
        assert_eq!(validators[0].1, stake_amount, "stake amount should persist");
    }

    #[test]
    fn persistent_validator_registry_updates_persist() {
        let (ledger, _path) = temp_db();

        // Manually write initial validator registry
        let validator_pubkey = vec![1u8; 48];
        let stake_amount1 = Amount::from_zek(1000);

        let db = ledger.db.write();
        let tx = db.begin_write().unwrap();
        {
            let mut reg = crate::ValidatorRegistry::default();
            reg.update_stake(validator_pubkey.clone(), stake_amount1, 0);

            let mut table = tx.open_table(VALIDATOR_TABLE).unwrap();
            let bytes = bincode::serialize(&reg).unwrap();
            table.insert(&b"validators"[..], bytes.as_slice()).unwrap();
        }
        tx.commit().unwrap();
        drop(db);

        let validators = ledger.get_validators();
        assert_eq!(validators.len(), 1);
        assert_eq!(validators[0].1, stake_amount1);

        // Update the validator registry with new stake amount
        let stake_amount2 = Amount::from_zek(2000);
        let mut reg = ledger.read_validator_registry();
        reg.update_stake(validator_pubkey.clone(), stake_amount2, 1);

        let db = ledger.db.write();
        let tx = db.begin_write().unwrap();
        {
            let mut table = tx.open_table(VALIDATOR_TABLE).unwrap();
            let bytes = bincode::serialize(&reg).unwrap();
            table.insert(&b"validators"[..], bytes.as_slice()).unwrap();
        }
        tx.commit().unwrap();
        drop(db);

        // Verify validator is still present with updated stake
        let validators = ledger.get_validators();
        assert_eq!(validators.len(), 1, "should still have one validator");
        assert_eq!(
            validators[0].0, validator_pubkey,
            "validator pubkey should match"
        );
        assert_eq!(
            validators[0].1, stake_amount2,
            "stake amount should be updated"
        );
    }

    #[test]
    fn persistent_slash_unbonding_removes_matching_entries_and_persists() {
        let (ledger, path) = temp_db();
        let val1 = vec![0xAA; 32];
        let val2 = vec![0xBB; 32];
        let entries = vec![
            crate::UnbondingEntry {
                validator_pubkey: val1.clone(),
                amount: Amount::from_zek(100),
                mature_at_height: 2001,
                destination: Address([1u8; 32]),
            },
            crate::UnbondingEntry {
                validator_pubkey: val2.clone(),
                amount: Amount::from_zek(200),
                mature_at_height: 2002,
                destination: Address([2u8; 32]),
            },
            crate::UnbondingEntry {
                validator_pubkey: val1.clone(),
                amount: Amount::from_zek(300),
                mature_at_height: 2003,
                destination: Address([3u8; 32]),
            },
        ];

        {
            let db = ledger.db.write();
            let tx = db.begin_write().unwrap();
            PersistentLedger::write_unbonding_queue_in_tx(&tx, &entries).unwrap();
            tx.commit().unwrap();
        }

        let slashed = ledger.slash_unbonding(&val1).unwrap();
        assert_eq!(slashed, 2);

        let remaining = ledger.read_unbonding_queue();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].validator_pubkey, val2);
        assert_eq!(remaining[0].amount, Amount::from_zek(200));

        drop(ledger);
        let reopened = PersistentLedger::open(&path).unwrap();
        let persisted_remaining = reopened.read_unbonding_queue();
        assert_eq!(persisted_remaining.len(), 1);
        assert_eq!(persisted_remaining[0].validator_pubkey, val2);
    }

    #[test]
    fn persistent_slash_unbonding_followed_by_apply_block_never_resurrects() {
        let (ledger, _path) = temp_db();
        let beneficiary = Address([42u8; 32]);
        let val1 = vec![0xAA; 32];
        let val2 = vec![0xBB; 32];

        // Apply genesis block 0.
        let b0 = dummy_block(0, vec![coinbase_tx(0, beneficiary, GENESIS_REWARD_ZEK)]);
        ledger.apply_block(&b0).unwrap();

        // Seed two unbonding entries maturing at height 2.
        let entries = vec![
            crate::UnbondingEntry {
                validator_pubkey: val1.clone(),
                amount: Amount::from_zek(500),
                mature_at_height: 2,
                destination: Address([1u8; 32]),
            },
            crate::UnbondingEntry {
                validator_pubkey: val2.clone(),
                amount: Amount::from_zek(250),
                mature_at_height: 500,
                destination: Address([2u8; 32]),
            },
        ];
        {
            let db = ledger.db.write();
            let tx = db.begin_write().unwrap();
            PersistentLedger::write_unbonding_queue_in_tx(&tx, &entries).unwrap();
            tx.commit().unwrap();
        }

        // Slash val1, then apply block 1 and block 2 (the former maturity height).
        assert_eq!(ledger.slash_unbonding(&val1).unwrap(), 1);

        let b1 = dummy_block(1, vec![coinbase_tx(1, beneficiary, crate::block_reward(1))]);
        ledger.apply_block(&b1).unwrap();
        let b2 = dummy_block(2, vec![coinbase_tx(2, beneficiary, crate::block_reward(2))]);
        ledger.apply_block(&b2).unwrap();

        // val1 must never be resurrected or credited as a matured UTXO.
        let queue = ledger.read_unbonding_queue();
        assert_eq!(queue.len(), 1);
        assert_eq!(queue[0].validator_pubkey, val2);
        let would_be_utxo = crate::in_memory::matured_unbonding_utxo(2, &val1, 0);
        assert!(ledger.get_utxo(&would_be_utxo).is_none());

        // Concurrent race check: run apply_block and slash_unbonding concurrently
        // on val2 across threads; regardless of lock acquisition order, val2 must
        // NOT be present in the queue after both complete.
        let barrier = std::sync::Barrier::new(2);
        let b3 = dummy_block(3, vec![coinbase_tx(3, beneficiary, crate::block_reward(3))]);
        std::thread::scope(|s| {
            let l1 = Arc::clone(&ledger);
            let b_ref = &barrier;
            let val2_ref = &val2;
            let h1 = s.spawn(move || {
                b_ref.wait();
                l1.slash_unbonding(val2_ref)
            });
            let l2 = Arc::clone(&ledger);
            let h2 = s.spawn(move || {
                b_ref.wait();
                l2.apply_block(&b3)
            });
            assert_eq!(h1.join().unwrap().unwrap(), 1);
            assert!(h2.join().unwrap().is_ok());
        });

        assert!(
            ledger.read_unbonding_queue().is_empty(),
            "slashed unbonding entry must never be resurrected by concurrent apply_block"
        );
    }
}
