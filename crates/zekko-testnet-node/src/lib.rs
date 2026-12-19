// SPDX-License-Identifier: MIT OR Apache-2.0
//! Lean Post-Quantum Public Testnet node (`zekko-testnet-1`).
//!
//! Combines `zekko-types` and `zekko-crypto` (NIST FIPS 204 ML-DSA + Ed25519/secp256k1
//! hybrid envelopes) with persistent `redb` storage, a 2-second block sealer,
//! REST + JSON-RPC 2.0 endpoints, and a live WebSocket event stream.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

pub mod amm;
pub mod faucet;
pub mod rpc;
pub mod state;
pub mod tx;

pub use amm::{
    enrich_pool_view, list_pool_views, quote_swap, verify_and_submit_swap, PoolView, PoolsResponse,
    SubmitSwapResponse, SwapIntent, SwapQuoteQuery, SwapQuoteResponse,
};
pub use faucet::{
    FaucetAmounts, FaucetDripResponse, FaucetError, FaucetRequest, FaucetService,
    DEFAULT_FAUCET_COOLDOWN_SECS, ENV_FAUCET_COOLDOWN_SECS, FAUCET_DRIP_TUSDC, FAUCET_DRIP_TZKO,
};
pub use rpc::{
    build_router, build_router_with_cors, build_router_with_faucet_cooldown, HealthResponse,
    NodeMetrics, MAX_HTTP_BODY_BYTES,
};
pub use state::{
    faucet_treasury_address, protocol_treasury_address, spawn_block_sealer, AccountState,
    AddressBalances, AddressSummary, AmmPoolState, BlockDetail, BlockSummary, BlocksPage,
    ChainInfo, NodeError, NodeState, TxsPage, WsEvent,
};
pub use tx::{
    compute_key_id_from_envelope, compute_tx_id, derive_address_from_envelope,
    verify_and_parse_transfer_tx, verify_post_quantum_envelope, AssetId, SwapSummary,
    TransferIntent, TxRecord, TxValidationError, VerifiedTransfer, CHAIN_ID, CHAIN_NAME,
    FAUCET_DOMAIN, MIN_TX_FEE_ZEK, SWAP_DOMAIN, TX_DOMAIN,
};
