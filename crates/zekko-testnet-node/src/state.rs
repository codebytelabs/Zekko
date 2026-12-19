// SPDX-License-Identifier: MIT OR Apache-2.0
//! Persistent `redb`-backed testnet ledger state, mempool, and block sealer.
//!
//! Stores chain metadata, blocks, full signed [`TxRecord`] entries (including raw
//! [`HybridEnvelope`] bytes), per-address multi-asset balances and nonces, and
//! initial AMM liquidity pool reserves inside a single `redb` database file.

use crate::tx::{
    build_tx_record, compute_tx_id, verify_and_parse_transfer_tx, verify_post_quantum_envelope,
    AssetId, SwapSummary, TxRecord, TxValidationError, CHAIN_ID, CHAIN_NAME, FAUCET_DOMAIN,
    TUSDC_UNITS_PER_TOKEN, TWBTC_UNITS_PER_TOKEN,
};
use parking_lot::Mutex;
use redb::{Database, ReadableTable, TableDefinition};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use thiserror::Error;
use tokio::sync::broadcast;
use zekko_types::{
    Address, GENESIS_REWARD_ZEK, HALVING_INTERVAL, MAX_HALVINGS, MAX_SUPPLY_ZEK, ZEK_PER_ZKO,
};
use zekko_types::{Hash, HybridEnvelope};

// ---------------------------------------------------------------------------
// redb table definitions
// ---------------------------------------------------------------------------

const META_TABLE: TableDefinition<'static, &str, &[u8]> = TableDefinition::new("meta");
const BLOCKS_TABLE: TableDefinition<'static, u64, &[u8]> = TableDefinition::new("blocks");
const TXS_TABLE: TableDefinition<'static, &str, &[u8]> = TableDefinition::new("txs");
const TX_ORDER_TABLE: TableDefinition<'static, u64, &str> = TableDefinition::new("tx_order");
const ACCOUNTS_TABLE: TableDefinition<'static, &str, &[u8]> = TableDefinition::new("accounts");
const POOLS_TABLE: TableDefinition<'static, &str, &[u8]> = TableDefinition::new("pools");

const META_KEY: &str = "chain_meta";

/// Genesis Faucet Treasury allocation: `10,000,000 tZKO`.
pub const GENESIS_FAUCET_TZKO: u128 = 10_000_000 * ZEK_PER_ZKO;

/// Genesis Faucet Treasury allocation: `50,000,000 tUSDC`.
pub const GENESIS_FAUCET_TUSDC: u128 = 50_000_000 * TUSDC_UNITS_PER_TOKEN;

/// Genesis Faucet Treasury allocation: `1,000 tWBTC`.
pub const GENESIS_FAUCET_TWBTC: u128 = 1_000 * TWBTC_UNITS_PER_TOKEN;

/// Genesis AMM `tZKO-tUSDC` pool initial `tZKO` reserve (`500,000 tZKO`).
pub const GENESIS_POOL_USDC_TZKO: u128 = 500_000 * ZEK_PER_ZKO;

/// Genesis AMM `tZKO-tUSDC` pool initial `tUSDC` reserve (`100,000 tUSDC`).
pub const GENESIS_POOL_USDC_TUSDC: u128 = 100_000 * TUSDC_UNITS_PER_TOKEN;

/// Genesis AMM `tZKO-tWBTC` pool initial `tZKO` reserve (`500,000 tZKO`).
pub const GENESIS_POOL_WBTC_TZKO: u128 = 500_000 * ZEK_PER_ZKO;

/// Genesis AMM `tZKO-tWBTC` pool initial `tWBTC` reserve (`1.0 tWBTC`).
pub const GENESIS_POOL_WBTC_TWBTC: u128 = TWBTC_UNITS_PER_TOKEN;

/// Environment variable overriding the idle heartbeat block interval in seconds.
pub const ENV_HEARTBEAT_SECS: &str = "ZEKKO_HEARTBEAT_SECS";

/// Default idle heartbeat block interval in seconds (`30s`).
pub const DEFAULT_HEARTBEAT_SECS: u64 = 30;

/// Minimum allowed idle heartbeat block interval in seconds (`2s`).
pub const MIN_HEARTBEAT_SECS: u64 = 2;

/// Standard AMM swap fee in basis points (`30 bps = 0.30%`).
pub const AMM_FEE_BPS: u16 = 30;

/// Read `ZEKKO_HEARTBEAT_SECS` from the environment, defaulting to `30s` and clamping to `>= 2s`.
#[must_use]
pub fn heartbeat_interval_from_env() -> Duration {
    let secs = std::env::var(ENV_HEARTBEAT_SECS)
        .ok()
        .and_then(|v| v.trim().parse::<u64>().ok())
        .unwrap_or(DEFAULT_HEARTBEAT_SECS)
        .max(MIN_HEARTBEAT_SECS);
    Duration::from_secs(secs)
}

/// Derive the deterministic Faucet Treasury [`Address`].
///
/// No private key seed exists for this address; disbursements happen exclusively
/// via [`NodeState::submit_faucet_drip`] with node-side rate-limiting and attestation.
#[must_use]
pub fn faucet_treasury_address() -> Address {
    Address(*blake3::hash(b"ZEKKO_TESTNET_FAUCET_TREASURY_v1").as_bytes())
}

/// Derive the deterministic Protocol / Block-Reward Treasury [`Address`].
#[must_use]
pub fn protocol_treasury_address() -> Address {
    Address(*blake3::hash(b"ZEKKO_TESTNET_PROTOCOL_TREASURY_v1").as_bytes())
}

/// Current UNIX timestamp in seconds.
#[must_use]
pub fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Current UNIX timestamp in milliseconds.
#[must_use]
pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

/// Deterministic halving block reward for `height` (in `zek`).
#[must_use]
pub fn block_reward_for_height(height: u64) -> u128 {
    let halvings = height / HALVING_INTERVAL;
    if halvings >= u64::from(MAX_HALVINGS) {
        return 0;
    }
    GENESIS_REWARD_ZEK >> halvings
}

// ---------------------------------------------------------------------------
// Persisted & API DTOs
// ---------------------------------------------------------------------------

/// Persisted chain metadata stored in the `meta` `redb` table.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct ChainMeta {
    /// Current tip block height (`0` at genesis).
    pub height: u64,
    /// Hex hash of the tip block.
    pub tip_hash: String,
    /// Hex state root after the tip block.
    pub state_root: String,
    /// Total ZKO issued (in `zek`) stored as decimal string to preserve `u128` precision.
    pub total_issued_zek: String,
    /// Total confirmed transactions.
    pub total_txs: u64,
    /// Total confirmed transactions with verified post-quantum signatures.
    pub pq_verified_txs: u64,
    /// Timestamp (ms) of the tip block.
    pub last_block_time_ms: u64,
    /// Rolling average interval in milliseconds across all sealed blocks, including
    /// idle heartbeat blocks emitted every `ZEKKO_HEARTBEAT_SECS` (default `30s`).
    /// Non-empty mempools still seal within `2s`.
    pub avg_block_time_ms: u64,
    /// Number of non-genesis block intervals observed.
    pub interval_samples: u64,
}

/// Persisted account balances, monotonic nonce, and associated transaction IDs.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct AccountState {
    /// Monotonic account nonce (incremented by 1 on each confirmed user transaction).
    pub nonce: u64,
    /// Balance of `tZKO` in `zek` (`10^-18 tZKO`) as decimal string.
    pub tzko: String,
    /// Balance of `tUSDC` in base units (`10^-6 tUSDC`) as decimal string.
    pub tusdc: String,
    /// Balance of `tWBTC` in base units (`10^-8 tWBTC`) as decimal string.
    pub twbtc: String,
    /// Chronological list of transaction IDs involving this address.
    pub tx_ids: Vec<String>,
}

impl AccountState {
    fn get_asset(&self, asset: AssetId) -> u128 {
        let s = match asset {
            AssetId::TZko => &self.tzko,
            AssetId::TUsdc => &self.tusdc,
            AssetId::TWbtc => &self.twbtc,
        };
        s.parse::<u128>().unwrap_or(0)
    }

    fn set_asset(&mut self, asset: AssetId, val: u128) {
        let s = val.to_string();
        match asset {
            AssetId::TZko => self.tzko = s,
            AssetId::TUsdc => self.tusdc = s,
            AssetId::TWbtc => self.twbtc = s,
        }
    }
}

