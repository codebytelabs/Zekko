// SPDX-License-Identifier: MIT OR Apache-2.0
//! Verifying HTTP follower sync client for `zekko-testnet-node`.
//!
//! Fetches the leader's canonical genesis via `GET /v1/genesis`, pulls full blocks in
//! batches from `GET /v1/sync/blocks?from=H&limit=N`, and verifies every block
//! (sealer signature, `prev_hash` linkage, every transaction `HybridEnvelope`,
//! deterministic re-execution, BLAKE3 state commitment, and block hash) before
//! committing atomically to `redb`. Reconnects with exponential backoff.

use crate::genesis::{GenesisConfig, GenesisResponse};
use crate::state::{NodeError, NodeState, SyncBlocksResponse};
use std::time::Duration;
use tokio::sync::watch;
use tracing::{error, info, warn};

/// Configuration for the background follower sync loop.
#[derive(Clone, Debug)]
pub struct FollowerConfig {
    /// Leader RPC base URL (no trailing slash).
    pub leader_url: String,
    /// Number of full blocks requested per batch (`1..=100`).
    pub batch_limit: usize,
    /// Poll interval when caught up with the leader tip.
    pub poll_interval: Duration,
    /// Initial retry backoff after a transient network or verification error.
    pub initial_backoff: Duration,
    /// Maximum retry backoff cap.
    pub max_backoff: Duration,
}

impl FollowerConfig {
    /// Construct a [`FollowerConfig`] with safe defaults (`batch=50`, `poll=1s`,
    /// backoff `1s..=30s`).
    #[must_use]
    pub fn new(leader_url: impl Into<String>) -> Self {
        Self {
            leader_url: leader_url.into().trim_end_matches('/').to_owned(),
            batch_limit: 50,
            poll_interval: Duration::from_secs(1),
            initial_backoff: Duration::from_secs(1),
            max_backoff: Duration::from_secs(30),
        }
    }
}

/// Fetch `GET {leader_url}/v1/genesis`, verify its `genesis_hash`, and optionally check
/// that it matches a locally configured [`GenesisConfig`].
pub async fn fetch_and_verify_genesis(
    client: &reqwest::Client,
    leader_url: &str,
    expected_genesis: Option<&GenesisConfig>,
) -> Result<GenesisConfig, NodeError> {
    let base = leader_url.trim_end_matches('/');
    let url = format!("{base}/v1/genesis");
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| NodeError::Storage(format!("fetch leader genesis {url}: {e}")))?;

    if !resp.status().is_success() {
        return Err(NodeError::Storage(format!(
            "leader genesis {url} returned HTTP {}",
            resp.status()
        )));
    }

    let body: GenesisResponse = resp
        .json()
        .await
        .map_err(|e| NodeError::VerificationFailed(format!("decode leader genesis JSON: {e}")))?;

    let canonical = body.genesis.canonicalize();
    let computed_hash = canonical.genesis_hash()?;
    if computed_hash != body.genesis_hash {
        return Err(NodeError::VerificationFailed(format!(
            "leader genesis_hash mismatch: computed {computed_hash}, claimed {}",
            body.genesis_hash
        )));
    }

    if let Some(expected) = expected_genesis {
        let expected_hash = expected.genesis_hash()?;
        if computed_hash != expected_hash {
            return Err(NodeError::VerificationFailed(format!(
                "leader genesis_hash `{computed_hash}` does not match configured genesis `{expected_hash}`"
            )));
        }
    }

    Ok(canonical)
}

/// Perform a single sync batch against `leader_url`, verifying and committing each block
/// sequentially. Returns the number of newly applied blocks (including genesis pinning if
/// block `0` was not yet signed locally).
pub async fn sync_once(
    state: &NodeState,
    client: &reqwest::Client,
    leader_url: &str,
    batch_limit: usize,
) -> Result<usize, NodeError> {
    let base = leader_url.trim_end_matches('/');
    let clamped_limit = batch_limit.clamp(1, 100);
    let local_height = state.height()?;
    let need_signed_genesis = local_height == 0 && !state.has_signed_genesis()?;
    let from = if need_signed_genesis {
        0
    } else {
        local_height.saturating_add(1)
    };

    let url = format!("{base}/v1/sync/blocks?from={from}&limit={clamped_limit}");
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| NodeError::Storage(format!("fetch sync blocks {url}: {e}")))?;

    if !resp.status().is_success() {
        return Err(NodeError::Storage(format!(
            "leader sync {url} returned HTTP {}",
            resp.status()
        )));
    }

    let page: SyncBlocksResponse = resp
        .json()
        .await
        .map_err(|e| NodeError::VerificationFailed(format!("decode sync blocks JSON: {e}")))?;

    if page.blocks.is_empty() {
        return Ok(0);
    }

    let state_clone = state.clone();
    let blocks = page.blocks;
    let applied = tokio::task::spawn_blocking(move || -> Result<usize, NodeError> {
        let mut count = 0usize;
        for block in &blocks {
            if block.summary.height == 0 && need_signed_genesis {
                state_clone.apply_genesis_block(block)?;
            } else {
                state_clone.apply_verified_block(block)?;
            }
            count = count.saturating_add(1);
        }
        Ok(count)
    })
    .await
    .map_err(|e| NodeError::Storage(format!("follower verify task join error: {e}")))??;

    Ok(applied)
}

/// Spawn the long-running follower synchronization loop with exponential backoff.
pub fn spawn_follower_loop(
    state: NodeState,
    config: FollowerConfig,
    mut shutdown: watch::Receiver<bool>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        let mut backoff = config.initial_backoff;

        loop {
            if *shutdown.borrow() {
                break;
            }

            match sync_once(&state, &client, &config.leader_url, config.batch_limit).await {
                Ok(applied) => {
                    backoff = config.initial_backoff;
                    if applied > 0 {
                        let new_height = state.height().unwrap_or(0);
                        info!(
                            applied,
                            height = new_height,
                            leader = %config.leader_url,
                            "follower verified and committed blocks"
                        );
                    }
                    // If a full batch arrived, immediately pull the next batch without sleeping.
                    if applied < config.batch_limit.clamp(1, 100) {
                        tokio::select! {
                            _ = tokio::time::sleep(config.poll_interval) => {}
                            changed = shutdown.changed() => {
                                if changed.is_err() || *shutdown.borrow() {
                                    break;
                                }
                            }
                        }
                    }
                }
                Err(err) => {
                    match &err {
                        NodeError::VerificationFailed(reason) => {
                            error!(
                                leader = %config.leader_url,
                                error = %reason,
                                backoff_secs = backoff.as_secs(),
                                "follower REJECTED tampered or invalid block from leader; DB unchanged"
                            );
                        }
                        other => {
                            warn!(
                                leader = %config.leader_url,
                                error = %other,
                                backoff_secs = backoff.as_secs(),
                                "follower sync failed; retrying with backoff"
                            );
                        }
                    }
                    let wait = backoff;
                    backoff = backoff.saturating_mul(2).min(config.max_backoff);
                    tokio::select! {
                        _ = tokio::time::sleep(wait) => {}
                        changed = shutdown.changed() => {
                            if changed.is_err() || *shutdown.borrow() {
                                break;
                            }
                        }
                    }
                }
            }
        }
    })
}
