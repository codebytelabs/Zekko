# Zekko Testnet — Comprehensive QA Matrix & Fix Plan (`v1.0.1-testnet`)

> Trigger: user report 2026-12-19 — *wallet balance did not update after faucet; explorer address page showed no transactions; "did you test end to end?"*
> Honest answer: **no**. The E2E suite only ran against a local node with cooldown `0`, a throwaway wallet, and never asserted the navbar chip, wallet drawer, or explorer address page after a faucet drip. This plan fixes that.

## 1. Verified findings (evidence, not guesses)

| ID | Finding | Evidence |
|---|---|---|
| RC1 | **Wallet never refreshes after faucet/transfer/swap.** `claimFaucet`/`signAndSend*` call `refreshBalances()` once, immediately, while the tx is still in the mempool (sealed ≤2 s later). No polling, no WS subscription, no pending tracking. Navbar chip + drawer + `/wallet` stay at `0`. | `packages/zekko-provider/src/react.tsx` (`claimFaucet`, no `setInterval`/`subscribeLiveEvents`); `FaucetClient.tsx` single `refreshBalances()` |
| RC2 | **Explorer address page cannot show a just-submitted tx.** `address_summary` reads only committed `acct.tx_ids`; mempool entries are excluded. Page loads once, never re-polls, no WS. | `state.rs:820 address_summary`; `AddressDetailClient.tsx` single `loadAddress()` |
| RC3 | **Faucet rate limiter is IP-keyed and spoofable.** `ClientIp` trusts the *first* `X-Forwarded-For` entry (client-controlled). Shared-IP users block each other: my E2E run (same public IP as the user) consumed the IP cooldown, so the user's claim got `429`. Chain has exactly **1** faucet tx ever (to my test wallet `zk1spkx…`), none to `zk1dpl77…nw00`. UI does not say whether the limit was *address* or *IP*. | `rpc.rs ClientIp`; `GET /v1/txs` on prod; `POST /v1/faucet` → `429 retry-after` |
| RC4 | **Test gap.** No post-faucet balance assertions in navbar/drawer/explorer; no real-cooldown config run; no live-prod user-journey run; skips could masquerade as passes. | `apps/web/e2e/testnet-journey.spec.ts` |
| RC5 | **Empty heartbeat block every 10 s persisted forever** (height 43 after ~8 min ⇒ ~8.6 k blocks/day on a Railway volume); docs say "2 s blocks". | `state.rs spawn_block_sealer`; `/v1/info avg_block_time_ms≈11 000` |
| RC6 | Faucet signer key is regenerated on every boot (faucet `from` address changes per deploy). Low severity; document. | `FaucetService::new` |

## 2. Test matrix (every case must exist as an automated test unless marked MANUAL)

### 2.1 Backend (`BE-*`) — Rust integration tests in `crates/zekko-testnet-node/tests/` + API contract script
| ID | Case | Expected |
|---|---|---|
| BE-01 | `GET /health`, `/v1/info`, `/metrics`, `/v1/metrics` | 200, schema stable |
| BE-02 | `GET /v1/address/<valid unseen>` | 200, zero balances, `tx_count 0`, `pending_txs []` |
| BE-03 | `GET /v1/address/<invalid>` | 400 |
| BE-04 | Faucet success | 200, `tx_id`, `amounts`, `next_allowed_unix`; tx visible as `pending` in `/v1/tx/:id` **and** `/v1/address/:addr.pending_txs` immediately |
| BE-05 | Faucet tx confirms ≤3 s; balances 100 tZKO + 500 tUSDC; `/v1/address.txs` includes it; `pending_txs` empty | pass |
| BE-06 | Faucet per-address cooldown | 2nd claim same address → 429 + `retry-after` + body `{scope:"address",retry_after_secs}` |
| BE-07 | Faucet per-IP quota (default 20/h, env `ZEKKO_FAUCET_IP_MAX_PER_HOUR`) | different addresses, same IP: first N ok, then 429 `scope:"ip"` |
| BE-08 | **XFF spoof**: `X-Forwarded-For: 1.2.3.4, <real>` with `ZEKKO_TRUST_PROXY_HOPS=1` | limiter keys on rightmost trusted hop; rotating the left entry does **not** reset limits |
| BE-09 | Faucet invalid / empty / oversized address | 400, no state change |
| BE-10 | Faucet treasury accounting | treasury decreases exactly 100 tZKO + 500 tUSDC per drip; never negative; concurrent 50 drips to 50 addrs consistent |
| BE-11 | Transfer valid envelope | 200 pending → confirmed; sender −amount−fee, recipient +amount; nonce+1 |
| BE-12 | Transfer rejects: bad signature, tampered payload, wrong domain, wrong chain_id, expired intent, fee < min, amount 0, insufficient balance, nonce too low (replay), nonce gap, duplicate tx, self-send policy | each 400 with clear error; no state change |
| BE-13 | Body > 256 KiB | 413 |
| BE-14 | CORS: allowed origin echoed; disallowed origin no ACAO; `OPTIONS` preflight for `POST /v1/faucet` | pass |
| BE-15 | Swap quote/submit both pools, both directions; slippage `min_amount_out`; unknown pool; zero amount; AMM invariant `k` non-decreasing; fee 30 bps | pass |
| BE-16 | Pending visibility: `/v1/tx/:id` and `/v1/address` expose mempool txs with `status:"pending"`, `block_height:null` | pass |
| BE-17 | WS `/ws`: `tx` event on admission (pending) **and** on confirmation; `block` event per block; reconnect-safe | pass |
| BE-18 | Restart persistence (redb): balances, pools, txs, nonces survive restart; faucet signer change documented | pass |
| BE-19 | Heartbeat cadence env `ZEKKO_HEARTBEAT_SECS` (default 30); non-empty mempool seals ≤2 s | pass |
| BE-20 | JSON-RPC 2.0 parity for every REST read + submit; malformed JSON; unknown method | spec-compliant errors |
| BE-21 | Pagination bounds (`limit` 0/1/100/101, cursor beyond tip); block 404 | pass |

