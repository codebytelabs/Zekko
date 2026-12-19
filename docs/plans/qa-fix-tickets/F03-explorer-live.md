# F03 — Explorer: live address/tx/block pages, pending rows, honest empty states

**Owns:** `apps/web/src/components/explorer/**`, `apps/web/src/app/explorer/**`. Read `docs/plans/ZEKKO_QA_AND_FIX_PLAN.md` first. Server contract (frozen, F01 ships in parallel): `/v1/address/:addr` adds `pending_txs[]` + `pending_count`; WS `tx` events fire on admission (`pending`) and confirmation.
**Rules:** SPDX, strict TS, `unslop-anything` 0, WCAG AA, no new deps.

## Tasks
1. **AddressDetailClient**: poll every 4 s (visible tab) + refresh on WS `tx`/`block` events involving the address + `visibilitychange`. Render `pending_txs` first with a "Pending" badge, then confirmed history; when a pending tx confirms, animate-free swap to confirmed row (respect reduced motion). Balances, `Current Nonce`, `Total Transactions` update live. Pending-only address (never seen on-chain) shows "Pending first transaction" instead of "No transactions recorded yet".
2. **Empty states**: distinguish *unknown address (never on-chain)* vs *known with zero txs*; explain "transactions appear within ~2 seconds of submission".
3. **TxDetailClient**: if `status==='pending'` auto-poll every 1 s until confirmed (cap 60 s) and show a progress state; `404` shows "Not found — it may still be propagating, retrying…" for the first 10 s before the hard 404 state.
4. **ExplorerHomeClient**: show mempool depth live; merge pending txs into the latest-txs table with badge; WS reconnect indicator.
5. **Search bar**: accepts tx id (64 hex, optional `0x`), `zk1…` address (validated), block height; invalid input shows inline error, no navigation. Case-insensitive handling of Bech32m uppercase.
6. Add stable `data-testid`s: `addr-balance-tzko`, `addr-tx-count`, `addr-nonce`, `addr-tx-row`, `addr-pending-row`, `tx-status`, `explorer-search-input`.

## Acceptance
`(cd apps/web && npx tsc --noEmit && npm run build)`, `unslop-anything` 0 on `apps/web/src`. Report files changed and a description of every state (unknown / pending-only / pending+history / confirmed / error).
