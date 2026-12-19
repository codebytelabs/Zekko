# T07: Live Post-Quantum Block Explorer (`/explorer`) with In-Browser WASM Proof Verification

**Wave:** 3 · **Model:** `Gemini Hydrogen (High)` · **Status:** `ready-for-agent`  
**Blocked by:** `T03` (Testnet Node Faucet/AMM), `T06` (Web Shell)

## What to Build
Build the complete Block Explorer inside `apps/web/src/app/explorer/**` giving users, developers, and VCs real-time visibility into `zekko-testnet-1` blocks, transfers, faucet drips, AMM swaps, addresses, and — Zekko's killer differentiator — **1-click local browser WASM re-verification of every transaction's NIST FIPS 204 `HybridEnvelope`**.

## Exclusive File Ownership
- `apps/web/src/app/explorer/page.tsx` (NEW)
- `apps/web/src/app/explorer/block/[height]/page.tsx` (NEW)
- `apps/web/src/app/explorer/tx/[txid]/page.tsx` (NEW)
- `apps/web/src/app/explorer/address/[addr]/page.tsx` (NEW)
- `apps/web/src/components/explorer/**` (NEW)

## Technical Specification
1. **Explorer Home (`/explorer`):**
   - Universal Search Bar (auto-detects numeric block height, 64-hex txid, or `zk1...` address and routes directly).
   - Live KPI Strip (`tabular-nums`): Block Height, Total PQ Verified Txs, Avg Block Time, Supply Issued / 21T Cap.
   - Live WebSocket-updated **Latest Blocks** and **Latest Transactions** tables (with subtle live indicator, type badges: `Transfer`, `Faucet`, `Swap`, `Coinbase`, and `DualSealBadge`).
2. **Block Detail (`/explorer/block/[height]`):**
   - Header metadata (height, block hash, prev hash, 256-bit SMT `state_root`, timestamp, reward, PQ tx count) + Prev/Next block navigation + included transactions table.
3. **Transaction Detail (`/explorer/tx/[txid]`):**
   - Full transfer/swap/faucet summary (from, to, asset, amount, fee, nonce, block link, status).
   - **Cryptographic Proof Inspector Card:** Displays `scheme` (`HybridEd25519MlDsa65` / `HybridSecp256k1MlDsa65`), domain tag, Classical sig bytes (`64 B`), **FIPS 204 ML-DSA-65 sig bytes (`3,309 B`)**, public key fingerprint, raw collapsible JSON, AND a **"Re-Verify Signature Locally in Browser WASM"** button that calls `@zekko/pq-sdk` `verifyEnvelope(tx.envelope)` right in the user's browser and prints exact local verification time (`0.16 ms`)!
4. **Address Detail (`/explorer/address/[addr]`):**
   - Balances (`tZKO`, `tUSDC`, `tWBTC`), current nonce, Quantum Exposure tier badge (`LOW — FIPS 204 Bound`), copy address + QR code, and full transaction history.

## Acceptance Criteria
- [ ] All 4 routes render cleanly with loading skeletons, honest empty states, and clear error states when RPC is unreachable.
- [ ] Local WASM re-verification button succeeds on a real testnet tx and displays exact latency in ms.
- [ ] `npm run build` passes and `unslop-anything` `detect.js` reports `0` findings.
