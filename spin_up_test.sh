#!/bin/bash
set -e

# Setup timestamp
TS=$(date +%s)
SINGLE_PROJ="zekko_single_$TS"
MULTI_PROJ="zekko_multi_$TS"

# Single node setup
cp docker-compose.devnet.yml docker-compose.devnet-$TS.yml
# Remove container names so docker compose generates unique ones
sed -i '' '/container_name:/d' docker-compose.devnet-$TS.yml
# Shift ports
sed -i '' 's/"26657:26657"/"26677:26657"/g' docker-compose.devnet-$TS.yml
sed -i '' 's/"8080:8080"/"8082:8080"/g' docker-compose.devnet-$TS.yml
sed -i '' 's/"8081:8081"/"8083:8081"/g' docker-compose.devnet-$TS.yml
sed -i '' 's/"9000:9000"/"9001:9000"/g' docker-compose.devnet-$TS.yml
sed -i '' 's/"9091:9090"/"9092:9090"/g' docker-compose.devnet-$TS.yml
sed -i '' 's/"3000:3000"/"3001:3000"/g' docker-compose.devnet-$TS.yml

echo "Spinning up single node devnet..."
COMPOSE_PROJECT_NAME=$SINGLE_PROJ docker compose -f docker-compose.devnet-$TS.yml build > /dev/null
COMPOSE_PROJECT_NAME=$SINGLE_PROJ docker compose -f docker-compose.devnet-$TS.yml up -d

# Wait for node to be ready
sleep 15

echo "Testing single node devnet..."
ZEKKO_RPC=http://localhost:26677 ./scripts/devnet-test-suite.sh all

# Multinode setup
cp docker-compose.multinode.yml docker-compose.multinode-$TS.yml
# Remove container names
sed -i '' '/container_name:/d' docker-compose.multinode-$TS.yml
# Shift ports 26657-26663 to 26687-26693
sed -i '' 's/"26657:26657"/"26687:26657"/g' docker-compose.multinode-$TS.yml
sed -i '' 's/"26658:26657"/"26688:26657"/g' docker-compose.multinode-$TS.yml
sed -i '' 's/"26659:26657"/"26689:26657"/g' docker-compose.multinode-$TS.yml
sed -i '' 's/"26660:26657"/"26690:26657"/g' docker-compose.multinode-$TS.yml
sed -i '' 's/"26661:26657"/"26691:26657"/g' docker-compose.multinode-$TS.yml
sed -i '' 's/"26662:26657"/"26692:26657"/g' docker-compose.multinode-$TS.yml
sed -i '' 's/"26663:26657"/"26693:26657"/g' docker-compose.multinode-$TS.yml

echo "Spinning up multinode devnet..."
COMPOSE_PROJECT_NAME=$MULTI_PROJ docker compose -f docker-compose.multinode-$TS.yml build > /dev/null
COMPOSE_PROJECT_NAME=$MULTI_PROJ docker compose -f docker-compose.multinode-$TS.yml up -d

# Wait for peering
sleep 20

echo "Testing multinode devnet..."
ZEKKO_RPC=http://localhost:26687 SENDERS=4 ./scripts/devnet-tps-probe.py

