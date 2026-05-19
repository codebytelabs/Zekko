# Zekko Networking Architecture

## Overview

Zekko uses a multi-layered networking stack for efficient block and transaction propagation:

1. **Transport Layer**: QUIC for reliable, low-latency communication
2. **Gossip Layer**: GossipSub for peer-to-peer message propagation
3. **Propagation Layer**: Turbine for efficient block sharding and fanout

## Transport Layer (QUIC)

### QUIC Transport

Zekko uses QUIC as the underlying transport protocol:

- **Reliable**: Built-in retransmission and congestion control
- **Low latency**: 0-RTT connection establishment
- **Multiplexing**: Multiple streams over single connection
- **Encryption**: TLS 1.3 by default

### Connection Management

```rust
struct QuicTransport {
    config: QuicConfig,
    connections: HashMap<PeerId, QuicConnection>,
    subscriptions: HashMap<Topic, Vec<PeerId>>,
}
```

### Peer Discovery

- **mDNS**: Local network peer discovery
- **Bootstrap nodes**: Hardcoded entry points
- **Peer exchange**: Peers share their peer lists

## Gossip Layer (GossipSub)

### GossipSub Protocol

Zekko uses libp2p's GossipSub for message propagation:

- **Topics**: Messages are published to named topics (blocks, votes, txs)
- **Mesh**: Peers form a mesh for each topic
- **Gossip**: Messages are gossiped through the mesh
- **IHAVE/IWANT**: Efficient message exchange protocol

### Message Types

```rust
enum GossipMessage {
    Block(Block),
    Vote(Vote),
    Transaction(Transaction),
    DkgDeal(DkgDeal),
    DkgResponse(DkgResponse),
}
```

### Topic Configuration

```rust
const BLOCK_TOPIC: &str = "/zekko/blocks/1.0.0";
const VOTE_TOPIC: &str = "/zekko/votes/1.0.0";
const TX_TOPIC: &str = "/zekko/txs/1.0.0";
const DKG_TOPIC: &str = "/zekko/dkg/1.0.0";
```

## Propagation Layer (Turbine)

### Turbine Block Propagation

Turbine is Solana-style block propagation that reduces bandwidth:

1. **Block Sharding**: Split block into FEC-encoded shreds
2. **Tree Fanout**: Propagate shreds down a validator tree
3. **Bandwidth**: O(log N) per node instead of O(N)

### Shred Structure

```rust
struct Shred {
    block_hash: Hash,
    index: u32,
    total: u32,
    data_shards: u32,
    data: Vec<u8>,
    signature: Vec<u8>,
}
```

### FEC Encoding

Uses Reed-Solomon forward error correction:

- **Data shards**: Original block data
- **Parity shards**: Redundant data for recovery
- **Configurable**: Adjust based on network conditions

### Fanout Tree

Validators are arranged in a tree for propagation:

```
Leader
  ├── Validator 1
  │   ├── Validator 4
  │   └── Validator 5
  ├── Validator 2
  │   ├── Validator 6
  │   └── Validator 7
  └── Validator 3
      ├── Validator 8
      └── Validator 9
```

## DKG Networking

### DKG Message Types

```rust
enum DkgMessage {
    Deal(DkgDeal),
    Response(DkgResponse),
    Justification(DkgJustification),
}
```

### DKG Protocol Flow

1. **Deal Phase**: Dealer sends encrypted shares to all participants
2. **Response Phase**: Participants respond with validity checks
3. **Complaint Phase**: Invalid deals trigger complaints
4. **Justification Phase**: Dealers provide justification for complaints
5. **Finalization**: Participants finalize their secret shares

### In-Memory Channels (Testing)

For integration tests, DKG uses in-memory channels:

```rust
let (deal_tx, deal_rx) = tokio::sync::mpsc::unbounded_channel();
let (response_tx, response_rx) = tokio::sync::mpsc::unbounded_channel();
```

## Bandwidth Optimization

### Target: ≤200KB per block

Optimization strategies:

1. **Turbine sharding**: Reduces per-node bandwidth
2. **Compression**: Compress block data before transmission
3. **Pruning**: Remove unnecessary data from blocks
4. **Batching**: Aggregate multiple transactions

### Measurement

Bandwidth is measured per block:

```rust
fn measure_block_bandwidth(block: &Block) -> usize {
    let serialized = bincode::serialize(block).unwrap();
    serialized.len()
}
```

## Security Considerations

### Peer Authentication

- **Node IDs**: Cryptographic peer identities
- **Signed messages**: All gossip messages are signed
- **Peer scoring**: Misbehaving peers are penalized

### DDoS Resistance

- **Rate limiting**: Per-peer message rate limits
- **Peer scoring**: Reduce spam from bad peers
- **Connection limits**: Maximum concurrent connections

### Privacy

- **Encryption**: All QUIC connections are encrypted
- **Peer anonymity**: mDNS doesn't reveal peer identities
- **Optional plaintext mempool**: `--insecure-plaintext-mempool` flag for debugging

## Configuration

### CLI Flags

```bash
# Networking backend
--p2p libp2p

# Listen addresses
--listen /ip4/0.0.0.0/tcp/0

# Bootstrap peers
--peer /dns4/zekko-node-0/tcp/4001/p2p/12D3KooW...

# Block production delay
--initial-delay-ms 5000
```

### Devnet Configuration

For single-process devnets, use `--p2p inprocess`:

```bash
zekko-node devnet --p2p inprocess --validators 7
```

For multi-container devnets, use `--p2p libp2p`:

```bash
zekko-node run --p2p libp2p --listen /ip4/0.0.0.0/tcp/4001
```

## Future Enhancements

- **Erlang-style gossip**: More robust propagation
- **QUIC datagrams**: UDP-style messaging for low-latency txs
- **Endpoint routing**: NAT traversal improvements
- **Bandwidth-aware sharding**: Dynamic shred count based on network
