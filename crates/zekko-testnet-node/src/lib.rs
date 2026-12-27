// SPDX-License-Identifier: MIT OR Apache-2.0
//! Lean Post-Quantum Public Testnet node (`zekko-testnet-2`).
//!
//! Combines `zekko-types` and `zekko-crypto` (NIST FIPS 204 ML-DSA + Ed25519/secp256k1
//! hybrid envelopes) with persistent `redb` storage, a 2-second mempool block sealer
//! (30-second default idle heartbeat via `ZEKKO_HEARTBEAT_SECS`), REST + JSON-RPC 2.0
//! endpoints, and a live WebSocket event stream.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

pub mod amm;
pub mod faucet;
pub mod follower;
pub mod genesis;
pub mod rpc;
pub mod snapshot;
pub mod state;
pub mod tx;

pub use amm::{
    enrich_pool_view, list_pool_views, quote_swap, verify_and_parse_swap_intent,
    verify_and_submit_swap, PoolView, PoolsResponse, SubmitSwapResponse, SwapIntent,
    SwapQuoteQuery, SwapQuoteResponse, VerifiedSwap,
};
pub use faucet::{
    FaucetAmounts, FaucetDripResponse, FaucetError, FaucetRequest, FaucetService, RateLimitScope,
    DEFAULT_FAUCET_COOLDOWN_SECS, DEFAULT_FAUCET_IP_MAX_PER_HOUR, ENV_FAUCET_COOLDOWN_SECS,
    ENV_FAUCET_IP_MAX_PER_HOUR, FAUCET_DRIP_USDC, FAUCET_DRIP_ZKO, FAUCET_IP_WINDOW_SECS,
};
pub use follower::{fetch_and_verify_genesis, spawn_follower_loop, sync_once, FollowerConfig};
pub use genesis::{
    block_domain_for_chain, faucet_domain_for_chain, load_or_create_sealer_key,
    sealer_key_path_for_db, swap_domain_for_chain, tx_domain_for_chain, GenesisAllocation,
    GenesisConfig, GenesisPool, GenesisResponse, GenesisSealer, ENV_FOLLOW_URL, ENV_GENESIS_PATH,
    SEALER_KEY_FILENAME, TESTNET_1_GENESIS_TIMESTAMP_UNIX, TESTNET_2_CHAIN_ID,
    TESTNET_2_CHAIN_NAME, TESTNET_2_GENESIS_TIMESTAMP_UNIX,
};
pub use rpc::{
    build_router, build_router_with_cors, build_router_with_faucet_cooldown,
    build_router_with_limits, HealthResponse, NodeMetrics, DEFAULT_TRUST_PROXY_HOPS,
    ENV_TRUST_PROXY_HOPS, MAX_HTTP_BODY_BYTES,
};
pub use snapshot::{export_snapshot, import_snapshot, SnapshotSummary};
pub use state::{
    compute_state_commitment, faucet_treasury_address, heartbeat_interval_from_env, mul_div_u128,
    protocol_treasury_address, spawn_block_sealer, spawn_block_sealer_with_heartbeat, AccountState,
    AddressBalances, AddressSummary, AmmPoolState, BlockDetail, BlockSummary, BlocksPage,
    ChainInfo, NodeError, NodeState, SyncBlocksResponse, TxsPage, WsEvent, DEFAULT_HEARTBEAT_SECS,
    ENV_HEARTBEAT_SECS, GENESIS_FAUCET_USDC, GENESIS_FAUCET_ZKO, GENESIS_POOL_USDC_USDC,
    GENESIS_POOL_USDC_ZKO, GENESIS_POOL_WBTC_WBTC, GENESIS_POOL_WBTC_ZKO, MIN_HEARTBEAT_SECS,
};
pub use tx::{
    compute_key_id_from_envelope, compute_tx_id, derive_address_from_envelope,
    normalize_asset_symbol, normalize_pool_id, normalize_tx_record, verify_and_parse_transfer_tx,
    verify_and_parse_transfer_tx_for_chain, verify_post_quantum_envelope, AssetId, SwapSummary,
    TransferIntent, TxRecord, TxValidationError, VerifiedTransfer, BLOCK_DOMAIN, CHAIN_ID,
    CHAIN_NAME, FAUCET_DOMAIN, MIN_TX_FEE_ZEK, SWAP_DOMAIN, TX_DOMAIN,
};
