//! DKG Protocol over libp2p gossip.
//!
//! This module implements the async state machine for distributed key generation
//! over the gossip network. It handles deals, responses, justifications, and
//! timeouts as specified in docs/DKG_PROTOCOL.md.
//!
//! State machine:
//!   INIT → DEALING → AWAITING → FINALIZED
//!   (with COMPLAINING → JUSTIFYING paths for timeouts)

use crate::{Network, Topic};
use zekko_crypto::dkg::{DkgParticipant, DkgDeal, DkgResponse, DkgJustification, Scalar};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{RwLock, broadcast};
use tracing::{debug, info};

// ---------------------------------------------------------------------------
// DKG Protocol Configuration
// ---------------------------------------------------------------------------

/// DKG protocol timeouts and thresholds.
#[derive(Clone, Debug)]
pub struct DkgConfig {
    /// Timeout for receiving all deals (T1).
    pub deal_timeout: Duration,
    /// Timeout for receiving responses (T2).
    pub response_timeout: Duration,
    /// Timeout for receiving justifications (T3).
    pub justification_timeout: Duration,
    /// Minimum number of honest dealers required.
    pub min_honest: u32,
}

impl Default for DkgConfig {
    fn default() -> Self {
        Self {
            deal_timeout: Duration::from_secs(2),
            response_timeout: Duration::from_secs(1),
            justification_timeout: Duration::from_secs(1),
            min_honest: 3,
        }
    }
}

// ---------------------------------------------------------------------------
// DKG Protocol State Machine
// ---------------------------------------------------------------------------

/// Current state of the DKG protocol state machine.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DkgStateMachineState {
    /// Initial state - waiting to start.
    Init,
    /// Broadcasting and receiving deals.
    Dealing,
    /// Waiting for responses (t+1 within T1).
    AwaitingResponses,
    /// Complaint phase - handling bad dealers.
    Complaining,
    /// Justification phase - bad dealers defending.
    Justifying,
    /// Finalized - group key derived.
    Finalized,
    /// Failed - protocol did not complete.
    Failed(String),
}

/// DKG protocol state machine.
#[derive(Debug, Clone)]
pub struct DkgStateMachine {
    /// My participant instance.
    participant: DkgParticipant,
    /// Current state.
    state: DkgStateMachineState,
    /// Deals received from other dealers.
    received_deals: Vec<DkgDeal>,
    /// Responses received.
    responses: Vec<DkgResponse>,
    /// Justifications received.
    justifications: Vec<DkgJustification>,
    /// Timestamp of state entry.
    state_entry_time: Instant,
    /// Configuration.
    config: DkgConfig,
}

impl DkgStateMachine {
    /// Create a new DKG state machine.
    pub fn new(participant: DkgParticipant, config: DkgConfig) -> Self {
        Self {
            participant,
            state: DkgStateMachineState::Init,
            received_deals: Vec::new(),
            responses: Vec::new(),
            justifications: Vec::new(),
            state_entry_time: Instant::now(),
            config,
        }
    }

    /// Get current state.
    pub fn state(&self) -> &DkgStateMachineState {
        &self.state
    }

    /// Get my participant index.
    pub fn my_index(&self) -> u32 {
        self.participant.state.my_index
    }

    /// Check if timeout has elapsed for current state.
    pub fn has_timed_out(&self) -> bool {
        let timeout = match self.state {
            DkgStateMachineState::Dealing => self.config.deal_timeout,
            DkgStateMachineState::AwaitingResponses => self.config.response_timeout,
            DkgStateMachineState::Complaining => self.config.justification_timeout,
            DkgStateMachineState::Justifying => self.config.justification_timeout,
            _ => return false,
        };
        self.state_entry_time.elapsed() > timeout
    }

