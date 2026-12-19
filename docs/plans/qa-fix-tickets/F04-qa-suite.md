# F04 — QA suite: user-journey E2E that would have caught this bug

**Owns:** `apps/web/e2e/**`, `apps/web/playwright.config.ts`, `scripts/qa/**`, the `qa` job inside `.github/workflows/ci.yml`. Read `docs/plans/ZEKKO_QA_AND_FIX_PLAN.md` §2 — implement **every** `FE-E-*` and `LIVE-*` row, and the API-level contract checks that are not already covered by Rust tests (`scripts/qa/api-contract.mjs`, plain Node `fetch`, no new deps).
**Rules:** SPDX headers, strict TS, **a `skipped` test is a failure** (custom reporter or `--forbid-only` + explicit allow-list for the single documented desktop-only duplicate), no secrets in repo. Disk is tight: use `PLAYWRIGHT_CHROME_CHANNEL=chrome`; never `playwright install`; delete `test-results/` after runs.

## Tasks
1. Split `testnet-journey.spec.ts` into focused specs: `wallet.spec.ts`, `faucet.spec.ts`, `balances-live.spec.ts`, `transfer.spec.ts`, `swap.spec.ts`, `explorer.spec.ts`, `status-rpc.spec.ts`, `playground.spec.ts`, `a11y-console.spec.ts`, `multitab.spec.ts`.
2. **Critical regression** `balances-live.spec.ts` (FE-E-04/05/14): create wallet → claim faucet → **without reload or clicking Refresh** assert within 8 s: `[data-testid=nav-balance-tzko]`, drawer, `/wallet`, and `/explorer/address/<addr>` (`addr-balance-tzko`, `addr-tx-row`) all show `100`/`500`. Same for transfer recipient and swap. This test must **fail on the current prod build** (verify and record).
3. Helper fixtures: `newWallet(page)`, `claimFaucet(page)`, `waitForBalance(page, selector, value)`, error collector (console/page/requestfailed; allow-list only asserted 429s), overflow check, RPC seeding.
4. Run modes (env): `QA_MODE=local` (spawns nothing; expects node on `ZEKKO_E2E_RPC_URL`), run **twice** — cooldown `0` and cooldown `600` (the latter exercises FE-E-06 & BE-06 scope messaging). `QA_MODE=live` hits the Vercel + Railway URLs with `LIVE_FAUCET_PASSES=1` (one claim per run, records tx ids to `qa-live-report.json`; on unexpected 429 it **fails** with the reported `scope`/`retry_after_secs`, never silently skips).
5. `scripts/qa/run-local.sh`: build release node (reuse existing `target/`), start node + `next start`, run both cooldown modes, run Rust tests, clean `/tmp/zekko-*` and `test-results/`, exit non-zero on any failure/skip.
6. CI: add a `qa` job (Chrome from runner image, node release build, `QA_MODE=local`, upload `playwright-report` on failure).

## Acceptance
Running `scripts/qa/run-local.sh` against the fixed F01–F03 code prints a table of every `BE/FE-U/FE-E` id with PASS; zero skips. Report: spec list, how `balances-live` fails on the old build, and runtimes.
