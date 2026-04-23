# Zekko Devnet Testing Guide

A practical manual for running Zekko nodes on your MacBook via Docker, testing with wallets, submitting transactions, visualizing the blockchain, and running comprehensive test scenarios.

> **Note:** Zekko is a UTXO-based blockchain with its own address format. Wallet integrations (Phantom, Solflare, etc.) require implementing the **Wallet Standard adapter** — this is planned for S7+. For devnet testing, use the provided CLI wallet tools.

---

## Table of Contents

1. [Prerequisites](#prerequisites)
2. [Docker Devnet Setup](#docker-devnet-setup)
3. [Block Explorer](#block-explorer)
4. [Wallet Management](#wallet-management)
5. [Test Scenarios](#test-scenarios)
6. [Observability & Metrics](#observability--metrics)
7. [Troubleshooting](#troubleshooting)

---

## Prerequisites

### Required Tools

| Tool | Purpose | Installation |
|------|---------|--------------|
| **Docker Desktop** | Container runtime | [Download for Mac](https://www.docker.com/products/docker-desktop) |
| **Homebrew** | Package manager | `/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"` |
| **jq** | JSON parsing | `brew install jq` |
| **curl** | HTTP requests | Pre-installed on macOS |

### Verify Installation

```bash
docker --version   # Should show 24.0+
docker run hello-world
jq --version
```

---

## Docker Devnet Setup

### Step 1: Build the Docker Image

```bash
cd /Users/vishnuvardhanmedara/Zekko

# Build Zekko node image (includes zekko-node + zekko-cli binaries)
docker build -t zekko-node:latest .
```

**What this does:**
- Compiles Zekko in release mode with `persistent` and `libp2p-backend` features
- Creates a lightweight Debian-based runtime image
- Exposes ports 26657 (RPC), 26658 (P2P), 9090 (Metrics)
- Includes health checks and `curl`/`jq` for debugging

### Step 2: Start the Multi-Node Devnet

```bash
# Start 3 validators + block explorer + Grafana + Prometheus
docker-compose -f docker-compose.devnet.yml up -d

# Watch logs in real-time
docker-compose -f docker-compose.devnet.yml logs -f zekko-node1

# Check all services
docker-compose -f docker-compose.devnet.yml ps
```

**Services started:**
| Service | Port | Description |
|---------|------|-------------|
| zekko-node1 | 26657 | Validator + RPC endpoint |
| zekko-node2 | 26667 | Validator |
| zekko-node3 | 26677 | Validator |
| explorer | 8080 | Block explorer web UI |
| prometheus | 9091 | Metrics collection |
| grafana | 3000 | Dashboards (admin/zekko123) |

### Step 3: Verify the Devnet is Running

```bash
# Check chain info
curl -s -X POST http://localhost:26657 \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"info","params":{}}' | jq

# Check chain tip (height, state root)
curl -s -X POST http://localhost:26657 \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tip","params":{}}' | jq
```

**Expected output:**
```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "network": "devnet",
    "height": 15,
    "validators": 3
  }
}
```

### Step 4: Stop and Clean Up

```bash
# Stop all services (data preserved)
docker-compose -f docker-compose.devnet.yml down

# Stop and WIPE all data (start from genesis)
docker-compose -f docker-compose.devnet.yml down -v

# Restart with existing data
docker-compose -f docker-compose.devnet.yml up -d
```

---

## Block Explorer

### Access the Web UI

Open your browser: **http://localhost:8080**

**What you'll see:**
- **Chain Stats**: Current block height, validator count, network name, state root
- **Recent Blocks**: Live feed of finalized blocks with hash and timestamp
- **Live Activity**: Real-time log of blocks, transactions, and epoch transitions
- **Auto-refresh**: Updates every 3 seconds

### Explorer Architecture

The explorer (`./explorer/`) is a Python Flask app that:
1. Polls the Zekko JSON-RPC endpoint every 3 seconds
2. Displays chain info, block feed, and activity log
3. Auto-detects new blocks and animates them into the feed

**To run explorer standalone:**
```bash
cd explorer
pip install flask requests flask-cors
python app.py
# Open http://localhost:8080
```

---

## Browser Wallet UI

A full-featured browser wallet at **http://localhost:8081** — works like Phantom/MetaMask but built specifically for Zekko devnet.

### What You Can Do

| Feature | How to Use |
|---------|------------|
| **Create Wallet** | Click "+ New Wallet", give it a name |
| **View Balance** | Auto-displayed on the Wallet tab |
| **Send ZKO** | Switch to Send tab, select wallet, enter address + amount |
| **Receive ZKO** | Click "Receive" to show your address + QR code |
| **View Activity** | Activity tab shows all sent/received transactions |
| **Check Chain Info** | Chain tab shows block height, validators, state root |

### Quick Wallet Test

```bash
# 1. Start the devnet (includes wallet UI)
docker-compose -f docker-compose.devnet.yml up -d

# 2. Open the wallet in your browser
open http://localhost:8081

# 3. Create your first wallet
#    - Click "+ New Wallet"
#    - Name it "alice"
#    - Click "Create"

# 4. Check your address
#    - Copy the address from the Receive modal
#    - It looks like: 0x7f3a...b2e1

# 5. Wait for blocks to earn coinbase rewards
#    - Switch to Chain tab, watch height grow
#    - Or open http://localhost:8080 (explorer) to see blocks

# 6. Create a second wallet "bob"

# 7. Send ZKO from alice to bob
#    - Switch to Send tab
#    - Select "alice" as sender
#    - Paste bob's address
#    - Enter amount (e.g., 50)
#    - Choose fee (Standard 0.001 ZKO)
#    - Click "Send Transaction"

# 8. Check Activity tab — transaction appears instantly
```

### Wallet Architecture

```
Browser (localhost:8081)
    ↓
wallet-ui (Node.js/Express)
    ├─ In-memory wallet store (devnet only)
    ├─ Balance queries → zekko-node1:26657 (RPC)
    ├─ Transaction submission → zekko-node1:26657 (RPC)
    └─ Static HTML/CSS/JS frontend
```

**Security:** Wallets are stored in memory only (lost on container restart). Private keys are generated client-side in `app.js`. For devnet testing only — **never use for real funds**.

---

## Wallet Management

### Generate a Wallet

```bash
cd /Users/vishnuvardhanmedara/Zekko

# Generate a new wallet (saved to ~/.zekko/wallets/)
./scripts/wallet.sh generate alice

# Output:
# Wallet created: /Users/you/.zekko/wallets/alice.json
# Address: 0x7f3a...b2e1
```

**Wallet file format:**
```json
{
  "name": "alice",
  "address": "0x7f3a...b2e1",
  "private_key": "a1b2c3...",
  "created_at": "2026-04-22T12:00:00Z"
}
```

> **Security Note:** Wallets are stored UNENCRYPTED in `~/.zekko/wallets/`. This is acceptable for devnet testing only. Never use these wallets for real funds.

### List Wallets

```bash
./scripts/wallet.sh list

# Output:
# Saved wallets in ~/.zekko/wallets:
#   alice
#     Address: 0x7f3a...b2e1
#     Created: 2026-04-22T12:00:00Z
```

### Check Balance

```bash
# Check balance for an address
./scripts/wallet.sh balance 0x7f3a...b2e1

# Or query via RPC directly
curl -s -X POST http://localhost:26657 \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "balance",
    "params": {"address": "0x7f3a...b2e1"}
  }' | jq
```

> **Note:** New wallets start with 0 balance. You earn ZKO from coinbase rewards when blocks are produced. Wait a few blocks, then check again.

### Send a Transaction

```bash
# Generate a second wallet
./scripts/wallet.sh generate bob

# Send 100 ZKO from alice to bob
./scripts/wallet.sh send alice 0x$(jq -r '.address' ~/.zekko/wallets/bob.json) 100

# Or use the full address
./scripts/wallet.sh send alice 0x1234... 100.5
```

**What happens:**
1. Script reads alice's private key from wallet file
2. Builds a UTXO transaction (spend inputs → create outputs)
3. Signs the transaction
4. Submits to node's mempool via RPC
5. Transaction gets included in the next block (~3-5 seconds)

### Transaction Load Testing

```bash
# Generate 10 recipient wallets
for i in {1..10}; do
  ./scripts/wallet.sh generate "recipient-$i" >/dev/null
done

# Flood the mempool with 50 transactions
for i in {1..50}; do
  RECIPIENT=$(jq -r '.address' ~/.zekko/wallets/recipient-$((i % 10 + 1)).json)
  ./scripts/wallet.sh send alice "$RECIPIENT" 0.01 &
done
wait

echo "Load test complete!"
```

### Wallet Integration Roadmap (S7+)

**Why use CLI wallets now?** Browser wallet support requires implementing the **Wallet Standard** (used by Phantom, Solflare, Backpack, etc.). This involves:

1. **Inject Provider API** — Expose `window.zekko` or `window.phantom.zekko` with methods:
   - `connect()` — Request user approval
   - `signTransaction(tx)` — Sign and return signature
   - `signMessage(msg)` — Sign arbitrary messages

2. **Transaction Serialization** — Convert Zekko's UTXO transactions to a format wallets can display:
   ```json
   {
     "inputs": [{"txid": "abc...", "idx": 0, "amount": 100}],
     "outputs": [{"address": "0x123...", "amount": 50}],
     "fee": 0.001
   }
   ```

3. **SLIP-44 Registration** — Register Zekko's coin type so wallets derive correct addresses

**Alternative: MetaMask Snaps** (faster path)
- Build a MetaMask Snap that understands Zekko transactions
- Users install the snap, MetaMask becomes Zekko-capable
- No need to wait for wallet native support

**Current adoption path:** CLI wallet (devnet/S4-S6) → MetaMask Snap (testnet/S7) → Native wallet support (mainnet/S8+)

---

## Test Scenarios

The test suite (`./scripts/devnet-test-suite.sh`) runs 8 comprehensive tests against your devnet.

### Run All Tests

```bash
./scripts/devnet-test-suite.sh

# Output:
# ========================================
#   Zekko Devnet Test Suite
#   RPC: http://localhost:26657
# ========================================
# [INFO] Test 1: Node Health Check
# [PASS] Node is running and responding to RPC
# [INFO] Test 2: Chain Progression
# ...
# ========================================
#   Test Results
# ========================================
#   Passed: 8
#   Failed: 0
# 
# All tests passed!
```

### Run Individual Tests

```bash
# Test chain is producing blocks
./scripts/devnet-test-suite.sh progression

# Test wallet generation
./scripts/devnet-test-suite.sh wallet

# Test transaction submission
./scripts/devnet-test-suite.sh tx

# Test multi-node sync (requires Docker nodes)
./scripts/devnet-test-suite.sh multinode

# Test RPC load (50 requests)
./scripts/devnet-test-suite.sh load
```

### Manual Test Scenarios

#### Scenario 1: Single-Node Devnet (Simplest)

```bash
# Start a single node
docker run -d --name zekko-solo \
  -p 26657:26657 \
  zekko-node:latest \
  run --validators 1 --block-time-ms 3000 --rpc 0.0.0.0:26657

# Wait 10 seconds
sleep 10

# Check height is progressing
curl -s http://localhost:26657 -X POST \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tip","params":{}}' | jq '.result.height'

# Should show a number > 0

# Stop
docker stop zekko-solo && docker rm zekko-solo
```

#### Scenario 2: Wallet Lifecycle

```bash
# 1. Generate wallet
./scripts/wallet.sh generate test-user

# 2. Wait for coinbase rewards (15 seconds ≈ 3-5 blocks)
sleep 15

# 3. Check balance (should have some ZKO from coinbase)
ADDR=$(jq -r '.address' ~/.zekko/wallets/test-user.json)
./scripts/wallet.sh balance "$ADDR"

# 4. Generate recipient
./scripts/wallet.sh generate recipient

# 5. Send transaction
R_ADDR=$(jq -r '.address' ~/.zekko/wallets/recipient.json)
./scripts/wallet.sh send test-user "$R_ADDR" 50

# 6. Verify recipient received funds
sleep 5  # Wait for block inclusion
./scripts/wallet.sh balance "$R_ADDR"
```

#### Scenario 3: Persistence Test

```bash
# 1. Start node with named volume
docker run -d --name zekko-persist \
  -p 26657:26657 \
  -v zekko-data:/data \
  zekko-node:latest \
  run --validators 1 --block-time-ms 3000 --rpc 0.0.0.0:26657 --data-dir /data

# 2. Let it run
sleep 15

# 3. Record height
HEIGHT1=$(curl -s http://localhost:26657 -X POST \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tip","params":{}}' | jq '.result.height')
echo "Height before stop: $HEIGHT1"

# 4. Stop and remove container
docker stop zekko-persist && docker rm zekko-persist

# 5. Start new container with SAME volume
docker run -d --name zekko-persist2 \
  -p 26657:26657 \
  -v zekko-data:/data \
  zekko-node:latest \
  run --validators 1 --block-time-ms 3000 --rpc 0.0.0.0:26657 --data-dir /data

# 6. Check height resumed
sleep 3
HEIGHT2=$(curl -s http://localhost:26657 -X POST \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tip","params":{}}' | jq '.result.height')
echo "Height after restart: $HEIGHT2"

# 7. Verify
if [ "$HEIGHT2" -ge "$HEIGHT1" ]; then
  echo "PASS: Persistence works!"
else
  echo "FAIL: Height reset to 0"
fi

# Clean up
docker stop zekko-persist2 && docker rm zekko-persist2
docker volume rm zekko-data
```

#### Scenario 4: Multi-Node Consensus

```bash
# Start 3-node devnet
docker-compose -f docker-compose.devnet.yml up -d

# Wait for nodes to discover each other and sync
sleep 20

# Check all 3 nodes have similar heights
for port in 26657 26667 26677; do
  H=$(curl -s http://localhost:$port -X POST \
    -H "Content-Type: application/json" \
    -d '{"jsonrpc":"2.0","id":1,"method":"tip","params":{}}' | jq '.result.height')
  echo "Node on port $port: height=$H"
done

# All heights should be within 1-2 blocks of each other

# Stop one node and verify consensus continues
docker-compose -f docker-compose.devnet.yml stop zekko-node3
sleep 15

# Check remaining nodes still progress
H=$(curl -s http://localhost:26657 -X POST \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tip","params":{}}' | jq '.result.height')
echo "Height with 2 nodes: $H (should be > previous)"

# Restart node3 and verify it catches up
docker-compose -f docker-compose.devnet.yml start zekko-node3
sleep 10

# Clean up
docker-compose -f docker-compose.devnet.yml down -v
```

#### Scenario 5: Network Partition

```bash
# Start 3-node devnet
docker-compose -f docker-compose.devnet.yml up -d
sleep 20

# Disconnect node1 from the network (simulating network partition)
docker network disconnect zekko-net zekko-node1

# Wait 30 seconds
sleep 30

# Reconnect
docker network connect zekko-net zekko-node1
sleep 15

# Check all nodes are back in sync
./scripts/devnet-test-suite.sh multinode

# Clean up
docker-compose -f docker-compose.devnet.yml down -v
```

---

## Observability & Metrics

### Grafana Dashboards

Access: **http://localhost:3000**
- Username: `admin`
- Password: `zekko123`

**Pre-configured dashboards:**
- **Chain Overview**: Block height, transaction rate, validator count
- **Consensus**: Round times, vote counts, slashing events
- **Network**: Peer count, gossip propagation latency, bandwidth
- **Mempool**: Pending transaction count, submission rate

### Prometheus Queries

Access: **http://localhost:9091**

| Query | Description |
|-------|-------------|
| `zekko_ledger_height` | Current block height |
| `rate(zekko_tx_total[1m])` | Transactions per second |
| `zekko_consensus_round` | Current consensus round |
| `zekko_p2p_peer_count` | Connected peers |
| `zekko_mempool_size` | Pending transactions |

### Logs

```bash
# Follow node logs
docker-compose -f docker-compose.devnet.yml logs -f zekko-node1

# Filter for consensus events
docker-compose -f docker-compose.devnet.yml logs -f zekko-node1 | grep "consensus"

# Filter for slashing events
docker-compose -f docker-compose.devnet.yml logs -f zekko-node1 | grep "slash"
```

---

## Troubleshooting

### Container Won't Start

```bash
# Check logs
docker-compose -f docker-compose.devnet.yml logs zekko-node1

# Common issue: Port already in use
lsof -i :26657
# If occupied, modify docker-compose to use different ports

# Rebuild image after code changes
docker build -t zekko-node:latest .
docker-compose -f docker-compose.devnet.yml up -d
```

### Explorer Shows "Disconnected"

```bash
# Check if explorer can reach node
docker exec zekko-explorer curl -s http://zekko-node1:26657 \
  -X POST -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"info","params":{}}'

# Restart explorer
docker-compose -f docker-compose.devnet.yml restart explorer
```

### Nodes Not Syncing

```bash
# Check if mDNS is working
docker-compose -f docker-compose.devnet.yml logs zekko-node1 | grep "mdns discovered"

# Verify all nodes on same network
docker network inspect zekko-net

# Check libp2p logs
docker-compose -f docker-compose.devnet.yml logs zekko-node1 | grep "libp2p"
```

### Wallet Commands Fail

```bash
# Ensure jq is installed
jq --version

# Check wallet directory exists
ls ~/.zekko/wallets/

# Verify wallet JSON is valid
jq . ~/.zekko/wallets/your-wallet.json
```

---

## Quick Reference

```bash
# Full devnet startup
docker-compose -f docker-compose.devnet.yml up -d

# Check status
curl -s http://localhost:26657 -X POST \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tip","params":{}}' | jq

# Generate wallet
./scripts/wallet.sh generate my-wallet

# Check balance
./scripts/wallet.sh balance 0xYOUR_ADDRESS

# Send funds
./scripts/wallet.sh send my-wallet 0xRECIPIENT 100

# Run tests
./scripts/devnet-test-suite.sh

# View block explorer
open http://localhost:8080

# View wallet UI
open http://localhost:8081

# View Grafana
open http://localhost:3000

# View Prometheus
open http://localhost:9091

# Stop everything
docker-compose -f docker-compose.devnet.yml down -v
```

---

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────┐
│                        Your MacBook                          │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐ │
│  │   Browser   │  │   Terminal  │  │  Docker Desktop     │ │
│  │             │  │             │  │                     │ │
│  │ localhost:  │  │ ./wallet.sh │  │  ┌───────────────┐ │ │
│  │  8080 (Explorer)│  ./devnet-test-│  │  zekko-node1  │ │ │
│  │  8081 (Wallet)  │    suite.sh   │  │  (Validator)  │ │ │
│  │  3000 (Grafana) │             │  │  Port 26657   │ │ │
│  │  9091 (Prometheus)│             │  │  RPC Endpoint │ │ │
│  └─────────────┘  └─────────────┘  │  └───────────────┘ │ │
│                                    │  ┌───────────────┐ │ │
│                                    │  │  zekko-node2  │ │ │
│                                    │  │  (Validator)  │ │ │
│                                    │  │  Port 26667   │ │ │
│                                    │  └───────────────┘ │ │
│                                    │  ┌───────────────┐ │ │
│                                    │  │  zekko-node3  │ │ │
│                                    │  │  (Validator)  │ │ │
│                                    │  │  Port 26677   │ │ │
│                                    │  └───────────────┘ │ │
│                                    │  ┌───────────────┐ │ │
│                                    │  │   explorer    │ │ │
│                                    │  │  Python/Flask │ │ │
│                                    │  │  Port 8080    │ │ │
│                                    │  └───────────────┘ │ │
│                                    │  ┌───────────────┐ │ │
│                                    │  │   wallet-ui   │ │ │
│                                    │  │  Node/Express │ │ │
│                                    │  │  Port 8081    │ │ │
│                                    │  └───────────────┘ │ │
│                                    │  ┌───────────────┐ │ │
│                                    │  │   grafana     │ │ │
│                                    │  │  Dashboards   │ │ │
│                                    │  │  Port 3000    │ │ │
│                                    │  └───────────────┘ │ │
│                                    │  ┌───────────────┐ │ │
│                                    │  │  prometheus   │ │ │
│                                    │  │  Metrics      │ │ │
│                                    │  │  Port 9091    │ │ │
│                                    │  └───────────────┘ │ │
│                                    └─────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

---

## Next Steps

1. **Monitor the devnet**: Keep it running for hours/days, watch Grafana dashboards
2. **Stress test**: Submit 1000+ transactions and observe mempool behavior
3. **Validator changes**: Test epoch transitions (every 10 blocks with `--epoch-length 10`)
4. **Chaos testing**: Kill random containers, verify consensus continues
5. **S5 integration**: Once STARK proofs are ready, enable `--features sp1-backend`

For S5 (STARK Prover Integration), see `SPRINT_PLAN.md`.
