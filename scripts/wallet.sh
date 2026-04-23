#!/bin/bash
# Zekko Wallet Helper Script
# 
# Usage:
#   ./wallet.sh generate [name]          - Generate a new wallet
#   ./wallet.sh balance <address>        - Check balance
#   ./wallet.sh send <from> <to> <amt>   - Send transaction
#   ./wallet.sh list                     - List saved wallets

set -e

WALLET_DIR="${HOME}/.zekko/wallets"
RPC_URL="${ZEKKO_RPC:-http://localhost:26657}"
# Container that hosts the Rust binaries (zekko-cli). Override with
# ZEKKO_NODE_CONTAINER if the devnet was brought up with a different name.
NODE_CONTAINER="${ZEKKO_NODE_CONTAINER:-zekko-node}"

mkdir -p "$WALLET_DIR"
chmod 700 "$WALLET_DIR" 2>/dev/null || true

# Derive the on-chain address for a 32-byte hex seed. Shells out to
# `zekko-cli keygen` inside the running node container so the derivation is
# always blake3(ed25519_pubkey)[..20] — never a substring of the private key.
derive_address() {
    local seed="$1"
    if [ -z "$seed" ]; then
        echo "derive_address: seed required" >&2
        return 1
    fi
    if ! docker ps --format '{{.Names}}' 2>/dev/null | grep -q "^${NODE_CONTAINER}$"; then
        echo "Error: container '${NODE_CONTAINER}' not running. Start the devnet stack first." >&2
        return 1
    fi
    local out
    if ! out=$(docker exec "$NODE_CONTAINER" zekko-cli keygen --seed "$seed" 2>/dev/null); then
        echo "Error: zekko-cli keygen failed inside '${NODE_CONTAINER}'" >&2
        return 1
    fi
    local hex
    hex=$(echo "$out" | jq -r '.address_hex')
    if [ -z "$hex" ] || [ "$hex" = "null" ]; then
        echo "Error: could not parse address from zekko-cli output" >&2
        return 1
    fi
    echo "0x${hex}"
}

rpc_call() {
    local method="$1"
    local params="$2"

    curl -s -X POST "$RPC_URL" \
        -H "Content-Type: application/json" \
        -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"$method\",\"params\":$params}"
}

zko_to_zek() {
    python3 - "$1" <<'PY'
from decimal import Decimal, ROUND_DOWN
import sys

amount = Decimal(sys.argv[1])
zek = (amount * Decimal("100000000")).quantize(Decimal("1"), rounding=ROUND_DOWN)
print(int(zek))
PY
}

show_help() {
    echo "Zekko Wallet Helper"
    echo ""
    echo "Commands:"
    echo "  generate [name]              Generate a new wallet (default: wallet-$(date +%s))"
    echo "  balance <address>            Check balance of address"
    echo "  send <wallet> <to> <amount>  Send ZKO from wallet to address"
    echo "  list                         List all saved wallets"
    echo "  faucet <wallet> [amount]       Request testnet ZKO (devnet only)"
    echo ""
    echo "Environment:"
    echo "  ZEKKO_RPC    - RPC endpoint (default: http://localhost:26657)"
    echo ""
    echo "Examples:"
    echo "  ./wallet.sh generate alice"
    echo "  ./wallet.sh balance 0xdeadbeef..."
    echo "  ./wallet.sh send alice 0x1234... 100.5"
}

