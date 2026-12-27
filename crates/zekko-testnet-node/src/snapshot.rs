// SPDX-License-Identifier: MIT OR Apache-2.0
//! Publishable JSONL chain snapshot export and fully verifying import.
//!
//! Snapshot format (UTF-8 newline-delimited JSON, `.jsonl`):
//! - Line 1: `{"type":"genesis","genesis":{...},"genesis_hash":"<hex>"}`
//! - Lines 2..N: `{"type":"block","block":{...BlockDetail...}}` in strictly ascending height order
//!   starting from height `0`.
//!
//! Import validates `genesis_hash`, verifies every block's sealer signature, `prev_hash`
//! linkage, every transaction's post-quantum [`HybridEnvelope`](zekko_types::HybridEnvelope),
//! full deterministic re-execution, resulting BLAKE3 state commitment, and block hash inside
//! a temporary `redb` database before atomically committing the database file into place.

use crate::genesis::GenesisConfig;
use crate::state::{BlockDetail, NodeError, NodeState};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{BufRead as _, BufReader, BufWriter, Write as _};
use std::path::Path;

/// Number of blocks exported per read batch.
const EXPORT_BATCH_SIZE: usize = 100;

/// Single JSONL record written to or read from a chain snapshot file.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type")]
enum SnapshotRecord {
    #[serde(rename = "genesis")]
    Genesis {
        genesis: GenesisConfig,
        genesis_hash: String,
    },
    #[serde(rename = "block")]
    Block { block: BlockDetail },
}

/// Summary returned by [`export_snapshot`] and [`import_snapshot`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnapshotSummary {
    /// Active chain identifier.
    pub chain_id: String,
    /// Canonical BLAKE3 hash of the genesis JSON.
    pub genesis_hash: String,
    /// Highest block height exported or imported.
    pub height: u64,
    /// Total confirmed transactions across all blocks.
    pub total_txs: u64,
    /// Final verified BLAKE3 state commitment at `height`.
    pub state_root: String,
    /// Final verified block hash at `height`.
    pub tip_hash: String,
}

/// Export the full genesis configuration and all blocks (`0..=tip_height`, including full
/// [`TxRecord`](crate::TxRecord) payloads and raw `HybridEnvelope`s) to a JSONL snapshot file.
pub fn export_snapshot(state: &NodeState, out_path: &Path) -> Result<SnapshotSummary, NodeError> {
    if let Some(parent) = out_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| NodeError::Storage(format!("create snapshot dir: {e}")))?;
        }
    }

    let tmp_path = out_path.with_extension(format!("jsonl.tmp.{}", std::process::id()));
    let file = File::create(&tmp_path).map_err(|e| {
        NodeError::Storage(format!("create snapshot file {}: {e}", tmp_path.display()))
    })?;
    let mut writer = BufWriter::new(file);

    let genesis_resp = state.genesis()?;
    let genesis_line = SnapshotRecord::Genesis {
        genesis: genesis_resp.genesis,
        genesis_hash: genesis_resp.genesis_hash.clone(),
    };
    write_json_line(&mut writer, &genesis_line)?;

    let mut next_height = 0u64;
    let tip_height: u64;
    let mut last_state_root = String::new();
    let mut last_tip_hash = String::new();

    loop {
        let page = state.sync_blocks(next_height, EXPORT_BATCH_SIZE)?;
        if page.blocks.is_empty() {
            tip_height = next_height.saturating_sub(1);
            break;
        }
        let batch_len = page.blocks.len();
        for block in page.blocks {
            last_state_root = block.summary.state_root.clone();
            last_tip_hash = block.summary.hash.clone();
            next_height = block.summary.height.saturating_add(1);
            write_json_line(&mut writer, &SnapshotRecord::Block { block })?;
        }
        if next_height > page.tip_height || batch_len < EXPORT_BATCH_SIZE {
            tip_height = page.tip_height;
            break;
        }
    }

    writer
        .flush()
        .map_err(|e| NodeError::Storage(format!("flush snapshot: {e}")))?;
    let file = writer
        .into_inner()
        .map_err(|e| NodeError::Storage(format!("finalize snapshot buffer: {e}")))?;
    file.sync_all()
        .map_err(|e| NodeError::Storage(format!("sync snapshot: {e}")))?;
    drop(file);

    fs::rename(&tmp_path, out_path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        NodeError::Storage(format!("commit snapshot {}: {e}", out_path.display()))
    })?;

    let info = state.chain_info()?;
    Ok(SnapshotSummary {
        chain_id: info.chain_id,
        genesis_hash: genesis_resp.genesis_hash,
        height: tip_height,
        total_txs: info.total_txs,
        state_root: if last_state_root.is_empty() {
            info.state_root
        } else {
            last_state_root
        },
        tip_hash: last_tip_hash,
    })
}

