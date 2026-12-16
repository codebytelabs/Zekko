# Zekko Browser Wallet Extension

**Devnet only.** Load against `http://localhost:26657`.

## Security model

| Topic | Behavior |
|-------|----------|
| Ed25519 send | **Local sign** — `build_transfer` → `tweetnacl` → `submit_signed_transfer`. Seed never leaves the extension. |
| Hybrid PQ send | **Legacy node-sign** (`devnet_transfer_pq`) with a clear UI warning until Dilithium WASM lands |
| At rest | AES-GCM + PBKDF2 **600 000** iterations (schema **v3**; iteration count stored on each blob) |
| Auto-lock | Clears decrypted seeds after **5 minutes** idle |
| Schemes | **Ed25519** (classic, BIP-39) or **hybrid Ed25519+Dilithium-3** via `devnet_pq_wallet_create` |
| Deprecated | `devnet_transfer` (privkey-over-RPC) — kept for demos; do not use on public nets |

Hybrid addresses = `BLAKE3(ed25519 ‖ dilithium)` — create a **new** hybrid account; you cannot upgrade an existing Ed25519 wallet in place.

## Build

```bash
cd apps/wallet-extension
npm install
npm test
npm run build
```

Load `dist/` as an unpacked Chromium extension (no `content_scripts`, no Google Fonts, CSP restricts `connect-src` to localhost RPC).

## Features

- Create / restore / unlock / delete wallets
- Scheme toggle on create: Ed25519 (~64 B sig) vs Hybrid PQ (~3.3 KB)
- Send path: Ed25519 local sign (`tweetnacl`), or hybrid node-sign (devnet legacy banner)
- Faucet claim, balance, configurable RPC URL
- Self-hosted IBM Plex fonts (from `@zekko/design` assets)

## Manifest notes

- No `<all_urls>` content script (removed — was blocking Chrome load)
- `host_permissions` limited to localhost RPC
- Popup open does not hit third-party networks