### 2.2 Frontend component/unit (`FE-U-*`) — Vitest in `packages/zekko-provider/tests`, Jest/RTL where present
| ID | Case |
|---|---|
| FE-U-01 | Provider polls balances every 4 s while `document.visibilityState==='visible'`; stops when hidden; refreshes on `visibilitychange`/focus |
| FE-U-02 | Provider subscribes to WS and refreshes immediately on a `tx`/`block` event touching `account.address` |
| FE-U-03 | `trackTx(txId)`: pending → confirmed transitions; timeout after 60 s ⇒ `failed/unknown` state; exposes `pendingTxIds` |
| FE-U-04 | `claimFaucet` returns after admission **and** triggers tracked confirmation + balance refresh |
| FE-U-05 | 429 mapping: `scope`, `retryAfterSecs` surfaced (`ZekkoRpcError.scope`) |
| FE-U-06 | Cooldown persisted per `(rpcUrl,address)` in `localStorage`; survives reload; expires correctly; ignored when address differs |
| FE-U-07 | RPC switch resets balances/pending state and re-subscribes WS |

### 2.3 Frontend E2E as a real user (`FE-E-*`) — Playwright, desktop 1280 + mobile 390
| ID | Case | Assertions |
|---|---|---|
| FE-E-01 | Landing: ticker live, no console/page errors, no overflow | pass |
| FE-E-02 | Wallet create (both schemes), mismatch passphrase error, seed backup gate, dashboard | pass |
| FE-E-03 | Wallet import seed (valid/invalid), lock/unlock (wrong passphrase error), reload persists vault, disconnect | pass |
| FE-E-04 | **Faucet → balances**: click claim ⇒ UI shows "Confirming…" then "Confirmed in block #N"; **without any manual refresh** navbar chip, wallet drawer, `/wallet` portfolio all show 100 tZKO + 500 tUSDC within 8 s | pass |
| FE-E-05 | **Faucet → explorer**: open `/explorer/address/<addr>` (already open in 2nd tab or navigated) — pending row appears with badge, flips to confirmed, balances + tx count + nonce update **without reload** within 8 s | pass |
| FE-E-06 | Faucet 429: message names scope (address/IP), countdown correct, persists across reload, other address still claimable | pass |
| FE-E-07 | Faucet invalid address, empty, wrong HRP, uppercase/mixed-case checksum | inline error, no request sent |
| FE-E-08 | Transfer: invalid recipient, 0, > balance, fee shortfall errors; success: pending→confirmed, sender & recipient balances/activity/explorer update live | pass |
| FE-E-09 | Swap buy + sell both pools: quote, slippage warning, signed submit, balances live, pool reserves change | pass |
| FE-E-10 | Explorer: search by tx id / address / height; block page prev/next; tx page auto-refreshes until confirmed; Re-Verify = PASS; tampered envelope = FAIL; unknown tx → friendly 404 state | pass |
| FE-E-11 | Status page: all 5 probes operational on prod RPC; degraded UI when RPC down | pass |
| FE-E-12 | RPC switcher: offline URL ⇒ clear banner everywhere (ticker, faucet, wallet); switch to localhost; choice persists | pass |
| FE-E-13 | Playground attack lab: sign OK, swap-PQ-key FAIL, swap-classical-key FAIL, tamper payload FAIL | pass |
| FE-E-14 | Multi-tab: claim in tab A ⇒ tab B navbar balance updates ≤8 s | pass |
| FE-E-15 | A11y: keyboard-only wallet create + faucet claim; `axe` 0 serious/critical; `prefers-reduced-motion` | pass |
| FE-E-16 | Zero console errors / page errors / failed requests (except asserted 429) on every route desktop + mobile | pass |

