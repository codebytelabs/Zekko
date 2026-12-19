# T14: End-to-End Playwright QA, Web Design Guidelines Audit, Security Gates & Public Deployment

**Wave:** 5 · **Model:** `Gemini Hydrogen (High)` · **Status:** `ready-for-agent`  
**Blocked by:** `T05` (Chrome Extension), `T13` (SEO & Launch Video)

## What to Build
Execute the full release-certification pass across the entire Zekko ecosystem: automated Playwright E2E suite proving the complete user journey against a live `zekko-testnet-node`, Vercel `/web-design-guidelines` + `unslop-anything` 0-finding audit, full Rust/TS/Trivy/Gitleaks verification, live public deployment (Railway for `zekko-testnet-node` + Vercel/Cloudflare Pages for `apps/web`), and final release report (`v1.0.0-testnet-beta`).

## Exclusive File Ownership
- `apps/web/e2e/**` (NEW — Playwright E2E suite + `playwright.config.ts`)
- `.github/workflows/ci.yml` (add `zekko-testnet-node`, `@zekko/provider`, and `apps/web` build/test gates)
- `README.md`, `STATUS.md`, `CHANGELOG.md`, `docs/PITCH_DATA_ROOM.md` (update with live public URLs, testnet RPC endpoints, and `v1.0.0-testnet-beta` evidence)

## Technical Specification
1. **Automated E2E Test Suite (`apps/web/e2e/testnet-journey.spec.ts`):**
   - Spins up `zekko-testnet-node` + `apps/web` production build and asserts end-to-end:
     1. `/` loads HTTP 200, live testnet block height renders, zero console/page errors.
     2. `/wallet` creates new encrypted `HybridEd25519MlDsa65` wallet (`zk1...`).
     3. `/faucet` dispenses `100 tZKO` + `500 tUSDC`, tx confirms on `/explorer/tx/[txid]`.
     4. `/wallet` sends `10 tZKO` locally signed in WASM → confirmed in block → balance updates accurately.
     5. `/swap` executes `20 tZKO → tUSDC` swap locally signed in WASM → reserves & balances update.
     6. `/explorer/tx/[txid]` clicks **"Re-Verify Signature Locally in Browser WASM"** → asserts `VERIFY PASSED`!
     7. `/playground` triggers **"Test Attack: Swap PQ Key"** → asserts `VERIFY FAILED`.
     8. `/docs`, `/contribute`, `/status` all render cleanly at `1280×800` and `375×812` with `0` horizontal overflow.
2. **Design & Security Certification Gates:**
   - `unslop-anything` `detect.js` across `apps/web/src` and `apps/wallet-extension/src` = `0` findings.
   - Vercel `/web-design-guidelines` review (`https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/main/command.md`) = `0` P0/P1 findings.
   - Full Rust workspace (`fmt`, `clippy -D warnings`, `test --all-features`, `bench --test`, `wasm32`, `doc -D warnings`), `trivy fs` = `0` CVEs/secrets/misconfigs, `gitleaks` = `0` leaks.
3. **Public Deployment Verification:**
   - Deploy `crates/zekko-testnet-node` (`Dockerfile.testnet` / `railway.toml`) to public HTTPS/WSS endpoint; verify `GET /health` & `GET /v1/info`.
   - Deploy `apps/web` configured with live `NEXT_PUBLIC_ZEKKO_RPC_URL` & `NEXT_PUBLIC_ZEKKO_WSS_URL`; verify live production URL end-to-end!

## Acceptance Criteria
- [ ] All Playwright E2E tests pass (`0` failures, `0` console errors) on desktop (`1280px`) and mobile (`375px`).
- [ ] All Rust, TS, Extension, Docker, Trivy, Gitleaks, Unslop, and SEO gates pass with 0 errors.
- [ ] Live Testnet RPC + Web Ecosystem URLs verified live and documented in `README.md` & `docs/PITCH_DATA_ROOM.md`.