    /// Transition to next state based on current conditions.
    pub fn transition(&mut self) -> Result<DkgTransition, String> {
        match self.state {
            DkgStateMachineState::Init => {
                self.state = DkgStateMachineState::Dealing;
                self.state_entry_time = Instant::now();
                Ok(DkgTransition::BroadcastDeals)
            }
            DkgStateMachineState::Dealing => {
                // Check if we've received n-1 deals (all except our own)
                let n = self.participant.state.n;
                if self.received_deals.len() >= (n - 1) as usize || self.has_timed_out() {
                    self.state = DkgStateMachineState::AwaitingResponses;
                    self.state_entry_time = Instant::now();
                    Ok(DkgTransition::BroadcastResponses)
                } else {
                    Ok(DkgTransition::Wait)
                }
            }
            DkgStateMachineState::AwaitingResponses => {
                let t = self.participant.state.t;
                // Need at least t+1 responses to proceed
                if self.responses.len() >= (t + 1) as usize || self.has_timed_out() {
                    self.participant.process_responses(&self.responses);
                    
                    // Check if there are complaints
                    let has_complaints = self.responses.iter().any(|r| !r.valid);
                    if has_complaints {
                        self.state = DkgStateMachineState::Complaining;
                        self.state_entry_time = Instant::now();
                        Ok(DkgTransition::EnterComplaining)
                    } else {
                        self.finalize()
                    }
                } else {
                    Ok(DkgTransition::Wait)
                }
            }
            DkgStateMachineState::Complaining => {
                // Wait for justifications or timeout
                if self.has_timed_out() {
                    self.finalize()
                } else {
                    Ok(DkgTransition::Wait)
                }
            }
            DkgStateMachineState::Justifying => {
                if self.has_timed_out() {
                    self.finalize()
                } else {
                    Ok(DkgTransition::Wait)
                }
            }
            DkgStateMachineState::Finalized | DkgStateMachineState::Failed(_) => {
                Ok(DkgTransition::Wait)
            }
        }
    }

    /// Finalize the DKG.
    fn finalize(&mut self) -> Result<DkgTransition, String> {
        self.participant.finalize();
        self.state = DkgStateMachineState::Finalized;
        self.state_entry_time = Instant::now();
        Ok(DkgTransition::Finalized)
    }

    /// Handle incoming deal.
    pub fn handle_deal(&mut self, deal: DkgDeal) -> Result<DkgTransition, String> {
        if self.state != DkgStateMachineState::Dealing {
            return Ok(DkgTransition::Ignore);
        }
        
        if deal.recipient_index == self.my_index() {
            let response = self.participant.receive_deal(&deal);
            self.received_deals.push(deal);
            self.responses.push(response);
            Ok(DkgTransition::ProcessResponse)
        } else {
            Ok(DkgTransition::Ignore)
        }
    }

    /// Handle incoming response.
    pub fn handle_response(&mut self, response: DkgResponse) -> Result<DkgTransition, String> {
        if self.state != DkgStateMachineState::AwaitingResponses {
            return Ok(DkgTransition::Ignore);
        }
        
        self.responses.push(response);
        Ok(DkgTransition::ProcessResponse)
    }

    /// Handle incoming justification.
    pub fn handle_justification(&mut self, justification: DkgJustification) -> Result<DkgTransition, String> {
        if !matches!(self.state, DkgStateMachineState::Complaining | DkgStateMachineState::Justifying) {
            return Ok(DkgTransition::Ignore);
        }
        
        self.justifications.push(justification);
        Ok(DkgTransition::ProcessJustification)
    }

    /// Get group public key if finalized.
    pub fn group_public_key(&self) -> Option<[u8; 32]> {
        if self.state == DkgStateMachineState::Finalized {
            Some(self.participant.state.group_public_key)
        } else {
            None
        }
    }

    /// Get secret share if finalized.
    pub fn secret_share(&self) -> Option<Scalar> {
        if self.state == DkgStateMachineState::Finalized {
            Some(self.participant.state.secret_share)
        } else {
            None
        }
    }
}

// ---------------------------------------------------------------------------
// Transition actions
// ---------------------------------------------------------------------------

/// Action to take after a state transition.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DkgTransition {
    /// Broadcast my deals to all peers.
    BroadcastDeals,
    /// Broadcast responses to deals.
    BroadcastResponses,
    /// Enter complaint phase.
    EnterComplaining,
    /// Process a response.
    ProcessResponse,
    /// Process a justification.
    ProcessJustification,
    /// DKG finalized successfully.
    Finalized,
    /// Wait for more messages.
    Wait,
    /// Ignore message (wrong phase).
    Ignore,
}

// ---------------------------------------------------------------------------
// DKG Protocol Runner
// ---------------------------------------------------------------------------

/// Async DKG protocol runner that handles gossip messages.
pub struct DkgRunner {
    /// State machine.
    state_machine: Arc<RwLock<DkgStateMachine>>,
    /// Network interface.
    network: Arc<dyn Network>,
    /// My validator index.
    my_index: u32,
    /// Total validators.
    n: u32,
    /// Threshold.
    t: u32,
    /// Configuration.
    config: DkgConfig,
    /// Channel for external control.
    control_tx: broadcast::Sender<DkgControl>,
}

/// Control messages for DKG runner.
#[derive(Clone, Debug)]
pub enum DkgControl {
    /// Start DKG ceremony.
    Start,
    /// Stop DKG ceremony.
    Stop,
    /// Query current state.
    QueryState,
}