/// Import a JSONL chain snapshot into a fresh `data_dir` (`<data_dir>/testnet.redb`).
///
/// Verifies genesis hash, every block signature, `prev_hash` linkage, every transaction
/// envelope, full deterministic re-execution, and resulting state commitments inside a
/// temporary database directory before atomically moving `testnet.redb` into `data_dir`.
/// Refuses to overwrite an existing `testnet.redb`.
pub fn import_snapshot(data_dir: &Path, in_path: &Path) -> Result<SnapshotSummary, NodeError> {
    let target_db = data_dir.join("testnet.redb");
    if target_db.exists() {
        return Err(NodeError::BadRequest(format!(
            "target database {} already exists; import requires a fresh data directory",
            target_db.display()
        )));
    }

    let file = File::open(in_path).map_err(|e| {
        NodeError::Storage(format!("open snapshot file {}: {e}", in_path.display()))
    })?;
    let reader = BufReader::new(file);
    let mut lines = reader.lines();

    let first_line = lines
        .next()
        .ok_or_else(|| NodeError::VerificationFailed("snapshot file is empty".to_owned()))?
        .map_err(|e| NodeError::Storage(format!("read snapshot genesis line: {e}")))?;

    let (genesis, claimed_hash) = match serde_json::from_str::<SnapshotRecord>(&first_line)
        .map_err(|e| NodeError::VerificationFailed(format!("invalid snapshot genesis line: {e}")))?
    {
        SnapshotRecord::Genesis {
            genesis,
            genesis_hash,
        } => (genesis.canonicalize(), genesis_hash),
        SnapshotRecord::Block { .. } => {
            return Err(NodeError::VerificationFailed(
                "snapshot line 1 must be a `genesis` record".to_owned(),
            ));
        }
    };

    let computed_hash = genesis.genesis_hash()?;
    if computed_hash != claimed_hash {
        return Err(NodeError::VerificationFailed(format!(
            "snapshot genesis_hash mismatch: computed {computed_hash}, claimed {claimed_hash}"
        )));
    }

    fs::create_dir_all(data_dir)
        .map_err(|e| NodeError::Storage(format!("create import data dir: {e}")))?;

    let stage_dir = data_dir.join(format!(".import-stage-{}", std::process::id()));
    let _ = fs::remove_dir_all(&stage_dir);
    fs::create_dir_all(&stage_dir)
        .map_err(|e| NodeError::Storage(format!("create import stage dir: {e}")))?;
    let stage_db = stage_dir.join("testnet.redb");

    let result = (|| -> Result<SnapshotSummary, NodeError> {
        // Open in verifier mode so no random sealer.key is created during import.
        let state = NodeState::open_follower(&stage_db, genesis.clone(), "snapshot://import")?;
        let mut saw_genesis_block = false;

        for (idx, line_res) in lines.enumerate() {
            let line = line_res
                .map_err(|e| NodeError::Storage(format!("read snapshot line {}: {e}", idx + 2)))?;
            if line.trim().is_empty() {
                continue;
            }
            let block = match serde_json::from_str::<SnapshotRecord>(&line).map_err(|e| {
                NodeError::VerificationFailed(format!(
                    "invalid snapshot record at line {}: {e}",
                    idx + 2
                ))
            })? {
                SnapshotRecord::Block { block } => block,
                SnapshotRecord::Genesis { .. } => {
                    return Err(NodeError::VerificationFailed(format!(
                        "unexpected duplicate `genesis` record at line {}",
                        idx + 2
                    )));
                }
            };

            if block.summary.height == 0 {
                if saw_genesis_block {
                    return Err(NodeError::VerificationFailed(
                        "duplicate genesis block (height 0) in snapshot".to_owned(),
                    ));
                }
                state.apply_genesis_block(&block)?;
                saw_genesis_block = true;
            } else {
                if !saw_genesis_block {
                    return Err(NodeError::VerificationFailed(
                        "snapshot missing block 0 before subsequent blocks".to_owned(),
                    ));
                }
                state.apply_verified_block(&block)?;
            }
        }

        if !saw_genesis_block {
            return Err(NodeError::VerificationFailed(
                "snapshot contains no genesis block (height 0)".to_owned(),
            ));
        }

        let info = state.chain_info()?;
        let tip = state.block_by_height(info.height)?;
        drop(state);

        fs::rename(&stage_db, &target_db).map_err(|e| {
            NodeError::Storage(format!(
                "commit imported database {}: {e}",
                target_db.display()
            ))
        })?;

        Ok(SnapshotSummary {
            chain_id: info.chain_id,
            genesis_hash: computed_hash,
            height: info.height,
            total_txs: info.total_txs,
            state_root: info.state_root,
            tip_hash: tip.summary.hash,
        })
    })();

    let _ = fs::remove_dir_all(&stage_dir);
    result
}

fn write_json_line(writer: &mut BufWriter<File>, rec: &SnapshotRecord) -> Result<(), NodeError> {
    serde_json::to_writer(&mut *writer, rec)
        .map_err(|e| NodeError::Storage(format!("serialize snapshot record: {e}")))?;
    writer
        .write_all(b"\n")
        .map_err(|e| NodeError::Storage(format!("write snapshot newline: {e}")))?;
    Ok(())
}
