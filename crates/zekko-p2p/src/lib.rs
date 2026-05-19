//! Module M7 — P2P Networking Layer.
//!
//! Exposes a minimal [`Network`] trait suitable for both the default
//! in-process implementation (used in devnet / tests) and a production
//! `libp2p`-backed implementation (feature `libp2p-backend`).
//!
//! The trait is intentionally small:
//! - `broadcast` — fire-and-forget gossip over a topic.
//! - `subscribe` — receive gossip for a topic.
//!
//! Peer discovery, NAT traversal, and noise encryption are concerns of the
//! libp2p back-end only.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use thiserror::Error;
use tokio::sync::broadcast::{channel, Receiver, Sender};
use tracing::debug;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors raised by the networking layer.
#[derive(Debug, Error)]
pub enum NetError {
    /// The local channel for this topic is full.
    #[error("channel for topic '{topic}' is full")]
    Saturated {
        /// Topic name.
        topic: String,
    },

    /// Back-end error.
    #[error("backend error: {0}")]
    Backend(String),
}

// ---------------------------------------------------------------------------
// Messages and topics
// ---------------------------------------------------------------------------

/// A gossip topic. The `&'static str` is the wire identifier.
#[derive(Clone, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub struct Topic(pub String);

impl Topic {
    /// Convenience constructor for `&'static str`.
    pub fn new(name: &str) -> Self {
        Self(name.to_owned())
    }

    /// Gossip topic for DKG deal broadcasts (Phase 1).
    pub fn dkg_deals() -> Self {
        Self::new("dkg-deals")
    }

    /// Gossip topic for DKG response / complaint broadcasts (Phase 2).
    pub fn dkg_responses() -> Self {
        Self::new("dkg-responses")
    }

    /// Gossip topic for DKG justification broadcasts (Phase 3).
    pub fn dkg_justifications() -> Self {
        Self::new("dkg-justifications")
    }
}

/// A message as seen by consumers of [`Network::subscribe`].
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct GossipMessage {
    /// Topic the message arrived on.
    pub topic: Topic,
    /// Payload bytes.
    pub payload: Vec<u8>,
}

/// Request for a historical block by height (sent via gossip)
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BlockSyncRequest {
    /// The block height to request
    pub height: u64,
}

/// Response containing the requested block (sent via gossip)
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BlockSyncResponse {
    /// The block height this response is for
    pub height: u64,
    /// The block data, if available
    pub block: Option<zekko_types::Block>,
}

// ---------------------------------------------------------------------------
// Trait
// ---------------------------------------------------------------------------

/// The canonical networking interface.
pub trait Network: Send + Sync {
    /// Back-end identifier ("in-process", "libp2p", ...).
    fn backend(&self) -> &'static str;

    /// Broadcast `payload` over the given topic.
    fn broadcast(&self, topic: &Topic, payload: Vec<u8>) -> Result<(), NetError>;

    /// Subscribe to a topic; returns a fresh receiver.
    fn subscribe(&self, topic: &Topic) -> Receiver<GossipMessage>;
}

// ---------------------------------------------------------------------------
// In-process back-end (default)
// ---------------------------------------------------------------------------

/// An in-process pub/sub network suitable for tests and single-host devnets.
pub struct InProcessNetwork {
    topics: RwLock<HashMap<Topic, Sender<GossipMessage>>>,
    capacity: usize,
}

impl std::fmt::Debug for InProcessNetwork {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("InProcessNetwork")
            .field("topics", &self.topics.read().len())
            .field("capacity", &self.capacity)
            .finish()
    }
}

impl InProcessNetwork {
    /// Construct with default channel capacity (1,024).
    pub fn new() -> Arc<Self> {
        Self::with_capacity(1_024)
    }

    /// Construct with explicit channel capacity.
    pub fn with_capacity(capacity: usize) -> Arc<Self> {
        Arc::new(Self {
            topics: RwLock::new(HashMap::new()),
            capacity,
        })
    }

    fn sender_for(&self, topic: &Topic) -> Sender<GossipMessage> {
        let mut guard = self.topics.write();
        guard
            .entry(topic.clone())
            .or_insert_with(|| {
                let (tx, _rx) = channel::<GossipMessage>(self.capacity);
                tx
            })
            .clone()
    }
}

impl Network for InProcessNetwork {
    fn backend(&self) -> &'static str {
        "in-process"
    }

    fn broadcast(&self, topic: &Topic, payload: Vec<u8>) -> Result<(), NetError> {
        let sender = self.sender_for(topic);
        let message = GossipMessage {
            topic: topic.clone(),
            payload,
        };
        // `tokio::sync::broadcast::Sender::send` only fails when there are no
        // active receivers — not a hard error, but worth surfacing so operators
        // can notice when a subscriber task has died and nobody is listening.
        match sender.send(message) {
            Ok(n) => {
                debug!(topic = %topic.0, subscribers = n, "broadcast");
            }
            Err(_) => {
                debug!(
                    topic = %topic.0,
                    "broadcast dropped: no active subscribers",
                );
            }
        }
        Ok(())
    }

    fn subscribe(&self, topic: &Topic) -> Receiver<GossipMessage> {
        self.sender_for(topic).subscribe()
    }
}

// ---------------------------------------------------------------------------
// libp2p back-end
// ---------------------------------------------------------------------------

/// libp2p-backed gossip networking implementation.
#[cfg(feature = "libp2p-backend")]
pub mod libp2p_backend;

// S10 — Turbine block propagation
pub mod fec;
pub mod turbine;

// R2 — DKG protocol over libp2p
pub mod dkg_protocol;

// R5 — QUIC transport with Turbine shredding
pub mod quic_transport;

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn broadcast_is_received_by_subscribers() {
        let net = InProcessNetwork::new();
        let topic = Topic::new("blocks");
        let mut rx = net.subscribe(&topic);

        net.broadcast(&topic, b"hello".to_vec()).unwrap();
        let msg = rx.recv().await.unwrap();
        assert_eq!(msg.topic, topic);
        assert_eq!(msg.payload, b"hello");
    }

    #[tokio::test]
    async fn multiple_subscribers_receive_independently() {
        let net = InProcessNetwork::new();
        let topic = Topic::new("txs");
        let mut a = net.subscribe(&topic);
        let mut b = net.subscribe(&topic);

        net.broadcast(&topic, b"x".to_vec()).unwrap();
        assert_eq!(a.recv().await.unwrap().payload, b"x");
        assert_eq!(b.recv().await.unwrap().payload, b"x");
    }

    #[tokio::test]
    async fn isolated_topics_do_not_cross_pollinate() {
        let net = InProcessNetwork::new();
        let t_blocks = Topic::new("blocks");
        let t_txs = Topic::new("txs");
        let mut rx_txs = net.subscribe(&t_txs);

        net.broadcast(&t_blocks, b"ignore me".to_vec()).unwrap();
        // No message should arrive on the txs channel.
        let wait = tokio::time::timeout(std::time::Duration::from_millis(40), rx_txs.recv()).await;
        assert!(wait.is_err());
    }
}
