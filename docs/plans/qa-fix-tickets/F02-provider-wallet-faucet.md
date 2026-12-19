# F02 — Provider + Wallet + Faucet + Swap: live balances, pending tracking, honest 429 UX

**Owns:** `packages/zekko-provider/**`, `apps/web/src/components/{layout,wallet,faucet,swap}/**`, `apps/web/src/app/{wallet,faucet,swap}/**`. Read `docs/plans/ZEKKO_QA_AND_FIX_PLAN.md` first. Code against the **frozen contract** in §3 (F01 ships the server side in parallel; mock it in unit tests).
**Rules:** SPDX headers, strict TS (no `any`), `unslop-anything` 0 findings, WCAG AA, `prefers-reduced-motion`, no new heavy deps. Disk is tight: no new `node_modules` trees beyond what exists; do **not** download browsers.

## Tasks
1. **Provider live balances** (`react.tsx`): (a) poll `getAddress` every 4 s while `visibilityState==='visible'` and an account exists; (b) refresh on `visibilitychange`/`focus`; (c) subscribe to `rpcClient.subscribeLiveEvents` and refresh immediately when an event `from`/`to` equals the account; (d) clean up on RPC switch/disconnect.
2. **Pending tracker**: add `trackTx(txId)`, `pendingTxs: {txId, kind, since}[]`, `lastConfirmed`. After any submit (`claimFaucet`, `signAndSendTransfer`, `signAndSendSwap`) poll `getTx` every 1 s up to 60 s until `confirmed` (then refresh balances) or mark `unknown`. Expose through context; keep existing API backward compatible.
3. **Types**: add `scope?: 'address'|'ip'` to `ZekkoRpcError`/429 parsing; `AddressSummary.pending_txs?`, `pending_count?`.
4. **Navbar chip + WalletDrawer**: show live tZKO balance and a small "pending" spinner dot while `pendingTxs.length>0`; `aria-live="polite"` announcement on confirmation.
5. **FaucetClient**: after a successful drip show a 3-state receipt: *Submitted → Confirming… → Confirmed in block #N* and the **new balance**; link "View in Explorer" (address page). 429 handling uses `scope` ("This **address** already claimed" vs "Too many claims from your **network (IP)**"), shows countdown, persists cooldown in `localStorage` key `zekko_faucet_cd_v1:{rpcUrl}:{address}`; recipient field change clears the lock for other addresses. Never show "unable to reach" for a 429/400.
6. **Wallet page**: pending banner + activity table includes pending rows (use `pending_txs`); `Refresh` button remains; nonce uses `max(server nonce + pending_count, local hint)`.
7. **Swap page**: same pending→confirmed flow and live balances/pool reserves after confirmation.

## Tests
- Vitest in `packages/zekko-provider/tests/`: implement `FE-U-01…FE-U-07` (fake timers, fake WS, mocked fetch).
- Do not edit `apps/web/e2e/**` (F04 owns it) — but expose stable `data-testid`s: `nav-balance-tzko`, `drawer-balance-tzko`, `wallet-balance-tzko`, `faucet-status`, `faucet-cooldown`, `pending-indicator`.

## Acceptance
`(cd packages/zekko-provider && npm run build && npm test)`, `(cd apps/web && npx tsc --noEmit && npm run build)`, `unslop-anything detect.js apps/web/src` = 0. Report: files changed, tests added, and a 5-line description of the final UX flow.
