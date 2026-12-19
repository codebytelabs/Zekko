# T05: Chrome MV3 Extension — Brand Revamp, `window.zekko` Bridge & Live Testnet Sync

**Wave:** 2 · **Model:** `Gemini Hydrogen (High)` · **Status:** `ready-for-agent`  
**Blocked by:** `T01` (Brandkit & tokens), `T04` (`@zekko/provider` contract)

## What to Build
Upgrade `apps/wallet-extension` to the new Sovereign Lattice Vault brand tokens, expose the `window.zekko` provider bridge cleanly for dApp connections (`zekko_requestAccounts`, `zekko_signEnvelope`, `zekko_chainId`) with explicit user approval prompts, and wire live Testnet balance, faucet claim, transfer, and RPC network switcher directly inside the extension popup while keeping 100% local FIPS 204 WASM signing.

## Exclusive File Ownership
- `apps/wallet-extension/**`

## Technical Specification
1. **Brand Refresh:** Apply `@zekko/design-tokens` colors, `Space Grotesk` / `IBM Plex Sans` / `IBM Plex Mono`, and new `zekko-mark` icons (`16/48/128 px`). Maintain `0` `unslop-anything` findings and full `:focus-visible` + `prefers-reduced-motion` accessibility.
2. **Least-Privilege `window.zekko` dApp Bridge:**
   - Add `inpage.ts` + `content.ts` bridge scoped ONLY to Zekko testnet origins + `http://127.0.0.1/*` / `http://localhost/*` (explicit allowlist in `manifest.json`, NEVER `<all_urls>`!), with strict `event.origin` & message-schema validation.
   - Every `zekko_requestAccounts` and `zekko_signEnvelope` request from a web page opens an explicit approval confirmation screen inside the extension popup showing origin, domain, and human-readable payload before signing locally in WASM.
3. **Live Testnet Interaction in Popup:**
   - Configurable RPC endpoint (defaults to Zekko Public Testnet, toggleable to Localhost or Custom URL).
   - Display live `tZKO` / `tUSDC` / `tWBTC` balances, 1-click **Claim Testnet Faucet**, **Send tZKO** (locally signed `HybridEnvelope` -> `POST /v1/tx/submit`), and clickable Explorer tx link.

## Acceptance Criteria
- [ ] `(cd apps/wallet-extension && npm test && npm run build && npm run verify)` passes (all Jest tests including new provider-bridge & approval-guard tests, plus updated manifest hygiene check).
- [ ] `unslop-anything` `detect.js` reports `0` findings on `apps/wallet-extension/src`.
- [ ] Zero private key bytes leave the extension; `connect-src` CSP restricted to configured HTTPS/localhost RPC origins only.
