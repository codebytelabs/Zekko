# T08: Testnet Faucet (`/faucet`) & Interactive Hybrid Web Wallet (`/wallet`)

**Wave:** 3 · **Model:** `Gemini Hydrogen (High)` · **Status:** `ready-for-agent`  
**Blocked by:** `T03` (Faucet & Node), `T06` (Web Shell + `@zekko/provider`)

## What to Build
Build two tightly coupled interactive surfaces in `apps/web`:
1. **`/faucet`:** Clean, abuse-resistant Testnet Coin Dispenser (`100 tZKO` + `500 tUSDC`) with 1-click connected-wallet autofill, live cooldown countdown on HTTP `429`, and instant link to `/explorer/tx/[txid]`.
2. **`/wallet`:** Full-featured interactive Post-Quantum Web Wallet powered by `@zekko/provider` (supports BOTH zero-install local AES-GCM Web Vault AND connected Chrome MV3 Extension `window.zekko`): create/import/backup hybrid wallets (`HybridEd25519MlDsa65` or `HybridSecp256k1MlDsa65`), inspect `tZKO`/`tUSDC`/`tWBTC` balances, send locally-signed FIPS 204 transfers, manage RPC connectors, and inspect tx history.

## Exclusive File Ownership
- `apps/web/src/app/faucet/page.tsx` (NEW)
- `apps/web/src/app/wallet/page.tsx` (NEW)
- `apps/web/src/components/faucet/**` (NEW)
- `apps/web/src/components/wallet/**` (NEW)

## Technical Specification
1. **Faucet (`/faucet`):**
   - Validates `zk1...` address client-side before request; 1-click **"Use Connected Wallet"** button.
   - Displays current Faucet Treasury balance from `GET /v1/info`.
   - On `200`: shows green confirmation card with amounts dispensed, `tx_id`, direct link to `/explorer/tx/[txid]`, refreshes connected wallet balance, and checks off Step 2 of `OnboardingRail`.
   - On `429`: shows honest countdown timer (`retry_after_secs`) without raw error dumps.
2. **Interactive Web Wallet (`/wallet`):**
   - **Onboarding / Key Management:** Create New Hybrid Wallet (choose Ed25519+ML-DSA-65 or secp256k1+ML-DSA-65, passphrase-protected AES-GCM vault, mandatory 1-time 32-byte seed hex backup reveal with "Copy" & "I backed this up" check), Import from 64-hex seed, Lock/Unlock, or **Connect Chrome Extension (`window.zekko`)**.
   - **Portfolio Card:** Real-time `tZKO`, `tUSDC`, `tWBTC` balances (`tabular-nums`), copyable `zk1...` address + EVM `0x...` address (for secp256k1 hybrid), scheme badge, and quick actions (`Claim Faucet`, `Send`, `Swap`).
   - **Send Transfer Form:** Recipient `zk1...` address, asset selector, amount + `Max` button, fee preview (`0.001 tZKO`), local WASM sign-and-submit (`signAndSendTransfer`), live signing latency readout (`0.6 ms` local FIPS 204 sign), and instant link to Explorer proof!
   - **RPC Connector Panel:** View active RPC URL, live ping latency, switch between `Zekko Public Testnet`, `Localhost (127.0.0.1:26657)`, or Custom RPC URL.
   - **Recent Activity Table:** Pulls address tx history from `GET /v1/address/:addr` with status + `DualSealBadge`.

## Acceptance Criteria
- [ ] End-to-end flow works against local/live `zekko-testnet-node`: Create Wallet → Claim Faucet → Balance updates to `100 tZKO` + `500 tUSDC` → Send `5 tZKO` to second address → Confirmed tx appears in Activity & Explorer.
- [ ] Zero private key or seed bytes ever logged to console or sent over network.
- [ ] `npm run build` passes and `unslop-anything` `detect.js` reports `0` findings.