/// Persisted constant-product AMM liquidity pool state (`x * y = k`).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct AmmPoolState {
    /// Canonical pool identifier (e.g. `"tZKO-tUSDC"`).
    pub pool_id: String,
    /// Base token symbol (`"tZKO"`).
    pub token_a: String,
    /// Quote token symbol (`"tUSDC"` or `"tWBTC"`).
    pub token_b: String,
    /// Reserve of `token_a` in base units (decimal string).
    pub reserve_a: String,
    /// Reserve of `token_b` in base units (decimal string).
    pub reserve_b: String,
    /// Swap fee in basis points (e.g. `30` = `0.30%`).
    pub fee_bps: u16,
    /// Cumulative swap volume denominated in `token_a` base units (decimal string).
    pub volume_a: String,
    /// Total executed swaps on this pool.
    pub swap_count: u64,
}

/// Summary metadata for a sealed block.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct BlockSummary {
    /// Block height (`0` = genesis).
    pub height: u64,
    /// 64-char hex BLAKE3 block hash.
    pub hash: String,
    /// 64-char hex BLAKE3 hash of the parent block.
    pub prev_hash: String,
    /// 64-char hex BLAKE3 state root after executing this block.
    pub state_root: String,
    /// UNIX timestamp (seconds) when sealed.
    pub timestamp_unix: u64,
    /// Number of transactions included in this block.
    pub tx_count: usize,
    /// Number of post-quantum-verified transactions in this block.
    pub pq_tx_count: usize,
    /// Block reward minted in `zek` (decimal string).
    pub block_reward_zek: String,
}

/// Stored block record mapping block summary to ordered transaction IDs.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
struct StoredBlock {
    summary: BlockSummary,
    tx_ids: Vec<String>,
}

/// Full block detail including all included [`TxRecord`] objects.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct BlockDetail {
    /// Block header summary.
    #[serde(flatten)]
    pub summary: BlockSummary,
    /// Ordered transactions executed in this block.
    pub txs: Vec<TxRecord>,
}

/// Network-wide chain summary returned by `GET /v1/info` and `zekko_chainInfo`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct ChainInfo {
    /// Canonical chain identifier (`"zekko-testnet-1"`).
    pub chain_id: String,
    /// Human-readable chain name.
    pub chain_name: String,
    /// Current tip height.
    pub height: u64,
    /// Current hex state root.
    pub state_root: String,
    /// Cumulative ZKO issued in `zek` (decimal string).
    pub total_issued_zek: String,
    /// Maximum 21T ZKO supply cap in `zek` (decimal string).
    pub max_supply_zek: String,
    /// Total confirmed transactions.
    pub total_txs: u64,
    /// Total confirmed PQ-verified transactions.
    pub pq_verified_txs: u64,
    /// Rolling average interval in milliseconds across all sealed blocks, including
    /// idle heartbeat blocks emitted every `ZEKKO_HEARTBEAT_SECS` (default `30s`).
    /// Non-empty mempools still seal within `2s`.
    pub avg_block_time_ms: u64,
    /// Number of pending transactions in the mempool.
    pub mempool_depth: usize,
    /// Remaining `tZKO` in the Faucet Treasury (in `zek`, decimal string).
    pub faucet_treasury_zek: String,
}

/// Per-asset account balance map returned in [`AddressSummary`].
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct AddressBalances {
    /// `tZKO` balance in `zek` (`10^-18 tZKO`, decimal string).
    #[serde(rename = "tZKO")]
    pub tzko: String,
    /// `tUSDC` balance in base units (`10^-6 tUSDC`, decimal string).
    #[serde(rename = "tUSDC")]
    pub tusdc: String,
    /// `tWBTC` balance in base units (`10^-8 tWBTC`, decimal string).
    #[serde(rename = "tWBTC")]
    pub twbtc: String,
}

/// Account portfolio and transaction history returned by `GET /v1/address/:addr`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct AddressSummary {
    /// Canonical Bech32m `zk1...` address.
    pub address: String,
    /// Current committed account nonce.
    pub nonce: u64,
    /// Asset balances in base units (decimal strings).
    pub balances: AddressBalances,
    /// Total number of committed transactions involving this address.
    pub tx_count: usize,
    /// Recent committed transactions (newest first, up to 50).
    pub txs: Vec<TxRecord>,
    /// Total number of pending mempool transactions involving this address.
    #[serde(default)]
    pub pending_count: usize,
    /// Pending mempool transactions involving this address (newest first, up to 50).
    #[serde(default)]
    pub pending_txs: Vec<TxRecord>,
}

/// Paginated list of block summaries.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct BlocksPage {
    /// Blocks in descending height order.
    pub blocks: Vec<BlockSummary>,
    /// Next cursor height (`None` when genesis is reached).
    pub next_cursor: Option<u64>,
    /// Current chain tip height.
    pub height: u64,
}

/// Recent transactions payload.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct TxsPage {
    /// Confirmed transactions in descending order (newest first).
    pub txs: Vec<TxRecord>,
    /// Total confirmed transaction count.
    pub total_txs: u64,
}

/// Live WebSocket event pushed over `GET /ws`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", content = "data")]
pub enum WsEvent {
    /// Newly sealed block event.
    #[serde(rename = "block")]
    Block(BlockSummary),
    /// Newly admitted or confirmed transaction event.
    #[serde(rename = "tx")]
    Tx(Box<TxRecord>),
}

/// Execution action queued inside the node mempool.
#[derive(Clone, Debug)]
pub enum PendingAction {
    /// Standard user-signed transfer between two `zk1...` accounts.
    Transfer {
        /// Sender address string.
        from: String,
        /// Recipient address string.
        to: String,
        /// Asset transferred.
        asset: AssetId,
        /// Transfer amount in base units.
        amount: u128,
        /// Gas fee in `zek`.
        fee_zek: u128,
        /// Expected sender nonce.
        nonce: u64,
    },
    /// Rate-limited faucet disbursement from the Faucet Treasury.
    Faucet {
        /// Recipient address string.
        to: String,
        /// `tZKO` amount in `zek`.
        tzko_amount: u128,
        /// `tUSDC` amount in base units.
        tusdc_amount: u128,
    },
    /// Client-signed AMM swap against an on-chain constant-product pool.
    Swap {
        /// Trader address string.
        trader: String,
        /// Pool identifier (e.g. `"tZKO-tUSDC"`).
        pool_id: String,
        /// Input asset.
        token_in: AssetId,
        /// Input amount in base units.
        amount_in: u128,
        /// Output asset.
        token_out: AssetId,
        /// Minimum acceptable output amount (slippage protection).
        min_amount_out: u128,
        /// Gas fee in `zek`.
        fee_zek: u128,
        /// Expected trader nonce.
        nonce: u64,
    },
}

#[derive(Clone, Debug)]
struct MempoolEntry {
    record: TxRecord,
    action: PendingAction,
}

/// Errors emitted by [`NodeState`] operations.
#[derive(Debug, Error)]
pub enum NodeError {
    /// Transaction validation failed.
    #[error("{0}")]
    Validation(#[from] TxValidationError),

    /// Account nonce did not match expected sequence.
    #[error("invalid nonce for {address}: expected {expected}, got {actual}")]
    InvalidNonce {
        /// Offending account address.
        address: String,
        /// Expected nonce.
        expected: u64,
        /// Submitted nonce.
        actual: u64,
    },

    /// Insufficient account balance for transfer/swap amount or fee.
    #[error(
        "insufficient {asset} balance for {address}: available {available}, required {required}"
    )]
    InsufficientBalance {
        /// Account address.
        address: String,
        /// Asset symbol.
        asset: &'static str,
        /// Available balance.
        available: u128,
        /// Required amount.
        required: u128,
    },

    /// Duplicate transaction ID already in mempool or ledger.
    #[error("duplicate transaction `{0}`")]
    DuplicateTx(String),

    /// Requested block, transaction, pool, or address was not found.
    #[error("not found: {0}")]
    NotFound(String),

    /// Invalid user query parameter or input.
    #[error("bad request: {0}")]
    BadRequest(String),

    /// AMM slippage or pool invariant error.
    #[error("swap execution failed: {0}")]
    SwapFailed(String),

    /// Underlying `redb` database or serialization error.
    #[error("storage error: {0}")]
    Storage(String),
}

// ---------------------------------------------------------------------------
// NodeState
// ---------------------------------------------------------------------------

struct NodeInner {
    db: Database,
    mempool: Vec<MempoolEntry>,
    mempool_ids: HashSet<String>,
    last_seal_instant: Instant,
}

/// Thread-safe, `redb`-persistent testnet node state shared by RPC handlers and the block sealer.
#[derive(Clone)]
pub struct NodeState {
    inner: Arc<Mutex<NodeInner>>,
    events_tx: broadcast::Sender<WsEvent>,
    started_at: Instant,
}

impl std::fmt::Debug for NodeState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NodeState")
            .field("uptime_secs", &self.started_at.elapsed().as_secs())
            .finish_non_exhaustive()
    }
}

