# Zekko PQ Wallet Extension (v1.0.0)

Manifest V3 browser extension for **Zekko Public Testnet** (`zekko-testnet-1`).
Default RPC: `https://testnet-rpc.zekko.network` · Explorer: `https://explorer.zekko.network` (also available at `https://zekko.network/explorer`).

## Security model

| Topic | Behavior |
|-------|----------|
| Signing | **Local WASM signing** — NIST FIPS 204 **ML-DSA-65** hybrid envelopes (`Ed25519 + ML-DSA-65` and `secp256k1 + ML-DSA-65`) via `@zekko/pq-sdk` and `@zekko/provider`. Private keys never leave the extension. |
| At rest | AES-256-GCM + PBKDF2-SHA256 (**600,000** iterations) with AAD binding |
| Auto-lock | Clears decrypted key material after idle timeout via MV3 `alarms` |
| Addresses | Canonical Bech32m `zk1...` address (with optional companion EIP-55 `0x...` address for `secp256k1 + ML-DSA-65`) |
| Provider | Injects `window.zekko` only on approved Zekko origins and localhost |

## Build, test, and package

```bash
cd apps/wallet-extension
npm install
npm run typecheck
npm test
npm run package
```

`npm run package` builds `dist/` and creates:
- `release/zekko-wallet-extension-v1.0.0.zip`
- `release/SHA256SUMS.txt`

Run `npm run verify` to execute least-privilege manifest and CSP hygiene checks.

## Install unpacked (Chrome / Brave / Arc / Edge)

1. Download and unzip `zekko-wallet-extension-v1.0.0.zip` (verify checksum against `SHA256SUMS.txt`).
2. Open `chrome://extensions` and toggle **Developer mode** ON.
3. Click **Load unpacked**, select the unzipped folder, then refresh `/wallet`.

> Chrome Web Store submission follows independent third-party security audit. Until then, the built-in Web Vault at `https://zekko.network/wallet` provides zero-install encrypted custody.

## Manifest notes

- Least-privilege `host_permissions` scoped to `https://zekko.network/*`, `https://*.zekko.network/*`, `https://*.vercel.app/*`, `https://*.up.railway.app/*`, `http://127.0.0.1/*`, and `http://localhost/*`.
- `content_scripts` and `web_accessible_resources` (`inpage.js`) are restricted to Zekko dApp origins and localhost.
- Extension CSP allows `'wasm-unsafe-eval'` for local FIPS 204 WebAssembly and `object-src 'none'`.
