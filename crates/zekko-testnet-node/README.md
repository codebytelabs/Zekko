<!-- SPDX-License-Identifier: MIT OR Apache-2.0 -->

# `zekko-testnet-node`

Lean post-quantum public testnet node (`zekko-testnet-2`) built in pure Rust with
`redb` persistent storage, NIST FIPS 204 ML-DSA + classical hybrid envelope
verification (`zekko-crypto`), REST + JSON-RPC 2.0 APIs, Prometheus metrics, and
a live WebSocket event stream.

## Configuration (Environment Variables)

| Variable | Default | Description |
| --- | --- | --- |
| `ZEKKO_LISTEN` | `0.0.0.0:26657` | TCP socket address for HTTP/JSON-RPC/WS traffic. |
| `ZEKKO_DATA_DIR` | `./data` | Directory holding persistent `testnet.redb` and (leader only) `sealer.key` (`0600`). |
| `ZEKKO_GENESIS_PATH` | (built-in `zekko-testnet-2`) | Optional path to a canonical `genesis.json` (e.g. `genesis/zekko-testnet-2.json`). |
| `ZEKKO_FOLLOW_URL` | (unset = leader) | Leader RPC URL to run in read-only verifying follower mode. |
| `ZEKKO_CORS_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Comma-separated CORS origin allowlist (or `*`). |
| `ZEKKO_FAUCET_COOLDOWN_SECS` | `600` | Per-address faucet cooldown in seconds (`0` disables). |
| `ZEKKO_FAUCET_IP_MAX_PER_HOUR` | `20` | Per-IP sliding-window hourly faucet claim quota (`0` disables). |
| `ZEKKO_TRUST_PROXY_HOPS` | `1` | Number of trusted reverse proxies appending to `X-Forwarded-For` (`0` uses TCP peer IP only). |
| `ZEKKO_HEARTBEAT_SECS` | `30` | Idle heartbeat block interval in seconds (clamped to `>= 2`). |

## Client IP & Faucet Rate-Limiting Contract

- Client IP is read from `ZEKKO_TRUST_PROXY_HOPS` positions from the **right** of
  `X-Forwarded-For` (rightmost = appended by the nearest trusted proxy). Multiple
  `X-Forwarded-For` headers are concatenated in order before indexing. `X-Real-IP`
  is ignored. If `ZEKKO_TRUST_PROXY_HOPS=0` or the header is missing/too short,
  the extractor falls back to TCP `ConnectInfo` peer IP, or `"local"`.
- `POST /v1/faucet` validates the Bech32m `zk1...` address **before** touching
  limiter state, and records limiter state **only after** mempool admission
  succeeds.
- Rejected claims return HTTP `429 Too Many Requests` with header
  `retry-after: <secs>` and JSON body:

```json
{
  "error": "faucet address cooldown active; retry in 600s",
  "retry_after_secs": 600,
  "scope": "address"
}
```

`scope` is `"address"` (per-address cooldown) or `"ip"` (per-IP hourly sliding-window quota).
JSON-RPC `zekko_requestFaucet` returns code `-32029` with `error.data.{retry_after_secs, scope}`.

## Pending Visibility & WebSocket Events

- `GET /v1/address/:addr` and `zekko_getAddressSummary` expose:
  - `tx_count` / `txs`: committed transactions only (newest first, up to 50).
  - `pending_count` / `pending_txs`: mempool transactions where `from == addr || to == addr`
    with `status: "pending"` and `block_height: null` (newest first, up to 50).
- `GET /ws` emits `{"type":"tx","data":{...}}` twice per transaction: once on mempool
  admission (`status: "pending"`) and again on block confirmation (`status: "confirmed"`,
  `block_height: N`), plus `{"type":"block","data":{...}}` per sealed block.

## Block Cadence & Operational Notes

- Non-empty mempools seal on the 2-second ticker regardless of `ZEKKO_HEARTBEAT_SECS`.
- Idle chains emit a heartbeat block every `ZEKKO_HEARTBEAT_SECS` (default `30s`, min `2s`).
- `avg_block_time_ms` in `/v1/info` and `/v1/metrics` is the rolling average interval
  across **all** sealed blocks (including idle heartbeat blocks).
- **Persistent sealer & faucet signer:** On leader nodes, the 32-byte hybrid sealer
  key is persisted at `<data_dir>/sealer.key` (mode `0600`) and reused across restarts
  for both block signatures and faucet attestations. Followers never create or require
  a local `sealer.key`.
- **Snapshots:** Run `zekko-testnet-node export --data-dir <dir> --out chain.jsonl`
  (works offline on both leader and follower data dirs without touching `sealer.key`)
  and `zekko-testnet-node import --data-dir <fresh_dir> --in chain.jsonl`.
