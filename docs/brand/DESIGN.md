# Zekko Design System (`DESIGN.md` — `premium-ui` Specification)

> **Package:** `@zekko/design-tokens` (`packages/design-tokens`)  
> **CSS Entry:** `@zekko/design-tokens/tokens.css` · **DTCG JSON:** `@zekko/design-tokens/tokens.json` · **Tailwind:** `@zekko/design-tokens/tailwind-preset`

---

## 1. Mandatory `premium-ui` Design Thesis

1. **Subject, Audience & Job:** Zekko (`zekko-testnet-1`) provides post-quantum hybrid custody and a live PQ reference testnet for two audiences:
   - *Everyday crypto users & seed investors* on `/` needing immediate plain-English clarity and a 60-second testnet loop (`Wallet → Faucet → Transfer → Swap → Verify`).
   - *Rust/Web3 engineers & CISOs* on `/explorer`, `/playground`, `/docs`, `/contribute`, and `/status` needing verifiable cryptographic artifacts.
2. **Dual-Register Architecture:**
   - **Brand Register (`/`):** Architectural Obsidian Vault canvas (`#06080B`), monumental `Space Grotesk` display hierarchy (`-0.03em` tracking), and a live Cryptographic Verification Strip.
   - **Product Register (`/explorer`, `/wallet`, `/swap`, `/faucet`, `/status`, Chrome MV3 Extension):** High-density titanium control-room surfaces (`#0D1117` / `#151B24`), `1px` architectural hairlines (`#212A36`), and strict `tabular-nums` alignment.
3. **Anti-References (Hard Ban):**
   - Zero purple-to-indigo SaaS gradients or glowing orb blobs.
   - Zero Matrix acid-green hacker rain or cyberpunk clichés.
   - Zero fake vanity stats ("100k+ users", "1M TPS").
   - Zero emoji icons in production UI chrome (`unslop-anything` 0-finding gate).

---

## 2. Color System & Measured WCAG 2.1 AA Contrast

### Dark Mode (`:root` / `[data-theme="dark"]` — Default)

| Token | Hex | Role | Contrast vs `#06080B` | Contrast vs `#0D1117` | Contrast vs `#151B24` |
| --- | --- | --- | --- | --- | --- |
| `--bg-void` | `#06080B` | Primary obsidian canvas | — | — | — |
| `--bg-surface` | `#0D1117` | Elevated titanium panel | — | — | — |
| `--bg-raised` | `#151B24` | Interactive card hover / inputs | — | — | — |
| `--border-hairline` | `#212A36` | `1px` structural divider | — | — | — |
| `--ink-primary` | `#F2F5F9` | Primary headings & body | `18.34:1` (AAA) | `17.31:1` (AAA) | `15.82:1` (AAA) |
| `--ink-secondary` | `#94A3B8` | Technical labels & prose | `7.82:1` (AAA) | `7.38:1` (AAA) | `6.75:1` (AA) |
| `--ink-muted` | `#64748B` | Large-text / UI metadata (`>= 3:1`) | `4.21:1` (AA Large) | `3.98:1` (AA Large) | `3.63:1` (AA Large) |
| `--brand-primary` | `#14B8A6` | Sovereign Lattice Teal signature | `8.06:1` (AAA) | `7.60:1` (AAA) | `6.95:1` (AA) |
| `--brand-primary-strong` | `#0D9488` | Active / pressed teal | `5.36:1` (AA) | `5.05:1` (AA) | `4.62:1` (AA) |
| `--brand-signal` | `#D97706` | Vault Amber (PQ warnings / pending) | `6.29:1` (AA) | `5.94:1` (AA) | `5.43:1` (AA) |
| `--semantic-ok` | `#10B981` | Hybrid verification pass | `7.90:1` (AAA) | `7.46:1` (AAA) | `6.82:1` (AA) |
| `--semantic-danger` | `#EF4444` | Tamper rejection / critical risk | `5.33:1` (AA) | `5.03:1` (AA) | `4.60:1` (AA) |
| `--ink-on-brand` | `#041614` | Button text on `#14B8A6` fill | `7.47:1` (AAA) on `#14B8A6` | — | — |

> **Important Dark CTA Rule:** Primary filled buttons (`background: var(--brand-primary)`) MUST use `--ink-on-brand` (`#041614`, `7.47:1` AAA) rather than white text. Small muted labels below `18px` MUST use `--ink-secondary` (`#94A3B8`) instead of `--ink-muted`.

### Light Mode (`[data-theme="light"]` — Docs & Reading Comfort)

