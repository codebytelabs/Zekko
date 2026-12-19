# T03: Testnet Faucet, On-Chain AMM Swap Pools & Public Deployment Config

**Wave:** 1 · **Model:** `Gemini Hydrogen (High)` · **Status:** `ready-for-agent`  
**Blocked by:** `T02` (Testnet Node Core)

## What to Build
Extend `crates/zekko-testnet-node` with (1) an abuse-resistant rate-limited Faucet dispenser (`100 tZKO` + `500 tUSDC`), (2) an on-chain constant-product AMM (`x * y = k`, 0.30% fee) supporting `tZKO ↔ tUSDC` and `tZKO ↔ tWBTC` buy/sell swaps signed via `HybridEnvelope`, (3) `/metrics` Prometheus/JSON status telemetry, and (4) hardened non-root Docker + Railway deployment manifests (`Dockerfile.testnet`, `docker-compose.testnet.yml`, `railway.toml`).

## Exclusive File Ownership
- `crates/zekko-testnet-node/src/faucet.rs` (NEW)
- `crates/zekko-testnet-node/src/amm.rs` (NEW)
- `crates/zekko-testnet-node/src/rpc.rs` (wire faucet, AMM, and `/metrics` routes)
- `crates/zekko-testnet-node/tests/faucet_and_amm.rs` (NEW)
- `Dockerfile.testnet` (NEW)
- `docker-compose.testnet.yml` (NEW)
- `railway.toml` (NEW)

## Technical Specification
1. **Rate-Limited Faucet (`src/faucet.rs`):**
   - `POST /v1/faucet` & JSON-RPC `zekko_requestFaucet`: validates `zk1...` Bech32m address, enforces per-IP AND per-address cooldown (`600s` default, configurable via `ZEKKO_FAUCET_COOLDOWN_SECS` for tests), returns `429 Too Many Requests` with `{ error, retry_after_secs }` when throttled.
   - Transfers `100 tZKO` + `500 tUSDC` from genesis faucet treasury in a real block transaction signed by the node's ephemeral testnet faucet `AuditedSigner`, returning `{ tx_id, amounts, next_allowed_unix }`.
2. **Constant-Product AMM (`src/amm.rs`):**
   - Genesis pools: `tZKO-tUSDC` (`500,000 tZKO` / `100,000 tUSDC`, initial price `0.20 tUSDC/tZKO`) and `tZKO-tWBTC` (`500,000 tZKO` / `1.0 tWBTC`).
   - Checked `u128` integer math (`amount_out = (amount_in_after_fee * reserve_out) / (reserve_in + amount_in_after_fee)`, fee = `30 bps`), zero float arithmetic in consensus/ledger state!
   - `GET /v1/pools`, `GET /v1/swap/quote?pool=&token_in=&amount_in=`, `POST /v1/swap/submit` / `zekko_sendRawSwapTx` accepting `HybridEnvelope` (`domain: "zekko-testnet-1:swap:v1"`) wrapping `SwapIntent` with `min_amount_out` slippage guard.
3. **Deployment & Telemetry:**
   - `GET /metrics` returning JSON + Prometheus text telemetry (height, uptime, mempool depth, total PQ txs, faucet treasury balance, pool reserves).
   - `Dockerfile.testnet`: multi-stage non-root `uid 10001`, `--locked`, `HEALTHCHECK` against `/health`, persistent `/data` volume for `redb`.
   - `railway.toml`: healthcheck `/health`, volume mount `/data`, restart policy.

## Acceptance Criteria
- [ ] `cargo test -p zekko-testnet-node` passes including `faucet_and_amm.rs` (faucet drip + 429 cooldown enforcement, quote accuracy, buy & sell swap reserve updates, slippage rejection, tampered swap sig rejection).
- [ ] `docker build -f Dockerfile.testnet -t zekko-testnet:verify .` succeeds and passes `GET /health`, `POST /v1/faucet`, and `GET /v1/pools` smoke checks.
- [ ] Zero `unsafe`, zero `unwrap`/`expect`/`panic` in non-test code, `trivy config Dockerfile.testnet` = 0 HIGH/CRITICAL misconfigs.
