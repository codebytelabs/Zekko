use super::*;
use tokio::sync::broadcast;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tracing::{debug, info};

enum Command {
    Subscribe(Topic),
    Publish(Topic, Vec<u8>),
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
    /// Create a new libp2p network instance attached to the current Tokio runtime.
    pub fn new() -> Result<Arc<Self>, NetError> {
        let (cmd_tx, cmd_rx) = unbounded_channel();
        let topics = Arc::new(RwLock::new(HashMap::new()));
        let capacity = 1_024;

        let handle = tokio::runtime::Handle::try_current()
            .map_err(|e| NetError::Backend(format!("no tokio runtime: {e}")))?;

        handle.spawn(run_swarm(cmd_rx, topics.clone(), capacity));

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
}

async fn run_swarm(
    mut cmd_rx: UnboundedReceiver<Command>,
    topics: Arc<RwLock<HashMap<Topic, broadcast::Sender<GossipMessage>>>>,
    capacity: usize,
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
        .with_behaviour(|keypair| {
            let peer_id = keypair.public().to_peer_id();
            let gossipsub_config = libp2p::gossipsub::ConfigBuilder::default()
                .validation_mode(libp2p::gossipsub::ValidationMode::Strict)
                .build()
                .expect("gossipsub config");
            let gossipsub = libp2p::gossipsub::Behaviour::new(
                libp2p::gossipsub::MessageAuthenticity::Signed(keypair.clone()),
                gossipsub_config,
            )
            .expect("gossipsub behaviour");
            let mdns = libp2p::mdns::Behaviour::<libp2p::mdns::tokio::Tokio>::new(
                libp2p::mdns::Config::default(),
                peer_id,
            )
            .expect("mdns behaviour");
            let identify = libp2p::identify::Behaviour::new(libp2p::identify::Config::new(
                "/zekko/0.1.0".to_string(),
                keypair.public(),
            ));
            Behaviour {
                gossipsub,
                mdns,
                identify,
            }
        })
        .expect("behaviour")
        .build();

    if let Err(e) = swarm.listen_on("/ip4/0.0.0.0/tcp/0".parse().expect("multiaddr")) {
        tracing::error!(target = "zekko-p2p", "listen failed: {}", e);
        return;
    }

    loop {
        tokio::select! {
            event = swarm.select_next_some() => {
                match event {
                    libp2p::swarm::SwarmEvent::NewListenAddr { address, .. } => {
                        info!(target = "zekko-p2p", "listening on {}", address);
                    }
                    libp2p::swarm::SwarmEvent::Behaviour(BehaviourEvent::Gossipsub(
                        libp2p::gossipsub::Event::Message { message, .. }
                    )) => {
                        if let Some(topic) = topic_hashes.get(&message.topic) {
                            let mut guard = topics.write();
                            let sender = guard.entry(topic.clone()).or_insert_with(|| {
                                let (tx, _) = broadcast::channel(capacity);
                                tx
                            });
                            let _ = sender.send(GossipMessage {
                                topic: topic.clone(),
                                payload: message.data,
                            });
                        }
                    }
                    libp2p::swarm::SwarmEvent::Behaviour(BehaviourEvent::Mdns(
                        libp2p::mdns::Event::Discovered(peers)
                    )) => {
                        for (peer_id, addr) in peers {
                            debug!(target = "zekko-p2p", "mdns discovered {peer_id} @ {addr}");
                            swarm.behaviour_mut().gossipsub.add_explicit_peer(&peer_id);
                            if let Err(e) = swarm.dial(addr.clone()) {
                                debug!(target = "zekko-p2p", "dial {peer_id} failed: {e}");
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
                        // BUG #11: surface publish failures (e.g. InsufficientPeers,
                        // MessageTooLarge) at debug level instead of swallowing them.
                        if let Err(e) = swarm.behaviour_mut().gossipsub.publish(gtopic, payload) {
                            debug!(target = "zekko-p2p", "publish on {}: {e}", topic.0);
                        }
                    }
                    None => break,
                }
            }
        }
    }
}
