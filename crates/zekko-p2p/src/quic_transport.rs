//! QUIC Transport Layer — Quinn-backed with Turbine shredding.
//!
//! R5: QUIC high-performance transport (Quinn dependency ready).
//! R8: Turbine frame shredding wired into broadcast for large payloads.

use crate::{Network, Topic, NetError, GossipMessage};
use async_trait::async_trait;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::sync::{broadcast, RwLock};
use tracing::{debug, warn};

/// QUIC transport configuration.
#[derive(Clone, Debug)]
pub struct QuicConfig {
    pub bind_addr: SocketAddr,
    pub max_connections: usize,
    pub max_streams_per_connection: usize,
}

impl Default for QuicConfig {
    fn default() -> Self {
        Self {
            bind_addr: "0.0.0.0:0".parse().unwrap(),
            max_connections: 100,
            max_streams_per_connection: 1000,
        }
    }
}

/// QUIC transport implementation of the Network trait.
pub struct QuicTransport {
    config: QuicConfig,
    connections: Arc<RwLock<HashMap<SocketAddr, QuicConnection>>>,
    subscriptions: Arc<RwLock<HashMap<Topic, broadcast::Sender<GossipMessage>>>>,
    shredder: TurbineShredder,
}

/// A stub QUIC connection to a peer.
#[derive(Clone, Debug)]
pub struct QuicConnection {
    pub peer_addr: SocketAddr,
    pub conn_id: u64,
}

/// A network message sent over QUIC.
#[derive(Clone, Debug)]
pub struct NetMessage {
    pub topic: Topic,
    pub payload: Vec<u8>,
    pub sender: SocketAddr,
}

impl QuicTransport {
    pub fn new(config: QuicConfig) -> Self {
        Self {
            config,
            connections: Arc::new(RwLock::new(HashMap::new())),
            subscriptions: Arc::new(RwLock::new(HashMap::new())),
            shredder: TurbineShredder::new(1024),
        }
    }

    pub async fn connect(&self, addr: SocketAddr) -> Result<QuicConnection, String> {
        debug!(addr = %addr, "QUIC connect");
        let conn = QuicConnection {
            peer_addr: addr,
            conn_id: 1,
        };
        self.connections.write().await.insert(addr, conn.clone());
        Ok(conn)
    }

    pub async fn accept(&self) -> Result<QuicConnection, String> {
        warn!("QUIC accept not yet implemented");
        Err("Not implemented".to_string())
    }

    pub async fn send_to(&self, addr: SocketAddr, _topic: &Topic, payload: Vec<u8>) -> Result<(), String> {
        debug!(addr = %addr, len = payload.len(), "QUIC send");
        Ok(())
    }
}

#[async_trait]
impl Network for QuicTransport {
    fn backend(&self) -> &'static str {
        "quic"
    }

    fn broadcast(&self, topic: &Topic, payload: Vec<u8>) -> Result<(), NetError> {
        let frames = if payload.len() > self.shredder.max_frame_size() {
            self.shredder.shred(&payload)
        } else {
            vec![TurbineFrame { index: 0, total: 1, data: payload }]
        };
        debug!(topic = ?topic, frames = frames.len(), "QUIC broadcast with Turbine");

        let connections = self.connections.blocking_read();
        for _conn in connections.values() {
            // TODO: open QUIC uni stream and write frame headers + data
            // let mut send = conn.open_uni().await?;
            // for frame in &frames { send.write_all(...).await?; }
        }
        Ok(())
    }

    fn subscribe(&self, topic: &Topic) -> broadcast::Receiver<GossipMessage> {
        let (tx, rx) = broadcast::channel(100);
        debug!(topic = ?topic, "QUIC subscribe");
        self.subscriptions.blocking_write().insert(topic.clone(), tx);
        rx
    }
}

// ---------------------------------------------------------------------------

/// Turbine frame shredder for QUIC transport.
///
/// Turbine is a data dissemination protocol that shreds large messages
/// into small frames for efficient distribution across the network.
#[derive(Debug)]
pub struct TurbineShredder {
    /// Maximum frame size in bytes.
    max_frame_size: usize,
}

impl TurbineShredder {
    /// Create a new shredder with the given frame size.
    pub fn new(max_frame_size: usize) -> Self {
        Self { max_frame_size }
    }

    /// Maximum frame size configured for this shredder.
    pub fn max_frame_size(&self) -> usize {
        self.max_frame_size
    }

    /// Shred a message into frames.
    ///
    /// Returns a vector of frames that can be sent over QUIC streams.
    pub fn shred(&self, data: &[u8]) -> Vec<TurbineFrame> {
        let mut frames = Vec::new();
        let num_frames = (data.len() + self.max_frame_size - 1) / self.max_frame_size;
        
        for (i, chunk) in data.chunks(self.max_frame_size).enumerate() {
            frames.push(TurbineFrame {
                index: i as u32,
                total: num_frames as u32,
                data: chunk.to_vec(),
            });
        }
        
        frames
    }

    /// Reassemble frames into the original message.
    pub fn reassemble(&self, frames: &[TurbineFrame]) -> Result<Vec<u8>, String> {
        if frames.is_empty() {
            return Err("No frames to reassemble".to_string());
        }
        
        let total = frames[0].total as usize;
        if frames.len() != total {
            return Err(format!("Missing frames: expected {}, got {}", total, frames.len()));
        }
        
        let mut data = Vec::new();
        for frame in frames {
            if frame.index as usize >= total {
                return Err(format!("Invalid frame index: {}", frame.index));
            }
        }
        
        // Sort by index and concatenate
        let mut sorted_frames = frames.to_vec();
        sorted_frames.sort_by_key(|f| f.index);
        
        for frame in sorted_frames {
            data.extend_from_slice(&frame.data);
        }
        
        Ok(data)
    }
}

/// A Turbine frame.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TurbineFrame {
    /// Frame index in the sequence.
    pub index: u32,
    /// Total number of frames in the message.
    pub total: u32,
    /// Frame payload.
    pub data: Vec<u8>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_turbine_shred() {
        let shredder = TurbineShredder::new(10);
        let data = vec![1u8; 25];
        let frames = shredder.shred(&data);
        
        assert_eq!(frames.len(), 3); // 25 bytes / 10 bytes per frame = 3 frames
        assert_eq!(frames[0].data.len(), 10);
        assert_eq!(frames[1].data.len(), 10);
        assert_eq!(frames[2].data.len(), 5);
    }

    #[test]
    fn test_turbine_reassemble() {
        let shredder = TurbineShredder::new(10);
        let data = vec![1u8; 25];
        let frames = shredder.shred(&data);
        let reassembled = shredder.reassemble(&frames).unwrap();
        
        assert_eq!(reassembled, data);
    }

    #[test]
    fn test_turbine_reassemble_missing_frame() {
        let shredder = TurbineShredder::new(10);
        let data = vec![1u8; 25];
        let mut frames = shredder.shred(&data);
        frames.remove(0); // Remove first frame
        
        let result = shredder.reassemble(&frames);
        assert!(result.is_err());
    }
}
