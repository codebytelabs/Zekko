#!/usr/bin/env bash
# SPDX-License-Identifier: MIT OR Apache-2.0
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export PATH="/opt/homebrew/opt/rustup/bin:${PATH}"

RPC_PORT="${ZEKKO_QA_RPC_PORT:-26657}"
WEB_PORT="${ZEKKO_QA_WEB_PORT:-3000}"
RPC_URL="http://127.0.0.1:${RPC_PORT}"
WEB_URL="http://127.0.0.1:${WEB_PORT}"
export PLAYWRIGHT_CHROME_CHANNEL="${PLAYWRIGHT_CHROME_CHANNEL:-chrome}"

NODE_PID=""
WEB_PID=""
TMP_DIRS=()

cleanup() {
  local exit_code=$?
  if [[ -n "${WEB_PID}" ]]; then
    kill "${WEB_PID}" 2>/dev/null || true
    wait "${WEB_PID}" 2>/dev/null || true
  fi
  if [[ -n "${NODE_PID}" ]]; then
    kill "${NODE_PID}" 2>/dev/null || true
    wait "${NODE_PID}" 2>/dev/null || true
  fi
  for dir in "${TMP_DIRS[@]:-}"; do
    [[ -n "${dir}" && -d "${dir}" ]] && rm -rf "${dir}"
  done
  rm -rf "${REPO_ROOT}/apps/web/test-results" /tmp/zekko-qa-cd* /tmp/zekko-playwright-data "/tmp/zekko-qa-web-$$.log" 2>/dev/null || true
  exit "${exit_code}"
}
trap cleanup EXIT INT TERM

wait_for_url() {
  local url="$1"
  local label="$2"
  local timeout_secs="${3:-60}"
  local elapsed=0
  while (( elapsed < timeout_secs )); do
    if curl -fsS "${url}" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
    elapsed=$((elapsed + 1))
  done
  echo "ERROR: Timed out waiting for ${label} at ${url}" >&2
  return 1
}

start_node() {
  local cooldown="$1"
  local data_dir="/tmp/zekko-qa-cd${cooldown}-$$"
  TMP_DIRS+=("${data_dir}")
  rm -rf "${data_dir}"
  mkdir -p "${data_dir}"

  if [[ -n "${NODE_PID}" ]]; then
    kill "${NODE_PID}" 2>/dev/null || true
    wait "${NODE_PID}" 2>/dev/null || true
    NODE_PID=""
  fi

  ZEKKO_LISTEN="127.0.0.1:${RPC_PORT}" \
  ZEKKO_DATA_DIR="${data_dir}" \
  ZEKKO_FAUCET_COOLDOWN_SECS="${cooldown}" \
  ZEKKO_FAUCET_IP_MAX_PER_HOUR="${ZEKKO_FAUCET_IP_MAX_PER_HOUR:-100}" \
  ZEKKO_HEARTBEAT_SECS="${ZEKKO_HEARTBEAT_SECS:-30}" \
  ZEKKO_TRUST_PROXY_HOPS="${ZEKKO_TRUST_PROXY_HOPS:-1}" \
  ZEKKO_CORS_ORIGINS="http://127.0.0.1:${WEB_PORT},http://localhost:${WEB_PORT},https://zekko-web-teal.vercel.app" \
    "${REPO_ROOT}/target/release/zekko-testnet-node" >"${data_dir}/node.log" 2>&1 &
  NODE_PID=$!

  wait_for_url "${RPC_URL}/health" "zekko-testnet-node (cooldown=${cooldown})" 30
}

RESULTS=()
record_step() {
  RESULTS+=("$1|$2|$3")
}

run_step() {
  local id="$1"
  local label="$2"
  shift 2
  local t0
  t0="$(date +%s)"
  echo ""
  echo ">>> [${id}] ${label}"
  if "$@"; then
    local dt=$(( $(date +%s) - t0 ))
    record_step "${id}" "PASS" "${label} (${dt}s)"
  else
    local dt=$(( $(date +%s) - t0 ))
    record_step "${id}" "FAIL" "${label} (${dt}s)"
    print_summary
    exit 1
  fi
}

