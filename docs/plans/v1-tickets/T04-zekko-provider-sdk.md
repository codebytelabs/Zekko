# T04: Unified Wallet Connector SDK (`@zekko/provider`) & Dual-Mode Web Vault

**Wave:** 1 · **Model:** `Gemini Hydrogen (High)` · **Status:** `ready-for-agent`  
**Blocked by:** `T02` (RPC & wire contract)

## What to Build
Create `packages/zekko-provider` (`@zekko/provider`), a clean TypeScript + React SDK implementing Zekko's EIP-1193-style `window.zekko` wallet connector standard, a typed Testnet RPC + WebSocket client, an RPC network switcher, and a zero-install **Built-In Browser Web Vault** (local AES-GCM encrypted hybrid keystore backed by `@zekko/pq-sdk` WASM) so visitors can connect either the Chrome Extension OR an instant in-browser hybrid wallet with one unified API.

## Exclusive File Ownership
- `packages/zekko-provider/**` (NEW — `package.json`, `tsconfig.json`, `src/index.ts`, `src/types.ts`, `src/rpcClient.ts`, `src/webVault.ts`, `src/react.tsx`, `tests/provider.test.ts`)

## Technical Specification
1. **Typed Testnet RPC & WS Client (`src/rpcClient.ts`):**
   - Full typed wrappers for all `zekko-testnet-1` endpoints (`getInfo`, `getBlocks`, `getBlock`, `getTxs`, `getTx`, `getAddress`, `requestFaucet`, `submitTransfer`, `getPools`, `quoteSwap`, `submitSwap`, `subscribeLiveEvents` over WSS with auto-reconnect).
   - Supports configurable RPC presets (`Zekko Public Testnet`, `Localhost 127.0.0.1:26657`, or custom HTTPS/HTTP URL with live latency ping & chainId check).
2. **Local Browser Web Vault (`src/webVault.ts`):**
   - Uses WebCrypto PBKDF2-SHA256 (`600,000` iters) + AES-256-GCM with AAD binding (same security bar as `apps/wallet-extension` v4) to encrypt hybrid keypairs locally in `localStorage`.
   - Zero private keys ever sent over network; supports `createWallet`, `importSeedHex`, `unlock`, `lock` (scrubs secrets from memory), `signTransferIntent`, `signSwapIntent`, and `exportEncryptedBackup`.
3. **Unified `ZekkoProvider` & React Context (`src/react.tsx`):**
   - Auto-detects `window.zekko` (Chrome MV3 Extension) and falls back seamlessly to Built-In Web Vault (user can switch active wallet mode at any time in the Connect Modal).
   - Exposes `<ZekkoProvider defaultRpcUrl={...}>` and `useZekko()` returning `{ account, mode, rpcUrl, setRpcUrl, connectExtension, createWebWallet, unlockWebWallet, lockWallet, signAndSendTransfer, signAndSendSwap, claimFaucet, balances, refreshBalances }`.

## Acceptance Criteria
- [ ] `(cd packages/zekko-provider && npm ci && npm run build && npm test -- --run)` passes all unit tests (AES-GCM vault roundtrip + wrong-passphrase rejection + AAD tamper rejection + `TransferIntent`/`SwapIntent` `HybridEnvelope` local signing + RPC client mock tests).
- [ ] Strict TypeScript (`strict: true`, zero `any` leaks), SPDX headers on all `.ts`/`.tsx` files.
