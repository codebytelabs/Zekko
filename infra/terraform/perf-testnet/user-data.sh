#!/bin/bash
set -euo pipefail

VALIDATOR_INDEX="${validator_index}"
TOTAL_VALIDATORS="${total_validators}"
GENESIS_HASH="${genesis_hash}"
IS_SEED="${is_seed}"

# Update system
apt-get update
apt-get install -y docker.io docker-compose jq htop iperf3

# Start Docker
systemctl enable docker
systemctl start docker

# Create data directory
mkdir -p /data/zekko

# Install Zekko binary (would be fetched from S3/GitHub releases in production)
# For now, placeholder
cat > /usr/local/bin/zekko-node << 'BINARY_EOF'
#!/bin/bash
# Placeholder - replace with actual binary
echo "Zekko node starting..."
BINARY_EOF
chmod +x /usr/local/bin/zekko-node

# Create systemd service
cat > /etc/systemd/system/zekko-node.service << 'SERVICE_EOF'
[Unit]
Description=Zekko Node
After=docker.service
Requires=docker.service

[Service]
Type=simple
ExecStart=/usr/local/bin/zekko-node run \
  --validators ${TOTAL_VALIDATORS} \
  --block-time-ms 500 \
  --max-block-txs 1000 \
  --rpc 0.0.0.0:26657 \
  --data-dir /data/zekko \
  --p2p libp2p \
  --listen /ip4/0.0.0.0/tcp/4001
Restart=always
RestartSec=5
User=root
WorkingDirectory=/data/zekko

[Install]
WantedBy=multi-user.target
SERVICE_EOF

# Enable and start
systemctl daemon-reload
systemctl enable zekko-node

# CloudWatch agent for metrics (optional)
# wget https://s3.amazonaws.com/amazoncloudwatch-agent/ubuntu/amd64/latest/amazon-cloudwatch-agent.deb
# dpkg -i amazon-cloudwatch-agent.deb

# Signal completion
echo "Zekko validator ${VALIDATOR_INDEX} setup complete" > /var/log/zekko-setup.log