print_summary() {
  echo ""
  echo "=== Zekko Local QA Summary ==="
  printf '%-10s | %-6s | %s\n' "Suite" "Result" "Details"
  echo "-----------+--------+---------------------------------------------"
  for row in "${RESULTS[@]:-}"; do
    [[ -z "${row}" ]] && continue
    IFS='|' read -r sid res detail <<< "${row}"
    printf '%-10s | %-6s | %s\n' "${sid}" "${res}" "${detail}"
  done
}

# 1. Build release node reusing existing workspace target/
if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  run_step "BUILD" "cargo build --release -p zekko-testnet-node --locked" \
    cargo build --manifest-path "${REPO_ROOT}/Cargo.toml" --release -p zekko-testnet-node --locked
fi

# 2. Rust backend tests (BE-01..BE-21)
if [[ "${SKIP_RUST:-0}" != "1" ]]; then
  run_step "BE" "cargo test -p zekko-testnet-node --all-features" \
    cargo test --manifest-path "${REPO_ROOT}/Cargo.toml" -p zekko-testnet-node --all-features
fi

# 3. Provider unit tests (FE-U-01..FE-U-07)
if [[ "${SKIP_UNIT:-0}" != "1" ]]; then
  run_step "FE-U" "packages/zekko-provider Vitest unit suite" \
    npm --prefix "${REPO_ROOT}/packages/zekko-provider" test
fi

# 4. Ensure Next.js production build exists
if [[ ! -d "${REPO_ROOT}/apps/web/.next" ]]; then
  run_step "WEB-BUILD" "apps/web next build" \
    env NEXT_PUBLIC_ZEKKO_RPC_URL="${RPC_URL}" NEXT_PUBLIC_SITE_URL="${WEB_URL}" \
    npm --prefix "${REPO_ROOT}/apps/web" run build
fi

# 5. Start Next.js production server
npm --prefix "${REPO_ROOT}/apps/web" run start -- --hostname 127.0.0.1 --port "${WEB_PORT}" \
  >"/tmp/zekko-qa-web-$$.log" 2>&1 &
WEB_PID=$!
wait_for_url "${WEB_URL}" "apps/web (next start)" 45

# 6. Cooldown=0 full run (API contract + full Playwright suite)
start_node 0
run_step "API-CD0" "api-contract.mjs --with-faucet (cooldown=0)" \
  env ZEKKO_E2E_RPC_URL="${RPC_URL}" node "${REPO_ROOT}/scripts/qa/api-contract.mjs" --with-faucet

run_step "FE-E-CD0" "Playwright full suite (cooldown=0, zero skips)" \
  bash -c 'cd "'"${REPO_ROOT}"'/apps/web" && QA_MODE=local QA_COOLDOWN_MODE=0 PLAYWRIGHT_START_SERVERS=0 PLAYWRIGHT_BASE_URL="'"${WEB_URL}"'" ZEKKO_E2E_RPC_URL="'"${RPC_URL}"'" PLAYWRIGHT_CHROME_CHANNEL="'"${PLAYWRIGHT_CHROME_CHANNEL}"'" npx playwright test'

# 7. Cooldown=600 run (exercises real BE-06 + FE-E-06 scope messaging)
start_node 600
run_step "API-CD600" "api-contract.mjs --with-faucet --expect-cooldown (cooldown=600)" \
  env ZEKKO_E2E_RPC_URL="${RPC_URL}" node "${REPO_ROOT}/scripts/qa/api-contract.mjs" --with-faucet --expect-cooldown

run_step "FE-E-CD600" "Playwright faucet.spec.ts (cooldown=600, real 429 scope UX)" \
  bash -c 'cd "'"${REPO_ROOT}"'/apps/web" && QA_MODE=local QA_COOLDOWN_MODE=600 PLAYWRIGHT_START_SERVERS=0 PLAYWRIGHT_BASE_URL="'"${WEB_URL}"'" ZEKKO_E2E_RPC_URL="'"${RPC_URL}"'" PLAYWRIGHT_CHROME_CHANNEL="'"${PLAYWRIGHT_CHROME_CHANNEL}"'" npx playwright test e2e/faucet.spec.ts --project=desktop'

print_summary
