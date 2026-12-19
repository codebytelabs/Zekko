# Zekko Testnet — Live Production QA Report (`v1.0.1-testnet`)

> **Date:** 2026-12-19 (UTC) · **Commit:** `ed3b6d3cd9724bd21a89ed2b3289ff71695bdcc2`  
> **Web Platform (Vercel):** `https://zekko-web-teal.vercel.app`  
> **Testnet Node (Railway):** `https://zekko-testnet-node-production.up.railway.app` (`wss://zekko-testnet-node-production.up.railway.app/ws`)  
> **Railway Deployment:** `2296eeb7-577a-4201-be31-edaf35ee6079` (`ghcr.io/codebytelabs/zekko-testnet-node:ed3b6d3cd9724bd21a89ed2b3289ff71695bdcc2`, `iad`)  
> **Plan:** [`docs/plans/ZEKKO_QA_AND_FIX_PLAN.md`](plans/ZEKKO_QA_AND_FIX_PLAN.md)

---

## 1. Local Full-Matrix Verification (`scripts/qa/run-local.sh`)

| Suite | Result | Count / Details | Duration |
|---|---|---|---|
| `cargo fmt --all --check` | **PASS** | Clean across all 6 crates | < 1s |
| `cargo clippy --workspace --all-targets --all-features -- -D warnings` | **PASS** | 0 warnings | 2.2s |
| `RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps` | **PASS** | 0 warnings | 1.2s |
| `BUILD` (`cargo build --release -p zekko-testnet-node --locked`) | **PASS** | Release binary built cleanly | 30s |
| `BE` (`BE-01`..`BE-21`, `faucet_and_amm`, `node_e2e`) | **PASS** | `22 passed, 0 failed` | 21s |
| `FE-U` (`packages/zekko-provider` Vitest, `FE-U-01`..`FE-U-07`) | **PASS** | `18 passed, 0 failed` | 1s |
| `API-CD0` (`api-contract.mjs --with-faucet`, cooldown `0`) | **PASS** | `12 passed, 0 failed` | 2s |
| `FE-E-CD0` (Playwright full suite, `FE-E-01`..`FE-E-16`) | **PASS** | `18 passed, 0 failed, 0 unexpected skips` | 31s |
| `API-CD600` (`api-contract.mjs --with-faucet --expect-cooldown`, cooldown `600`) | **PASS** | `13 passed, 0 failed` (`scope="address"`, `retry_after_secs=600`) | 1s |
| `FE-E-CD600` (`faucet.spec.ts` real 429 cooldown UX, cooldown `600`) | **PASS** | `2 passed, 0 failed` | 2s |
| `unslop-anything` (`apps/web/src`, `apps/wallet-extension/src`) | **PASS** | `0 findings` | < 1s |
| `./scripts/check_spdx_headers.sh` | **PASS** | All `.rs`/`.ts`/`.tsx` files compliant | < 1s |
| `trivy config Dockerfile.testnet` & `trivy fs apps/web/package-lock.json` | **PASS** | `0 CVEs, 0 secrets, 0 misconfigs` | 1s |
| `gitleaks protect --staged` | **PASS** | `0 leaks` | < 1s |

---

## 2. Live Production Verification (`QA_MODE=live`)

### 2.1 Live API Contract (`scripts/qa/api-contract.mjs` against Railway)
- **Result:** **`10/10 PASS`** (`BE-01`, `BE-02`, `BE-03`, `BE-09`, `BE-13`, `BE-14`, `BE-15`, `BE-17`, `BE-20`, `BE-21`)
- Verified `GET /v1/address/:addr` returns new `pending_count` and `pending_txs` fields.
- Verified CORS header `access-control-allow-origin: https://zekko-web-teal.vercel.app` and `wss://zekko-testnet-node-production.up.railway.app/ws` handshake (`312 ms`).

