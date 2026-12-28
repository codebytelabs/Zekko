// SPDX-License-Identifier: MIT OR Apache-2.0
//! Persistent `redb`-backed testnet ledger state, mempool, and block sealer.
//!
//! Stores chain metadata, blocks, full signed [`TxRecord`] entries (including raw
//! [`HybridEnvelope`] bytes), per-address multi-asset balances and nonces, and
//! initial AMM liquidity pool reserves inside a single `redb` database file.

use crate::amm::verify_and_parse_swap_intent;
use crate::genesis::{
    block_domain_for_chain, faucet_domain_for_chain, load_or_create_sealer_key,
    swap_domain_for_chain, tx_domain_for_chain, GenesisConfig, GenesisResponse, GenesisSealer,
    TESTNET_1_CHAIN_ID,
};
use crate::tx::{
    build_tx_record, compute_tx_id, normalize_asset_symbol, normalize_pool_id, normalize_tx_record,
    verify_and_parse_transfer_tx_for_chain, verify_post_quantum_envelope, AssetId, SwapSummary,
    TxRecord, TxValidationError, USDC_UNITS_PER_TOKEN, WBTC_UNITS_PER_TOKEN,
};
use parking_lot::Mutex;
use redb::{Database, ReadableTable, TableDefinition};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use thiserror::Error;
use tokio::sync::broadcast;
use zekko_crypto::agility::verify_envelope;
use zekko_crypto::signer::{AuditedSigner, HybridSigner, InMemoryHybridSigner};
use zekko_types::{
    Address, Hash, HybridEnvelope, GENESIS_REWARD_ZEK, HALVING_INTERVAL, MAX_HALVINGS,
    MAX_SUPPLY_ZEK, ZEK_PER_ZKO,
};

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
const MIGRATION_FAUCET_1M_KEY: &str = "migration_faucet_1m_v1";
const GENESIS_JSON_KEY: &str = "genesis_json_v1";
const GENESIS_HASH_KEY: &str = "genesis_hash_v1";
const PINNED_SEALER_KEY: &str = "pinned_sealer_v1";

/// Genesis Faucet Treasury allocation: `10,000,000,000 ZKO` (`10,000` drips).
pub const GENESIS_FAUCET_ZKO: u128 = 10_000_000_000 * ZEK_PER_ZKO;

/// Genesis Faucet Treasury allocation: `50,000,000 USDC` (`10,000` drips).
pub const GENESIS_FAUCET_USDC: u128 = 50_000_000 * USDC_UNITS_PER_TOKEN;

/// Genesis Faucet Treasury allocation: `1,000 WBTC`.
pub const GENESIS_FAUCET_WBTC: u128 = 1_000 * WBTC_UNITS_PER_TOKEN;

/// Genesis AMM `ZKO-USDC` pool initial `ZKO` reserve (`500,000,000 ZKO`).
pub const GENESIS_POOL_USDC_ZKO: u128 = 500_000_000 * ZEK_PER_ZKO;

/// Genesis AMM `ZKO-USDC` pool initial `USDC` reserve (`2,500,000 USDC`).
///
/// Sets spot price to `0.005 USDC/ZKO` (`1,000,000 ZKO` == `5,000 USDC`).
pub const GENESIS_POOL_USDC_USDC: u128 = 2_500_000 * USDC_UNITS_PER_TOKEN;

/// Genesis AMM `ZKO-WBTC` pool initial `ZKO` reserve (`500,000,000 ZKO`).
pub const GENESIS_POOL_WBTC_ZKO: u128 = 500_000_000 * ZEK_PER_ZKO;

/// Genesis AMM `ZKO-WBTC` pool initial `WBTC` reserve (`50 WBTC`).
pub const GENESIS_POOL_WBTC_WBTC: u128 = 50 * WBTC_UNITS_PER_TOKEN;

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

/// Compute exact 256-bit unsigned product `a * b` as `(hi, lo)`.
#[must_use]
pub(crate) fn mul_u128_wide(a: u128, b: u128) -> (u128, u128) {
    let mask = u128::from(u64::MAX);
    let a_lo = a & mask;
    let a_hi = a >> 64;
    let b_lo = b & mask;
    let b_hi = b >> 64;

    let p0 = a_lo * b_lo;
    let p1 = a_lo * b_hi;
    let p2 = a_hi * b_lo;
    let p3 = a_hi * b_hi;

    let mid = (p0 >> 64) + (p1 & mask) + (p2 & mask);
    let lo = (p0 & mask) | (mid << 64);
    let hi = p3 + (p1 >> 64) + (p2 >> 64) + (mid >> 64);
    (hi, lo)
}

/// Compute `floor((a * b) / denom)` using exact 256-bit intermediate arithmetic.
///
/// Returns `None` only if `denom == 0` or the final quotient exceeds `u128::MAX`.
#[must_use]
pub fn mul_div_u128(a: u128, b: u128, denom: u128) -> Option<u128> {
    if denom == 0 {
        return None;
    }
    let (hi, lo) = mul_u128_wide(a, b);
    if hi == 0 {
        return Some(lo / denom);
    }
    if hi >= denom {
        return None;
    }
    let mut rem = hi;
    let mut quot = lo;
    for _ in 0..128 {
        let rem_msb = (rem >> 127) != 0;
        rem = (rem << 1) | (quot >> 127);
        quot <<= 1;
        if rem_msb || rem >= denom {
            rem = rem.wrapping_sub(denom);
            quot |= 1;
        }
    }
    Some(quot)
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
    /// Balance of `ZKO` in `zek` (`10^-18 ZKO`) as decimal string.
    #[serde(alias = "tzko")]
    pub zko: String,
    /// Balance of `USDC` in base units (`10^-6 USDC`) as decimal string.
    #[serde(alias = "tusdc")]
    pub usdc: String,
    /// Balance of `WBTC` in base units (`10^-8 WBTC`) as decimal string.
    #[serde(alias = "twbtc")]
    pub wbtc: String,
    /// Chronological list of transaction IDs involving this address.
    pub tx_ids: Vec<String>,
}

impl AccountState {
    fn get_asset(&self, asset: AssetId) -> u128 {
        let s = match asset {
            AssetId::Zko => &self.zko,
            AssetId::Usdc => &self.usdc,
            AssetId::Wbtc => &self.wbtc,
        };
        s.parse::<u128>().unwrap_or(0)
    }

    fn set_asset(&mut self, asset: AssetId, val: u128) {
        let s = val.to_string();
        match asset {
            AssetId::Zko => self.zko = s,
            AssetId::Usdc => self.usdc = s,
            AssetId::Wbtc => self.wbtc = s,
        }
    }
}

/// Persisted constant-product AMM liquidity pool state (`x * y = k`).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct AmmPoolState {
    /// Canonical pool identifier (e.g. `"ZKO-USDC"`).
    pub pool_id: String,
    /// Base token symbol (`"ZKO"`).
    pub token_a: String,
    /// Quote token symbol (`"USDC"` or `"WBTC"`).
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
    /// 64-char hex BLAKE3 state commitment after executing this block.
    pub state_root: String,
    /// UNIX timestamp (seconds) when sealed.
    pub timestamp_unix: u64,
    /// Number of transactions included in this block.
    pub tx_count: usize,
    /// Number of post-quantum-verified transactions in this block.
    pub pq_tx_count: usize,
    /// Block reward minted in `zek` (decimal string).
    pub block_reward_zek: String,
    /// Hex-encoded canonical tagged sealer public key (`scheme_id || classical_pk || pq_pk`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sealer_pubkey: Option<String>,
    /// Post-quantum hybrid signature envelope over `{chain_id}:block:v1` + block header hash.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sealer_sig: Option<HybridEnvelope>,
}

/// Legacy pre-S1 `BlockSummary` without sealer signature fields (used for bincode fallback reads).
#[derive(Clone, Debug, Deserialize)]
struct LegacyBlockSummary {
    height: u64,
    hash: String,
    prev_hash: String,
    state_root: String,
    timestamp_unix: u64,
    tx_count: usize,
    pq_tx_count: usize,
    block_reward_zek: String,
}

#[derive(Clone, Debug, Deserialize)]
struct LegacyStoredBlock {
    summary: LegacyBlockSummary,
    tx_ids: Vec<String>,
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

/// Response returned by `GET /v1/sync/blocks`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SyncBlocksResponse {
    /// Full blocks in ascending height order.
    pub blocks: Vec<BlockDetail>,
    /// Current chain tip height on the responding node.
    pub tip_height: u64,
}

fn default_role_leader() -> String {
    "leader".to_owned()
}

/// Network-wide chain summary returned by `GET /v1/info` and `zekko_chainInfo`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct ChainInfo {
    /// Canonical chain identifier (e.g. `"zekko-testnet-2"`).
    pub chain_id: String,
    /// Human-readable chain name.
    pub chain_name: String,
    /// Hex-encoded BLAKE3 hash of the canonical genesis JSON.
    #[serde(default)]
    pub genesis_hash: String,
    /// Node role (`"leader"` or `"follower"`).
    #[serde(default = "default_role_leader")]
    pub role: String,
    /// Leader RPC URL when running in follower mode.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub follow_url: Option<String>,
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
    /// Remaining `ZKO` in the Faucet Treasury (in `zek`, decimal string).
    pub faucet_treasury_zek: String,
}

/// Per-asset account balance map returned in [`AddressSummary`].
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct AddressBalances {
    /// `ZKO` balance in `zek` (`10^-18 ZKO`, decimal string).
    #[serde(rename = "ZKO", alias = "tZKO")]
    pub zko: String,
    /// `USDC` balance in base units (`10^-6 USDC`, decimal string).
    #[serde(rename = "USDC", alias = "tUSDC")]
    pub usdc: String,
    /// `WBTC` balance in base units (`10^-8 WBTC`, decimal string).
    #[serde(rename = "WBTC", alias = "tWBTC")]
    pub wbtc: String,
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
#[allow(clippy::large_enum_variant)]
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
        /// `ZKO` amount in `zek`.
        zko_amount: u128,
        /// `USDC` amount in base units.
        usdc_amount: u128,
    },
    /// Client-signed AMM swap against an on-chain constant-product pool.
    Swap {
        /// Trader address string.
        trader: String,
        /// Pool identifier (e.g. `"ZKO-USDC"`).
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

    /// Block or snapshot verification failed during follower sync or import.
    #[error("block verification failed: {0}")]
    VerificationFailed(String),

    /// Write rejected because this node is running in read-only follower mode.
    #[error("node is a read-only follower; submit writes to the leader at {0}")]
    ReadOnlyFollower(String),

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

/// Thread-safe, `redb`-persistent testnet node state shared by RPC handlers, the block sealer,
/// and the verifying follower sync loop.
#[derive(Clone)]
pub struct NodeState {
    inner: Arc<Mutex<NodeInner>>,
    events_tx: broadcast::Sender<WsEvent>,
    started_at: Instant,
    genesis: Arc<GenesisConfig>,
    genesis_hash: Arc<String>,
    sealer_signer: Option<Arc<AuditedSigner<InMemoryHybridSigner>>>,
    sealer_descriptor: Option<Arc<GenesisSealer>>,
    follow_url: Option<Arc<String>>,
}

impl std::fmt::Debug for NodeState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NodeState")
            .field("chain_id", &self.genesis.chain_id)
            .field("genesis_hash", &self.genesis_hash)
            .field("is_follower", &self.follow_url.is_some())
            .field("uptime_secs", &self.started_at.elapsed().as_secs())
            .finish_non_exhaustive()
    }
}

impl NodeState {
    /// Open or create a persistent `redb` database at `db_path` using the default
    /// `zekko-testnet-2` genesis configuration and persistent `<data_dir>/sealer.key`.
    ///
    /// Never runs legacy `zekko-testnet-1` migrations.
    pub fn open(db_path: impl AsRef<Path>) -> Result<Self, NodeError> {
        Self::open_inner(db_path, GenesisConfig::testnet_2(None), None, false)
    }

    /// Open or create a persistent `redb` database using the legacy `zekko-testnet-1`
    /// genesis configuration and migration path (migration tests only).
    #[cfg(test)]
    pub(crate) fn open_legacy_testnet_1(db_path: impl AsRef<Path>) -> Result<Self, NodeError> {
        Self::open_inner(db_path, GenesisConfig::testnet_1(), None, true)
    }

