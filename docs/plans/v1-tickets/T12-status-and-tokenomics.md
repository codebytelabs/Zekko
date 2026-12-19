# T12: Live Network Status, Telemetry & Tokenomics Transparency Page (`/status`)

**Wave:** 4 · **Model:** `Gemini Hydrogen (High)` · **Status:** `ready-for-agent`  
**Blocked by:** `T03` (Node `/health` & `/metrics`), `T06` (Web Shell)

## What to Build
Build `/status` — a mature-chain operational telemetry & transparency dashboard showing real-time `zekko-testnet-1` health, measured client-to-RPC latency, WebSocket connectivity, mempool depth, faucet treasury runway, AMM pool liquidity, and the Kani-verified 21T ZKO monetary policy curve.

## Exclusive File Ownership
- `apps/web/src/app/status/page.tsx` (NEW)
- `apps/web/src/components/status/**` (NEW)

## Technical Specification
1. **Live Service Health Matrix:**
   - Polls active RPC `/health`, `/v1/info`, `/metrics`, and tests WebSocket `/ws` handshake live from the browser.
   - Displays operational status (`Operational` / `Degraded` / `Unreachable` — text + semantic icon, never color dot alone!), measured round-trip latency (`ms`), chain ID, node version, uptime, current block height, and mempool pending tx count.
   - Includes a **"Test Custom RPC Endpoint"** probe input so operators/developers running local Docker nodes can test their own endpoint.
2. **Faucet Treasury & AMM Pool Monitor:**
   - Displays live remaining `tZKO` and `tUSDC` faucet reserves + current `tZKO-tUSDC` and `tZKO-tWBTC` pool liquidity from `GET /v1/pools`.
3. **Supply Cap & Monetary Policy Transparency Panel:**
   - Clean SVG chart of the deterministic 21T ZKO geometric halving schedule (`50,000,000 ZKO` genesis reward, halving every `210,000` blocks) alongside live `total_issued_zek / MAX_SUPPLY_ZEK` progress bar and link to Kani formal verification harnesses in `crates/zekko-ledger`.

## Acceptance Criteria
- [ ] Renders real live telemetry when connected to `zekko-testnet-node` and degrades honestly (explicit `Unreachable` banner, zero fabricated numbers) when offline.
- [ ] All numerical readouts use `tabular-nums` monospace typography.
- [ ] `npm run build` passes and `unslop-anything` `detect.js` reports `0` findings.