generate_wallet() {
    local name="${1:-wallet-$(date +%s)}"
    local path="$WALLET_DIR/$name.json"

    if [ -f "$path" ]; then
        echo "Error: wallet '$name' already exists at $path" >&2
        exit 1
    fi

    echo "Generating wallet: $name"

    # Generate 32 bytes of entropy locally, then ask the node binary to
    # derive the matching ed25519 pubkey + address. The private key never
    # leaves this host.
    local privkey
    privkey=$(openssl rand -hex 32)
    local address
    if ! address=$(derive_address "$privkey"); then
        exit 1
    fi

    # Write under a restrictive umask so the plaintext seed file is never
    # world- or group-readable between creation and chmod.
    (
        umask 077
        cat > "$path" <<EOF
{
  "name": "$name",
  "address": "$address",
  "private_key": "$privkey",
  "created_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
EOF
    )
    chmod 600 "$path"

    echo "Wallet created: $path"
    echo "Address: $address"
    echo ""
    echo "WARNING: Store this file securely. The private key grants full access to funds."
}

check_balance() {
    local address="$1"
    
    if [ -z "$address" ]; then
        echo "Error: Address required"
        exit 1
    fi
    
    echo "Checking balance for $address..."

    local response
    response=$(rpc_call "balance" "{\"address\":\"$address\"}" 2>/dev/null || echo '{"error":"Connection failed"}')

    # Pipe the raw response into jq so valid JSON reaches the parser (the
    # previous "Response: $response" prefix always tripped jq's parser).
    echo "$response" | jq .
}

send_tx() {
    local wallet_name="$1"
    local to_address="$2"
    local amount="$3"

    if [ -z "$wallet_name" ] || [ -z "$to_address" ] || [ -z "$amount" ]; then
        echo "Error: wallet, to-address, and amount required"
        exit 1
    fi

    local wallet_path="$WALLET_DIR/$wallet_name.json"
    if [ ! -f "$wallet_path" ]; then
        echo "Error: Wallet not found: $wallet_path"
        exit 1
    fi

    local from_address
    from_address=$(jq -r '.address' "$wallet_path")
    local privkey
    privkey=$(jq -r '.private_key' "$wallet_path")
    if [ -z "$privkey" ] || [ "$privkey" = "null" ]; then
        echo "Error: wallet '$wallet_name' has no stored private_key" >&2
        exit 1
    fi
    local amount_zek
    amount_zek=$(zko_to_zek "$amount")
    local fee_zek
    fee_zek=$(zko_to_zek "0.001")

    echo "Sending $amount ZKO from $from_address to $to_address..."

    # privkey_hex is required by the node: the RPC derives the pubkey,
    # checks it matches `from`, and signs each input before mempool submit.
    local response
    response=$(rpc_call "devnet_transfer" "{\"from\":\"$from_address\",\"to\":\"$to_address\",\"amount_zek\":\"$amount_zek\",\"fee_zek\":\"$fee_zek\",\"privkey_hex\":\"$privkey\"}")
    echo "$response" | jq '{tx_id, from, to, amount_zek, fee_zek, error: .error.message, pending}'
}

list_wallets() {
    echo "Saved wallets in $WALLET_DIR:"
    echo ""
    
    for f in "$WALLET_DIR"/*.json; do
        if [ -f "$f" ]; then
            local name=$(basename "$f" .json)
            local address=$(jq -r '.address' "$f")
            local created=$(jq -r '.created_at' "$f")
            echo "  $name"
            echo "    Address: $address"
            echo "    Created: $created"
            echo ""
        fi
    done
}

faucet() {
    local wallet_name="$1"
    local amount="${2:-1000}"
    
    local wallet_path="$WALLET_DIR/$wallet_name.json"
    if [ ! -f "$wallet_path" ]; then
        echo "Error: Wallet not found: $wallet_path"
        exit 1
    fi
    
    local address=$(jq -r '.address' "$wallet_path")
    local amount_zek=$(zko_to_zek "$amount")

    echo "Requesting $amount ZKO for $address from devnet faucet..."

    local response=$(rpc_call "devnet_faucet" "{\"to\":\"$address\",\"amount_zek\":\"$amount_zek\"}")
    echo "$response" | jq .
}

case "${1:-help}" in
    generate|gen|g)
        generate_wallet "$2"
        ;;
    balance|bal|b)
        check_balance "$2"
        ;;
    send|s)
        send_tx "$2" "$3" "$4"
        ;;
    list|ls|l)
        list_wallets
        ;;
    faucet|f)
        faucet "$2" "$3"
        ;;
    help|h|--help|-h)
        show_help
        ;;
    *)
        echo "Unknown command: $1"
        show_help
        exit 1
        ;;
esac