impl NodeState {
    /// Open or create a persistent `redb` database at `db_path` and ensure genesis exists.
    pub fn open(db_path: impl AsRef<Path>) -> Result<Self, NodeError> {
        let path = db_path.as_ref();
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| NodeError::Storage(format!("create data dir: {e}")))?;
            }
        }

        let db = Database::create(path)
            .map_err(|e| NodeError::Storage(format!("open redb {}: {e}", path.display())))?;

        Self::init_tables_and_genesis(&db)?;

        let (events_tx, _) = broadcast::channel(512);
        Ok(Self {
            inner: Arc::new(Mutex::new(NodeInner {
                db,
                mempool: Vec::new(),
                mempool_ids: HashSet::new(),
                last_seal_instant: Instant::now(),
            })),
            events_tx,
            started_at: Instant::now(),
        })
    }

    fn init_tables_and_genesis(db: &Database) -> Result<(), NodeError> {
        let write_txn = db
            .begin_write()
            .map_err(|e| NodeError::Storage(format!("begin write: {e}")))?;

        let needs_genesis = {
            let meta_tbl = write_txn
                .open_table(META_TABLE)
                .map_err(|e| NodeError::Storage(format!("open meta table: {e}")))?;
            let _ = write_txn
                .open_table(BLOCKS_TABLE)
                .map_err(|e| NodeError::Storage(format!("open blocks table: {e}")))?;
            let _ = write_txn
                .open_table(TXS_TABLE)
                .map_err(|e| NodeError::Storage(format!("open txs table: {e}")))?;
            let _ = write_txn
                .open_table(TX_ORDER_TABLE)
                .map_err(|e| NodeError::Storage(format!("open tx_order table: {e}")))?;
            let _ = write_txn
                .open_table(ACCOUNTS_TABLE)
                .map_err(|e| NodeError::Storage(format!("open accounts table: {e}")))?;
            let _ = write_txn
                .open_table(POOLS_TABLE)
                .map_err(|e| NodeError::Storage(format!("open pools table: {e}")))?;

            let is_none = meta_tbl
                .get(META_KEY)
                .map_err(|e| NodeError::Storage(format!("read meta: {e}")))?
                .is_none();
            is_none
        };

        if needs_genesis {
            let ts_unix = now_unix();
            let ts_ms = now_ms();

            let faucet_addr = faucet_treasury_address().to_bech32m();
            let protocol_addr = protocol_treasury_address().to_bech32m();

            let faucet_account = AccountState {
                nonce: 0,
                tzko: GENESIS_FAUCET_TZKO.to_string(),
                tusdc: GENESIS_FAUCET_TUSDC.to_string(),
                twbtc: GENESIS_FAUCET_TWBTC.to_string(),
                tx_ids: Vec::new(),
            };

            let pool_tzko_total = GENESIS_POOL_USDC_TZKO
                .checked_add(GENESIS_POOL_WBTC_TZKO)
                .unwrap_or(0);
            let protocol_tzko = GENESIS_REWARD_ZEK
                .saturating_sub(GENESIS_FAUCET_TZKO)
                .saturating_sub(pool_tzko_total);

            let protocol_account = AccountState {
                nonce: 0,
                tzko: protocol_tzko.to_string(),
                tusdc: "0".to_owned(),
                twbtc: "0".to_owned(),
                tx_ids: Vec::new(),
            };

            let pool_usdc = AmmPoolState {
                pool_id: "tZKO-tUSDC".to_owned(),
                token_a: "tZKO".to_owned(),
                token_b: "tUSDC".to_owned(),
                reserve_a: GENESIS_POOL_USDC_TZKO.to_string(),
                reserve_b: GENESIS_POOL_USDC_TUSDC.to_string(),
                fee_bps: AMM_FEE_BPS,
                volume_a: "0".to_owned(),
                swap_count: 0,
            };

            let pool_wbtc = AmmPoolState {
                pool_id: "tZKO-tWBTC".to_owned(),
                token_a: "tZKO".to_owned(),
                token_b: "tWBTC".to_owned(),
                reserve_a: GENESIS_POOL_WBTC_TZKO.to_string(),
                reserve_b: GENESIS_POOL_WBTC_TWBTC.to_string(),
                fee_bps: AMM_FEE_BPS,
                volume_a: "0".to_owned(),
                swap_count: 0,
            };

            let state_root = compute_state_root(
                &Hash::ZERO.to_hex(),
                0,
                &Hash::ZERO.to_hex(),
                GENESIS_REWARD_ZEK,
            );
            let block_hash = compute_block_hash(0, &Hash::ZERO.to_hex(), &state_root, ts_unix, 0);

            let genesis_summary = BlockSummary {
                height: 0,
                hash: block_hash.clone(),
                prev_hash: Hash::ZERO.to_hex(),
                state_root: state_root.clone(),
                timestamp_unix: ts_unix,
                tx_count: 0,
                pq_tx_count: 0,
                block_reward_zek: GENESIS_REWARD_ZEK.to_string(),
            };

            let stored_genesis = StoredBlock {
                summary: genesis_summary,
                tx_ids: Vec::new(),
            };

            let meta = ChainMeta {
                height: 0,
                tip_hash: block_hash,
                state_root,
                total_issued_zek: GENESIS_REWARD_ZEK.to_string(),
                total_txs: 0,
                pq_verified_txs: 0,
                last_block_time_ms: ts_ms,
                avg_block_time_ms: 2_000,
                interval_samples: 0,
            };

            {
                let mut meta_tbl = write_txn
                    .open_table(META_TABLE)
                    .map_err(|e| NodeError::Storage(format!("open meta write: {e}")))?;
                let mut blocks_tbl = write_txn
                    .open_table(BLOCKS_TABLE)
                    .map_err(|e| NodeError::Storage(format!("open blocks write: {e}")))?;
                let mut accounts_tbl = write_txn
                    .open_table(ACCOUNTS_TABLE)
                    .map_err(|e| NodeError::Storage(format!("open accounts write: {e}")))?;
                let mut pools_tbl = write_txn
                    .open_table(POOLS_TABLE)
                    .map_err(|e| NodeError::Storage(format!("open pools write: {e}")))?;

                put_bincode(&mut meta_tbl, META_KEY, &meta)?;
                put_bincode(&mut blocks_tbl, 0u64, &stored_genesis)?;
                put_bincode(&mut accounts_tbl, faucet_addr.as_str(), &faucet_account)?;
                put_bincode(&mut accounts_tbl, protocol_addr.as_str(), &protocol_account)?;
                put_bincode(&mut pools_tbl, pool_usdc.pool_id.as_str(), &pool_usdc)?;
                put_bincode(&mut pools_tbl, pool_wbtc.pool_id.as_str(), &pool_wbtc)?;
            }
        }

        write_txn
            .commit()
            .map_err(|e| NodeError::Storage(format!("commit genesis: {e}")))?;
        Ok(())
    }

    /// Subscribe to live [`WsEvent`] block and transaction notifications.
    #[must_use]
    pub fn subscribe_events(&self) -> broadcast::Receiver<WsEvent> {
        self.events_tx.subscribe()
    }

    /// Node uptime in seconds.
    #[must_use]
    pub fn uptime_secs(&self) -> u64 {
        self.started_at.elapsed().as_secs()
    }

    /// Current chain tip height.
    pub fn height(&self) -> Result<u64, NodeError> {
        Ok(self.chain_info()?.height)
    }

    /// Return network-wide [`ChainInfo`].
    pub fn chain_info(&self) -> Result<ChainInfo, NodeError> {
        let guard = self.inner.lock();
        let read_txn = guard
            .db
            .begin_read()
            .map_err(|e| NodeError::Storage(format!("begin read: {e}")))?;
        let meta = read_meta(&read_txn)?;
        let faucet_addr = faucet_treasury_address().to_bech32m();
        let faucet_acct = read_account_or_default(&read_txn, &faucet_addr)?;

        Ok(ChainInfo {
            chain_id: CHAIN_ID.to_owned(),
            chain_name: CHAIN_NAME.to_owned(),
            height: meta.height,
            state_root: meta.state_root,
            total_issued_zek: meta.total_issued_zek,
            max_supply_zek: MAX_SUPPLY_ZEK.to_string(),
            total_txs: meta.total_txs,
            pq_verified_txs: meta.pq_verified_txs,
            avg_block_time_ms: meta.avg_block_time_ms,
            mempool_depth: guard.mempool.len(),
            faucet_treasury_zek: faucet_acct.tzko,
        })
    }

    /// Return paginated block summaries in descending height order.
    pub fn latest_blocks(
        &self,
        limit: usize,
        cursor: Option<u64>,
    ) -> Result<BlocksPage, NodeError> {
        let clamped_limit = limit.clamp(1, 100);
        let guard = self.inner.lock();
        let read_txn = guard
            .db
            .begin_read()
            .map_err(|e| NodeError::Storage(format!("begin read: {e}")))?;
        let meta = read_meta(&read_txn)?;
        let blocks_tbl = read_txn
            .open_table(BLOCKS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open blocks read: {e}")))?;

        let start_height = cursor.map_or(meta.height, |c| c.min(meta.height));
        let mut blocks = Vec::with_capacity(clamped_limit);
        let mut h = start_height;

        for _ in 0..clamped_limit {
            if let Some(raw) = blocks_tbl
                .get(h)
                .map_err(|e| NodeError::Storage(format!("read block {h}: {e}")))?
            {
                let stored: StoredBlock = decode_bincode(raw.value())?;
                blocks.push(stored.summary);
            }
            if h == 0 {
                break;
            }
            h = h.saturating_sub(1);
        }

        let next_cursor = blocks.last().and_then(|last| last.height.checked_sub(1));

        Ok(BlocksPage {
            blocks,
            next_cursor,
            height: meta.height,
        })
    }

    /// Return full [`BlockDetail`] for a given block `height`.
    pub fn block_by_height(&self, height: u64) -> Result<BlockDetail, NodeError> {
        let guard = self.inner.lock();
        let read_txn = guard
            .db
            .begin_read()
            .map_err(|e| NodeError::Storage(format!("begin read: {e}")))?;
        let blocks_tbl = read_txn
            .open_table(BLOCKS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open blocks read: {e}")))?;
        let txs_tbl = read_txn
            .open_table(TXS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open txs read: {e}")))?;

        let raw = blocks_tbl
            .get(height)
            .map_err(|e| NodeError::Storage(format!("read block {height}: {e}")))?
            .ok_or_else(|| NodeError::NotFound(format!("block {height}")))?;
        let stored: StoredBlock = decode_bincode(raw.value())?;

        let mut txs = Vec::with_capacity(stored.tx_ids.len());
        for tx_id in &stored.tx_ids {
            if let Some(tx_raw) = txs_tbl
                .get(tx_id.as_str())
                .map_err(|e| NodeError::Storage(format!("read tx {tx_id}: {e}")))?
            {
                txs.push(decode_bincode(tx_raw.value())?);
            }
        }

        Ok(BlockDetail {
            summary: stored.summary,
            txs,
        })
    }

    /// Return the latest confirmed transactions (newest first).
    pub fn latest_txs(&self, limit: usize) -> Result<TxsPage, NodeError> {
        let clamped_limit = limit.clamp(1, 100);
        let guard = self.inner.lock();
        let read_txn = guard
            .db
            .begin_read()
            .map_err(|e| NodeError::Storage(format!("begin read: {e}")))?;
        let meta = read_meta(&read_txn)?;
        let order_tbl = read_txn
            .open_table(TX_ORDER_TABLE)
            .map_err(|e| NodeError::Storage(format!("open tx_order read: {e}")))?;
        let txs_tbl = read_txn
            .open_table(TXS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open txs read: {e}")))?;

        let mut txs = Vec::with_capacity(clamped_limit);
        if meta.total_txs > 0 {
            let mut seq = meta.total_txs - 1;
            for _ in 0..clamped_limit {
                if let Some(tx_id_val) = order_tbl
                    .get(seq)
                    .map_err(|e| NodeError::Storage(format!("read tx_order {seq}: {e}")))?
                {
                    let tx_id = tx_id_val.value();
                    if let Some(tx_raw) = txs_tbl
                        .get(tx_id)
                        .map_err(|e| NodeError::Storage(format!("read tx {tx_id}: {e}")))?
                    {
                        txs.push(decode_bincode(tx_raw.value())?);
                    }
                }
                if seq == 0 {
                    break;
                }
                seq -= 1;
            }
        }

        Ok(TxsPage {
            txs,
            total_txs: meta.total_txs,
        })
    }

    /// Return a single [`TxRecord`] by `tx_id` (checks mempool first, then committed storage).
    pub fn get_tx(&self, tx_id: &str) -> Result<TxRecord, NodeError> {
        let normalized = tx_id.trim().to_ascii_lowercase();
        let guard = self.inner.lock();
        if let Some(entry) = guard.mempool.iter().find(|e| e.record.tx_id == normalized) {
            return Ok(entry.record.clone());
        }

        let read_txn = guard
            .db
            .begin_read()
            .map_err(|e| NodeError::Storage(format!("begin read: {e}")))?;
        let txs_tbl = read_txn
            .open_table(TXS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open txs read: {e}")))?;
        let raw = txs_tbl
            .get(normalized.as_str())
            .map_err(|e| NodeError::Storage(format!("read tx {normalized}: {e}")))?
            .ok_or_else(|| NodeError::NotFound(format!("tx {normalized}")))?;
        decode_bincode(raw.value())
    }

    /// Return balances, nonce, and transaction history for a Bech32m `zk1...` address.
    pub fn address_summary(&self, addr_str: &str) -> Result<AddressSummary, NodeError> {
        let parsed = Address::parse_bech32m(addr_str.trim())
            .map_err(|e| NodeError::BadRequest(format!("invalid zk1 address `{addr_str}`: {e}")))?;
        let canonical = parsed.to_bech32m();

        let guard = self.inner.lock();
        let read_txn = guard
            .db
            .begin_read()
            .map_err(|e| NodeError::Storage(format!("begin read: {e}")))?;
        let acct = read_account_or_default(&read_txn, &canonical)?;
        let txs_tbl = read_txn
            .open_table(TXS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open txs read: {e}")))?;

        let mut txs = Vec::new();
        for tx_id in acct.tx_ids.iter().rev().take(50) {
            if let Some(raw) = txs_tbl
                .get(tx_id.as_str())
                .map_err(|e| NodeError::Storage(format!("read tx {tx_id}: {e}")))?
            {
                txs.push(decode_bincode(raw.value())?);
            }
        }

        let matching_pending: Vec<&MempoolEntry> = guard
            .mempool
            .iter()
            .rev()
            .filter(|e| e.record.from == canonical || e.record.to == canonical)
            .collect();
        let pending_count = matching_pending.len();
        let pending_txs: Vec<TxRecord> = matching_pending
            .into_iter()
            .take(50)
            .map(|e| e.record.clone())
            .collect();

        Ok(AddressSummary {
            address: canonical,
            nonce: acct.nonce,
            balances: AddressBalances {
                tzko: acct.tzko,
                tusdc: acct.tusdc,
                twbtc: acct.twbtc,
            },
            tx_count: acct.tx_ids.len(),
            txs,
            pending_count,
            pending_txs,
        })
    }

    /// Return all persisted AMM pools (hook consumed by `T03`).
    pub fn list_pools(&self) -> Result<Vec<AmmPoolState>, NodeError> {
        let guard = self.inner.lock();
        let read_txn = guard
            .db
            .begin_read()
            .map_err(|e| NodeError::Storage(format!("begin read: {e}")))?;
        let pools_tbl = read_txn
            .open_table(POOLS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open pools read: {e}")))?;
        let mut out = Vec::new();
        let iter = pools_tbl
            .iter()
            .map_err(|e| NodeError::Storage(format!("iter pools: {e}")))?;
        for item in iter {
            let (_, val) = item.map_err(|e| NodeError::Storage(format!("pool item: {e}")))?;
            out.push(decode_bincode(val.value())?);
        }
        Ok(out)
    }

    /// Return a single persisted AMM pool by `pool_id` (hook consumed by `T03`).
    pub fn get_pool(&self, pool_id: &str) -> Result<AmmPoolState, NodeError> {
        let guard = self.inner.lock();
        let read_txn = guard
            .db
            .begin_read()
            .map_err(|e| NodeError::Storage(format!("begin read: {e}")))?;
        let pools_tbl = read_txn
            .open_table(POOLS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open pools read: {e}")))?;
        let raw = pools_tbl
            .get(pool_id)
            .map_err(|e| NodeError::Storage(format!("read pool {pool_id}: {e}")))?
            .ok_or_else(|| NodeError::NotFound(format!("pool {pool_id}")))?;
        decode_bincode(raw.value())
    }

    /// Verify and admit a client-signed [`HybridEnvelope`] transfer transaction to the mempool.
    pub fn submit_hybrid_tx(&self, envelope: HybridEnvelope) -> Result<TxRecord, NodeError> {
        let ts = now_unix();
        let verified = verify_and_parse_transfer_tx(&envelope, ts)?;

        let record = {
            let mut guard = self.inner.lock();
            if guard.mempool_ids.contains(&verified.tx_id) {
                return Err(NodeError::DuplicateTx(verified.tx_id));
            }

            {
                let read_txn = guard
                    .db
                    .begin_read()
                    .map_err(|e| NodeError::Storage(format!("begin read: {e}")))?;
                let txs_tbl = read_txn
                    .open_table(TXS_TABLE)
                    .map_err(|e| NodeError::Storage(format!("open txs read: {e}")))?;
                if txs_tbl
                    .get(verified.tx_id.as_str())
                    .map_err(|e| NodeError::Storage(format!("check tx dup: {e}")))?
                    .is_some()
                {
                    return Err(NodeError::DuplicateTx(verified.tx_id));
                }

                let acct = read_account_or_default(&read_txn, &verified.from_bech32)?;
                let pending_count = pending_nonce_count(&guard.mempool, &verified.from_bech32);
                let expected_nonce = acct.nonce.saturating_add(pending_count);
                if verified.nonce != expected_nonce {
                    return Err(NodeError::InvalidNonce {
                        address: verified.from_bech32,
                        expected: expected_nonce,
                        actual: verified.nonce,
                    });
                }

                let (avail_tzko, avail_asset) = available_balances(
                    &acct,
                    &guard.mempool,
                    &verified.from_bech32,
                    verified.asset,
                );

                if verified.asset == AssetId::TZko {
                    let total_tzko_needed = verified
                        .amount
                        .checked_add(verified.fee_zek)
                        .ok_or(NodeError::BadRequest("amount + fee overflow".to_owned()))?;
                    if avail_tzko < total_tzko_needed {
                        return Err(NodeError::InsufficientBalance {
                            address: verified.from_bech32,
                            asset: "tZKO",
                            available: avail_tzko,
                            required: total_tzko_needed,
                        });
                    }
                } else {
                    if avail_tzko < verified.fee_zek {
                        return Err(NodeError::InsufficientBalance {
                            address: verified.from_bech32,
                            asset: "tZKO",
                            available: avail_tzko,
                            required: verified.fee_zek,
                        });
                    }
                    if avail_asset < verified.amount {
                        return Err(NodeError::InsufficientBalance {
                            address: verified.from_bech32,
                            asset: verified.asset.symbol(),
                            available: avail_asset,
                            required: verified.amount,
                        });
                    }
                }
            }

            let record = build_tx_record(
                verified.tx_id.clone(),
                "transfer",
                "pending",
                None,
                ts,
                verified.from_bech32.clone(),
                verified.to_bech32.clone(),
                verified.asset,
                verified.amount,
                verified.fee_zek,
                verified.nonce,
                envelope,
                None,
            );

            guard.mempool_ids.insert(verified.tx_id);
            guard.mempool.push(MempoolEntry {
                record: record.clone(),
                action: PendingAction::Transfer {
                    from: verified.from_bech32,
                    to: verified.to_bech32,
                    asset: verified.asset,
                    amount: verified.amount,
                    fee_zek: verified.fee_zek,
                    nonce: verified.nonce,
                },
            });
            record
        };

        let _ = self.events_tx.send(WsEvent::Tx(Box::new(record.clone())));
        Ok(record)
    }

    /// Enqueue a rate-limited faucet disbursement backed by a node `AuditedSigner` [`HybridEnvelope`].
    ///
    /// Hook consumed by `T03` (`faucet.rs`) and `node_e2e` tests.
    pub fn submit_faucet_drip(
        &self,
        to_addr: Address,
        tzko_amount: u128,
        tusdc_amount: u128,
        attestation_envelope: HybridEnvelope,
    ) -> Result<TxRecord, NodeError> {
        let _signer = verify_post_quantum_envelope(&attestation_envelope, FAUCET_DOMAIN)?;
        let ts = now_unix();
        let tx_id = compute_tx_id(&attestation_envelope);
        let from_bech32 = faucet_treasury_address().to_bech32m();
        let to_bech32 = to_addr.to_bech32m();

        let record = {
            let mut guard = self.inner.lock();
            if guard.mempool_ids.contains(&tx_id) {
                return Err(NodeError::DuplicateTx(tx_id));
            }
            {
                let read_txn = guard
                    .db
                    .begin_read()
                    .map_err(|e| NodeError::Storage(format!("begin read: {e}")))?;
                let treasury = read_account_or_default(&read_txn, &from_bech32)?;
                let (avail_tzko, avail_tusdc) =
                    available_balances(&treasury, &guard.mempool, &from_bech32, AssetId::TUsdc);
                if avail_tzko < tzko_amount {
                    return Err(NodeError::InsufficientBalance {
                        address: from_bech32,
                        asset: "tZKO",
                        available: avail_tzko,
                        required: tzko_amount,
                    });
                }
                if avail_tusdc < tusdc_amount {
                    return Err(NodeError::InsufficientBalance {
                        address: from_bech32,
                        asset: "tUSDC",
                        available: avail_tusdc,
                        required: tusdc_amount,
                    });
                }
            }

            let record = build_tx_record(
                tx_id.clone(),
                "faucet",
                "pending",
                None,
                ts,
                from_bech32,
                to_bech32.clone(),
                AssetId::TZko,
                tzko_amount,
                0,
                0,
                attestation_envelope,
                None,
            );
            guard.mempool_ids.insert(tx_id);
            guard.mempool.push(MempoolEntry {
                record: record.clone(),
                action: PendingAction::Faucet {
                    to: to_bech32,
                    tzko_amount,
                    tusdc_amount,
                },
            });
            record
        };

        let _ = self.events_tx.send(WsEvent::Tx(Box::new(record.clone())));
        Ok(record)
    }

    /// Admit a pre-validated client-signed AMM swap action into the mempool (hook consumed by `T03`).
    #[allow(clippy::too_many_arguments)]
    pub fn enqueue_verified_swap(
        &self,
        envelope: HybridEnvelope,
        trader: Address,
        pool_id: String,
        token_in: AssetId,
        amount_in: u128,
        token_out: AssetId,
        min_amount_out: u128,
        estimated_out: u128,
        pool_fee: u128,
        fee_zek: u128,
        nonce: u64,
    ) -> Result<TxRecord, NodeError> {
        let ts = now_unix();
        let tx_id = compute_tx_id(&envelope);
        let trader_bech32 = trader.to_bech32m();

        let record = {
            let mut guard = self.inner.lock();
            if guard.mempool_ids.contains(&tx_id) {
                return Err(NodeError::DuplicateTx(tx_id));
            }
            {
                let read_txn = guard
                    .db
                    .begin_read()
                    .map_err(|e| NodeError::Storage(format!("begin read: {e}")))?;
                let acct = read_account_or_default(&read_txn, &trader_bech32)?;
                let pending_count = pending_nonce_count(&guard.mempool, &trader_bech32);
                let expected_nonce = acct.nonce.saturating_add(pending_count);
                if nonce != expected_nonce {
                    return Err(NodeError::InvalidNonce {
                        address: trader_bech32,
                        expected: expected_nonce,
                        actual: nonce,
                    });
                }

                let (avail_tzko, avail_in) =
                    available_balances(&acct, &guard.mempool, &trader_bech32, token_in);
                if token_in == AssetId::TZko {
                    let needed = amount_in
                        .checked_add(fee_zek)
                        .ok_or(NodeError::BadRequest("amount_in + fee overflow".to_owned()))?;
                    if avail_tzko < needed {
                        return Err(NodeError::InsufficientBalance {
                            address: trader_bech32,
                            asset: "tZKO",
                            available: avail_tzko,
                            required: needed,
                        });
                    }
                } else {
                    if avail_tzko < fee_zek {
                        return Err(NodeError::InsufficientBalance {
                            address: trader_bech32,
                            asset: "tZKO",
                            available: avail_tzko,
                            required: fee_zek,
                        });
                    }
                    if avail_in < amount_in {
                        return Err(NodeError::InsufficientBalance {
                            address: trader_bech32,
                            asset: token_in.symbol(),
                            available: avail_in,
                            required: amount_in,
                        });
                    }
                }
            }

            let swap_summary = SwapSummary {
                pool_id: pool_id.clone(),
                token_in: token_in.symbol().to_owned(),
                amount_in: amount_in.to_string(),
                token_out: token_out.symbol().to_owned(),
                amount_out: estimated_out.to_string(),
                fee_amount: pool_fee.to_string(),
            };
            let record = build_tx_record(
                tx_id.clone(),
                "swap",
                "pending",
                None,
                ts,
                trader_bech32.clone(),
                pool_id.clone(),
                token_in,
                amount_in,
                fee_zek,
                nonce,
                envelope,
                Some(swap_summary),
            );
            guard.mempool_ids.insert(tx_id);
            guard.mempool.push(MempoolEntry {
                record: record.clone(),
                action: PendingAction::Swap {
                    trader: trader_bech32,
                    pool_id,
                    token_in,
                    amount_in,
                    token_out,
                    min_amount_out,
                    fee_zek,
                    nonce,
                },
            });
            record
        };

        let _ = self.events_tx.send(WsEvent::Tx(Box::new(record.clone())));
        Ok(record)
    }

    /// Seal all pending mempool transactions into the next block, or seal a heartbeat block
    /// if `force_heartbeat` is `true`.
    pub fn seal_block(&self, force_heartbeat: bool) -> Result<Option<BlockDetail>, NodeError> {
        let (detail, confirmed_txs) = {
            let mut guard = self.inner.lock();
            if guard.mempool.is_empty() && !force_heartbeat {
                return Ok(None);
            }

            let pending = std::mem::take(&mut guard.mempool);
            guard.mempool_ids.clear();

            let write_txn = guard
                .db
                .begin_write()
                .map_err(|e| NodeError::Storage(format!("begin block write: {e}")))?;

            let mut meta = {
                let meta_tbl = write_txn
                    .open_table(META_TABLE)
                    .map_err(|e| NodeError::Storage(format!("open meta: {e}")))?;
                let raw = meta_tbl
                    .get(META_KEY)
                    .map_err(|e| NodeError::Storage(format!("read meta: {e}")))?
                    .ok_or_else(|| NodeError::Storage("missing chain meta".to_owned()))?;
                decode_bincode::<ChainMeta>(raw.value())?
            };

            let new_height = meta.height.saturating_add(1);
            let ts_unix = now_unix();
            let ts_ms = now_ms();

            let mut accounts_cache: HashMap<String, AccountState> = HashMap::new();
            let mut pools_cache: HashMap<String, AmmPoolState> = HashMap::new();
            let protocol_addr = protocol_treasury_address().to_bech32m();
            let faucet_addr = faucet_treasury_address().to_bech32m();

            let mut confirmed: Vec<TxRecord> = Vec::with_capacity(pending.len());

            for entry in pending {
                let mut rec = entry.record;
                match entry.action {
                    PendingAction::Transfer {
                        from,
                        to,
                        asset,
                        amount,
                        fee_zek,
                        nonce,
                    } => {
                        let from_acct =
                            load_account_cached(&write_txn, &mut accounts_cache, &from)?;
                        if from_acct.nonce != nonce {
                            continue;
                        }
                        let ok = apply_transfer_action(
                            &write_txn,
                            &mut accounts_cache,
                            &from,
                            &to,
                            &protocol_addr,
                            asset,
                            amount,
                            fee_zek,
                            &rec.tx_id,
                        )?;
                        if !ok {
                            continue;
                        }
                    }
                    PendingAction::Faucet {
                        to,
                        tzko_amount,
                        tusdc_amount,
                    } => {
                        let ok = apply_faucet_action(
                            &write_txn,
                            &mut accounts_cache,
                            &faucet_addr,
                            &to,
                            tzko_amount,
                            tusdc_amount,
                            &rec.tx_id,
                        )?;
                        if !ok {
                            continue;
                        }
                    }
                    PendingAction::Swap {
                        trader,
                        pool_id,
                        token_in,
                        amount_in,
                        token_out,
                        min_amount_out,
                        fee_zek,
                        nonce,
                    } => {
                        let trader_acct =
                            load_account_cached(&write_txn, &mut accounts_cache, &trader)?;
                        if trader_acct.nonce != nonce {
                            continue;
                        }
                        if let Some(summary) = apply_swap_action(
                            &write_txn,
                            &mut accounts_cache,
                            &mut pools_cache,
                            &trader,
                            &protocol_addr,
                            &pool_id,
                            token_in,
                            amount_in,
                            token_out,
                            min_amount_out,
                            fee_zek,
                            &rec.tx_id,
                        )? {
                            rec.swap_details = Some(summary);
                        } else {
                            continue;
                        }
                    }
                }

                rec.status = "confirmed".to_owned();
                rec.block_height = Some(new_height);
                rec.timestamp_unix = ts_unix;
                confirmed.push(rec);
            }

            let total_issued_so_far: u128 = meta.total_issued_zek.parse().unwrap_or(0);
            let remaining_cap = MAX_SUPPLY_ZEK.saturating_sub(total_issued_so_far);
            let block_reward = block_reward_for_height(new_height).min(remaining_cap);
            let new_total_issued = total_issued_so_far.saturating_add(block_reward);

            if block_reward > 0 {
                let mut proto =
                    load_account_cached(&write_txn, &mut accounts_cache, &protocol_addr)?;
                let bal = proto.get_asset(AssetId::TZko).saturating_add(block_reward);
                proto.set_asset(AssetId::TZko, bal);
                accounts_cache.insert(protocol_addr.clone(), proto);
            }

            let pq_tx_count = confirmed.iter().filter(|t| t.pq_verified).count();
            let txs_root = compute_txs_root(&confirmed);
            let new_state_root =
                compute_state_root(&meta.state_root, new_height, &txs_root, block_reward);
            let block_hash = compute_block_hash(
                new_height,
                &meta.tip_hash,
                &new_state_root,
                ts_unix,
                confirmed.len(),
            );

            let summary = BlockSummary {
                height: new_height,
                hash: block_hash.clone(),
                prev_hash: meta.tip_hash.clone(),
                state_root: new_state_root.clone(),
                timestamp_unix: ts_unix,
                tx_count: confirmed.len(),
                pq_tx_count,
                block_reward_zek: block_reward.to_string(),
            };

            let tx_ids: Vec<String> = confirmed.iter().map(|t| t.tx_id.clone()).collect();
            let stored = StoredBlock {
                summary: summary.clone(),
                tx_ids,
            };

            let elapsed_ms = ts_ms.saturating_sub(meta.last_block_time_ms);
            let next_samples = meta.interval_samples.saturating_add(1);
            let new_avg = if meta.interval_samples == 0 {
                elapsed_ms.max(1)
            } else {
                meta.avg_block_time_ms
                    .saturating_mul(meta.interval_samples)
                    .saturating_add(elapsed_ms)
                    / next_samples
            };

            {
                let mut txs_tbl = write_txn
                    .open_table(TXS_TABLE)
                    .map_err(|e| NodeError::Storage(format!("open txs write: {e}")))?;
                let mut order_tbl = write_txn
                    .open_table(TX_ORDER_TABLE)
                    .map_err(|e| NodeError::Storage(format!("open tx_order write: {e}")))?;
                let mut blocks_tbl = write_txn
                    .open_table(BLOCKS_TABLE)
                    .map_err(|e| NodeError::Storage(format!("open blocks write: {e}")))?;
                let mut accounts_tbl = write_txn
                    .open_table(ACCOUNTS_TABLE)
                    .map_err(|e| NodeError::Storage(format!("open accounts write: {e}")))?;
                let mut pools_tbl = write_txn
                    .open_table(POOLS_TABLE)
                    .map_err(|e| NodeError::Storage(format!("open pools write: {e}")))?;
                let mut meta_tbl = write_txn
                    .open_table(META_TABLE)
                    .map_err(|e| NodeError::Storage(format!("open meta write: {e}")))?;

                for rec in &confirmed {
                    let seq = meta.total_txs;
                    put_bincode(&mut txs_tbl, rec.tx_id.as_str(), rec)?;
                    order_tbl
                        .insert(seq, rec.tx_id.as_str())
                        .map_err(|e| NodeError::Storage(format!("write tx_order: {e}")))?;
                    meta.total_txs = meta.total_txs.saturating_add(1);
                    if rec.pq_verified {
                        meta.pq_verified_txs = meta.pq_verified_txs.saturating_add(1);
                    }
                }

                for (addr, acct) in &accounts_cache {
                    put_bincode(&mut accounts_tbl, addr.as_str(), acct)?;
                }
                for (pool_id, pool) in &pools_cache {
                    put_bincode(&mut pools_tbl, pool_id.as_str(), pool)?;
                }

                meta.height = new_height;
                meta.tip_hash = block_hash;
                meta.state_root = new_state_root;
                meta.total_issued_zek = new_total_issued.to_string();
                meta.last_block_time_ms = ts_ms;
                meta.avg_block_time_ms = new_avg;
                meta.interval_samples = next_samples;

                put_bincode(&mut blocks_tbl, new_height, &stored)?;
                put_bincode(&mut meta_tbl, META_KEY, &meta)?;
            }

            write_txn
                .commit()
                .map_err(|e| NodeError::Storage(format!("commit block {new_height}: {e}")))?;
            guard.last_seal_instant = Instant::now();

            (
                BlockDetail {
                    summary,
                    txs: confirmed.clone(),
                },
                confirmed,
            )
        };

        for tx in confirmed_txs {
            let _ = self.events_tx.send(WsEvent::Tx(Box::new(tx)));
        }
        let _ = self.events_tx.send(WsEvent::Block(detail.summary.clone()));

        Ok(Some(detail))
    }

    /// Check whether a background tick should seal a block (non-empty mempool within `2s`,
    /// or idle heartbeat after `heartbeat_interval`).
    #[must_use]
    pub fn should_seal_on_tick(&self, heartbeat_interval: Duration) -> Option<bool> {
        let guard = self.inner.lock();
        if !guard.mempool.is_empty() {
            Some(false)
        } else if guard.last_seal_instant.elapsed() >= heartbeat_interval {
            Some(true)
        } else {
            None
        }
    }
}

/// Spawn the background block sealer using `ZEKKO_HEARTBEAT_SECS` (default `30s`, min `2s`).
///
/// Non-empty mempools are sealed on the 2-second ticker regardless of heartbeat cadence.
pub fn spawn_block_sealer(
    state: NodeState,
    shutdown: tokio::sync::watch::Receiver<bool>,
) -> tokio::task::JoinHandle<()> {
    spawn_block_sealer_with_heartbeat(state, shutdown, heartbeat_interval_from_env())
}

/// Spawn the background block sealer with an explicit idle `heartbeat` interval (clamped to `>= 2s`).
///
/// Non-empty mempools are sealed on the 2-second ticker regardless of `heartbeat`.
pub fn spawn_block_sealer_with_heartbeat(
    state: NodeState,
    mut shutdown: tokio::sync::watch::Receiver<bool>,
    heartbeat: Duration,
) -> tokio::task::JoinHandle<()> {
    let clamped = heartbeat.max(Duration::from_secs(MIN_HEARTBEAT_SECS));
    tokio::spawn(async move {
        let period = Duration::from_secs(2);
        let mut ticker = tokio::time::interval_at(tokio::time::Instant::now() + period, period);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            tokio::select! {
                _ = ticker.tick() => {
                    if let Some(force_heartbeat) = state.should_seal_on_tick(clamped) {
                        if let Err(err) = state.seal_block(force_heartbeat) {
                            tracing::error!(error = %err, "block sealer failed");
                        }
                    }
                }
                changed = shutdown.changed() => {
                    if changed.is_err() || *shutdown.borrow() {
                        break;
                    }
                }
            }
        }
    })
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

fn put_bincode<'k, K: redb::Key + 'static, V: Serialize>(
    table: &mut redb::Table<'_, K, &[u8]>,
    key: impl std::borrow::Borrow<K::SelfType<'k>>,
    val: &V,
) -> Result<(), NodeError> {
    let bytes = bincode::serialize(val)
        .map_err(|e| NodeError::Storage(format!("bincode serialize: {e}")))?;
    table
        .insert(key, bytes.as_slice())
        .map_err(|e| NodeError::Storage(format!("redb insert: {e}")))?;
    Ok(())
}

fn decode_bincode<T: for<'de> Deserialize<'de>>(bytes: &[u8]) -> Result<T, NodeError> {
    bincode::deserialize(bytes).map_err(|e| NodeError::Storage(format!("bincode deserialize: {e}")))
}

fn read_meta(read_txn: &redb::ReadTransaction) -> Result<ChainMeta, NodeError> {
    let tbl = read_txn
        .open_table(META_TABLE)
        .map_err(|e| NodeError::Storage(format!("open meta read: {e}")))?;
    let raw = tbl
        .get(META_KEY)
        .map_err(|e| NodeError::Storage(format!("read meta: {e}")))?
        .ok_or_else(|| NodeError::Storage("missing chain meta".to_owned()))?;
    decode_bincode(raw.value())
}

fn read_account_or_default(
    read_txn: &redb::ReadTransaction,
    addr: &str,
) -> Result<AccountState, NodeError> {
    let tbl = read_txn
        .open_table(ACCOUNTS_TABLE)
        .map_err(|e| NodeError::Storage(format!("open accounts read: {e}")))?;
    match tbl
        .get(addr)
        .map_err(|e| NodeError::Storage(format!("read account {addr}: {e}")))?
    {
        Some(raw) => decode_bincode(raw.value()),
        None => Ok(AccountState {
            nonce: 0,
            tzko: "0".to_owned(),
            tusdc: "0".to_owned(),
            twbtc: "0".to_owned(),
            tx_ids: Vec::new(),
        }),
    }
}

fn load_account_cached(
    write_txn: &redb::WriteTransaction,
    cache: &mut HashMap<String, AccountState>,
    addr: &str,
) -> Result<AccountState, NodeError> {
    if let Some(existing) = cache.get(addr) {
        return Ok(existing.clone());
    }
    let tbl = write_txn
        .open_table(ACCOUNTS_TABLE)
        .map_err(|e| NodeError::Storage(format!("open accounts in write txn: {e}")))?;
    let acct = match tbl
        .get(addr)
        .map_err(|e| NodeError::Storage(format!("read account {addr}: {e}")))?
    {
        Some(raw) => decode_bincode(raw.value())?,
        None => AccountState {
            nonce: 0,
            tzko: "0".to_owned(),
            tusdc: "0".to_owned(),
            twbtc: "0".to_owned(),
            tx_ids: Vec::new(),
        },
    };
    cache.insert(addr.to_owned(), acct.clone());
    Ok(acct)
}

fn load_pool_cached(
    write_txn: &redb::WriteTransaction,
    cache: &mut HashMap<String, AmmPoolState>,
    pool_id: &str,
) -> Result<Option<AmmPoolState>, NodeError> {
    if let Some(existing) = cache.get(pool_id) {
        return Ok(Some(existing.clone()));
    }
    let tbl = write_txn
        .open_table(POOLS_TABLE)
        .map_err(|e| NodeError::Storage(format!("open pools in write txn: {e}")))?;
    let res = match tbl
        .get(pool_id)
        .map_err(|e| NodeError::Storage(format!("read pool {pool_id}: {e}")))?
    {
        Some(raw) => {
            let pool: AmmPoolState = decode_bincode(raw.value())?;
            cache.insert(pool_id.to_owned(), pool.clone());
            Ok(Some(pool))
        }
        None => Ok(None),
    };
    res
}

fn pending_nonce_count(mempool: &[MempoolEntry], addr: &str) -> u64 {
    let count = mempool
        .iter()
        .filter(|e| match &e.action {
            PendingAction::Transfer { from, .. } => from == addr,
            PendingAction::Swap { trader, .. } => trader == addr,
            PendingAction::Faucet { .. } => false,
        })
        .count();
    u64::try_from(count).unwrap_or(u64::MAX)
}

fn available_balances(
    acct: &AccountState,
    mempool: &[MempoolEntry],
    addr: &str,
    asset: AssetId,
) -> (u128, u128) {
    let mut tzko_avail = acct.get_asset(AssetId::TZko);
    let mut asset_avail = acct.get_asset(asset);

    for entry in mempool {
        match &entry.action {
            PendingAction::Transfer {
                from,
                asset: tx_asset,
                amount,
                fee_zek,
                ..
            } if from == addr => {
                tzko_avail = tzko_avail.saturating_sub(*fee_zek);
                if *tx_asset == AssetId::TZko {
                    tzko_avail = tzko_avail.saturating_sub(*amount);
                }
                if *tx_asset == asset {
                    asset_avail = asset_avail.saturating_sub(*amount);
                }
            }
            PendingAction::Faucet {
                tzko_amount,
                tusdc_amount,
                ..
            } if addr == faucet_treasury_address().to_bech32m() => {
                tzko_avail = tzko_avail.saturating_sub(*tzko_amount);
                if asset == AssetId::TUsdc {
                    asset_avail = asset_avail.saturating_sub(*tusdc_amount);
                }
            }
            PendingAction::Swap {
                trader,
                token_in,
                amount_in,
                fee_zek,
                ..
            } if trader == addr => {
                tzko_avail = tzko_avail.saturating_sub(*fee_zek);
                if *token_in == AssetId::TZko {
                    tzko_avail = tzko_avail.saturating_sub(*amount_in);
                }
                if *token_in == asset {
                    asset_avail = asset_avail.saturating_sub(*amount_in);
                }
            }
            _ => {}
        }
    }

    (tzko_avail, asset_avail)
}

#[allow(clippy::too_many_arguments)]
fn apply_transfer_action(
    write_txn: &redb::WriteTransaction,
    accounts: &mut HashMap<String, AccountState>,
    from: &str,
    to: &str,
    protocol_addr: &str,
    asset: AssetId,
    amount: u128,
    fee_zek: u128,
    tx_id: &str,
) -> Result<bool, NodeError> {
    let mut from_acct = load_account_cached(write_txn, accounts, from)?;
    let tzko_bal = from_acct.get_asset(AssetId::TZko);
    if asset == AssetId::TZko {
        let Some(total) = amount.checked_add(fee_zek) else {
            return Ok(false);
        };
        if tzko_bal < total {
            return Ok(false);
        }
        from_acct.set_asset(AssetId::TZko, tzko_bal - total);
    } else {
        let asset_bal = from_acct.get_asset(asset);
        if tzko_bal < fee_zek || asset_bal < amount {
            return Ok(false);
        }
        from_acct.set_asset(AssetId::TZko, tzko_bal - fee_zek);
        from_acct.set_asset(asset, asset_bal - amount);
    }
    from_acct.nonce = from_acct.nonce.saturating_add(1);
    from_acct.tx_ids.push(tx_id.to_owned());
    accounts.insert(from.to_owned(), from_acct);

    let mut to_acct = load_account_cached(write_txn, accounts, to)?;
    let to_new = to_acct.get_asset(asset).saturating_add(amount);
    to_acct.set_asset(asset, to_new);
    if to != from {
        to_acct.tx_ids.push(tx_id.to_owned());
    }
    accounts.insert(to.to_owned(), to_acct);

    if fee_zek > 0 {
        let mut proto = load_account_cached(write_txn, accounts, protocol_addr)?;
        let proto_new = proto.get_asset(AssetId::TZko).saturating_add(fee_zek);
        proto.set_asset(AssetId::TZko, proto_new);
        accounts.insert(protocol_addr.to_owned(), proto);
    }

    Ok(true)
}

fn apply_faucet_action(
    write_txn: &redb::WriteTransaction,
    accounts: &mut HashMap<String, AccountState>,
    faucet_addr: &str,
    to: &str,
    tzko_amount: u128,
    tusdc_amount: u128,
    tx_id: &str,
) -> Result<bool, NodeError> {
    let mut faucet = load_account_cached(write_txn, accounts, faucet_addr)?;
    let f_tzko = faucet.get_asset(AssetId::TZko);
    let f_tusdc = faucet.get_asset(AssetId::TUsdc);
    if f_tzko < tzko_amount || f_tusdc < tusdc_amount {
        return Ok(false);
    }
    faucet.set_asset(AssetId::TZko, f_tzko - tzko_amount);
    faucet.set_asset(AssetId::TUsdc, f_tusdc - tusdc_amount);
    faucet.tx_ids.push(tx_id.to_owned());
    accounts.insert(faucet_addr.to_owned(), faucet);

    let mut to_acct = load_account_cached(write_txn, accounts, to)?;
    to_acct.set_asset(
        AssetId::TZko,
        to_acct.get_asset(AssetId::TZko).saturating_add(tzko_amount),
    );
    to_acct.set_asset(
        AssetId::TUsdc,
        to_acct
            .get_asset(AssetId::TUsdc)
            .saturating_add(tusdc_amount),
    );
    to_acct.tx_ids.push(tx_id.to_owned());
    accounts.insert(to.to_owned(), to_acct);

    Ok(true)
}

#[allow(clippy::too_many_arguments)]
fn apply_swap_action(
    write_txn: &redb::WriteTransaction,
    accounts: &mut HashMap<String, AccountState>,
    pools: &mut HashMap<String, AmmPoolState>,
    trader: &str,
    protocol_addr: &str,
    pool_id: &str,
    token_in: AssetId,
    amount_in: u128,
    token_out: AssetId,
    min_amount_out: u128,
    fee_zek: u128,
    tx_id: &str,
) -> Result<Option<SwapSummary>, NodeError> {
    let Some(mut pool) = load_pool_cached(write_txn, pools, pool_id)? else {
        return Ok(None);
    };
    let asset_a = AssetId::parse(&pool.token_a)?;
    let asset_b = AssetId::parse(&pool.token_b)?;

    let (is_a_to_b, reserve_in, reserve_out) = if token_in == asset_a && token_out == asset_b {
        (
            true,
            pool.reserve_a.parse::<u128>().unwrap_or(0),
            pool.reserve_b.parse::<u128>().unwrap_or(0),
        )
    } else if token_in == asset_b && token_out == asset_a {
        (
            false,
            pool.reserve_b.parse::<u128>().unwrap_or(0),
            pool.reserve_a.parse::<u128>().unwrap_or(0),
        )
    } else {
        return Ok(None);
    };

    if amount_in == 0 || reserve_in == 0 || reserve_out == 0 {
        return Ok(None);
    }

    let fee_bps = u128::from(pool.fee_bps);
    let fee_amount = amount_in
        .checked_mul(fee_bps)
        .map(|v| v / 10_000)
        .unwrap_or(0);
    let amount_in_after_fee = amount_in.saturating_sub(fee_amount);
    let numerator = amount_in_after_fee
        .checked_mul(reserve_out)
        .ok_or_else(|| NodeError::SwapFailed("reserve multiplication overflow".to_owned()))?;
    let denominator = reserve_in
        .checked_add(amount_in_after_fee)
        .ok_or_else(|| NodeError::SwapFailed("reserve addition overflow".to_owned()))?;
    if denominator == 0 {
        return Ok(None);
    }
    let amount_out = numerator / denominator;
    if amount_out == 0 || amount_out < min_amount_out || amount_out >= reserve_out {
        return Ok(None);
    }

    let mut acct = load_account_cached(write_txn, accounts, trader)?;
    let tzko_bal = acct.get_asset(AssetId::TZko);
    if token_in == AssetId::TZko {
        let Some(total) = amount_in.checked_add(fee_zek) else {
            return Ok(None);
        };
        if tzko_bal < total {
            return Ok(None);
        }
        acct.set_asset(AssetId::TZko, tzko_bal - total);
    } else {
        let in_bal = acct.get_asset(token_in);
        if tzko_bal < fee_zek || in_bal < amount_in {
            return Ok(None);
        }
        acct.set_asset(AssetId::TZko, tzko_bal - fee_zek);
        acct.set_asset(token_in, in_bal - amount_in);
    }

    acct.set_asset(
        token_out,
        acct.get_asset(token_out).saturating_add(amount_out),
    );
    acct.nonce = acct.nonce.saturating_add(1);
    acct.tx_ids.push(tx_id.to_owned());
    accounts.insert(trader.to_owned(), acct);

    let new_reserve_in = reserve_in.saturating_add(amount_in);
    let new_reserve_out = reserve_out.saturating_sub(amount_out);
    if is_a_to_b {
        pool.reserve_a = new_reserve_in.to_string();
        pool.reserve_b = new_reserve_out.to_string();
        let vol = pool.volume_a.parse::<u128>().unwrap_or(0);
        pool.volume_a = vol.saturating_add(amount_in).to_string();
    } else {
        pool.reserve_b = new_reserve_in.to_string();
        pool.reserve_a = new_reserve_out.to_string();
        let vol = pool.volume_a.parse::<u128>().unwrap_or(0);
        pool.volume_a = vol.saturating_add(amount_out).to_string();
    }
    pool.swap_count = pool.swap_count.saturating_add(1);
    pools.insert(pool_id.to_owned(), pool);

    if fee_zek > 0 {
        let mut proto = load_account_cached(write_txn, accounts, protocol_addr)?;
        proto.set_asset(
            AssetId::TZko,
            proto.get_asset(AssetId::TZko).saturating_add(fee_zek),
        );
        accounts.insert(protocol_addr.to_owned(), proto);
    }

    Ok(Some(SwapSummary {
        pool_id: pool_id.to_owned(),
        token_in: token_in.symbol().to_owned(),
        amount_in: amount_in.to_string(),
        token_out: token_out.symbol().to_owned(),
        amount_out: amount_out.to_string(),
        fee_amount: fee_amount.to_string(),
    }))
}

fn compute_txs_root(txs: &[TxRecord]) -> String {
    let mut hasher = blake3::Hasher::new();
    hasher.update(b"ZEKKO_TXS_ROOT_v1");
    hasher.update(&(txs.len() as u64).to_le_bytes());
    for tx in txs {
        hasher.update(tx.tx_id.as_bytes());
    }
    Hash(*hasher.finalize().as_bytes()).to_hex()
}

fn compute_state_root(prev_root: &str, height: u64, txs_root: &str, reward: u128) -> String {
    let mut hasher = blake3::Hasher::new();
    hasher.update(b"ZEKKO_STATE_ROOT_v1");
    hasher.update(prev_root.as_bytes());
    hasher.update(&height.to_le_bytes());
    hasher.update(txs_root.as_bytes());
    hasher.update(&reward.to_le_bytes());
    Hash(*hasher.finalize().as_bytes()).to_hex()
}

fn compute_block_hash(
    height: u64,
    prev_hash: &str,
    state_root: &str,
    ts_unix: u64,
    tx_count: usize,
) -> String {
    let mut hasher = blake3::Hasher::new();
    hasher.update(b"ZEKKO_BLOCK_HASH_v1");
    hasher.update(&height.to_le_bytes());
    hasher.update(prev_hash.as_bytes());
    hasher.update(state_root.as_bytes());
    hasher.update(&ts_unix.to_le_bytes());
    hasher.update(&(tx_count as u64).to_le_bytes());
    Hash(*hasher.finalize().as_bytes()).to_hex()
}