    /// Open an existing `redb` database strictly for read-only snapshot export.
    ///
    /// Never creates missing directories or database files, never creates or checks a
    /// local `sealer.key`, never executes write transactions or migrations, and fails
    /// closed if an explicit `genesis_override` does not match the database genesis.
    pub fn open_for_export(
        db_path: impl AsRef<Path>,
        genesis_override: Option<GenesisConfig>,
    ) -> Result<Self, NodeError> {
        let path = db_path.as_ref();
        let db = Database::open(path).map_err(|e| {
            NodeError::Storage(format!("open redb read-only {}: {e}", path.display()))
        })?;

        let (resolved_genesis, resolved_hash) = {
            let read_txn = db
                .begin_read()
                .map_err(|e| NodeError::Storage(format!("begin read: {e}")))?;
            let meta_tbl = read_txn
                .open_table(META_TABLE)
                .map_err(|e| NodeError::Storage(format!("open meta table: {e}")))?;
            let stored_genesis_json = meta_tbl
                .get(GENESIS_JSON_KEY)
                .map_err(|e| NodeError::Storage(format!("read genesis json: {e}")))?
                .map(|v| v.value().to_vec());
            let stored_genesis_hash = meta_tbl
                .get(GENESIS_HASH_KEY)
                .map_err(|e| NodeError::Storage(format!("read genesis hash: {e}")))?
                .map(|v| {
                    std::str::from_utf8(v.value())
                        .map(str::to_owned)
                        .map_err(|e| NodeError::Storage(format!("decode genesis hash: {e}")))
                })
                .transpose()?;

            let (cfg, computed_hash) = if let Some(raw_json) = stored_genesis_json {
                let parsed: GenesisConfig = serde_json::from_slice(&raw_json)
                    .map_err(|e| NodeError::Storage(format!("decode stored genesis json: {e}")))?;
                let canonical = parsed.canonicalize();
                let hash = canonical.genesis_hash()?;
                if let Some(ref stored_hash) = stored_genesis_hash {
                    if stored_hash != &hash {
                        return Err(NodeError::VerificationFailed(format!(
                            "database genesis_hash `{stored_hash}` does not match stored genesis JSON `{hash}`"
                        )));
                    }
                }
                (canonical, hash)
            } else {
                let fallback = genesis_override
                    .clone()
                    .unwrap_or_else(GenesisConfig::testnet_1)
                    .canonicalize();
                let hash = fallback.genesis_hash()?;
                if let Some(ref stored_hash) = stored_genesis_hash {
                    if stored_hash != &hash {
                        return Err(NodeError::VerificationFailed(format!(
                            "database genesis_hash `{stored_hash}` does not match genesis `{hash}`"
                        )));
                    }
                }
                (fallback, hash)
            };

            if let Some(ov) = genesis_override {
                let ov_canonical = ov.canonicalize();
                let ov_hash = ov_canonical.genesis_hash()?;
                if ov_hash != computed_hash {
                    return Err(NodeError::VerificationFailed(format!(
                        "configured genesis_hash `{ov_hash}` does not match database `{computed_hash}`"
                    )));
                }
            }

            (cfg, computed_hash)
        };

        let (events_tx, _) = broadcast::channel(16);
        Ok(Self {
            inner: Arc::new(Mutex::new(NodeInner {
                db,
                mempool: Vec::new(),
                mempool_ids: HashSet::new(),
                last_seal_instant: Instant::now(),
            })),
            events_tx,
            started_at: Instant::now(),
            genesis: Arc::new(resolved_genesis),
            genesis_hash: Arc::new(resolved_hash),
            sealer_signer: None,
            sealer_descriptor: None,
            follow_url: Some(Arc::new("export://read-only".to_owned())),
        })
    }

    /// Open or create a persistent `redb` database initialized with an explicit
    /// [`GenesisConfig`] and persistent `<data_dir>/sealer.key` (leader mode).
    ///
    /// Refuses to open an existing database created with a different `genesis_hash`.
    /// Never runs legacy `zekko-testnet-1` migrations.
    pub fn open_with_genesis(
        db_path: impl AsRef<Path>,
        genesis: GenesisConfig,
    ) -> Result<Self, NodeError> {
        Self::open_inner(db_path, genesis, None, false)
    }

    /// Open or create a persistent `redb` database in read-only verifying follower mode.
    ///
    /// Followers never generate or require a local `sealer.key`, reject all write
    /// submissions with [`NodeError::ReadOnlyFollower`], and verify every block against
    /// `genesis` before committing.
    pub fn open_follower(
        db_path: impl AsRef<Path>,
        genesis: GenesisConfig,
        follow_url: impl Into<String>,
    ) -> Result<Self, NodeError> {
        let url = follow_url.into().trim_end_matches('/').to_owned();
        Self::open_inner(db_path, genesis, Some(url), false)
    }