### 2.4 Live-production user journey (`LIVE-*`) — run by PMO after every deploy
| ID | Case |
|---|---|
| LIVE-01 | Fresh browser profile on `https://zekko-web-teal.vercel.app`: create wallet → faucet → verify navbar, drawer, wallet, explorer address update with **no manual refresh** (budget p95 ≤ 8 s from click) |
| LIVE-02 | Transfer to 2nd fresh wallet, swap, explorer proof re-verify |
| LIVE-03 | CORS from Vercel origin OK for every call; `/ws` connects over `wss` |
| LIVE-04 | Rate-limit behaviour matches BE-06/07 and UI FE-E-06 (never run in a way that burns the user's own IP quota: use `LIVE_FAUCET_PASSES=1`, run **before** handing back to the user, record tx ids) |
| LIVE-05 | A skipped test is **FAIL** (`--forbid-only`, custom reporter treats `skipped` as failure except documented desktop-only duplicates) |

## 3. Tickets (disjoint file ownership — run in parallel)

| Ticket | Owner scope (only edit these) | Detail file |
|---|---|---|
| **F01** | `crates/zekko-testnet-node/**`, `Dockerfile.testnet`, `docs/BENCHMARKS*` untouched | [F01-node-backend.md](qa-fix-tickets/F01-node-backend.md) |
| **F02** | `packages/zekko-provider/**`, `apps/web/src/components/{layout,wallet,faucet,swap}/**`, `apps/web/src/app/{wallet,faucet,swap}/**` | [F02-provider-wallet-faucet.md](qa-fix-tickets/F02-provider-wallet-faucet.md) |
| **F03** | `apps/web/src/components/explorer/**`, `apps/web/src/app/explorer/**` | [F03-explorer-live.md](qa-fix-tickets/F03-explorer-live.md) |
| **F04** | `apps/web/e2e/**`, `apps/web/playwright.config.ts`, `scripts/qa/**`, `.github/workflows/ci.yml` (qa job only) | [F04-qa-suite.md](qa-fix-tickets/F04-qa-suite.md) |
| **PMO** | deploys (GHCR→Railway redeploy, Vercel prebuilt), live validation, docs/gates | this file |

Contract between F01 ↔ F02/F03 (frozen now so devs don't block each other):
- `GET /v1/address/:addr` adds `pending_txs: TxRecord[]` (status `"pending"`, `block_height:null`), `pending_count: number`. Existing fields unchanged.
- `POST /v1/faucet` 429 body: `{ "error": string, "retry_after_secs": number, "scope": "address" | "ip" }` + `retry-after` header.
- WS `tx` event is sent on admission (`status:"pending"`) and again on confirmation (`status:"confirmed"`, `block_height`).
- New env: `ZEKKO_TRUST_PROXY_HOPS` (default `1`), `ZEKKO_FAUCET_IP_MAX_PER_HOUR` (default `20`), `ZEKKO_HEARTBEAT_SECS` (default `30`).

## 4. Definition of done (all must be true, with evidence)
1. All BE/FE-U/FE-E tests green locally (including a run with `ZEKKO_FAUCET_COOLDOWN_SECS=600`, not only `0`).
2. `cargo fmt/clippy -D warnings/test/doc`, `tsc`, `next build`, `unslop-anything` 0, SPDX, `trivy fs` 0, `gitleaks` 0.
3. PMO deploys: GHCR image rebuilt → Railway redeployed; Vercel prebuilt redeployed.
4. LIVE-01..05 pass on production with screenshots/tx ids recorded in `docs/QA_REPORT_LIVE.md`.
5. The user's own wallet (`zk1dpl77…nw00`) can claim once the IP/address limits allow and its balance + explorer history update live.
