# Zekko Validator Guide

## Quick Start

```bash
# 1. Install binary
curl -L https://github.com/zekko/zekko/releases/latest/download/zekko-node -o /usr/local/bin/zekko-node
chmod +x /usr/local/bin/zekko-node

# 2. Generate keys
zekko-node keygen --output /etc/zekko/validator.keys

# 3. Register stake (testnet faucet)
curl -X POST http://faucet.zekko.devnet/stake \
  -d "address=$(cat /etc/zekko/validator.keys | jq -r .address)"

# 4. Start node
zekko-node run \
  --validators 67 \
  --block-time-ms 500 \
  --rpc 0.0.0.0:26657 \
  --data-dir /var/lib/zekko \
  --validator-key /etc/zekko/validator.keys
```

## Monitoring

| Metric | URL |
|--------|-----|
| Node metrics | http://localhost:9090/metrics |
| Grafana | http://localhost:3000 |
| Explorer | https://explorer.zekko.devnet |

## Troubleshooting

**Low peer count**: Check firewall rules for ports 4001 (p2p) and 26657 (RPC).

**Missed blocks**: Verify clock sync (`ntpdate -q pool.ntp.org`).

**High memory**: Reduce `--max-block-txs` or enable `--persistent-ledger`.

## Incentives

- Base reward: 2 ZKO per block
- Uptime bonus: +20% for >99% uptime
- Slashing: 1% for missed blocks, 100% for double-sign