    fn open_inner(
        db_path: impl AsRef<Path>,
        genesis: GenesisConfig,
        follow_url: Option<String>,
        allow_legacy_migrations: bool,
    ) -> Result<Self, NodeError> {
        let canonical_genesis = genesis.canonicalize();
        let genesis_hash = canonical_genesis.genesis_hash()?;

        let path = db_path.as_ref();
        let data_dir = match path.parent() {
            Some(parent) if !parent.as_os_str().is_empty() => parent,
            _ => Path::new("."),
        };
        if !data_dir.as_os_str().is_empty() {
            std::fs::create_dir_all(data_dir)
                .map_err(|e| NodeError::Storage(format!("create data dir: {e}")))?;
        }

        let (sealer_signer, sealer_descriptor) = if follow_url.is_none() {
            let (kp, desc) = load_or_create_sealer_key(data_dir)?;
            if let Some(ref pinned) = canonical_genesis.sealer_pubkey {
                if pinned != &desc {
                    return Err(NodeError::VerificationFailed(format!(
                        "local sealer.key ({}) does not match genesis sealer_pubkey ({})",
                        desc.key_id_hex, pinned.key_id_hex
                    )));
                }
            }
            let signer = Arc::new(AuditedSigner::new(InMemoryHybridSigner::from_keypair(kp)));
            (Some(signer), Some(Arc::new(desc)))
        } else {
            (None, None)
        };

        let db = Database::create(path)
            .map_err(|e| NodeError::Storage(format!("open redb {}: {e}", path.display())))?;

        Self::init_tables_and_genesis(
            &db,
            &canonical_genesis,
            &genesis_hash,
            sealer_signer.as_deref(),
            sealer_descriptor.as_deref(),
            allow_legacy_migrations,
        )?;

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
            genesis: Arc::new(canonical_genesis),
            genesis_hash: Arc::new(genesis_hash),
            sealer_signer,
            sealer_descriptor,
            follow_url: follow_url.map(Arc::new),
        })
    }

    fn init_tables_and_genesis(
        db: &Database,
        genesis: &GenesisConfig,
        genesis_hash: &str,
        sealer_signer: Option<&AuditedSigner<InMemoryHybridSigner>>,
        sealer_descriptor: Option<&GenesisSealer>,
        allow_legacy_migrations: bool,
    ) -> Result<(), NodeError> {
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
            let ts_unix = genesis.genesis_timestamp_unix;
            let ts_ms = now_ms();

            let mut accounts: BTreeMap<String, AccountState> = BTreeMap::new();
            let (f_zko, f_usdc, f_wbtc) = genesis.faucet_treasury.parse_balances()?;
            accounts.insert(
                genesis.faucet_treasury.address.clone(),
                AccountState {
                    nonce: 0,
                    zko: f_zko.to_string(),
                    usdc: f_usdc.to_string(),
                    wbtc: f_wbtc.to_string(),
                    tx_ids: Vec::new(),
                },
            );
            let (p_zko, p_usdc, p_wbtc) = genesis.protocol_treasury.parse_balances()?;
            accounts.insert(
                genesis.protocol_treasury.address.clone(),
                AccountState {
                    nonce: 0,
                    zko: p_zko.to_string(),
                    usdc: p_usdc.to_string(),
                    wbtc: p_wbtc.to_string(),
                    tx_ids: Vec::new(),
                },
            );
            for alloc in &genesis.extra_allocations {
                let (zko, usdc, wbtc) = alloc.parse_balances()?;
                accounts.insert(
                    alloc.address.clone(),
                    AccountState {
                        nonce: 0,
                        zko: zko.to_string(),
                        usdc: usdc.to_string(),
                        wbtc: wbtc.to_string(),
                        tx_ids: Vec::new(),
                    },
                );
            }

            let mut pools: BTreeMap<String, AmmPoolState> = BTreeMap::new();
            for gp in &genesis.pools {
                pools.insert(
                    gp.pool_id.clone(),
                    AmmPoolState {
                        pool_id: gp.pool_id.clone(),
                        token_a: AssetId::parse(&gp.token_a)?.symbol().to_owned(),
                        token_b: AssetId::parse(&gp.token_b)?.symbol().to_owned(),
                        reserve_a: gp.reserve_a.trim().to_owned(),
                        reserve_b: gp.reserve_b.trim().to_owned(),
                        fee_bps: gp.fee_bps,
                        volume_a: "0".to_owned(),
                        swap_count: 0,
                    },
                );
            }

            let genesis_total_issued = genesis.total_initial_issued_zek()?.min(MAX_SUPPLY_ZEK);
            let state_root =
                compute_state_commitment(&accounts, &pools, genesis_total_issued, 0, 0);
            let txs_root = compute_txs_root(&[]);
            let block_hash =
                compute_block_hash(0, &Hash::ZERO.to_hex(), &state_root, &txs_root, ts_unix, 0);

            let (sealer_pubkey, sealer_sig) =
                if let (Some(signer), Some(desc)) = (sealer_signer, sealer_descriptor) {
                    let domain = block_domain_for_chain(&genesis.chain_id);
                    let sig = signer
                        .sign_envelope(&domain, block_hash.as_bytes())
                        .map_err(|e| NodeError::Storage(format!("sign genesis block: {e}")))?;
                    (Some(desc.to_pubkey_hex()?), Some(sig))
                } else {
                    (None, None)
                };

            let genesis_summary = BlockSummary {
                height: 0,
                hash: block_hash.clone(),
                prev_hash: Hash::ZERO.to_hex(),
                state_root: state_root.clone(),
                timestamp_unix: ts_unix,
                tx_count: 0,
                pq_tx_count: 0,
                block_reward_zek: p_zko.to_string(),
                sealer_pubkey,
                sealer_sig,
            };

            let stored_genesis = StoredBlock {
                summary: genesis_summary,
                tx_ids: Vec::new(),
            };

            let meta = ChainMeta {
                height: 0,
                tip_hash: block_hash,
                state_root,
                total_issued_zek: genesis_total_issued.to_string(),
                total_txs: 0,
                pq_verified_txs: 0,
                last_block_time_ms: ts_ms,
                avg_block_time_ms: 2_000,
                interval_samples: 0,
            };

            let genesis_json = genesis.canonical_json_bytes()?;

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
                meta_tbl
                    .insert(GENESIS_JSON_KEY, genesis_json.as_slice())
                    .map_err(|e| NodeError::Storage(format!("write genesis json: {e}")))?;
                meta_tbl
                    .insert(GENESIS_HASH_KEY, genesis_hash.as_bytes())
                    .map_err(|e| NodeError::Storage(format!("write genesis hash: {e}")))?;
                if let Some(pinned) = genesis.sealer_pubkey.as_ref().or(sealer_descriptor) {
                    put_bincode(&mut meta_tbl, PINNED_SEALER_KEY, pinned)?;
                }
                if allow_legacy_migrations {
                    meta_tbl
                        .insert(MIGRATION_FAUCET_1M_KEY, b"1".as_slice())
                        .map_err(|e| NodeError::Storage(format!("write migration marker: {e}")))?;
                }
                put_bincode(&mut blocks_tbl, 0u64, &stored_genesis)?;
                for (addr, acct) in &accounts {
                    put_bincode(&mut accounts_tbl, addr.as_str(), acct)?;
                }
                for (pool_id, pool) in &pools {
                    put_bincode(&mut pools_tbl, pool_id.as_str(), pool)?;
                }
            }
        } else {
            // Validate stored genesis identity if present.
            {
                let meta_tbl = write_txn
                    .open_table(META_TABLE)
                    .map_err(|e| NodeError::Storage(format!("open meta check: {e}")))?;
                if let Some(stored_hash_raw) = meta_tbl
                    .get(GENESIS_HASH_KEY)
                    .map_err(|e| NodeError::Storage(format!("read genesis hash: {e}")))?
                {
                    let stored_hash = std::str::from_utf8(stored_hash_raw.value())
                        .map_err(|e| NodeError::Storage(format!("decode genesis hash: {e}")))?;
                    if stored_hash != genesis_hash {
                        return Err(NodeError::VerificationFailed(format!(
                            "database genesis_hash `{stored_hash}` does not match configured `{genesis_hash}`"
                        )));
                    }
                }
                if let Some(desc) = sealer_descriptor {
                    if let Some(pinned_raw) = meta_tbl
                        .get(PINNED_SEALER_KEY)
                        .map_err(|e| NodeError::Storage(format!("read pinned sealer: {e}")))?
                    {
                        let pinned: GenesisSealer = decode_bincode(pinned_raw.value())?;
                        if &pinned != desc {
                            return Err(NodeError::VerificationFailed(format!(
                                "local sealer.key ({}) does not match database pinned sealer ({})",
                                desc.key_id_hex, pinned.key_id_hex
                            )));
                        }
                    }
                }
            }

            if allow_legacy_migrations && genesis.chain_id == TESTNET_1_CHAIN_ID {
                migrate_legacy_pools(&write_txn)?;
                migrate_faucet_1m_v1(&write_txn)?;
            }
        }

        write_txn
            .commit()
            .map_err(|e| NodeError::Storage(format!("commit genesis: {e}")))?;
        Ok(())
    }

    /// Active chain identifier (e.g. `"zekko-testnet-2"`).
    #[must_use]
    pub fn chain_id(&self) -> &str {
        &self.genesis.chain_id
    }

    /// Human-readable chain name.
    #[must_use]
    pub fn chain_name(&self) -> &str {
        &self.genesis.chain_name
    }

    /// Canonical genesis hash (lowercase hex BLAKE3 digest of canonical genesis JSON).
    #[must_use]
    pub fn genesis_hash(&self) -> &str {
        &self.genesis_hash
    }

    /// Canonical [`GenesisConfig`] for this node.
    #[must_use]
    pub fn genesis_config(&self) -> &GenesisConfig {
        &self.genesis
    }

    /// Returns `true` if block `0` has a recorded `sealer_sig` and `sealer_pubkey`.
    pub fn has_signed_genesis(&self) -> Result<bool, NodeError> {
        let block0 = self.block_by_height(0)?;
        Ok(block0.summary.sealer_sig.is_some() && block0.summary.sealer_pubkey.is_some())
    }

    /// Return the [`GenesisResponse`] served by `GET /v1/genesis`.
    pub fn genesis(&self) -> Result<GenesisResponse, NodeError> {
        Ok(GenesisResponse {
            genesis: (*self.genesis).clone(),
            genesis_hash: (*self.genesis_hash).clone(),
        })
    }

    /// Derived transfer envelope domain tag (`"{chain_id}:tx:v1"`).
    #[must_use]
    pub fn tx_domain(&self) -> String {
        tx_domain_for_chain(&self.genesis.chain_id)
    }

    /// Derived AMM swap envelope domain tag (`"{chain_id}:swap:v1"`).
    #[must_use]
    pub fn swap_domain(&self) -> String {
        swap_domain_for_chain(&self.genesis.chain_id)
    }

    /// Derived faucet attestation envelope domain tag (`"{chain_id}:faucet:v1"`).
    #[must_use]
    pub fn faucet_domain(&self) -> String {
        faucet_domain_for_chain(&self.genesis.chain_id)
    }

    /// Derived block sealing envelope domain tag (`"{chain_id}:block:v1"`).
    #[must_use]
    pub fn block_domain(&self) -> String {
        block_domain_for_chain(&self.genesis.chain_id)
    }

    /// Returns `true` when running in read-only verifying follower mode.
    #[must_use]
    pub fn is_follower(&self) -> bool {
        self.follow_url.is_some()
    }

    /// Leader RPC URL when running in follower mode (`None` on leader nodes).
    #[must_use]
    pub fn follow_url(&self) -> Option<&str> {
        self.follow_url.as_deref().map(String::as_str)
    }

    /// Shared persistent sealer signer (also used for faucet attestations on leader nodes).
    #[must_use]
    pub fn sealer_signer(&self) -> Option<Arc<AuditedSigner<InMemoryHybridSigner>>> {
        self.sealer_signer.clone()
    }

    /// Public descriptor of the persistent sealer key (`None` on followers).
    #[must_use]
    pub fn sealer_descriptor(&self) -> Option<&GenesisSealer> {
        self.sealer_descriptor.as_deref()
    }

    fn ensure_writable(&self) -> Result<(), NodeError> {
        if let Some(ref url) = self.follow_url {
            return Err(NodeError::ReadOnlyFollower((**url).clone()));
        }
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
        let faucet_addr = self.genesis.faucet_treasury.address.as_str();
        let faucet_acct = read_account_or_default(&read_txn, faucet_addr)?;

        Ok(ChainInfo {
            chain_id: self.genesis.chain_id.clone(),
            chain_name: self.genesis.chain_name.clone(),
            genesis_hash: (*self.genesis_hash).clone(),
            role: if self.follow_url.is_some() {
                "follower".to_owned()
            } else {
                "leader".to_owned()
            },
            follow_url: self.follow_url.as_deref().cloned(),
            height: meta.height,
            state_root: meta.state_root,
            total_issued_zek: meta.total_issued_zek,
            max_supply_zek: MAX_SUPPLY_ZEK.to_string(),
            total_txs: meta.total_txs,
            pq_verified_txs: meta.pq_verified_txs,
            avg_block_time_ms: meta.avg_block_time_ms,
            mempool_depth: guard.mempool.len(),
            faucet_treasury_zek: faucet_acct.zko,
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
                let stored: StoredBlock = decode_stored_block(raw.value())?;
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
        let stored: StoredBlock = decode_stored_block(raw.value())?;

        let mut txs = Vec::with_capacity(stored.tx_ids.len());
        for tx_id in &stored.tx_ids {
            if let Some(tx_raw) = txs_tbl
                .get(tx_id.as_str())
                .map_err(|e| NodeError::Storage(format!("read tx {tx_id}: {e}")))?
            {
                txs.push(normalize_tx_record(decode_bincode(tx_raw.value())?));
            }
        }

        Ok(BlockDetail {
            summary: stored.summary,
            txs,
        })
    }

    /// Return full [`BlockDetail`] entries in ascending height order starting at `from`
    /// (up to `limit`, clamped to `1..=100`). Used by follower sync and snapshot export.
    pub fn sync_blocks(&self, from: u64, limit: usize) -> Result<SyncBlocksResponse, NodeError> {
        let clamped_limit = limit.clamp(1, 100);
        let guard = self.inner.lock();
        let read_txn = guard
            .db
            .begin_read()
            .map_err(|e| NodeError::Storage(format!("begin read: {e}")))?;
        let meta = read_meta(&read_txn)?;
        if from > meta.height {
            return Ok(SyncBlocksResponse {
                blocks: Vec::new(),
                tip_height: meta.height,
            });
        }
        let blocks_tbl = read_txn
            .open_table(BLOCKS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open blocks read: {e}")))?;
        let txs_tbl = read_txn
            .open_table(TXS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open txs read: {e}")))?;

        let mut blocks = Vec::with_capacity(clamped_limit);
        let mut h = from;
        for _ in 0..clamped_limit {
            if h > meta.height {
                break;
            }
            if let Some(raw) = blocks_tbl
                .get(h)
                .map_err(|e| NodeError::Storage(format!("read block {h}: {e}")))?
            {
                let stored = decode_stored_block(raw.value())?;
                let mut txs = Vec::with_capacity(stored.tx_ids.len());
                for tx_id in &stored.tx_ids {
                    if let Some(tx_raw) = txs_tbl
                        .get(tx_id.as_str())
                        .map_err(|e| NodeError::Storage(format!("read tx {tx_id}: {e}")))?
                    {
                        txs.push(normalize_tx_record(decode_bincode(tx_raw.value())?));
                    }
                }
                blocks.push(BlockDetail {
                    summary: stored.summary,
                    txs,
                });
            }
            match h.checked_add(1) {
                Some(next) => h = next,
                None => break,
            }
        }

        Ok(SyncBlocksResponse {
            blocks,
            tip_height: meta.height,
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
                        txs.push(normalize_tx_record(decode_bincode(tx_raw.value())?));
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
        Ok(normalize_tx_record(decode_bincode(raw.value())?))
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
                txs.push(normalize_tx_record(decode_bincode(raw.value())?));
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
                zko: acct.zko,
                usdc: acct.usdc,
                wbtc: acct.wbtc,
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
    /// Accepts legacy `t`-prefixed pool IDs (`"tZKO-tUSDC"`, `"tZKO-tWBTC"`).
    pub fn get_pool(&self, pool_id: &str) -> Result<AmmPoolState, NodeError> {
        let canonical = normalize_pool_id(pool_id);
        let guard = self.inner.lock();
        let read_txn = guard
            .db
            .begin_read()
            .map_err(|e| NodeError::Storage(format!("begin read: {e}")))?;
        let pools_tbl = read_txn
            .open_table(POOLS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open pools read: {e}")))?;
        let raw = pools_tbl
            .get(canonical)
            .map_err(|e| NodeError::Storage(format!("read pool {canonical}: {e}")))?
            .ok_or_else(|| NodeError::NotFound(format!("pool {canonical}")))?;
        decode_bincode(raw.value())
    }

    /// Verify and admit a client-signed [`HybridEnvelope`] transfer transaction to the mempool.
    pub fn submit_hybrid_tx(&self, envelope: HybridEnvelope) -> Result<TxRecord, NodeError> {
        self.ensure_writable()?;
        let ts = now_unix();
        let verified = verify_and_parse_transfer_tx_for_chain(
            &envelope,
            ts,
            &self.genesis.chain_id,
            &self.tx_domain(),
        )?;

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

                let (avail_zko, avail_asset) = available_balances(
                    &acct,
                    &guard.mempool,
                    &verified.from_bech32,
                    verified.asset,
                    &self.genesis.faucet_treasury.address,
                );

                if verified.asset == AssetId::Zko {
                    let total_zko_needed = verified
                        .amount
                        .checked_add(verified.fee_zek)
                        .ok_or(NodeError::BadRequest("amount + fee overflow".to_owned()))?;
                    if avail_zko < total_zko_needed {
                        return Err(NodeError::InsufficientBalance {
                            address: verified.from_bech32,
                            asset: "ZKO",
                            available: avail_zko,
                            required: total_zko_needed,
                        });
                    }
                } else {
                    if avail_zko < verified.fee_zek {
                        return Err(NodeError::InsufficientBalance {
                            address: verified.from_bech32,
                            asset: "ZKO",
                            available: avail_zko,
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
    pub fn submit_faucet_drip(
        &self,
        to_addr: Address,
        zko_amount: u128,
        usdc_amount: u128,
        attestation_envelope: HybridEnvelope,
    ) -> Result<TxRecord, NodeError> {
        self.ensure_writable()?;
        let faucet_domain = self.faucet_domain();
        let _signer = verify_post_quantum_envelope(&attestation_envelope, &faucet_domain)?;
        let ts = now_unix();
        let tx_id = compute_tx_id(&attestation_envelope);
        let from_bech32 = self.genesis.faucet_treasury.address.clone();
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
                let (avail_zko, avail_usdc) = available_balances(
                    &treasury,
                    &guard.mempool,
                    &from_bech32,
                    AssetId::Usdc,
                    &self.genesis.faucet_treasury.address,
                );
                if avail_zko < zko_amount {
                    return Err(NodeError::InsufficientBalance {
                        address: from_bech32,
                        asset: "ZKO",
                        available: avail_zko,
                        required: zko_amount,
                    });
                }
                if avail_usdc < usdc_amount {
                    return Err(NodeError::InsufficientBalance {
                        address: from_bech32,
                        asset: "USDC",
                        available: avail_usdc,
                        required: usdc_amount,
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
                AssetId::Zko,
                zko_amount,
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
                    zko_amount,
                    usdc_amount,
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
        self.ensure_writable()?;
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

                let (avail_zko, avail_in) = available_balances(
                    &acct,
                    &guard.mempool,
                    &trader_bech32,
                    token_in,
                    &self.genesis.faucet_treasury.address,
                );
                if token_in == AssetId::Zko {
                    let needed = amount_in
                        .checked_add(fee_zek)
                        .ok_or(NodeError::BadRequest("amount_in + fee overflow".to_owned()))?;
                    if avail_zko < needed {
                        return Err(NodeError::InsufficientBalance {
                            address: trader_bech32,
                            asset: "ZKO",
                            available: avail_zko,
                            required: needed,
                        });
                    }
                } else {
                    if avail_zko < fee_zek {
                        return Err(NodeError::InsufficientBalance {
                            address: trader_bech32,
                            asset: "ZKO",
                            available: avail_zko,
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
        self.ensure_writable()?;
        let sealer_signer = self
            .sealer_signer
            .as_deref()
            .ok_or_else(|| NodeError::Storage("missing sealer signer".to_owned()))?;
        let sealer_desc = self
            .sealer_descriptor
            .as_deref()
            .ok_or_else(|| NodeError::Storage("missing sealer descriptor".to_owned()))?;
        let block_domain = self.block_domain();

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
            let protocol_addr = self.genesis.protocol_treasury.address.clone();
            let faucet_addr = self.genesis.faucet_treasury.address.clone();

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
                        zko_amount,
                        usdc_amount,
                    } => {
                        let ok = apply_faucet_action(
                            &write_txn,
                            &mut accounts_cache,
                            &faucet_addr,
                            &to,
                            zko_amount,
                            usdc_amount,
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
                let bal = proto.get_asset(AssetId::Zko).saturating_add(block_reward);
                proto.set_asset(AssetId::Zko, bal);
                accounts_cache.insert(protocol_addr.clone(), proto);
            }

            let pq_tx_count = confirmed.iter().filter(|t| t.pq_verified).count();
            let new_total_txs = meta.total_txs.saturating_add(confirmed.len() as u64);
            let new_pq_txs = meta.pq_verified_txs.saturating_add(pq_tx_count as u64);
            let txs_root = compute_txs_root(&confirmed);
            let new_state_root = compute_state_commitment_from_txn(
                &write_txn,
                &accounts_cache,
                &pools_cache,
                new_total_issued,
                new_total_txs,
                new_pq_txs,
            )?;
            let block_hash = compute_block_hash(
                new_height,
                &meta.tip_hash,
                &new_state_root,
                &txs_root,
                ts_unix,
                confirmed.len(),
            );
            let sealer_sig = sealer_signer
                .sign_envelope(&block_domain, block_hash.as_bytes())
                .map_err(|e| NodeError::Storage(format!("sign block {new_height}: {e}")))?;
            let sealer_pubkey = sealer_desc.to_pubkey_hex()?;

            let summary = BlockSummary {
                height: new_height,
                hash: block_hash.clone(),
                prev_hash: meta.tip_hash.clone(),
                state_root: new_state_root.clone(),
                timestamp_unix: ts_unix,
                tx_count: confirmed.len(),
                pq_tx_count,
                block_reward_zek: block_reward.to_string(),
                sealer_pubkey: Some(sealer_pubkey),
                sealer_sig: Some(sealer_sig),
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

    /// Verify and apply block `0` (genesis) from a leader or snapshot, pinning its sealer
    /// public key if the genesis config did not pre-pin one.
    pub fn apply_genesis_block(&self, block: &BlockDetail) -> Result<(), NodeError> {
        if block.summary.height != 0 {
            return Err(NodeError::VerificationFailed(format!(
                "expected genesis block height 0, got {}",
                block.summary.height
            )));
        }
        if block.summary.prev_hash != Hash::ZERO.to_hex() {
            return Err(NodeError::VerificationFailed(format!(
                "genesis prev_hash must be zero, got {}",
                block.summary.prev_hash
            )));
        }
        if !block.txs.is_empty() || block.summary.tx_count != 0 || block.summary.pq_tx_count != 0 {
            return Err(NodeError::VerificationFailed(
                "genesis block must contain zero transactions".to_owned(),
            ));
        }

        let block_domain = self.block_domain();
        let (sealer_desc, _sig_env) = verify_block_sealer_sig(
            &block.summary,
            &block_domain,
            self.genesis.sealer_pubkey.as_ref(),
        )?;

        let guard = self.inner.lock();
        let write_txn = guard
            .db
            .begin_write()
            .map_err(|e| NodeError::Storage(format!("begin genesis apply write: {e}")))?;

        let meta = read_meta_write(&write_txn)?;
        if meta.height != 0 {
            return Err(NodeError::VerificationFailed(format!(
                "cannot apply genesis block when local height is {}",
                meta.height
            )));
        }

        let empty_accounts: HashMap<String, AccountState> = HashMap::new();
        let empty_pools: HashMap<String, AmmPoolState> = HashMap::new();
        let total_issued: u128 = meta.total_issued_zek.parse().map_err(|_| {
            NodeError::VerificationFailed("invalid genesis total_issued_zek".to_owned())
        })?;
        let computed_state_root = compute_state_commitment_from_txn(
            &write_txn,
            &empty_accounts,
            &empty_pools,
            total_issued,
            0,
            0,
        )?;
        if computed_state_root != block.summary.state_root {
            return Err(NodeError::VerificationFailed(format!(
                "genesis state_root mismatch: expected {computed_state_root}, got {}",
                block.summary.state_root
            )));
        }
        let txs_root = compute_txs_root(&[]);
        let computed_hash = compute_block_hash(
            0,
            &Hash::ZERO.to_hex(),
            &computed_state_root,
            &txs_root,
            block.summary.timestamp_unix,
            0,
        );
        if computed_hash != block.summary.hash {
            return Err(NodeError::VerificationFailed(format!(
                "genesis block hash mismatch: expected {computed_hash}, got {}",
                block.summary.hash
            )));
        }
        if block.summary.timestamp_unix != self.genesis.genesis_timestamp_unix {
            return Err(NodeError::VerificationFailed(format!(
                "genesis timestamp mismatch: expected {}, got {}",
                self.genesis.genesis_timestamp_unix, block.summary.timestamp_unix
            )));
        }

        // Verify pinned sealer consistency if already recorded locally.
        {
            let mut meta_tbl = write_txn
                .open_table(META_TABLE)
                .map_err(|e| NodeError::Storage(format!("open meta write: {e}")))?;
            let existing_sealer: Option<GenesisSealer> = match meta_tbl
                .get(PINNED_SEALER_KEY)
                .map_err(|e| NodeError::Storage(format!("read pinned sealer: {e}")))?
            {
                Some(raw) => Some(decode_bincode(raw.value())?),
                None => None,
            };
            if let Some(existing) = existing_sealer {
                if existing != sealer_desc {
                    return Err(NodeError::VerificationFailed(format!(
                        "genesis block sealer ({}) conflicts with locally pinned sealer ({})",
                        sealer_desc.key_id_hex, existing.key_id_hex
                    )));
                }
            } else {
                put_bincode(&mut meta_tbl, PINNED_SEALER_KEY, &sealer_desc)?;
            }

            let mut updated_meta = meta;
            updated_meta.tip_hash = block.summary.hash.clone();
            updated_meta.state_root = block.summary.state_root.clone();
            updated_meta.last_block_time_ms = block.summary.timestamp_unix.saturating_mul(1_000);
            put_bincode(&mut meta_tbl, META_KEY, &updated_meta)?;
        }

        {
            let mut blocks_tbl = write_txn
                .open_table(BLOCKS_TABLE)
                .map_err(|e| NodeError::Storage(format!("open blocks write: {e}")))?;
            let stored = StoredBlock {
                summary: block.summary.clone(),
                tx_ids: Vec::new(),
            };
            put_bincode(&mut blocks_tbl, 0u64, &stored)?;
        }

        write_txn
            .commit()
            .map_err(|e| NodeError::Storage(format!("commit genesis apply: {e}")))?;
        Ok(())
    }

    /// Deterministically verify a full [`BlockDetail`] (sealer signature, `prev_hash` linkage,
    /// every transaction's post-quantum [`HybridEnvelope`], full deterministic re-execution,
    /// resulting BLAKE3 state commitment, and block hash) and atomically commit it.
    ///
    /// If ANY check fails, the `redb` write transaction is dropped without modifying state.
    pub fn apply_verified_block(&self, block: &BlockDetail) -> Result<(), NodeError> {
        let block_domain = self.block_domain();
        let tx_domain = self.tx_domain();
        let swap_domain = self.swap_domain();
        let faucet_domain = self.faucet_domain();
        let chain_id = self.genesis.chain_id.clone();
        let protocol_addr = self.genesis.protocol_treasury.address.clone();
        let faucet_addr = self.genesis.faucet_treasury.address.clone();

        let (confirmed_txs, summary_to_emit) = {
            let mut guard = self.inner.lock();
            let write_txn = guard
                .db
                .begin_write()
                .map_err(|e| NodeError::Storage(format!("begin verify write: {e}")))?;

            let mut meta = read_meta_write(&write_txn)?;
            let expected_height = meta.height.saturating_add(1);
            if block.summary.height != expected_height {
                return Err(NodeError::VerificationFailed(format!(
                    "height mismatch: expected {expected_height}, got {}",
                    block.summary.height
                )));
            }
            if block.summary.prev_hash != meta.tip_hash {
                return Err(NodeError::VerificationFailed(format!(
                    "prev_hash mismatch at height {expected_height}: expected {}, got {}",
                    meta.tip_hash, block.summary.prev_hash
                )));
            }

            let pinned_sealer = {
                if let Some(ref g_sealer) = self.genesis.sealer_pubkey {
                    Some(g_sealer.clone())
                } else {
                    let meta_tbl = write_txn
                        .open_table(META_TABLE)
                        .map_err(|e| NodeError::Storage(format!("open meta read: {e}")))?;
                    let found = match meta_tbl
                        .get(PINNED_SEALER_KEY)
                        .map_err(|e| NodeError::Storage(format!("read pinned sealer: {e}")))?
                    {
                        Some(raw) => Some(decode_bincode::<GenesisSealer>(raw.value())?),
                        None => None,
                    };
                    found
                }
            };

            let Some(ref expected_sealer) = pinned_sealer else {
                return Err(NodeError::VerificationFailed(
                    "no pinned sealer public key available; apply genesis block 0 first".to_owned(),
                ));
            };

            verify_block_sealer_sig(&block.summary, &block_domain, Some(expected_sealer))?;

            if block.txs.len() != block.summary.tx_count {
                return Err(NodeError::VerificationFailed(format!(
                    "tx_count mismatch at height {expected_height}: header says {}, body has {}",
                    block.summary.tx_count,
                    block.txs.len()
                )));
            }

            let pq_tx_count = block.txs.iter().filter(|t| t.pq_verified).count();
            if pq_tx_count != block.summary.pq_tx_count {
                return Err(NodeError::VerificationFailed(format!(
                    "pq_tx_count mismatch at height {expected_height}: header says {}, computed {pq_tx_count}",
                    block.summary.pq_tx_count
                )));
            }

            let mut accounts_cache: HashMap<String, AccountState> = HashMap::new();
            let mut pools_cache: HashMap<String, AmmPoolState> = HashMap::new();
            let mut seen_tx_ids: HashSet<String> = HashSet::new();
            let mut normalized_txs: Vec<TxRecord> = Vec::with_capacity(block.txs.len());

            for tx in &block.txs {
                let expected_tx_id = compute_tx_id(&tx.envelope);
                if tx.tx_id != expected_tx_id {
                    return Err(NodeError::VerificationFailed(format!(
                        "tx_id mismatch at height {expected_height}: claimed {}, computed {expected_tx_id}",
                        tx.tx_id
                    )));
                }
                if !seen_tx_ids.insert(tx.tx_id.clone()) {
                    return Err(NodeError::VerificationFailed(format!(
                        "duplicate tx_id `{}` within block {expected_height}",
                        tx.tx_id
                    )));
                }
                {
                    let txs_tbl = write_txn
                        .open_table(TXS_TABLE)
                        .map_err(|e| NodeError::Storage(format!("open txs check: {e}")))?;
                    if txs_tbl
                        .get(tx.tx_id.as_str())
                        .map_err(|e| NodeError::Storage(format!("check tx dup: {e}")))?
                        .is_some()
                    {
                        return Err(NodeError::VerificationFailed(format!(
                            "duplicate tx_id `{}` already committed",
                            tx.tx_id
                        )));
                    }
                }
                if tx.block_height != Some(expected_height) || tx.status != "confirmed" {
                    return Err(NodeError::VerificationFailed(format!(
                        "tx `{}` has invalid status/height ({:?}, {:?})",
                        tx.tx_id, tx.status, tx.block_height
                    )));
                }
                if tx.pq_verified != tx.envelope.scheme.is_post_quantum() {
                    return Err(NodeError::VerificationFailed(format!(
                        "tx `{}` pq_verified flag mismatch",
                        tx.tx_id
                    )));
                }

                let mut rec = tx.clone();
                match tx.tx_type.as_str() {
                    "transfer" => {
                        let verified = verify_and_parse_transfer_tx_for_chain(
                            &tx.envelope,
                            block.summary.timestamp_unix,
                            &chain_id,
                            &tx_domain,
                        )
                        .map_err(|e| {
                            NodeError::VerificationFailed(format!(
                                "transfer `{}` validation failed: {e}",
                                tx.tx_id
                            ))
                        })?;
                        if verified.from_bech32 != tx.from
                            || verified.to_bech32 != tx.to
                            || verified.asset.symbol() != normalize_asset_symbol(&tx.asset)
                            || verified.amount.to_string() != tx.amount
                            || verified.fee_zek.to_string() != tx.fee_zek
                            || verified.nonce != tx.nonce
                        {
                            return Err(NodeError::VerificationFailed(format!(
                                "transfer `{}` record fields do not match signed envelope",
                                tx.tx_id
                            )));
                        }
                        let from_acct = load_account_cached(
                            &write_txn,
                            &mut accounts_cache,
                            &verified.from_bech32,
                        )?;
                        if from_acct.nonce != verified.nonce {
                            return Err(NodeError::VerificationFailed(format!(
                                "transfer `{}` nonce mismatch: expected {}, got {}",
                                tx.tx_id, from_acct.nonce, verified.nonce
                            )));
                        }
                        let ok = apply_transfer_action(
                            &write_txn,
                            &mut accounts_cache,
                            &verified.from_bech32,
                            &verified.to_bech32,
                            &protocol_addr,
                            verified.asset,
                            verified.amount,
                            verified.fee_zek,
                            &tx.tx_id,
                        )?;
                        if !ok {
                            return Err(NodeError::VerificationFailed(format!(
                                "transfer `{}` failed deterministic execution (insufficient balance)",
                                tx.tx_id
                            )));
                        }
                    }
                    "faucet" => {
                        let _signer = verify_post_quantum_envelope(&tx.envelope, &faucet_domain)
                            .map_err(|e| {
                                NodeError::VerificationFailed(format!(
                                    "faucet `{}` envelope verification failed: {e}",
                                    tx.tx_id
                                ))
                            })?;
                        let payload: serde_json::Value =
                            serde_json::from_slice(&tx.envelope.payload).map_err(|e| {
                                NodeError::VerificationFailed(format!(
                                    "faucet `{}` invalid JSON payload: {e}",
                                    tx.tx_id
                                ))
                            })?;
                        let payload_chain = payload
                            .get("chain_id")
                            .and_then(serde_json::Value::as_str)
                            .ok_or_else(|| {
                                NodeError::VerificationFailed(format!(
                                    "faucet `{}` missing chain_id",
                                    tx.tx_id
                                ))
                            })?;
                        if payload_chain != chain_id {
                            return Err(NodeError::VerificationFailed(format!(
                                "faucet `{}` wrong chain_id `{payload_chain}`",
                                tx.tx_id
                            )));
                        }
                        let payload_to = payload
                            .get("to")
                            .and_then(serde_json::Value::as_str)
                            .ok_or_else(|| {
                                NodeError::VerificationFailed(format!(
                                    "faucet `{}` missing recipient `to`",
                                    tx.tx_id
                                ))
                            })?;
                        if payload_to != tx.to || tx.from != faucet_addr {
                            return Err(NodeError::VerificationFailed(format!(
                                "faucet `{}` from/to mismatch",
                                tx.tx_id
                            )));
                        }
                        let amounts = payload.get("amounts").ok_or_else(|| {
                            NodeError::VerificationFailed(format!(
                                "faucet `{}` missing amounts",
                                tx.tx_id
                            ))
                        })?;
                        let zko_str = amounts
                            .get("ZKO")
                            .or_else(|| amounts.get("tZKO"))
                            .and_then(serde_json::Value::as_str)
                            .ok_or_else(|| {
                                NodeError::VerificationFailed(format!(
                                    "faucet `{}` missing ZKO amount",
                                    tx.tx_id
                                ))
                            })?;
                        let usdc_str = amounts
                            .get("USDC")
                            .or_else(|| amounts.get("tUSDC"))
                            .and_then(serde_json::Value::as_str)
                            .ok_or_else(|| {
                                NodeError::VerificationFailed(format!(
                                    "faucet `{}` missing USDC amount",
                                    tx.tx_id
                                ))
                            })?;
                        let zko_amount: u128 = zko_str.trim().parse().map_err(|_| {
                            NodeError::VerificationFailed(format!(
                                "faucet `{}` invalid ZKO amount",
                                tx.tx_id
                            ))
                        })?;
                        let usdc_amount: u128 = usdc_str.trim().parse().map_err(|_| {
                            NodeError::VerificationFailed(format!(
                                "faucet `{}` invalid USDC amount",
                                tx.tx_id
                            ))
                        })?;
                        if zko_amount.to_string() != tx.amount {
                            return Err(NodeError::VerificationFailed(format!(
                                "faucet `{}` amount mismatch",
                                tx.tx_id
                            )));
                        }
                        let ok = apply_faucet_action(
                            &write_txn,
                            &mut accounts_cache,
                            &faucet_addr,
                            payload_to,
                            zko_amount,
                            usdc_amount,
                            &tx.tx_id,
                        )?;
                        if !ok {
                            return Err(NodeError::VerificationFailed(format!(
                                "faucet `{}` failed deterministic execution",
                                tx.tx_id
                            )));
                        }
                    }
                    "swap" => {
                        let verified = verify_and_parse_swap_intent(
                            &tx.envelope,
                            block.summary.timestamp_unix,
                            &chain_id,
                            &swap_domain,
                        )
                        .map_err(|e| {
                            NodeError::VerificationFailed(format!(
                                "swap `{}` validation failed: {e}",
                                tx.tx_id
                            ))
                        })?;
                        let pool =
                            load_pool_cached(&write_txn, &mut pools_cache, &verified.pool_id)?
                                .ok_or_else(|| {
                                    NodeError::VerificationFailed(format!(
                                        "swap `{}` unknown pool `{}`",
                                        tx.tx_id, verified.pool_id
                                    ))
                                })?;
                        let asset_a = AssetId::parse(&pool.token_a)?;
                        let asset_b = AssetId::parse(&pool.token_b)?;
                        let token_out = if verified.token_in == asset_a {
                            asset_b
                        } else if verified.token_in == asset_b {
                            asset_a
                        } else {
                            return Err(NodeError::VerificationFailed(format!(
                                "swap `{}` asset not in pool",
                                tx.tx_id
                            )));
                        };
                        if verified.from_bech32 != tx.from
                            || normalize_pool_id(&verified.pool_id) != normalize_pool_id(&tx.to)
                            || verified.token_in.symbol() != normalize_asset_symbol(&tx.asset)
                            || verified.amount_in.to_string() != tx.amount
                            || verified.fee_zek.to_string() != tx.fee_zek
                            || verified.nonce != tx.nonce
                        {
                            return Err(NodeError::VerificationFailed(format!(
                                "swap `{}` record fields do not match signed envelope",
                                tx.tx_id
                            )));
                        }
                        let trader_acct = load_account_cached(
                            &write_txn,
                            &mut accounts_cache,
                            &verified.from_bech32,
                        )?;
                        if trader_acct.nonce != verified.nonce {
                            return Err(NodeError::VerificationFailed(format!(
                                "swap `{}` nonce mismatch: expected {}, got {}",
                                tx.tx_id, trader_acct.nonce, verified.nonce
                            )));
                        }
                        let computed_summary = apply_swap_action(
                            &write_txn,
                            &mut accounts_cache,
                            &mut pools_cache,
                            &verified.from_bech32,
                            &protocol_addr,
                            &pool.pool_id,
                            verified.token_in,
                            verified.amount_in,
                            token_out,
                            verified.min_amount_out,
                            verified.fee_zek,
                            &tx.tx_id,
                        )?
                        .ok_or_else(|| {
                            NodeError::VerificationFailed(format!(
                                "swap `{}` failed deterministic execution",
                                tx.tx_id
                            ))
                        })?;
                        if let Some(ref claimed) = tx.swap_details {
                            if claimed.amount_out != computed_summary.amount_out
                                || claimed.fee_amount != computed_summary.fee_amount
                                || normalize_pool_id(&claimed.pool_id) != computed_summary.pool_id
                            {
                                return Err(NodeError::VerificationFailed(format!(
                                    "swap `{}` summary mismatch",
                                    tx.tx_id
                                )));
                            }
                        }
                        rec.swap_details = Some(computed_summary);
                    }
                    other => {
                        return Err(NodeError::VerificationFailed(format!(
                            "unknown tx_type `{other}` in block {expected_height}"
                        )));
                    }
                }

                normalized_txs.push(rec);
            }

            let total_issued_so_far: u128 = meta.total_issued_zek.parse().unwrap_or(0);
            let remaining_cap = MAX_SUPPLY_ZEK.saturating_sub(total_issued_so_far);
            let expected_reward = block_reward_for_height(expected_height).min(remaining_cap);
            if expected_reward.to_string() != block.summary.block_reward_zek {
                return Err(NodeError::VerificationFailed(format!(
                    "block reward mismatch at height {expected_height}: expected {expected_reward}, got {}",
                    block.summary.block_reward_zek
                )));
            }
            let new_total_issued = total_issued_so_far.saturating_add(expected_reward);
            if expected_reward > 0 {
                let mut proto =
                    load_account_cached(&write_txn, &mut accounts_cache, &protocol_addr)?;
                let bal = proto
                    .get_asset(AssetId::Zko)
                    .saturating_add(expected_reward);
                proto.set_asset(AssetId::Zko, bal);
                accounts_cache.insert(protocol_addr.clone(), proto);
            }

            let new_total_txs = meta.total_txs.saturating_add(normalized_txs.len() as u64);
            let new_pq_txs = meta.pq_verified_txs.saturating_add(pq_tx_count as u64);
            let computed_state_root = compute_state_commitment_from_txn(
                &write_txn,
                &accounts_cache,
                &pools_cache,
                new_total_issued,
                new_total_txs,
                new_pq_txs,
            )?;
            if computed_state_root != block.summary.state_root {
                return Err(NodeError::VerificationFailed(format!(
                    "state_root mismatch at height {expected_height}: computed {computed_state_root}, header has {}",
                    block.summary.state_root
                )));
            }
            let computed_txs_root = compute_txs_root(&normalized_txs);
            let computed_hash = compute_block_hash(
                expected_height,
                &meta.tip_hash,
                &computed_state_root,
                &computed_txs_root,
                block.summary.timestamp_unix,
                normalized_txs.len(),
            );
            if computed_hash != block.summary.hash {
                return Err(NodeError::VerificationFailed(format!(
                    "block hash mismatch at height {expected_height}: computed {computed_hash}, header has {}",
                    block.summary.hash
                )));
            }

            let ts_ms = block.summary.timestamp_unix.saturating_mul(1_000);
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

            let tx_ids: Vec<String> = normalized_txs.iter().map(|t| t.tx_id.clone()).collect();
            let stored = StoredBlock {
                summary: block.summary.clone(),
                tx_ids,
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

                for rec in &normalized_txs {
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

                meta.height = expected_height;
                meta.tip_hash = computed_hash;
                meta.state_root = computed_state_root;
                meta.total_issued_zek = new_total_issued.to_string();
                meta.last_block_time_ms = ts_ms;
                meta.avg_block_time_ms = new_avg;
                meta.interval_samples = next_samples;

                put_bincode(&mut blocks_tbl, expected_height, &stored)?;
                put_bincode(&mut meta_tbl, META_KEY, &meta)?;
            }

            write_txn.commit().map_err(|e| {
                NodeError::Storage(format!("commit verified block {expected_height}: {e}"))
            })?;
            guard.last_seal_instant = Instant::now();

            (normalized_txs, block.summary.clone())
        };

        for tx in confirmed_txs {
            let _ = self.events_tx.send(WsEvent::Tx(Box::new(tx)));
        }
        let _ = self.events_tx.send(WsEvent::Block(summary_to_emit));
        Ok(())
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
            zko: "0".to_owned(),
            usdc: "0".to_owned(),
            wbtc: "0".to_owned(),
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
            zko: "0".to_owned(),
            usdc: "0".to_owned(),
            wbtc: "0".to_owned(),
            tx_ids: Vec::new(),
        },
    };
    cache.insert(addr.to_owned(), acct.clone());
    Ok(acct)
}

/// Idempotent startup migration rewriting legacy `t`-prefixed pool IDs and token
/// symbols (`tZKO-tUSDC` -> `ZKO-USDC`, `tZKO-tWBTC` -> `ZKO-WBTC`) in `POOLS_TABLE`.
fn migrate_legacy_pools(write_txn: &redb::WriteTransaction) -> Result<(), NodeError> {
    let mut pools_tbl = write_txn
        .open_table(POOLS_TABLE)
        .map_err(|e| NodeError::Storage(format!("open pools migrate: {e}")))?;

    let mut rewrites: Vec<(String, String, AmmPoolState)> = Vec::new();
    let iter = pools_tbl
        .iter()
        .map_err(|e| NodeError::Storage(format!("iter pools migrate: {e}")))?;
    for item in iter {
        let (key, val) = item.map_err(|e| NodeError::Storage(format!("pool migrate item: {e}")))?;
        let old_key = key.value().to_owned();
        let mut pool: AmmPoolState = decode_bincode(val.value())?;
        let new_key = normalize_pool_id(&old_key).to_owned();
        let new_pool_id = normalize_pool_id(&pool.pool_id).to_owned();
        let new_token_a = normalize_asset_symbol(&pool.token_a).to_owned();
        let new_token_b = normalize_asset_symbol(&pool.token_b).to_owned();
        if new_key != old_key
            || new_pool_id != pool.pool_id
            || new_token_a != pool.token_a
            || new_token_b != pool.token_b
        {
            pool.pool_id = new_pool_id;
            pool.token_a = new_token_a;
            pool.token_b = new_token_b;
            rewrites.push((old_key, new_key, pool));
        }
    }

    for (old_key, new_key, pool) in rewrites {
        if new_key != old_key {
            let already_exists = pools_tbl
                .get(new_key.as_str())
                .map_err(|e| NodeError::Storage(format!("check migrated pool {new_key}: {e}")))?
                .is_some();
            if !already_exists {
                put_bincode(&mut pools_tbl, new_key.as_str(), &pool)?;
            }
            pools_tbl
                .remove(old_key.as_str())
                .map_err(|e| NodeError::Storage(format!("remove legacy pool {old_key}: {e}")))?;
        } else {
            put_bincode(&mut pools_tbl, new_key.as_str(), &pool)?;
        }
    }

    Ok(())
}

/// One-time idempotent startup migration upgrading legacy pre-1M-drip databases
/// (`10M ZKO` faucet, `500k ZKO` AMM pools) to the `1,000,000 ZKO + 5,000 USDC`
/// faucet scale and deep AMM pools.
///
/// Guarded by [`MIGRATION_FAUCET_1M_KEY`] in `META_TABLE` so it runs exactly once
/// and never refills treasuries drained by normal post-upgrade usage.
fn migrate_faucet_1m_v1(write_txn: &redb::WriteTransaction) -> Result<(), NodeError> {
    let already_migrated = {
        let meta_tbl = write_txn
            .open_table(META_TABLE)
            .map_err(|e| NodeError::Storage(format!("open meta migrate_1m: {e}")))?;
        let exists = meta_tbl
            .get(MIGRATION_FAUCET_1M_KEY)
            .map_err(|e| NodeError::Storage(format!("read migration marker: {e}")))?
            .is_some();
        exists
    };
    if already_migrated {
        return Ok(());
    }

    let mut meta = {
        let meta_tbl = write_txn
            .open_table(META_TABLE)
            .map_err(|e| NodeError::Storage(format!("open meta migrate_1m read: {e}")))?;
        let raw = meta_tbl
            .get(META_KEY)
            .map_err(|e| NodeError::Storage(format!("read meta migrate_1m: {e}")))?
            .ok_or_else(|| NodeError::Storage("missing chain meta".to_owned()))?;
        decode_bincode::<ChainMeta>(raw.value())?
    };

    let faucet_addr = faucet_treasury_address().to_bech32m();
    let protocol_addr = protocol_treasury_address().to_bech32m();
    let mut accounts_cache: HashMap<String, AccountState> = HashMap::new();
    let mut faucet_acct = load_account_cached(write_txn, &mut accounts_cache, &faucet_addr)?;
    let mut protocol_acct = load_account_cached(write_txn, &mut accounts_cache, &protocol_addr)?;

    let mut protocol_zko = protocol_acct.get_asset(AssetId::Zko);
    let mut total_issued_zek: u128 = meta.total_issued_zek.parse().unwrap_or(0);

    let mut fund_zko = |delta: u128| -> u128 {
        let from_proto = protocol_zko.min(delta);
        protocol_zko = protocol_zko.saturating_sub(from_proto);
        let shortfall = delta.saturating_sub(from_proto);
        let minted = shortfall.min(MAX_SUPPLY_ZEK.saturating_sub(total_issued_zek));
        total_issued_zek = total_issued_zek.saturating_add(minted);
        from_proto.saturating_add(minted)
    };

    let current_faucet_zko = faucet_acct.get_asset(AssetId::Zko);
    if current_faucet_zko < GENESIS_FAUCET_ZKO {
        let funded = fund_zko(GENESIS_FAUCET_ZKO.saturating_sub(current_faucet_zko));
        faucet_acct.set_asset(AssetId::Zko, current_faucet_zko.saturating_add(funded));
    }

    let mut pools_to_write: Vec<AmmPoolState> = Vec::new();
    let pool_targets = [
        ("ZKO-USDC", GENESIS_POOL_USDC_ZKO, GENESIS_POOL_USDC_USDC),
        ("ZKO-WBTC", GENESIS_POOL_WBTC_ZKO, GENESIS_POOL_WBTC_WBTC),
    ];
    {
        let pools_tbl = write_txn
            .open_table(POOLS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open pools migrate_1m: {e}")))?;
        for (pool_id, target_a, target_b) in pool_targets {
            if let Some(raw) = pools_tbl
                .get(pool_id)
                .map_err(|e| NodeError::Storage(format!("read pool {pool_id}: {e}")))?
            {
                let mut pool: AmmPoolState = decode_bincode(raw.value())?;
                let mut changed = false;
                let res_a: u128 = pool.reserve_a.parse().unwrap_or(0);
                let res_b: u128 = pool.reserve_b.parse().unwrap_or(0);
                if res_a < target_a {
                    let funded = fund_zko(target_a.saturating_sub(res_a));
                    pool.reserve_a = res_a.saturating_add(funded).to_string();
                    changed = true;
                }
                if res_b < target_b {
                    pool.reserve_b = target_b.to_string();
                    changed = true;
                }
                if changed {
                    pools_to_write.push(pool);
                }
            }
        }
    }

    protocol_acct.set_asset(AssetId::Zko, protocol_zko);
    meta.total_issued_zek = total_issued_zek.to_string();

    {
        let mut accounts_tbl = write_txn
            .open_table(ACCOUNTS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open accounts migrate_1m write: {e}")))?;
        put_bincode(&mut accounts_tbl, faucet_addr.as_str(), &faucet_acct)?;
        put_bincode(&mut accounts_tbl, protocol_addr.as_str(), &protocol_acct)?;

        let mut pools_tbl = write_txn
            .open_table(POOLS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open pools migrate_1m write: {e}")))?;
        for pool in &pools_to_write {
            put_bincode(&mut pools_tbl, pool.pool_id.as_str(), pool)?;
        }

        let mut meta_tbl = write_txn
            .open_table(META_TABLE)
            .map_err(|e| NodeError::Storage(format!("open meta migrate_1m write: {e}")))?;
        put_bincode(&mut meta_tbl, META_KEY, &meta)?;
        meta_tbl
            .insert(MIGRATION_FAUCET_1M_KEY, b"1".as_slice())
            .map_err(|e| NodeError::Storage(format!("write migration marker: {e}")))?;
    }

    Ok(())
}

fn load_pool_cached(
    write_txn: &redb::WriteTransaction,
    cache: &mut HashMap<String, AmmPoolState>,
    pool_id: &str,
) -> Result<Option<AmmPoolState>, NodeError> {
    let canonical = normalize_pool_id(pool_id);
    if let Some(existing) = cache.get(canonical) {
        return Ok(Some(existing.clone()));
    }
    let tbl = write_txn
        .open_table(POOLS_TABLE)
        .map_err(|e| NodeError::Storage(format!("open pools in write txn: {e}")))?;
    let res = match tbl
        .get(canonical)
        .map_err(|e| NodeError::Storage(format!("read pool {canonical}: {e}")))?
    {
        Some(raw) => {
            let pool: AmmPoolState = decode_bincode(raw.value())?;
            cache.insert(canonical.to_owned(), pool.clone());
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
    faucet_addr: &str,
) -> (u128, u128) {
    let mut zko_avail = acct.get_asset(AssetId::Zko);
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
                zko_avail = zko_avail.saturating_sub(*fee_zek);
                if *tx_asset == AssetId::Zko {
                    zko_avail = zko_avail.saturating_sub(*amount);
                }
                if *tx_asset == asset {
                    asset_avail = asset_avail.saturating_sub(*amount);
                }
            }
            PendingAction::Faucet {
                zko_amount,
                usdc_amount,
                ..
            } if addr == faucet_addr => {
                zko_avail = zko_avail.saturating_sub(*zko_amount);
                if asset == AssetId::Usdc {
                    asset_avail = asset_avail.saturating_sub(*usdc_amount);
                }
            }
            PendingAction::Swap {
                trader,
                token_in,
                amount_in,
                fee_zek,
                ..
            } if trader == addr => {
                zko_avail = zko_avail.saturating_sub(*fee_zek);
                if *token_in == AssetId::Zko {
                    zko_avail = zko_avail.saturating_sub(*amount_in);
                }
                if *token_in == asset {
                    asset_avail = asset_avail.saturating_sub(*amount_in);
                }
            }
            _ => {}
        }
    }

    (zko_avail, asset_avail)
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
    let zko_bal = from_acct.get_asset(AssetId::Zko);
    if asset == AssetId::Zko {
        let Some(total) = amount.checked_add(fee_zek) else {
            return Ok(false);
        };
        if zko_bal < total {
            return Ok(false);
        }
        from_acct.set_asset(AssetId::Zko, zko_bal - total);
    } else {
        let asset_bal = from_acct.get_asset(asset);
        if zko_bal < fee_zek || asset_bal < amount {
            return Ok(false);
        }
        from_acct.set_asset(AssetId::Zko, zko_bal - fee_zek);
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
        let proto_new = proto.get_asset(AssetId::Zko).saturating_add(fee_zek);
        proto.set_asset(AssetId::Zko, proto_new);
        accounts.insert(protocol_addr.to_owned(), proto);
    }

    Ok(true)
}

fn apply_faucet_action(
    write_txn: &redb::WriteTransaction,
    accounts: &mut HashMap<String, AccountState>,
    faucet_addr: &str,
    to: &str,
    zko_amount: u128,
    usdc_amount: u128,
    tx_id: &str,
) -> Result<bool, NodeError> {
    let mut faucet = load_account_cached(write_txn, accounts, faucet_addr)?;
    let f_zko = faucet.get_asset(AssetId::Zko);
    let f_usdc = faucet.get_asset(AssetId::Usdc);
    if f_zko < zko_amount || f_usdc < usdc_amount {
        return Ok(false);
    }
    faucet.set_asset(AssetId::Zko, f_zko - zko_amount);
    faucet.set_asset(AssetId::Usdc, f_usdc - usdc_amount);
    faucet.tx_ids.push(tx_id.to_owned());
    accounts.insert(faucet_addr.to_owned(), faucet);

    let mut to_acct = load_account_cached(write_txn, accounts, to)?;
    to_acct.set_asset(
        AssetId::Zko,
        to_acct.get_asset(AssetId::Zko).saturating_add(zko_amount),
    );
    to_acct.set_asset(
        AssetId::Usdc,
        to_acct.get_asset(AssetId::Usdc).saturating_add(usdc_amount),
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
    let fee_amount = mul_div_u128(amount_in, fee_bps, 10_000)
        .ok_or_else(|| NodeError::SwapFailed("fee calculation overflow".to_owned()))?;
    let amount_in_after_fee = amount_in.saturating_sub(fee_amount);
    let denominator = reserve_in
        .checked_add(amount_in_after_fee)
        .ok_or_else(|| NodeError::SwapFailed("reserve addition overflow".to_owned()))?;
    let amount_out = mul_div_u128(amount_in_after_fee, reserve_out, denominator)
        .ok_or_else(|| NodeError::SwapFailed("swap output calculation overflow".to_owned()))?;
    if amount_out == 0 || amount_out < min_amount_out || amount_out >= reserve_out {
        return Ok(None);
    }

    let mut acct = load_account_cached(write_txn, accounts, trader)?;
    let zko_bal = acct.get_asset(AssetId::Zko);
    if token_in == AssetId::Zko {
        let Some(total) = amount_in.checked_add(fee_zek) else {
            return Ok(None);
        };
        if zko_bal < total {
            return Ok(None);
        }
        acct.set_asset(AssetId::Zko, zko_bal - total);
    } else {
        let in_bal = acct.get_asset(token_in);
        if zko_bal < fee_zek || in_bal < amount_in {
            return Ok(None);
        }
        acct.set_asset(AssetId::Zko, zko_bal - fee_zek);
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
            AssetId::Zko,
            proto.get_asset(AssetId::Zko).saturating_add(fee_zek),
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

fn decode_stored_block(bytes: &[u8]) -> Result<StoredBlock, NodeError> {
    if let Ok(stored) = bincode::deserialize::<StoredBlock>(bytes) {
        return Ok(stored);
    }
    let legacy: LegacyStoredBlock = decode_bincode(bytes)?;
    Ok(StoredBlock {
        summary: BlockSummary {
            height: legacy.summary.height,
            hash: legacy.summary.hash,
            prev_hash: legacy.summary.prev_hash,
            state_root: legacy.summary.state_root,
            timestamp_unix: legacy.summary.timestamp_unix,
            tx_count: legacy.summary.tx_count,
            pq_tx_count: legacy.summary.pq_tx_count,
            block_reward_zek: legacy.summary.block_reward_zek,
            sealer_pubkey: None,
            sealer_sig: None,
        },
        tx_ids: legacy.tx_ids,
    })
}

fn read_meta_write(write_txn: &redb::WriteTransaction) -> Result<ChainMeta, NodeError> {
    let tbl = write_txn
        .open_table(META_TABLE)
        .map_err(|e| NodeError::Storage(format!("open meta write-read: {e}")))?;
    let raw = tbl
        .get(META_KEY)
        .map_err(|e| NodeError::Storage(format!("read meta: {e}")))?
        .ok_or_else(|| NodeError::Storage("missing chain meta".to_owned()))?;
    decode_bincode(raw.value())
}

fn verify_block_sealer_sig<'a>(
    summary: &'a BlockSummary,
    block_domain: &str,
    expected_sealer: Option<&GenesisSealer>,
) -> Result<(GenesisSealer, &'a HybridEnvelope), NodeError> {
    let pk_hex = summary.sealer_pubkey.as_deref().ok_or_else(|| {
        NodeError::VerificationFailed(format!("block {} missing sealer_pubkey", summary.height))
    })?;
    let sig_env = summary.sealer_sig.as_ref().ok_or_else(|| {
        NodeError::VerificationFailed(format!("block {} missing sealer_sig", summary.height))
    })?;

    if !sig_env.scheme.is_post_quantum() {
        return Err(NodeError::VerificationFailed(format!(
            "block {} sealer_sig uses non-PQ scheme `{}`",
            summary.height,
            sig_env.scheme.canonical_name()
        )));
    }
    if sig_env.domain != block_domain {
        return Err(NodeError::VerificationFailed(format!(
            "block {} sealer_sig domain mismatch: expected `{block_domain}`, got `{}`",
            summary.height, sig_env.domain
        )));
    }
    if sig_env.payload != summary.hash.as_bytes() {
        return Err(NodeError::VerificationFailed(format!(
            "block {} sealer_sig payload does not match block hash",
            summary.height
        )));
    }
    verify_envelope(sig_env).map_err(|e| {
        NodeError::VerificationFailed(format!(
            "block {} sealer_sig cryptographic verification failed: {e}",
            summary.height
        ))
    })?;

    let derived = GenesisSealer::from_envelope(sig_env);
    let derived_pk_hex = derived.to_pubkey_hex()?;
    if !pk_hex.eq_ignore_ascii_case(&derived_pk_hex) {
        return Err(NodeError::VerificationFailed(format!(
            "block {} sealer_pubkey does not match sealer_sig public key",
            summary.height
        )));
    }
    if let Some(expected) = expected_sealer {
        if !expected.matches_envelope(sig_env) {
            return Err(NodeError::VerificationFailed(format!(
                "block {} signed by unauthorized sealer {} (expected {})",
                summary.height, derived.key_id_hex, expected.key_id_hex
            )));
        }
    }
    Ok((derived, sig_env))
}

/// Compute the deterministic BLAKE3 state commitment over canonical sorted accounts,
/// canonical sorted AMM pools, and chain accounting counters.
///
/// Accounts where `nonce == 0 && zko == 0 && usdc == 0 && wbtc == 0` are omitted so
/// the commitment is invariant to whether zero-state rows exist in `redb`.
#[must_use]
pub fn compute_state_commitment(
    accounts: &BTreeMap<String, AccountState>,
    pools: &BTreeMap<String, AmmPoolState>,
    total_issued_zek: u128,
    total_txs: u64,
    pq_verified_txs: u64,
) -> String {
    let mut hasher = blake3::Hasher::new();
    hasher.update(b"ZEKKO_STATE_COMMITMENT_v2");
    hasher.update(&total_issued_zek.to_le_bytes());
    hasher.update(&total_txs.to_le_bytes());
    hasher.update(&pq_verified_txs.to_le_bytes());

    let non_empty_accounts: Vec<(&String, &AccountState)> = accounts
        .iter()
        .filter(|(_, acct)| {
            acct.nonce != 0
                || acct.get_asset(AssetId::Zko) != 0
                || acct.get_asset(AssetId::Usdc) != 0
                || acct.get_asset(AssetId::Wbtc) != 0
        })
        .collect();

    hasher.update(&(non_empty_accounts.len() as u64).to_le_bytes());
    for (addr, acct) in non_empty_accounts {
        hash_len_prefixed_str(&mut hasher, addr);
        hasher.update(&acct.nonce.to_le_bytes());
        hasher.update(&acct.get_asset(AssetId::Zko).to_le_bytes());
        hasher.update(&acct.get_asset(AssetId::Usdc).to_le_bytes());
        hasher.update(&acct.get_asset(AssetId::Wbtc).to_le_bytes());
    }

    hasher.update(&(pools.len() as u64).to_le_bytes());
    for (pool_id, pool) in pools {
        hash_len_prefixed_str(&mut hasher, pool_id);
        hash_len_prefixed_str(&mut hasher, &pool.token_a);
        hash_len_prefixed_str(&mut hasher, &pool.token_b);
        let res_a: u128 = pool.reserve_a.trim().parse().unwrap_or(0);
        let res_b: u128 = pool.reserve_b.trim().parse().unwrap_or(0);
        let vol_a: u128 = pool.volume_a.trim().parse().unwrap_or(0);
        hasher.update(&res_a.to_le_bytes());
        hasher.update(&res_b.to_le_bytes());
        hasher.update(&pool.fee_bps.to_le_bytes());
        hasher.update(&vol_a.to_le_bytes());
        hasher.update(&pool.swap_count.to_le_bytes());
    }

    Hash(*hasher.finalize().as_bytes()).to_hex()
}

fn hash_len_prefixed_str(hasher: &mut blake3::Hasher, s: &str) {
    let len = u32::try_from(s.len()).unwrap_or(u32::MAX);
    hasher.update(&len.to_le_bytes());
    hasher.update(s.as_bytes());
}

fn compute_state_commitment_from_txn(
    write_txn: &redb::WriteTransaction,
    accounts_overlay: &HashMap<String, AccountState>,
    pools_overlay: &HashMap<String, AmmPoolState>,
    total_issued_zek: u128,
    total_txs: u64,
    pq_verified_txs: u64,
) -> Result<String, NodeError> {
    let mut accounts: BTreeMap<String, AccountState> = BTreeMap::new();
    {
        let accounts_tbl = write_txn
            .open_table(ACCOUNTS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open accounts commitment read: {e}")))?;
        let iter = accounts_tbl
            .iter()
            .map_err(|e| NodeError::Storage(format!("iter accounts commitment: {e}")))?;
        for item in iter {
            let (k, v) =
                item.map_err(|e| NodeError::Storage(format!("account commitment item: {e}")))?;
            accounts.insert(k.value().to_owned(), decode_bincode(v.value())?);
        }
    }
    for (addr, acct) in accounts_overlay {
        accounts.insert(addr.clone(), acct.clone());
    }

    let mut pools: BTreeMap<String, AmmPoolState> = BTreeMap::new();
    {
        let pools_tbl = write_txn
            .open_table(POOLS_TABLE)
            .map_err(|e| NodeError::Storage(format!("open pools commitment read: {e}")))?;
        let iter = pools_tbl
            .iter()
            .map_err(|e| NodeError::Storage(format!("iter pools commitment: {e}")))?;
        for item in iter {
            let (k, v) =
                item.map_err(|e| NodeError::Storage(format!("pool commitment item: {e}")))?;
            pools.insert(k.value().to_owned(), decode_bincode(v.value())?);
        }
    }
    for (pool_id, pool) in pools_overlay {
        pools.insert(pool_id.clone(), pool.clone());
    }

    Ok(compute_state_commitment(
        &accounts,
        &pools,
        total_issued_zek,
        total_txs,
        pq_verified_txs,
    ))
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

fn compute_block_hash(
    height: u64,
    prev_hash: &str,
    state_root: &str,
    txs_root: &str,
    ts_unix: u64,
    tx_count: usize,
) -> String {
    let mut hasher = blake3::Hasher::new();
    hasher.update(b"ZEKKO_BLOCK_HASH_v2");
    hasher.update(&height.to_le_bytes());
    hasher.update(prev_hash.as_bytes());
    hasher.update(state_root.as_bytes());
    hasher.update(txs_root.as_bytes());
    hasher.update(&ts_unix.to_le_bytes());
    hasher.update(&(tx_count as u64).to_le_bytes());
    Hash(*hasher.finalize().as_bytes()).to_hex()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::faucet::FaucetAmounts;
    use tempfile::tempdir;
    use zekko_types::CryptoScheme;

    #[test]
    fn legacy_symbols_and_serde_aliases_remain_compatible() {
        assert_eq!(AssetId::parse("ZKO").unwrap(), AssetId::Zko);
        assert_eq!(AssetId::parse("tZKO").unwrap(), AssetId::Zko);
        assert_eq!(AssetId::parse("tzko").unwrap(), AssetId::Zko);
        assert_eq!(AssetId::parse("USDC").unwrap(), AssetId::Usdc);
        assert_eq!(AssetId::parse("tUSDC").unwrap(), AssetId::Usdc);
        assert_eq!(AssetId::parse("WBTC").unwrap(), AssetId::Wbtc);
        assert_eq!(AssetId::parse("tWBTC").unwrap(), AssetId::Wbtc);
        assert_eq!(AssetId::Zko.symbol(), "ZKO");
        assert_eq!(AssetId::Usdc.symbol(), "USDC");
        assert_eq!(AssetId::Wbtc.symbol(), "WBTC");

        assert_eq!(serde_json::to_string(&AssetId::Zko).unwrap(), "\"ZKO\"");
        assert_eq!(
            serde_json::from_str::<AssetId>("\"tZKO\"").unwrap(),
            AssetId::Zko
        );
        assert_eq!(
            serde_json::from_str::<AssetId>("\"tUSDC\"").unwrap(),
            AssetId::Usdc
        );
        assert_eq!(
            serde_json::from_str::<AssetId>("\"tWBTC\"").unwrap(),
            AssetId::Wbtc
        );

        let balances: AddressBalances =
            serde_json::from_str(r#"{"tZKO":"10","tUSDC":"20","tWBTC":"30"}"#).unwrap();
        assert_eq!(balances.zko, "10");
        assert_eq!(balances.usdc, "20");
        assert_eq!(balances.wbtc, "30");
        let reencoded = serde_json::to_value(&balances).unwrap();
        assert_eq!(reencoded["ZKO"], "10");
        assert_eq!(reencoded["USDC"], "20");
        assert_eq!(reencoded["WBTC"], "30");
        assert!(reencoded.get("tZKO").is_none());

        let amounts: FaucetAmounts =
            serde_json::from_str(r#"{"tZKO":"100","tUSDC":"500"}"#).unwrap();
        assert_eq!(amounts.zko, "100");
        assert_eq!(amounts.usdc, "500");
        let reencoded_amt = serde_json::to_value(&amounts).unwrap();
        assert_eq!(reencoded_amt["ZKO"], "100");
        assert_eq!(reencoded_amt["USDC"], "500");
        assert!(reencoded_amt.get("tZKO").is_none());

        let acct: AccountState =
            serde_json::from_str(r#"{"nonce":1,"tzko":"5","tusdc":"6","twbtc":"7","tx_ids":[]}"#)
                .unwrap();
        assert_eq!(acct.zko, "5");
        assert_eq!(acct.usdc, "6");
        assert_eq!(acct.wbtc, "7");
    }

    #[test]
    fn mul_div_u128_handles_deep_amm_pools_without_overflow() {
        let pool_zko = GENESIS_POOL_USDC_ZKO; // 500M ZKO = 5e26
        let pool_usdc = GENESIS_POOL_USDC_USDC; // 2.5M USDC = 2.5e12
        let pool_wbtc_zko = GENESIS_POOL_WBTC_ZKO; // 500M ZKO = 5e26
        let pool_wbtc = GENESIS_POOL_WBTC_WBTC; // 50 WBTC = 5e9

        // Confirm naive u128 product truly overflows on the 500M ZKO / 2.5M USDC pool.
        assert!(pool_zko.checked_mul(pool_usdc).is_none());

        // 1,000,000 ZKO -> USDC (0.30% fee => 997,000 ZKO in after fee)
        let in_1m_zko = 1_000_000 * ZEK_PER_ZKO;
        let in_1m_after_fee = in_1m_zko - mul_div_u128(in_1m_zko, 30, 10_000).unwrap();
        let usdc_out_1m =
            mul_div_u128(in_1m_after_fee, pool_usdc, pool_zko + in_1m_after_fee).unwrap();
        // ~4,975.06982... USDC
        assert!(usdc_out_1m > 4_975 * USDC_UNITS_PER_TOKEN);
        assert!(usdc_out_1m < 4_976 * USDC_UNITS_PER_TOKEN);

        // 5,000 USDC -> ZKO
        let in_5k_usdc = 5_000 * USDC_UNITS_PER_TOKEN;
        let in_5k_after_fee = in_5k_usdc - mul_div_u128(in_5k_usdc, 30, 10_000).unwrap();
        let zko_out_5k =
            mul_div_u128(in_5k_after_fee, pool_zko, pool_usdc + in_5k_after_fee).unwrap();
        // ~995,013.96... ZKO
        assert!(zko_out_5k > 995_000 * ZEK_PER_ZKO);
        assert!(zko_out_5k < 996_000 * ZEK_PER_ZKO);

        // 10,000,000 ZKO -> USDC (naive u128 product 9.97e24 * 2.5e12 = 2.49e37, close to max;
        // test full 500M ZKO -> USDC too where product exceeds u128::MAX!)
        let in_10m_zko = 10_000_000 * ZEK_PER_ZKO;
        let in_10m_after_fee = in_10m_zko - mul_div_u128(in_10m_zko, 30, 10_000).unwrap();
        let usdc_out_10m =
            mul_div_u128(in_10m_after_fee, pool_usdc, pool_zko + in_10m_after_fee).unwrap();
        assert!(usdc_out_10m > 48_800 * USDC_UNITS_PER_TOKEN);
        assert!(usdc_out_10m < 49_000 * USDC_UNITS_PER_TOKEN);

        let huge_out = mul_div_u128(pool_zko, pool_usdc, pool_zko + pool_zko).unwrap();
        assert_eq!(huge_out, pool_usdc / 2);

        // 1,000,000 ZKO -> WBTC
        let wbtc_out_1m =
            mul_div_u128(in_1m_after_fee, pool_wbtc, pool_wbtc_zko + in_1m_after_fee).unwrap();
        // ~0.09950139 WBTC
        assert!(wbtc_out_1m > 9_900_000);
        assert!(wbtc_out_1m < 10_000_000);

        // 1 WBTC -> ZKO
        let in_1_wbtc = WBTC_UNITS_PER_TOKEN;
        let in_1_wbtc_after_fee = in_1_wbtc - mul_div_u128(in_1_wbtc, 30, 10_000).unwrap();
        let zko_out_1_wbtc = mul_div_u128(
            in_1_wbtc_after_fee,
            pool_wbtc_zko,
            pool_wbtc + in_1_wbtc_after_fee,
        )
        .unwrap();
        // ~9,774,693... ZKO
        assert!(zko_out_1_wbtc > 9_700_000 * ZEK_PER_ZKO);
        assert!(zko_out_1_wbtc < 9_800_000 * ZEK_PER_ZKO);

        // Edge cases: denom == 0, u128::MAX boundary, and quotient overflow
        assert_eq!(mul_div_u128(10, 20, 0), None);
        assert_eq!(
            mul_div_u128(u128::MAX, u128::MAX, u128::MAX),
            Some(u128::MAX)
        );
        assert_eq!(mul_div_u128(u128::MAX, 2, 1), None);
        assert_eq!(mul_u128_wide(u128::MAX, u128::MAX), (u128::MAX - 1, 1));
    }

    #[test]
    fn open_migrates_legacy_faucet_10m_db_idempotently_and_preserves_state() {
        use crate::faucet::{FaucetService, FAUCET_DRIP_USDC, FAUCET_DRIP_ZKO};
        use crate::tx::MIN_TX_FEE_ZEK;
        use zekko_crypto::agility::AgileKeypair;
        use zekko_crypto::signer::{AuditedSigner, HybridSigner, InMemoryHybridSigner};

        let dir = tempdir().unwrap();
        let db_path = dir.path().join("legacy_10m.redb");

        // Create initial DB then rewrite it to look like a legacy pre-1M-drip live volume.
        let state = NodeState::open_legacy_testnet_1(&db_path).unwrap();
        drop(state);

        let faucet_addr = faucet_treasury_address().to_bech32m();
        let protocol_addr = protocol_treasury_address().to_bech32m();
        let existing_user = Address([0x42; 32]).to_bech32m();
        let existing_user_acct = AccountState {
            nonce: 3,
            zko: (250 * ZEK_PER_ZKO).to_string(),
            usdc: (750 * USDC_UNITS_PER_TOKEN).to_string(),
            wbtc: "12345".to_owned(),
            tx_ids: vec!["aabbcc".to_owned()],
        };
        let legacy_faucet_zko = 10_000_000 * ZEK_PER_ZKO;
        let legacy_faucet_acct = AccountState {
            nonce: 0,
            zko: legacy_faucet_zko.to_string(),
            usdc: GENESIS_FAUCET_USDC.to_string(),
            wbtc: GENESIS_FAUCET_WBTC.to_string(),
            tx_ids: vec!["drip0".to_owned()],
        };
        let legacy_proto_zko = 39_000_000 * ZEK_PER_ZKO;
        let legacy_proto_acct = AccountState {
            nonce: 0,
            zko: legacy_proto_zko.to_string(),
            usdc: "0".to_owned(),
            wbtc: "0".to_owned(),
            tx_ids: Vec::new(),
        };
        let legacy_usdc_pool = AmmPoolState {
            pool_id: "ZKO-USDC".to_owned(),
            token_a: "ZKO".to_owned(),
            token_b: "USDC".to_owned(),
            reserve_a: (500_000 * ZEK_PER_ZKO).to_string(),
            reserve_b: (100_000 * USDC_UNITS_PER_TOKEN).to_string(),
            fee_bps: AMM_FEE_BPS,
            volume_a: (1_000 * ZEK_PER_ZKO).to_string(),
            swap_count: 5,
        };
        let legacy_wbtc_pool = AmmPoolState {
            pool_id: "ZKO-WBTC".to_owned(),
            token_a: "ZKO".to_owned(),
            token_b: "WBTC".to_owned(),
            reserve_a: (500_000 * ZEK_PER_ZKO).to_string(),
            reserve_b: WBTC_UNITS_PER_TOKEN.to_string(),
            fee_bps: AMM_FEE_BPS,
            volume_a: (500 * ZEK_PER_ZKO).to_string(),
            swap_count: 2,
        };
        let legacy_meta = ChainMeta {
            height: 100,
            tip_hash: "11".repeat(32),
            state_root: "22".repeat(32),
            total_issued_zek: (50_000_000 * ZEK_PER_ZKO).to_string(),
            total_txs: 12,
            pq_verified_txs: 12,
            last_block_time_ms: 1_700_000_000_000,
            avg_block_time_ms: 2_000,
            interval_samples: 100,
        };
        let legacy_block_100 = StoredBlock {
            summary: BlockSummary {
                height: 100,
                hash: "11".repeat(32),
                prev_hash: "00".repeat(32),
                state_root: "22".repeat(32),
                timestamp_unix: 1_700_000_000,
                tx_count: 1,
                pq_tx_count: 1,
                block_reward_zek: GENESIS_REWARD_ZEK.to_string(),
                sealer_pubkey: None,
                sealer_sig: None,
            },
            tx_ids: vec!["aabbcc".to_owned()],
        };
        let dummy_env = HybridEnvelope {
            version: 1,
            scheme: CryptoScheme::HybridEd25519MlDsa65,
            domain: "zekko-testnet-1:tx:v1".to_owned(),
            payload: b"{}".to_vec(),
            classical_pk: vec![1; 32],
            pq_pk: vec![2; 32],
            classical_sig: vec![3; 64],
            pq_sig: vec![4; 64],
        };
        let legacy_tx = TxRecord {
            tx_id: "aabbcc".to_owned(),
            tx_type: "transfer".to_owned(),
            status: "confirmed".to_owned(),
            block_height: Some(100),
            timestamp_unix: 1_700_000_000,
            from: existing_user.clone(),
            to: existing_user.clone(),
            asset: "ZKO".to_owned(),
            amount: ZEK_PER_ZKO.to_string(),
            fee_zek: MIN_TX_FEE_ZEK.to_string(),
            nonce: 2,
            scheme: "hybrid-ed25519-mldsa65".to_owned(),
            pq_verified: true,
            classical_pk_bytes: 32,
            pq_pk_bytes: 32,
            classical_sig_bytes: 64,
            pq_sig_bytes: 64,
            envelope: dummy_env,
            swap_details: None,
        };

        {
            let db = Database::create(&db_path).unwrap();
            let wtx = db.begin_write().unwrap();
            {
                let mut meta_tbl = wtx.open_table(META_TABLE).unwrap();
                meta_tbl.remove(MIGRATION_FAUCET_1M_KEY).unwrap();
                put_bincode(&mut meta_tbl, META_KEY, &legacy_meta).unwrap();
                let mut blocks_tbl = wtx.open_table(BLOCKS_TABLE).unwrap();
                put_bincode(&mut blocks_tbl, 100u64, &legacy_block_100).unwrap();
                let mut txs_tbl = wtx.open_table(TXS_TABLE).unwrap();
                put_bincode(&mut txs_tbl, "aabbcc", &legacy_tx).unwrap();
                let mut accts = wtx.open_table(ACCOUNTS_TABLE).unwrap();
                put_bincode(&mut accts, faucet_addr.as_str(), &legacy_faucet_acct).unwrap();
                put_bincode(&mut accts, protocol_addr.as_str(), &legacy_proto_acct).unwrap();
                put_bincode(&mut accts, existing_user.as_str(), &existing_user_acct).unwrap();
                let mut pools = wtx.open_table(POOLS_TABLE).unwrap();
                put_bincode(&mut pools, "ZKO-USDC", &legacy_usdc_pool).unwrap();
                put_bincode(&mut pools, "ZKO-WBTC", &legacy_wbtc_pool).unwrap();
            }
            wtx.commit().unwrap();
        }

        // First reopen runs migration_faucet_1m_v1.
        let migrated = NodeState::open_legacy_testnet_1(&db_path).unwrap();
        let info = migrated.chain_info().unwrap();
        assert_eq!(info.height, 100);
        assert_eq!(info.total_txs, 12);
        assert_eq!(info.faucet_treasury_zek, GENESIS_FAUCET_ZKO.to_string());

        // Existing user balance, block 100, and tx history preserved.
        let user_after = migrated.address_summary(&existing_user).unwrap();
        assert_eq!(user_after.nonce, 3);
        assert_eq!(user_after.balances.zko, (250 * ZEK_PER_ZKO).to_string());
        assert_eq!(
            user_after.balances.usdc,
            (750 * USDC_UNITS_PER_TOKEN).to_string()
        );
        assert_eq!(user_after.balances.wbtc, "12345");
        assert_eq!(migrated.block_by_height(100).unwrap().txs.len(), 1);
        assert_eq!(migrated.get_tx("aabbcc").unwrap().status, "confirmed");

        // Pools topped up while preserving swap_count and volume_a.
        let usdc_pool = migrated.get_pool("ZKO-USDC").unwrap();
        assert_eq!(usdc_pool.reserve_a, GENESIS_POOL_USDC_ZKO.to_string());
        assert_eq!(usdc_pool.reserve_b, GENESIS_POOL_USDC_USDC.to_string());
        assert_eq!(usdc_pool.swap_count, 5);
        assert_eq!(usdc_pool.volume_a, (1_000 * ZEK_PER_ZKO).to_string());
        let wbtc_pool = migrated.get_pool("ZKO-WBTC").unwrap();
        assert_eq!(wbtc_pool.reserve_a, GENESIS_POOL_WBTC_ZKO.to_string());
        assert_eq!(wbtc_pool.reserve_b, GENESIS_POOL_WBTC_WBTC.to_string());
        assert_eq!(wbtc_pool.swap_count, 2);

        // Immediately supports a 1,000,000 ZKO faucet drip + 1,000,000 ZKO swap.
        let trader =
            AgileKeypair::from_master_seed(CryptoScheme::HybridEd25519MlDsa65, [0x99; 32]).unwrap();
        let trader_addr = Address(trader.hybrid_key_id());
        let faucet = FaucetService::with_limits(0, 0);
        let drip = faucet
            .drip(&migrated, &trader_addr.to_bech32m(), "127.0.0.1")
            .unwrap();
        assert_eq!(drip.amounts.zko, FAUCET_DRIP_ZKO.to_string());
        assert_eq!(drip.amounts.usdc, FAUCET_DRIP_USDC.to_string());
        migrated.seal_block(false).unwrap().unwrap();

        let swap_signer = AuditedSigner::new(
            InMemoryHybridSigner::generate(CryptoScheme::HybridEd25519MlDsa65).unwrap(),
        );
        let swap_env = swap_signer
            .sign_envelope(crate::tx::FAUCET_DOMAIN, b"swap")
            .unwrap();
        let swap_amt = 1_000_000 * ZEK_PER_ZKO;
        migrated
            .enqueue_verified_swap(
                swap_env,
                trader_addr,
                "ZKO-USDC".to_owned(),
                AssetId::Zko,
                swap_amt,
                AssetId::Usdc,
                1,
                1,
                0,
                0,
                0,
            )
            .unwrap();
        migrated.seal_block(false).unwrap().unwrap();

        let trader_after = migrated.address_summary(&trader_addr.to_bech32m()).unwrap();
        assert_eq!(trader_after.balances.zko, "0");
        assert!(
            trader_after.balances.usdc.parse::<u128>().unwrap()
                > FAUCET_DRIP_USDC + 4_975 * USDC_UNITS_PER_TOKEN
        );

        let faucet_after_drip: u128 = migrated
            .chain_info()
            .unwrap()
            .faucet_treasury_zek
            .parse()
            .unwrap();
        assert_eq!(faucet_after_drip, GENESIS_FAUCET_ZKO - FAUCET_DRIP_ZKO);
        drop(migrated);

        // Second reopen MUST NOT refill the drained 1,000,000 ZKO from faucet_treasury.
        let reopened = NodeState::open_legacy_testnet_1(&db_path).unwrap();
        let faucet_after_reopen: u128 = reopened
            .chain_info()
            .unwrap()
            .faucet_treasury_zek
            .parse()
            .unwrap();
        assert_eq!(faucet_after_reopen, GENESIS_FAUCET_ZKO - FAUCET_DRIP_ZKO);
    }

    #[test]
    fn open_migrates_legacy_pools_and_normalizes_historical_txs() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("legacy.redb");

        // Create initial DB, then overwrite with legacy keys/symbols to simulate a pre-upgrade Railway volume.
        let state = NodeState::open_legacy_testnet_1(&db_path).unwrap();
        drop(state);

        let legacy_usdc = AmmPoolState {
            pool_id: "tZKO-tUSDC".to_owned(),
            token_a: "tZKO".to_owned(),
            token_b: "tUSDC".to_owned(),
            reserve_a: "499000000000000000000000".to_owned(),
            reserve_b: "100200000000".to_owned(),
            fee_bps: AMM_FEE_BPS,
            volume_a: "1000000000000000000000".to_owned(),
            swap_count: 7,
        };
        let legacy_wbtc = AmmPoolState {
            pool_id: "tZKO-tWBTC".to_owned(),
            token_a: "tZKO".to_owned(),
            token_b: "tWBTC".to_owned(),
            reserve_a: "501000000000000000000000".to_owned(),
            reserve_b: "99800000".to_owned(),
            fee_bps: AMM_FEE_BPS,
            volume_a: "1000000000000000000000".to_owned(),
            swap_count: 3,
        };
        let dummy_env = HybridEnvelope {
            version: 1,
            scheme: CryptoScheme::HybridEd25519MlDsa65,
            domain: "zekko-testnet-1:swap:v1".to_owned(),
            payload: br#"{"pool_id":"tZKO-tUSDC"}"#.to_vec(),
            classical_pk: vec![1; 32],
            pq_pk: vec![2; 32],
            classical_sig: vec![3; 64],
            pq_sig: vec![4; 64],
        };
        let legacy_tx = TxRecord {
            tx_id: "deadbeef".to_owned(),
            tx_type: "swap".to_owned(),
            status: "confirmed".to_owned(),
            block_height: Some(1),
            timestamp_unix: 1_700_000_000,
            from: "zk1sender".to_owned(),
            to: "tZKO-tUSDC".to_owned(),
            asset: "tZKO".to_owned(),
            amount: "1000".to_owned(),
            fee_zek: "1000000000000000".to_owned(),
            nonce: 0,
            scheme: "hybrid-ed25519-mldsa65".to_owned(),
            pq_verified: true,
            classical_pk_bytes: 32,
            pq_pk_bytes: 32,
            classical_sig_bytes: 64,
            pq_sig_bytes: 64,
            envelope: dummy_env.clone(),
            swap_details: Some(SwapSummary {
                pool_id: "tZKO-tUSDC".to_owned(),
                token_in: "tZKO".to_owned(),
                amount_in: "1000".to_owned(),
                token_out: "tUSDC".to_owned(),
                amount_out: "200".to_owned(),
                fee_amount: "3".to_owned(),
            }),
        };

        {
            let db = Database::create(&db_path).unwrap();
            let wtx = db.begin_write().unwrap();
            {
                let mut pools = wtx.open_table(POOLS_TABLE).unwrap();
                pools.remove("ZKO-USDC").unwrap();
                pools.remove("ZKO-WBTC").unwrap();
                put_bincode(&mut pools, "tZKO-tUSDC", &legacy_usdc).unwrap();
                put_bincode(&mut pools, "tZKO-tWBTC", &legacy_wbtc).unwrap();
                let mut txs = wtx.open_table(TXS_TABLE).unwrap();
                put_bincode(&mut txs, "deadbeef", &legacy_tx).unwrap();
            }
            wtx.commit().unwrap();
        }

        // First reopen runs migration.
        let migrated = NodeState::open_legacy_testnet_1(&db_path).unwrap();
        let pools = migrated.list_pools().unwrap();
        assert_eq!(pools.len(), 2);

        let usdc_pool = migrated.get_pool("ZKO-USDC").unwrap();
        assert_eq!(usdc_pool.pool_id, "ZKO-USDC");
        assert_eq!(usdc_pool.token_a, "ZKO");
        assert_eq!(usdc_pool.token_b, "USDC");
        assert_eq!(usdc_pool.reserve_a, legacy_usdc.reserve_a);
        assert_eq!(usdc_pool.reserve_b, legacy_usdc.reserve_b);
        assert_eq!(usdc_pool.volume_a, legacy_usdc.volume_a);
        assert_eq!(usdc_pool.swap_count, 7);

        // Legacy pool ID lookup resolves to migrated canonical pool.
        assert_eq!(migrated.get_pool("tZKO-tUSDC").unwrap(), usdc_pool);
        assert_eq!(migrated.get_pool("tZKO-tWBTC").unwrap().pool_id, "ZKO-WBTC");

        let tx = migrated.get_tx("deadbeef").unwrap();
        assert_eq!(tx.asset, "ZKO");
        assert_eq!(tx.to, "ZKO-USDC");
        let swap = tx.swap_details.unwrap();
        assert_eq!(swap.pool_id, "ZKO-USDC");
        assert_eq!(swap.token_in, "ZKO");
        assert_eq!(swap.token_out, "USDC");
        // Signed envelope bytes remain unmodified.
        assert_eq!(tx.envelope, dummy_env);

        drop(migrated);

        // Verify legacy keys were removed from raw POOLS_TABLE.
        {
            let db = Database::create(&db_path).unwrap();
            let rtx = db.begin_read().unwrap();
            let pools = rtx.open_table(POOLS_TABLE).unwrap();
            assert!(pools.get("tZKO-tUSDC").unwrap().is_none());
            assert!(pools.get("tZKO-tWBTC").unwrap().is_none());
            assert!(pools.get("ZKO-USDC").unwrap().is_some());
            assert!(pools.get("ZKO-WBTC").unwrap().is_some());
        }

        // Second reopen is idempotent.
        let reopened = NodeState::open_legacy_testnet_1(&db_path).unwrap();
        assert_eq!(reopened.get_pool("ZKO-USDC").unwrap(), usdc_pool);
        assert_eq!(reopened.list_pools().unwrap().len(), 2);
    }
}
