#!/usr/bin/env bash
# scripts/gen_fuzz_corpus.sh
# Generates seed corpus from unit test fixtures.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

# Create corpus directories
mkdir -p fuzz/corpus/fuzz_ledger_apply
mkdir -p fuzz/corpus/fuzz_ledger_deserialize_block
mkdir -p fuzz/corpus/fuzz_bft_message
mkdir -p fuzz/corpus/fuzz_stark_verifier
mkdir -p fuzz/corpus/fuzz_rpc_json

# Generate RPC seed inputs
echo '{"jsonrpc":"2.0","id":1,"method":"health","params":{}}' > fuzz/corpus/fuzz_rpc_json/health.json
echo '{"jsonrpc":"2.0","id":2,"method":"info","params":{}}' > fuzz/corpus/fuzz_rpc_json/info.json
echo '{"jsonrpc":"2.0","id":3,"method":"tip","params":{}}' > fuzz/corpus/fuzz_rpc_json/tip.json

echo "✅ Seed corpus generated"
