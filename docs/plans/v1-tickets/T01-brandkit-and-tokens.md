# T01: Brandkit Revamp, Geometric Logo System & Shared Design Tokens

**Wave:** 0 · **Model:** `Gemini Hydrogen (High)` · **Status:** `ready-for-agent`  
**Blocked by:** None (can start immediately)

## What to Build
Replace Zekko's legacy L1 branding with an institutional, crypto-giant identity ("Sovereign Lattice Vault") usable across web, docs, Chrome extension, favicons, and social cards. Deliver a measured design-token package (`packages/design-tokens`) and official brand guidelines (`docs/brand/BRAND.md`, `docs/brand/DESIGN.md`, and a `3×3` `/brandkit` presentation board).

## Exclusive File Ownership
- `docs/brand/BRAND.md` (NEW)
- `docs/brand/DESIGN.md` (NEW)
- `docs/brand/zekko-brandkit-board.png` (NEW — generated via `/brandkit` / `image-generator` or SVG-to-PNG contact sheet)
- `packages/design-tokens/**` (NEW — `package.json`, `tokens.css`, `tokens.json` DTCG, `tailwind.preset.cjs`, `assets/*.svg`, `assets/*.png`, `src/index.ts`, `tests/tokens.test.ts`)
- `docs/assets/logo/**` (UPDATE to new logo SVGs/PNGs)

## Design Specification
1. **Logo System (`Interlocked Dual-Lattice Z Seal`):**
   - Draw `zekko-mark.svg` on a clean `100×100` viewBox using filled geometric primitives (zero `<text>`, zero sparkles/cliché gradients). Two parallel forged bars (Classical + Post-Quantum Lattice) joined by a crisp diagonal shear forming an architectural `Z` inside a chamfered octagon seal.
   - Produce `zekko-mark.svg`, `zekko-mark-mono.svg`, `zekko-wordmark.svg`, `zekko-lockup-dark.svg`, `zekko-lockup-light.svg`, `favicon.svg`, `icon-{16,48,128,192,512}.png`, and `og-card-1200x630.png`.
   - Verify crisp legibility at `16×16` and `32×32` px.
2. **Color Tokens (Zero Purple / Zero Neon Rainbow):**
   - Dark (default): `--bg-void: #06080B`, `--bg-surface: #0D1117`, `--bg-raised: #151B24`, `--border-hairline: #212A36`, `--ink-primary: #F2F5F9`, `--ink-secondary: #94A3B8`, `--ink-muted: #64748B`, `--brand-primary: #14B8A6`, `--brand-primary-strong: #0D9488`, `--brand-signal: #D97706`, `--semantic-ok: #10B981`, `--semantic-danger: #EF4444`.
   - Light (`[data-theme="light"]`): `#F8FAFC` canvas, `#FFFFFF` surface, `#0B1220` primary ink, `#475569` secondary ink, `#0D9488` primary teal.
   - Verify WCAG 2.1 AA contrast (`>= 4.5:1` body text, `>= 3:1` UI controls & large text) in `tests/tokens.test.ts` via programmatic relative-luminance contrast test!
3. **Typography:** `Space Grotesk` (display) + `IBM Plex Sans` (body) + `IBM Plex Mono` (`tabular-nums` utility class).

## Acceptance Criteria
- [ ] `packages/design-tokens` builds cleanly (`npm test` passes automated WCAG contrast & SVG validity checks).
- [ ] All SVG marks render cleanly at 16px, 32px, 128px, and 512px with zero `<text>` or external URL references.
- [ ] `docs/brand/BRAND.md` and `docs/brand/DESIGN.md` document logo clearspace, misuse rules, color roles, type scale, and Dual-Seal signature component spec.
- [ ] SPDX headers on all `.ts` files; `unslop-anything` rules respected.
