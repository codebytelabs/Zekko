//! DKG runner for zekko-node.
//!
//! This module orchestrates per-epoch DKG ceremonies, triggering DKG
//! when the validator set changes and integrating with consensus.

use std::sync::Arc;
use std::time::Duration;
use tokio::sync::RwLock;
use tracing::{info, error};
use zekko_p2p::{Network, dkg_protocol::{DkgRunner, DkgConfig, DkgControl}};
use zekko_consensus::BftConsensus;
use zekko_crypto::dkg::Scalar;

/// DKG orchestrator that runs DKG ceremonies per epoch.
pub struct DkgOrchestrator {
    /// Last completed DKG group public key.
    group_pk: Arc<RwLock<Option<[u8; 32]>>>,
    /// Network interface.
    network: Arc<dyn Network>,
    /// Consensus instance for validator set changes.
    consensus: Arc<BftConsensus>,
    /// My validator index.
    my_index: u32,
    /// Last completed DKG epoch.
    last_epoch: Arc<RwLock<u64>>,
}

impl DkgOrchestrator {
    /// Create a new DKG orchestrator.
    pub fn new(
        network: Arc<dyn Network>,
        consensus: Arc<BftConsensus>,
        my_index: u32,
    ) -> Self {
        Self {
            group_pk: Arc::new(RwLock::new(None)),
            network,
            consensus,
            my_index,
            last_epoch: Arc::new(RwLock::new(0)),
        }
    }

    /// Start the DKG orchestrator background task.
    pub async fn start(&self) -> Result<(), String> {
        info!(
            my_index = self.my_index,
            "DKG orchestrator started"
        );

        // Spawn background task to monitor for validator set changes
        // Note: Monitor loop is a placeholder for now
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(10)).await;
                // TODO: Check validator set changes from consensus
            }
        });

        Ok(())
    }

    /// Trigger a DKG ceremony for the current validator set.
    pub async fn run_dkg(&self, n: u32, t: u32) -> Result<[u8; 32], String> {
        info!(
            my_index = self.my_index,
            n = n,
            t = t,
            "Starting DKG ceremony"
        );

        let config = DkgConfig {
            deal_timeout: Duration::from_secs(2),
            response_timeout: Duration::from_secs(1),
            justification_timeout: Duration::from_secs(1),
            min_honest: t,
        };

        let runner = DkgRunner::new(
            self.network.clone(),
            self.my_index,
            n,
            t,
            config,
        )?;

        // Start the DKG runner
        let control_tx = runner.control_tx();
        control_tx.send(DkgControl::Start)
            .map_err(|e| format!("Failed to send start command: {}", e))?;

        // Wait for finalization with timeout
        tokio::time::sleep(Duration::from_secs(10)).await;

        // Check if finalized before spawning
        let pk = runner.group_public_key().await
            .ok_or_else(|| "DKG did not finalize within timeout".to_string())?;

        // Store the group public key
        {
            let mut guard = self.group_pk.write().await;
            *guard = Some(pk);
        }

        // Spawn the runner task
        let my_index = self.my_index;
        tokio::spawn(async move {
            if let Err(e) = runner.run().await {
                error!("DKG runner error for validator {}: {}", my_index, e);
            }
        });

        info!(
            my_index = self.my_index,
            "DKG ceremony completed, group PK: {:02x}",
            pk[0]
        );

        Ok(pk)
    }

    /// Get the current group public key if DKG has finalized.
    pub async fn group_public_key(&self) -> Option<[u8; 32]> {
        let guard = self.group_pk.read().await;
        *guard
    }

    /// Get my secret share if DKG has finalized.
    /// Note: Secret share is not stored after DKG finalization in this simplified implementation.
    pub async fn secret_share(&self) -> Option<Scalar> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_dkg_orchestrator_creation() {
        // This test would require mocking Network and BftConsensus
        // For now, it's a placeholder
    }
}