| Token | Hex | Role | Contrast vs `#F8FAFC` | Contrast vs `#FFFFFF` | Contrast vs `#F1F5F9` |
| --- | --- | --- | --- | --- | --- |
| `--bg-void` | `#F8FAFC` | Alabaster reading canvas | — | — | — |
| `--bg-surface` | `#FFFFFF` | Paper card surface | — | — | — |
| `--bg-raised` | `#F1F5F9` | Recessed code / input fill | — | — | — |
| `--border-hairline` | `#CBD5E1` | `1px` crisp divider | — | — | — |
| `--ink-primary` | `#0B1220` | Deep obsidian headings & body | `17.89:1` (AAA) | `18.72:1` (AAA) | `17.09:1` (AAA) |
| `--ink-secondary` | `#475569` | Secondary prose | `7.24:1` (AAA) | `7.58:1` (AAA) | `6.92:1` (AA) |
| `--brand-primary` | `#0D9488` | Graphical borders / large accents | `3.58:1` (AA UI) | `3.74:1` (AA UI) | `3.42:1` (AA UI) |
| `--brand-primary-strong` | `#0F766E` | Text links & filled buttons | `5.23:1` (AA) | `5.47:1` (AA) | `5.00:1` (AA) |
| `--brand-signal` | `#B45309` | Vault Amber warning | `4.80:1` (AA) | `5.02:1` (AA) | `4.58:1` (AA) |
| `--semantic-ok` | `#047857` | Verified pass | `5.24:1` (AA) | `5.48:1` (AA) | `5.01:1` (AA) |
| `--semantic-danger` | `#B91C1C` | Tamper rejection | `5.80:1` (AA) | `6.47:1` (AA) | `5.89:1` (AA) |
| `--ink-on-brand` | `#FFFFFF` | Button text on `#0F766E` fill | `5.47:1` (AA) on `#0F766E` | — | — |

---

## 3. Typography & Tabular Numerals

| Role | Font Family (OFL) | Weights | Tracking / Rules |
| --- | --- | --- | --- |
| **Display** | `Space Grotesk` | `500`, `600`, `700` | `-0.03em` tracking on hero headlines; `-0.02em` on section titles |
| **Body** | `IBM Plex Sans` | `400`, `500`, `600` | `1.5`–`1.6` line-height for long-form copy and docs |
| **Technical / Crypto** | `IBM Plex Mono` | `400`, `500`, `600` | **Mandatory `.tabular-nums`** (`font-variant-numeric: tabular-nums`) on balances, block heights, timestamps, fees, latencies, addresses, and hashes |

### Type Scale
`--text-xs` (`12px`), `--text-sm` (`14px`), `--text-base` (`16px`), `--text-lg` (`18px`), `--text-xl` (`20px`), `--text-2xl` (`24px`), `--text-3xl` (`32px`), `--text-4xl` (`44px`), `--text-5xl` (`56px`).

---

## 4. Layout, Chrome & Interactive Accessibility

- **Persistent Shell Header:** Brand lockup (`zekko-lockup-dark.svg` / `zekko-lockup-light.svg`), primary route navigation, `Testnet Live ●` status pill, Wallet Connect drawer trigger (`@zekko/provider`), and Theme/RPC selector.
- **Architectural Framing:** Surfaces separate via `1px solid var(--border-hairline)` and tonal elevation (`--bg-void` → `--bg-surface` → `--bg-raised`) rather than heavy drop shadows.
- **Keyboard Focus:** Every interactive element inherits `outline: 2px solid var(--brand-primary); outline-offset: 2px;` on `:focus-visible`.
- **Reduced Motion:** `@media (prefers-reduced-motion: reduce)` zeroes animation/transition durations globally in `tokens.css`.
- **Responsive Floors:** Zero horizontal overflow from `375px` mobile through `1280px+` desktop.

---

## 5. Signature Component Spec — `DualSealBadge`

1. **Collapsed Pill:**
   - Displays scheme badge (`Ed25519 + ML-DSA-65` or `secp256k1 + ML-DSA-65`) + semantic status (`--semantic-ok` for valid, `--semantic-danger` for rejected, `--brand-signal` for pending).
2. **Expanded Verification Drawer:**
   - `Envelope Format`: `ZEKKO_ENV_V1` (monospace)
   - `Classical Leg`: Algorithm + exact signature byte length (`64 B` Ed25519 / `64–65 B` secp256k1)
   - `PQ Lattice Leg`: `ML-DSA-65` (`3,309 B`)
   - `Domain & BLAKE3 Preimage`: Truncated hex with copy button
   - **Primary Action:** `Re-Verify Locally in WASM` button executing `@zekko/pq-sdk` client-side verification with millisecond timing readout (`tabular-nums`).

---

## 6. Consumer Integration

### Next.js (`apps/web`)
```ts
// app/layout.tsx
import '@zekko/design-tokens/tokens.css';
```
```js
// tailwind.config.cjs
module.exports = {
  presets: [require('@zekko/design-tokens/tailwind-preset')],
  // ...
};
```

### Chrome MV3 Extension (`apps/wallet-extension`)
```ts
import '@zekko/design-tokens/tokens.css';
import { ZEKKO_DARK_TOKENS } from '@zekko/design-tokens';
```
Copy `packages/design-tokens/assets/icon-{16,48,128}.png` into extension manifest icons.
