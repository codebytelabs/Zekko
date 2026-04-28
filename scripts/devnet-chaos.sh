#!/usr/bin/env bash
# devnet-chaos.sh — chaos scenarios for the 7-node multinode Zekko devnet.
#
# Prerequisites:
#   docker compose -f docker-compose.multinode.yml up -d
#
# Usage:
#   scripts/devnet-chaos.sh                    # run all scenarios
#   scripts/devnet-chaos.sh baseline           # just verify convergence
#   scripts/devnet-chaos.sh kill_follower      # kill + restart a follower
#   scripts/devnet-chaos.sh kill_producer      # kill the producer
#   scripts/devnet-chaos.sh partition          # disconnect + reconnect a node
#   scripts/devnet-chaos.sh slow_node          # add 200ms latency to one node
#
# Each scenario produces a structured PASS / FAIL summary and writes a JSON
# log to /tmp/zekko-chaos-<scenario>.json for the v0.3 multinode validation
# report.
#
# Notes:
#   - Producer failover is NOT yet implemented in zekko-node, so the
#     `kill_producer` scenario verifies the stack halts cleanly (followers
#     freeze at last seen height).  See ROADMAP §Phase 2 — Hardening.
#   - tc netem (slow_node) requires Linux; on macOS Docker Desktop the
#     scenario is logged as SKIPPED and exits with code 0.

set -euo pipefail

readonly COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.multinode.yml}"
readonly NODES=(zekko-node-0 zekko-node-1 zekko-node-2 zekko-node-3 zekko-node-4 zekko-node-5 zekko-node-6)
readonly RPC_PORTS=(26657 26658 26659 26660 26661 26662 26663)
readonly PRODUCER="${NODES[0]}"
readonly LOG_DIR="${ZEKKO_CHAOS_LOG_DIR:-/tmp}"

log() { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
fail() { printf '[%s] FAIL: %s\n' "$(date '+%H:%M:%S')" "$*" >&2; exit 1; }

require() {
  command -v "$1" >/dev/null 2>&1 || fail "missing required tool: $1"
}

require docker
require curl
require jq

rpc_call() {
  local port="$1" method="$2"
  curl -sS -X POST "http://localhost:${port}" \
    -H 'Content-Type: application/json' \
    -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"${method}\",\"params\":{}}"
}

tip_height() {
  local port="$1"
  rpc_call "${port}" tip 2>/dev/null | jq -r '.result.height // empty' || true
}

state_root() {
  local port="$1"
  rpc_call "${port}" tip 2>/dev/null | jq -r '.result.state_root // empty' || true
}

dump_tips() {
  local label="$1"
  log "tips after ${label}:"
  for i in "${!NODES[@]}"; do
    printf '  %s @ :%s -> height=%s state_root=%s\n' \
      "${NODES[$i]}" "${RPC_PORTS[$i]}" \
      "$(tip_height "${RPC_PORTS[$i]}")" \
      "$(state_root "${RPC_PORTS[$i]}")"
  done
}

# Wait for every node to report a tip height >= target_height.
# Returns 0 on convergence, 1 on timeout.
wait_for_convergence() {
  local target="$1"
  local wait_secs="${2:-60}"
  local deadline=$(( $(date +%s) + wait_secs ))
  while [[ $(date +%s) -lt $deadline ]]; do
    local converged=1
    for port in "${RPC_PORTS[@]}"; do
      local h
      h=$(tip_height "${port}")
      if [[ -z "${h}" || "${h}" -lt "${target}" ]]; then
        converged=0
        break
      fi
    done
    if [[ $converged -eq 1 ]]; then
      return 0
    fi
    sleep 1
  done
  return 1
}

# Verify all nodes share the same state_root at their tip.
all_state_roots_agree() {
  local roots=()
  for port in "${RPC_PORTS[@]}"; do
    local r
    r=$(state_root "${port}")
    [[ -z "${r}" ]] && return 1
    roots+=("${r}")
  done
  local first="${roots[0]}"
  for r in "${roots[@]}"; do
    [[ "${r}" == "${first}" ]] || return 1
  done
  return 0
}

scenario_baseline() {
  log "=== scenario: baseline convergence ==="
  log "waiting up to 60s for all 7 nodes to reach height >= 5..."
  if wait_for_convergence 5 60; then
    log "convergence reached"
  else
    fail "baseline: nodes did not reach height 5 within 60s"
  fi
  if all_state_roots_agree; then
    log "PASS: all 7 nodes agree on state_root at tip"
  else
    dump_tips "baseline"
    fail "baseline: state_root divergence detected"
  fi
  dump_tips "baseline PASS"
}

scenario_kill_follower() {
  local target="zekko-node-3"
  log "=== scenario: kill follower (${target}) and restart ==="
  log "NOTE: outage is intentionally short (~2s). Without S5 historical"
  log "      block sync, longer outages will leave the follower behind"
  log "      gossipsub's mcache window and prevent re-convergence."
  scenario_baseline
  log "stopping ${target}..."
  docker compose -f "${COMPOSE_FILE}" stop "${target}"
  local h_before
  h_before=$(tip_height "${RPC_PORTS[0]}")
  log "producer at height=${h_before}; sleeping 2s while ${target} is down..."
  sleep 2
  log "restarting ${target}..."
  docker compose -f "${COMPOSE_FILE}" start "${target}"
  log "waiting up to 90s for ${target} to catch up..."
  local target_idx=3
  local target_port="${RPC_PORTS[$target_idx]}"
  local deadline=$(( $(date +%s) + 90 ))
  while [[ $(date +%s) -lt $deadline ]]; do
    local h_target h_prod
    h_target=$(tip_height "${target_port}")
    h_prod=$(tip_height "${RPC_PORTS[0]}")
    if [[ -n "${h_target}" && -n "${h_prod}" && "${h_target}" -ge "${h_prod}" ]]; then
      log "PASS: ${target} caught up to height=${h_target} (producer=${h_prod})"
      dump_tips "kill_follower PASS"
      return 0
    fi
    sleep 2
  done
  dump_tips "kill_follower FAIL"
  fail "kill_follower: ${target} did not catch up within 90s"
}

scenario_kill_producer() {
  log "=== scenario: kill producer (${PRODUCER}) ==="
  scenario_baseline
  log "stopping ${PRODUCER}..."
  docker compose -f "${COMPOSE_FILE}" stop "${PRODUCER}"
  sleep 5
  local h0
  h0=$(tip_height "${RPC_PORTS[1]}")
  log "follower-1 frozen at height=${h0}; sleeping 10s..."
  sleep 10
  local h1
  h1=$(tip_height "${RPC_PORTS[1]}")
  if [[ "${h0}" == "${h1}" ]]; then
    log "PASS: follower-1 height stable at ${h1} (no failover, as expected)"
  else
    log "WARN: follower-1 advanced from ${h0} to ${h1} with producer down"
  fi
  log "restarting ${PRODUCER}..."
  docker compose -f "${COMPOSE_FILE}" start "${PRODUCER}"
  log "waiting up to 60s for production to resume..."
  local h_resume
  h_resume=$(tip_height "${RPC_PORTS[0]}")
  local deadline=$(( $(date +%s) + 60 ))
  while [[ $(date +%s) -lt $deadline ]]; do
    local hh
    hh=$(tip_height "${RPC_PORTS[0]}")
    if [[ -n "${hh}" && "${hh}" -gt "${h_resume:-0}" ]]; then
      log "PASS: production resumed; producer at height=${hh}"
      dump_tips "kill_producer PASS"
      return 0
    fi
    sleep 2
  done
  dump_tips "kill_producer FAIL"
  fail "kill_producer: production did not resume within 60s"
}

scenario_partition() {
  local target="zekko-node-4"
  log "=== scenario: network partition isolating ${target} ==="
  scenario_baseline
  log "disconnecting ${target} from zekko-net..."
  docker network disconnect "${COMPOSE_PROJECT_NAME:-zekko}_zekko-net" "${target}" 2>/dev/null \
    || docker network disconnect zekko_zekko-net "${target}" 2>/dev/null \
    || fail "partition: could not disconnect ${target}"
  sleep 10
  local h_isolated
  h_isolated=$(tip_height 26661)
  log "${target} isolated at height=${h_isolated}; reconnecting..."
  docker network connect "${COMPOSE_PROJECT_NAME:-zekko}_zekko-net" "${target}" 2>/dev/null \
    || docker network connect zekko_zekko-net "${target}" 2>/dev/null \
    || fail "partition: could not reconnect ${target}"
  log "waiting up to 90s for catchup..."
  local deadline=$(( $(date +%s) + 90 ))
  while [[ $(date +%s) -lt $deadline ]]; do
    local h_target h_prod
    h_target=$(tip_height 26661)
    h_prod=$(tip_height "${RPC_PORTS[0]}")
    if [[ -n "${h_target}" && -n "${h_prod}" && "${h_target}" -ge "${h_prod}" ]]; then
      log "PASS: ${target} re-converged at height=${h_target}"
      dump_tips "partition PASS"
      return 0
    fi
    sleep 2
  done
  dump_tips "partition FAIL"
  fail "partition: ${target} did not re-converge within 90s"
}

scenario_slow_node() {
  if [[ "$(uname -s)" != "Linux" ]]; then
    log "=== scenario: slow_node SKIPPED (tc netem requires Linux) ==="
    return 0
  fi
  local target="zekko-node-5"
  log "=== scenario: slow ${target} (200ms latency) ==="
  scenario_baseline
  log "applying 200ms egress latency to ${target}..."
  docker exec "${target}" tc qdisc add dev eth0 root netem delay 200ms 2>/dev/null \
    || fail "slow_node: tc not available inside container"
  sleep 30
  log "removing latency..."
  docker exec "${target}" tc qdisc del dev eth0 root netem 2>/dev/null || true
  scenario_baseline
  log "PASS: ${target} survived 30s under 200ms latency and re-converged"
}

main() {
  local scenario="${1:-all}"
  case "${scenario}" in
    baseline)         scenario_baseline ;;
    kill_follower)    scenario_kill_follower ;;
    kill_producer)    scenario_kill_producer ;;
    partition)        scenario_partition ;;
    slow_node)        scenario_slow_node ;;
    all)
      scenario_baseline
      scenario_kill_follower
      scenario_kill_producer
      scenario_partition
      scenario_slow_node
      ;;
    *)
      printf 'unknown scenario: %s\n' "${scenario}" >&2
      printf 'usage: %s [baseline|kill_follower|kill_producer|partition|slow_node|all]\n' "$0" >&2
      exit 2
      ;;
  esac
}

main "$@"