### 2.2 Live Playwright Real-User Journey (`https://zekko-web-teal.vercel.app`)
- **Result:** **`10 passed, 0 failed, 0 unexpected skips` (`43.6s`)** across desktop (`1280×800`) and mobile (`390×844`).
- **`LIVE-01` / `FE-E-04` / `FE-E-05` (`balances-live`):** Created fresh wallet `zk1ewvhp7k603z64lu93stwslp70tgcfmyx03rxcd5g5kjehe7nt7ss5axh48`, claimed faucet, verified navbar balance chip, wallet drawer, `/wallet`, and an already-open `/explorer/address/<addr>` tab ALL updated to `100 tZKO` + `500 tUSDC` with **zero manual refresh** in **`2,453 ms`** (budget `<= 8,000 ms`).
- **`LIVE-02` / `FE-E-09` (`swap.spec.ts`):** Executed real client-signed WASM sell and buy AMM swaps on `tZKO-tUSDC`, verified live balance & pool reserve updates (`12.5s`).
- **`FE-E-08` (`transfer.spec.ts`):** Executed real client-signed WASM transfer and verified live sender & recipient balance updates (`8.5s`).
- **`LIVE-03`:** Verified live CORS + `wss://` handshake (`2.3s`).
- **`FE-E-01` / `FE-E-13` / `FE-E-15` / `FE-E-16`:** Landing live ticker, Playground PQ attack rejection, keyboard-only + WCAG AA DOM audit, and zero console/page/network errors or horizontal overflow across desktop & mobile.

### 2.3 Confirmed Live On-Chain Transactions (`total_txs: 10`, `pq_verified_txs: 10`, tip `#197`)

| Tx ID | Type | Status | Block | PQ Verified | Notes |
|---|---|---|---|---|---|
| `bd033691d1108cc6a3caaccfe297c207959d6d92d7c3531f9fbbec377826fa1d` | `faucet` | `confirmed` | `#192` | `true` | `LIVE-01` (`zk1ewvhp7k603z...`, `2,453 ms` end-to-end UI sync) |
| `63018cea7f0b32c8e826119f869a580b79de187822218bb6afc9362ac9969f20` | `faucet` | `confirmed` | `#193` | `true` | `LIVE-02` funding (`zk1tfwuux5cs42...`) |
| `c6a0a3ce02a94bcde27df2b3389766e86344dac37b97c491b4e879354d4c6fb2` | `swap` | `confirmed` | `#194` | `true` | `LIVE-02` sell `tZKO` -> `tUSDC` |
| `99b38c5c19ab51e5d54780f1f3bfcbbf5432697524533a405500c6a357a89c92` | `swap` | `confirmed` | `#195` | `true` | `LIVE-02` buy `tZKO` <- `tUSDC` |
| `02febc99583695997058b4446e64dd1d44efb260d3d01420c423ce83565bee7b` | `faucet` | `confirmed` | `#196` | `true` | `FE-E-08` sender funding (`zk15yxpe2syfc9...`) |
| `3ab794399451c90d645efd754aabb498ef295f7ee16748b0acac779dda0d74c2` | `transfer` | `confirmed` | `#197` | `true` | `FE-E-08` live PQ transfer -> `zk1zaq8t3scr47...` |
| `3d6cc5305bb80ac72c6be06c9dc70e8b96dbca4e3e4435f77a0797ed3189deba` | `faucet` | `confirmed` | `#172` | `true` | User wallet `zk1dpl77mgskdz...` faucet |
| `f47ae91480edf3e496d2db5e88caea36406a7c85d84c168bcfb89f6f0ae03bed` | `transfer` | `confirmed` | `#178` | `true` | User wallet `zk1dpl77mgskdz...` transfer |
| `dda0c57a58e566eb1fcbe516583d97124fa0e110a5feaeaaa1eda87a7ebb1c52` | `swap` | `confirmed` | `#187` | `true` | User wallet `zk1dpl77mgskdz...` AMM swap |
| `8e54eb6d04d12fba4885a4cdb431692f2d05980c59c8fae2766a367c3847c5f3` | `faucet` | `confirmed` | `#5` | `true` | Initial v1.0.0 smoke drip |
