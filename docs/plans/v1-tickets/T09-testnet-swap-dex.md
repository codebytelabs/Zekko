# T09: Testnet DEX Swap Sandbox (`/swap` — Buy & Sell `tZKO ↔ tUSDC ↔ tWBTC`)

**Wave:** 3 · **Model:** `Gemini Hydrogen (High)` · **Status:** `ready-for-agent`  
**Blocked by:** `T03` (Node AMM Pools), `T06` (Web Shell + `@zekko/provider`)

## What to Build
Build a clean, institutional-grade Testnet DEX Swap interface at `/swap` letting users **buy and sell testnet tokens (`tZKO`, `tUSDC`, `tWBTC`)** against the on-chain constant-product AMM pools (`x * y = k`), signing every swap locally with NIST FIPS 204 hybrid signatures and verifying execution on the Block Explorer.

## Exclusive File Ownership
- `apps/web/src/app/swap/page.tsx` (NEW)
- `apps/web/src/components/swap/**` (NEW)

## Technical Specification
1. **Swap Card (`Buy / Sell` Toggle & Token Pair Selector):**
   - Supported pairs: `tZKO ↔ tUSDC` and `tZKO ↔ tWBTC` (with 1-click flip direction arrow).
   - Live debounced quote from `GET /v1/swap/quote` showing:
     - Expected output amount (`tabular-nums`)
     - Spot exchange rate
     - Price impact (`%`, highlighted in amber if `> 2%`, danger if `> 5%`)
     - LP Fee (`0.30%`)
     - Slippage tolerance selector (`0.5%`, `1.0%`, `2.0%`) computing exact `min_amount_out`.
   - Clearly labelled **"Testnet Sandbox — No Real-Money Value"** disclosure pill (honest UX!).
2. **Local Hybrid-Signed Execution:**
   - If no wallet is connected, primary CTA opens `WalletDrawer` cleanly.
   - If balance is `0`, inline CTA links directly to `/faucet` ("Need test tokens? Claim 100 tZKO + 500 tUSDC").
   - Clicking **"Sign & Swap (FIPS 204)"** constructs `SwapIntent`, signs locally via `@zekko/provider` (`domain: "zekko-testnet-1:swap:v1"`), submits to `POST /v1/swap/submit`, refreshes pool reserves + wallet balances, shows confirmation card with `/explorer/tx/[txid]` link, and marks Step 4 of `OnboardingRail` complete.
3. **Liquidity Pools & Recent Swaps Panel:**
   - Displays live pool reserves (`tZKO-tUSDC`, `tZKO-tWBTC`), spot price, fee tier (`0.30%`), and recent on-chain swap transactions with `DualSealBadge`.

## Acceptance Criteria
- [ ] User can execute both a Buy (`tUSDC → tZKO`) and Sell (`tZKO → tUSDC`) swap signed locally in WASM, see reserves & balances update accurately, and inspect the FIPS 204 swap proof on `/explorer/tx/[txid]`.
- [ ] Invalid amounts, insufficient balance, and slippage errors display clear actionable feedback.
- [ ] `npm run build` passes and `unslop-anything` `detect.js` reports `0` findings.