impl DkgRunner {
    /// Create a new DKG runner.
    pub fn new(
        network: Arc<dyn Network>,
        my_index: u32,
        n: u32,
        t: u32,
        config: DkgConfig,
    ) -> Result<Self, String> {
        let participant = DkgParticipant::new(my_index, n, t)
            .map_err(|e| format!("Failed to create DKG participant: {}", e))?;
        
        let state_machine = DkgStateMachine::new(participant, config.clone());
        let (control_tx, _) = broadcast::channel(100);

        Ok(Self {
            state_machine: Arc::new(RwLock::new(state_machine)),
            network,
            my_index,
            n,
            t,
            config,
            control_tx,
        })
    }

    /// Get control channel sender.
    pub fn control_tx(&self) -> broadcast::Sender<DkgControl> {
        self.control_tx.clone()
    }

    /// Run the DKG protocol.
    pub async fn run(&self) -> Result<(), String> {
        // Subscribe to DKG gossip topics
        let deals_topic = Topic::dkg_deals();
        let responses_topic = Topic::dkg_responses();
        let justifications_topic = Topic::dkg_justifications();

        let mut deals_rx = self.network.subscribe(&deals_topic);
        let mut responses_rx = self.network.subscribe(&responses_topic);
        let mut justifications_rx = self.network.subscribe(&justifications_topic);
        let mut control_rx = self.control_tx.subscribe();

        info!(
            my_index = self.my_index,
            n = self.n,
            t = self.t,
            "DKG runner started"
        );

        loop {
            tokio::select! {
                // Handle control messages
                Ok(ctrl) = control_rx.recv() => {
                    match ctrl {
                        DkgControl::Start => {
                            info!("DKG start command received");
                            // Generate and broadcast deals
                            let mut sm = self.state_machine.write().await;
                            sm.transition()?;
                            if let DkgTransition::BroadcastDeals = sm.transition()? {
                                let deals = sm.participant.generate_deals();
                                for deal in deals {
                                    let payload = bincode::serialize(&deal)
                                        .map_err(|e| format!("Serialization error: {}", e))?;
                                    self.network.broadcast(&deals_topic, payload)
                                        .map_err(|e| format!("Broadcast error: {}", e))?;
                                }
                            }
                        }
                        DkgControl::Stop => {
                            info!("DKG stop command received");
                            break;
                        }
                        DkgControl::QueryState => {
                            // Just a query, no action needed
                        }
                    }
                }

                // Handle deal messages
                Ok(msg) = deals_rx.recv() => {
                    if let Ok(deal) = bincode::deserialize::<DkgDeal>(&msg.payload) {
                        let mut sm = self.state_machine.write().await;
                        let _ = sm.handle_deal(deal);
                        // Check if we should transition
                        let _ = sm.transition();
                    }
                }

                // Handle response messages
                Ok(msg) = responses_rx.recv() => {
                    if let Ok(response) = bincode::deserialize::<DkgResponse>(&msg.payload) {
                        let mut sm = self.state_machine.write().await;
                        let _ = sm.handle_response(response);
                        let _ = sm.transition();
                    }
                }

                // Handle justification messages
                Ok(msg) = justifications_rx.recv() => {
                    if let Ok(justification) = bincode::deserialize::<DkgJustification>(&msg.payload) {
                        let mut sm = self.state_machine.write().await;
                        let _ = sm.handle_justification(justification);
                        let _ = sm.transition();
                    }
                }

                // Periodic timeout check
                _ = tokio::time::sleep(Duration::from_millis(100)) => {
                    let mut sm = self.state_machine.write().await;
                    if sm.has_timed_out() {
                        debug!("DKG timeout in state {:?}", sm.state());
                        let _ = sm.transition();
                    }
                }
            }
        }

        Ok(())
    }

    /// Get current group public key (if finalized).
    pub async fn group_public_key(&self) -> Option<[u8; 32]> {
        self.state_machine.read().await.group_public_key()
    }

    /// Get current secret share (if finalized).
    pub async fn secret_share(&self) -> Option<Scalar> {
        self.state_machine.read().await.secret_share()
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::InProcessNetwork;

    #[tokio::test]
    async fn dkg_state_machine_transitions() {
        let participant = DkgParticipant::new(1, 7, 4).unwrap();
        let config = DkgConfig::default();
        let mut sm = DkgStateMachine::new(participant, config);

        assert_eq!(sm.state(), &DkgStateMachineState::Init);
        
        let transition = sm.transition().unwrap();
        assert_eq!(transition, DkgTransition::BroadcastDeals);
        assert_eq!(sm.state(), &DkgStateMachineState::Dealing);
    }

    #[test]
    fn dkg_config_default() {
        let config = DkgConfig::default();
        assert_eq!(config.deal_timeout, Duration::from_secs(2));
        assert_eq!(config.response_timeout, Duration::from_secs(1));
    }
}
