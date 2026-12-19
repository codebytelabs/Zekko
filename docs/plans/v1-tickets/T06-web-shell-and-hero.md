# T06: Unified Web App Shell (`apps/web`) & Crypto-Giant Hero Landing Page (`/`)

**Wave:** 2 · **Model:** `Gemini Hydrogen (High)` · **Status:** `ready-for-agent`  
**Blocked by:** `T01` (Brandkit & tokens), `T04` (`@zekko/provider`)

## What to Build
Scaffold `apps/web` as a unified **Next.js 15 App Router** application consuming `@zekko/design-tokens`, `@zekko/pq-sdk`, and `@zekko/provider`, with a persistent institutional chrome (Navbar, Live Network Status Pill, RPC Switcher, Universal Wallet Connect Drawer, Footer) and a flagship **Hero Landing Page (`/`)** written in crisp, accessible crypto language for everyday users, builders, and institutional investors.

## Exclusive File Ownership
- `apps/web/package.json`, `apps/web/next.config.ts`, `apps/web/tsconfig.json`, `apps/web/src/app/layout.tsx`, `apps/web/src/app/globals.css`, `apps/web/src/app/page.tsx`
- `apps/web/src/components/layout/**` (`Navbar.tsx`, `WalletDrawer.tsx`, `RpcSelector.tsx`, `DualSealBadge.tsx`, `Footer.tsx`, `OnboardingRail.tsx`)
- `apps/web/src/components/landing/**` (Hero, LiveTestnetTicker, PlainEnglishExplainer, DualCurveDemoWidget, LaunchVideoSection, SecurityGuarantees, ComparisonMatrix, DeveloperCta)

## Technical Specification
1. **Shared App Shell (`layout.tsx` + `components/layout/`):**
   - Sticky top bar: New Zekko SVG lockup, primary navigation (`Explorer`, `Faucet`, `Wallet`, `Swap`, `Playground`, `Docs`, `Contribute`, `Status`), live **Network Pill** (`zekko-testnet-1` with RPC latency & switcher dropdown), and **Connect Wallet** button opening `WalletDrawer` (choose Chrome Extension `window.zekko` OR Create/Unlock Built-in Web Wallet in 5 seconds).
   - Shared `DualSealBadge` signature component (reused across Explorer, Wallet, Swap, Landing) showing `Classical + ML-DSA-65 ✓` with click-to-reverify locally in WASM!
   - `OnboardingRail`: Dismissible "Try Zekko PQ in 60 Seconds" progress bar (`1. Wallet → 2. Faucet → 3. Transfer → 4. Swap → 5. Verify Proof`) persisted in `localStorage`.
2. **Hero Landing Page (`/` — Plain-English Mass Crypto Story + Institutional Trust):**
   - **Above the Fold:** Sharp architectural headline explaining *why quantum breaks today's wallets* and *how Zekko dual-signs every transaction with NIST FIPS 204* + 2 clear CTAs (**"Launch PQ Testnet"** -> `/wallet`, **"Try Live Attack Demo"** -> `/playground`) + live **Interactive Dual-Seal Preview** (generates & verifies a real ML-DSA-65 signature in 1 click right in the hero!).
   - **Live Testnet Telemetry Bar:** Real values polled from `GET /v1/info` (Block Height, Verified PQ Txs, Supply Cap `21T ZKO`, Browser Verify Latency) — with honest graceful fallback label if RPC is offline (never fake numbers!).
   - **Mass-Market Story Sections:** (a) "The Quantum Threat in 30 Seconds" (visual diagram: Exposed Classical Key vs Zekko Dual-Lattice Seal), (b) "Use the Live PQ Testnet" (cards linking directly to Faucet, Wallet, Swap, Explorer), (c) "For Developers & Custodians" (Pure-Rust SDK, 262 KiB WASM, `zekko-scan` CBOM/SARIF terminal snippet), (d) Launch Video slot (wired in `T13`), (e) Honest Security & Audit Status bar (`#![deny(unsafe_code)]`, Kani proofs, external audit pending).
3. **Design & A11y Discipline:** Follow `DESIGN.md` (`premium-ui` thesis), `0` `unslop-anything` findings, full `:focus-visible`, `prefers-reduced-motion`, mobile-first responsive down to `375px`, strict CSP headers in `next.config.ts`.

## Acceptance Criteria
- [ ] `(cd apps/web && npm ci && npm run build)` succeeds with zero TypeScript or Next.js errors.
- [ ] `unslop-anything` `detect.js` reports `0` findings on `apps/web/src`.
- [ ] `/` renders cleanly at `1280px` and `375px` with zero horizontal overflow and zero console errors.
