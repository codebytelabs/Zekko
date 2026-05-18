use super::*;
use std::time::Duration;
use tokio::sync::broadcast;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tracing::{debug, info, warn};

enum Command {
    Subscribe(Topic),
    Publish(Topic, Vec<u8>),
}

/// Static configuration for [`LibP2pNetwork`].
///
/// Provided by the operator (CLI flags / Docker env / tests) so the backend
/// can be deployed in environments where mDNS does not work (Docker bridge
/// networks, cross-host devnets, NAT-traversed setups).
#[derive(Clone, Debug, Default)]
pub struct LibP2pConfig {
    /// Multiaddrs the local swarm should listen on.
    /// If empty, the backend falls back to `/ip4/0.0.0.0/tcp/0` (random port,
    /// all interfaces) — the original ergonomic default for tests.
    pub listen: Vec<String>,

    /// Bootstrap multiaddrs to dial on startup.  These are the peers we
    /// initially connect to; the libp2p `identify` protocol then propagates
    /// every other peer's listen addresses, so a small number of well-known
    /// seeds is enough to converge a mesh.
    pub peers: Vec<String>,

    /// Local broadcast channel capacity (per topic).
    /// Falls back to 1024 if `0`.
    pub capacity: usize,
}

/// libp2p-backed [`Network`] implementation using GossipSub, mDNS, and Identify.
pub struct LibP2pNetwork {
    cmd_tx: UnboundedSender<Command>,
    topics: Arc<RwLock<HashMap<Topic, broadcast::Sender<GossipMessage>>>>,
    capacity: usize,
}

impl std::fmt::Debug for LibP2pNetwork {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LibP2pNetwork")
            .field("topics", &self.topics.read().len())
            .finish()
    }
}

impl LibP2pNetwork {
    /// Create a new libp2p network instance with default config (random port,
    /// no explicit bootstrap peers — relies on mDNS for LAN discovery).
    ///
    /// Use [`LibP2pNetwork::with_config`] for Docker / multi-host deployments
    /// where explicit listen + peer addresses are required.
    pub fn new() -> Result<Arc<Self>, NetError> {
        Self::with_config(LibP2pConfig::default())
    }

    /// Create a new libp2p network instance with the supplied configuration.
    ///
    /// `cfg.listen` controls listen addrs (defaults to `/ip4/0.0.0.0/tcp/0`
    /// if empty).  `cfg.peers` is the bootstrap list — every entry is dialed
    /// once at startup; subsequent peer discovery is delegated to libp2p's
    /// `identify` + `mdns` behaviours.
    pub fn with_config(cfg: LibP2pConfig) -> Result<Arc<Self>, NetError> {
        let (cmd_tx, cmd_rx) = unbounded_channel();
        let topics = Arc::new(RwLock::new(HashMap::new()));
        let capacity = if cfg.capacity == 0 {
            1_024
        } else {
            cfg.capacity
        };

        let handle = tokio::runtime::Handle::try_current()
            .map_err(|e| NetError::Backend(format!("no tokio runtime: {e}")))?;

        handle.spawn(run_swarm(cmd_rx, topics.clone(), capacity, cfg));

        Ok(Arc::new(Self {
            cmd_tx,
            topics,
            capacity,
        }))
    }
}

impl Network for LibP2pNetwork {
    fn backend(&self) -> &'static str {
        "libp2p"
    }

    fn broadcast(&self, topic: &Topic, payload: Vec<u8>) -> Result<(), NetError> {
        // BUG #10 guard: you must `subscribe()` on a topic before publishing to it.
        // The local `topics` map is populated synchronously by `subscribe()`, so
        // this check fires immediately and deterministically at call time.
        if !self.topics.read().contains_key(topic) {
            return Err(NetError::Backend(format!(
                "topic '{}' not subscribed; call subscribe() first",
                topic.0
            )));
        }
        self.cmd_tx
            .send(Command::Publish(topic.clone(), payload))
            .map_err(|_| NetError::Backend("swarm task closed".into()))?;
        Ok(())
    }

    fn subscribe(&self, topic: &Topic) -> broadcast::Receiver<GossipMessage> {
        let mut guard = self.topics.write();
        let sender = guard.entry(topic.clone()).or_insert_with(|| {
            let (tx, _) = broadcast::channel(self.capacity);
            tx
        });
        let rx = sender.subscribe();
        drop(guard);
        let _ = self.cmd_tx.send(Command::Subscribe(topic.clone()));
        rx
    }
}

#[derive(libp2p::swarm::NetworkBehaviour)]
struct Behaviour {
    gossipsub: libp2p::gossipsub::Behaviour,
    mdns: libp2p::mdns::Behaviour<libp2p::mdns::tokio::Tokio>,
    identify: libp2p::identify::Behaviour,
    connection_limits: libp2p::connection_limits::Behaviour,
}

