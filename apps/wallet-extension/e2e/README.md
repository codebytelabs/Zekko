# Wallet extension e2e — SKIPPED (BC-9)

Playwright + Chromium `--load-extension` for MV3 popups is flaky in headless CI
(service worker registration, chrome.* APIs, popup viewport). Offline axe against
a live popup is therefore **not** gated in Frontend CI for `wallet-extension`.

## Manifest / dist gate (preferred)

```bash
cd apps/wallet-extension
bash scripts/verify-extension.sh
# or: npm run verify
```

Builds `dist/`, asserts `popup.html` / `popup.js` / `background.js` exist, and
rejects `content_scripts` or `<all_urls>` / overly broad `host_permissions`.

## Covered elsewhere

| Check | Where |
|-------|--------|
| Escape / focus trap on design `Modal` | `apps/packages/design/src/components/Modal.test.tsx` |
| Escape on create/restore dialogs | `apps/wallet-extension/src/__tests__/modal-a11y.test.ts` |
| Unit wallet logic | `apps/wallet-extension/src/__tests__/wallet.test.ts` |
| Build + manifest hygiene | `scripts/verify-extension.sh` |

## Manual / future

```bash
cd apps/wallet-extension && npm run build
# Load dist/ as unpacked extension in Chrome → open popup → axe DevTools
```

Do not treat missing Playwright specs here as a BC-9 failure for Next apps.