async fn run_swarm(
    mut cmd_rx: UnboundedReceiver<Command>,
    topics: Arc<RwLock<HashMap<Topic, broadcast::Sender<GossipMessage>>>>,
    capacity: usize,
    cfg: LibP2pConfig,
) {
    use futures::StreamExt;
    let mut topic_hashes: HashMap<libp2p::gossipsub::TopicHash, Topic> = HashMap::new();

    let mut swarm = libp2p::SwarmBuilder::with_new_identity()
        .with_tokio()
        .with_tcp(
            libp2p::tcp::Config::default(),
            libp2p::noise::Config::new,
            libp2p::yamux::Config::default,
        )
        .expect("tcp transport")
        .with_quic()
        .with_behaviour(|keypair| {
            let peer_id = keypair.public().to_peer_id();
            let gossipsub_config = libp2p::gossipsub::ConfigBuilder::default()
                .validation_mode(libp2p::gossipsub::ValidationMode::Strict)
                .build()
                .expect("gossipsub config");

            // Peer scoring parameters for 3-second block time
            // Penalize invalid messages, low message rate, and forwarding gaps
            let peer_score_params = libp2p::gossipsub::PeerScoreParams {
                // Decay intervals (in seconds) - appropriate for 3s block time
                decay_interval: Duration::from_secs(10),
                decay_to_zero: 0.01,

                // Topic-specific scoring
                topics: std::collections::HashMap::new(),

                // App-specific score weights
                app_specific_weight: 0.0,

                // P2P scoring
                ip_colocation_factor_weight: -35.0,
                ip_colocation_factor_threshold: 10.0,
                behaviour_penalty_weight: -16.0,
                behaviour_penalty_decay: 0.99,
                behaviour_penalty_threshold: 10.0,
                ..Default::default()
            };

            let peer_score_thresholds = libp2p::gossipsub::PeerScoreThresholds {
                // Gossip threshold: peers below this score are not gossiped to
                gossip_threshold: -100.0,
                // Publish threshold: peers below this score cannot publish
                publish_threshold: -200.0,
                // Graylist threshold: peers below this score are graylisted
                graylist_threshold: -300.0,
                // Accept PX threshold: peers below this score are excluded from PX
                accept_px_threshold: 0.0,
                // Opportunistic graft threshold
                opportunistic_graft_threshold: 5.0,
            };

            let mut gossipsub = libp2p::gossipsub::Behaviour::new(
                libp2p::gossipsub::MessageAuthenticity::Signed(keypair.clone()),
                gossipsub_config,
            )
            .expect("gossipsub behaviour");

            gossipsub
                .with_peer_score(peer_score_params, peer_score_thresholds)
                .expect("peer score config");
            let mdns = libp2p::mdns::Behaviour::<libp2p::mdns::tokio::Tokio>::new(
                libp2p::mdns::Config::default(),
                peer_id,
            )
            .expect("mdns behaviour");
            let identify = libp2p::identify::Behaviour::new(libp2p::identify::Config::new(
                "/zekko/0.1.0".to_string(),
                keypair.public(),
            ));
            let connection_limits = libp2p::connection_limits::Behaviour::new(
                libp2p::connection_limits::ConnectionLimits::default()
                    .with_max_established_incoming(Some(50))
                    .with_max_established_outgoing(Some(25)),
            );
            Behaviour {
                gossipsub,
                mdns,
                identify,
                connection_limits,
            }
        })
        .expect("behaviour")
        .with_swarm_config(|cfg| {
            // Without an explicit idle timeout, libp2p 0.53 closes connections
            // that lack active substreams within ~10 seconds.  GossipSub keeps
            // its own substreams hot only on traffic, so quiet topics like
            // pre-genesis blocks would otherwise see KeepAliveTimeout cascades.
            // 5 minutes is generous and matches Tendermint-class peer churn.
            cfg.with_idle_connection_timeout(Duration::from_secs(300))
        })
        .build();

    // Listen on each configured multiaddr; fall back to TCP + QUIC defaults
    // when none supplied.
    let listens: Vec<String> = if cfg.listen.is_empty() {
        vec![
            "/ip4/0.0.0.0/tcp/0".to_string(),
            "/ip4/0.0.0.0/udp/0/quic-v1".to_string(),
        ]
    } else {
        cfg.listen.clone()
    };
    for addr_str in &listens {
        match addr_str.parse::<libp2p::Multiaddr>() {
            Ok(addr) => {
                if let Err(e) = swarm.listen_on(addr.clone()) {
                    tracing::error!("listen on {addr} failed: {e}");
                }
            }
            Err(e) => {
                tracing::error!("invalid listen multiaddr {addr_str}: {e}",);
            }
        }
    }

    // Dial each bootstrap peer; libp2p's `identify` propagates the peer mesh.
    for addr_str in &cfg.peers {
        match addr_str.parse::<libp2p::Multiaddr>() {
            Ok(addr) => {
                info!("dialing bootstrap peer {addr}");
                if let Err(e) = swarm.dial(addr.clone()) {
                    warn!("dial bootstrap {addr} failed: {e}");
                }
            }
            Err(e) => {
                warn!("invalid peer multiaddr {addr_str}: {e}");
            }
        }
    }

    loop {
        tokio::select! {
            event = swarm.select_next_some() => {
                match event {
                    libp2p::swarm::SwarmEvent::NewListenAddr { address, .. } => {
                        info!("listening on {}", address);
                    }
                    libp2p::swarm::SwarmEvent::ConnectionEstablished {
                        peer_id, endpoint, ..
                    } => {
                        info!(
                            "connection established peer={peer_id} endpoint={endpoint:?}"
                        );
                    }
                    libp2p::swarm::SwarmEvent::ConnectionClosed {
                        peer_id, cause, ..
                    } => {
                        debug!(
                            "connection closed peer={peer_id} cause={cause:?}"
                        );
                    }
                    libp2p::swarm::SwarmEvent::Behaviour(BehaviourEvent::Gossipsub(
                        libp2p::gossipsub::Event::Subscribed { peer_id, topic },
                    )) => {
                        debug!(
                            "peer {peer_id} subscribed to topic {topic}"
                        );
                    }
                    libp2p::swarm::SwarmEvent::Behaviour(BehaviourEvent::Gossipsub(
                        libp2p::gossipsub::Event::Message { message, .. },
                    )) => {
                        if let Some(topic) = topic_hashes.get(&message.topic) {
                            let payload_len = message.data.len();
                            let mut guard = topics.write();
                            let sender = guard.entry(topic.clone()).or_insert_with(|| {
                                let (tx, _) = broadcast::channel(capacity);
                                tx
                            });
                            match sender.send(GossipMessage {
                                topic: topic.clone(),
                                payload: message.data,
                            }) {
                                Ok(n) => debug!(
                                    "received {} bytes on {} -> {n} subscribers",
                                    payload_len, topic.0
                                ),
                                Err(_) => debug!(
                                    "received {} bytes on {} but no local subscribers",
                                    payload_len, topic.0
                                ),
                            }
                        } else {
                            debug!(
                                "received gossip on unknown topic hash: {:?}",
                                message.topic
                            );
                        }
                    }
                    libp2p::swarm::SwarmEvent::Behaviour(BehaviourEvent::Mdns(
                        libp2p::mdns::Event::Discovered(peers)
                    )) => {
                        for (peer_id, addr) in peers {
                            debug!("mdns discovered {peer_id} @ {addr}");
                            swarm.behaviour_mut().gossipsub.add_explicit_peer(&peer_id);
                            if let Err(e) = swarm.dial(addr.clone()) {
                                debug!("dial {peer_id} failed: {e}");
                            }
                        }
                    }
                    libp2p::swarm::SwarmEvent::Behaviour(BehaviourEvent::Mdns(
                        libp2p::mdns::Event::Expired(peers)
                    )) => {
                        for (peer_id, _) in peers {
                            swarm.behaviour_mut().gossipsub.remove_explicit_peer(&peer_id);
                        }
                    }
                    _ => {}
                }
            }
            cmd = cmd_rx.recv() => {
                match cmd {
                    Some(Command::Subscribe(topic)) => {
                        let gtopic = libp2p::gossipsub::IdentTopic::new(&topic.0);
                        topic_hashes.insert(gtopic.hash(), topic.clone());
                        let _ = swarm.behaviour_mut().gossipsub.subscribe(&gtopic);
                    }
                    Some(Command::Publish(topic, payload)) => {
                        let gtopic = libp2p::gossipsub::IdentTopic::new(&topic.0);
                        let payload_len = payload.len();
                        // BUG #11: surface publish failures (e.g. InsufficientPeers,
                        // MessageTooLarge) at debug level instead of swallowing them.
                        match swarm.behaviour_mut().gossipsub.publish(gtopic, payload) {
                            Ok(msg_id) => {
                                debug!(
                                    "published on {} ({} bytes) msg_id={msg_id:?}",
                                    topic.0, payload_len,
                                );
                            }
                            Err(e) => {
                                debug!(
                                    "publish on {} ({} bytes) FAILED: {e}",
                                    topic.0, payload_len,
                                );
                            }
                        }
                    }
                    None => break,
                }
            }
        }
    }
}
