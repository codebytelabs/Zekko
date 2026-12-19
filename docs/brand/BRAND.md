# Zekko Brand Guidelines (`v1.0 — Sovereign Lattice Vault`)

> **Visual Identity Board:** [`zekko-brandkit-board.png`](zekko-brandkit-board.png) (`1800×1350`, `3×3` system overview)  
> **Token Package:** [`packages/design-tokens`](../../packages/design-tokens/) (`@zekko/design-tokens`)

---

## 1. Brand Strategy & Positioning

Zekko is post-quantum hybrid custody and live PQ testnet infrastructure (`zekko-testnet-1`), combining classical signatures (`Ed25519` / `secp256k1`) with **NIST FIPS 204 `ML-DSA-65`** lattice signatures in pure Rust and client-side WebAssembly.

### Whitespace Against Category Benchmarks

| Benchmark | Adopted Discipline | Rejected Convention |
| --- | --- | --- |
| **Base** | Single ownable signature hue + radical typographic clarity | Stark consumer minimalism lacking cryptographic depth |
| **Fireblocks** | Control-room grids, operational rigor, institutional custody trust | Legacy enterprise stiffness |
| **Arbitrum** | Block Explorer & Docs as first-class brand touchpoints | Generic developer-blue gradients |
| **Monad / Starknet** | Precision mathematical geometry | Purple/indigo cosmic gradients & AI/crypto neon clichés |

### Honest Positioning Rule
Every public metric and cryptographic claim is grounded in live `zekko-testnet-1` RPC state or measured benchmarks (`docs/BENCHMARKS_PQ.md`). Private keys never leave client memory or encrypted local vaults, and third-party external audit status is disclosed transparently.

---

## 2. Logo System — Interlocked Dual-Lattice Z Seal

### Symbolic Mechanism
Two parallel forged geometric bars (**Classical Curve** + **Post-Quantum Lattice**) are locked together by a `45°` diagonal shear forming an architectural **`Z`** framed inside a chamfered octagon vault boundary.

### Geometric Anatomy (`100 × 100` Integer Grid)
- **Vault Boundary:** Chamfered octagon spanning `[4, 96]` with `45°` corner chamfers (`20u`) and a `7u` perimeter wall (`fill-rule="evenodd"`).
- **Classical Forged Bar (Top):** `[25, 25] → [61, 25] → [50, 36] → [25, 36]` (`11u` thickness, `#F2F5F9` Platinum).
- **Post-Quantum Lattice Bar (Bottom):** `[50, 64] → [75, 64] → [75, 75] → [39, 75]` (`11u` thickness, `#F2F5F9` Platinum, `180°` point-symmetric).
- **Diagonal Lattice Shear:** `[67, 25] → [75, 25] → [75, 33] → [33, 75] → [25, 75] → [25, 67]` (`11.31u` perpendicular thickness at `45°`, `#14B8A6` Sovereign Teal).
- **Interlock Seams:** `4.24u` perpendicular miter gaps (`x + y = 86..92` and `108..114`) preserve optical separation at `32px+` while keeping a bold silhouette at `16px`.

All SVG files (`zekko-mark.svg`, `zekko-mark-mono.svg`, `zekko-wordmark.svg`, `zekko-lockup-dark.svg`, `zekko-lockup-light.svg`, `favicon.svg`) are constructed exclusively from filled vector primitives — **zero `<text>` nodes, zero `<foreignObject>`, zero gradients, and zero external URLs**.

---

## 3. Clearspace, Scale & Theme Pairing

- **Minimum Clearspace:** Maintain at least **`0.5×` mark width** (`50u` on the `100u` grid) of unobstructed breathing room on all four sides of the mark or horizontal lockup.
- **Minimum Sizes:**
  - `zekko-mark.svg` / `icon-16.png`: `16 × 16 px` minimum (favored for browser tabs and compact badges).
  - `zekko-lockup-dark.svg` / `zekko-lockup-light.svg`: `140 px` minimum width so the geometric `ZEKKO` wordmark remains crisp.
- **Theme Pairing:**
  - **Dark Surfaces (`#06080B`, `#0D1117`, `#151B24`):** Use `zekko-mark.svg` or `zekko-lockup-dark.svg` (`#14B8A6` Teal + `#F2F5F9` Platinum).
  - **Light Surfaces (`#F8FAFC`, `#FFFFFF`):** Use `zekko-lockup-light.svg` (`#0D9488` Deep Teal + `#0B1220` Obsidian, `>= 3.5:1` graphical contrast) or `zekko-mark.svg` (which carries its own `#06080B` vault plate).
  - **Single-Color UI Icons:** Use `zekko-mark-mono.svg` with CSS `color`.

---

## 4. Prohibited Misuse

1. **No Purple / Rainbow Gradients:** Never apply linear/radial purple, violet, or multi-hue neon gradients behind or inside the mark.
2. **No Aspect Distortion or Skew:** Never stretch, compress, rotate off-axis, or shear the `1:1` seal or `4.48:1` lockup.
3. **No Glows or Drop Shadows:** Never add outer neon blur, Gaussian glow, or soft drop shadows.
4. **No Low-Contrast Washouts:** Never render the light lockup on dark grounds, the dark wordmark on light grounds, or reduce opacity below accessible thresholds (`>= 3:1` graphical contrast).
5. **No Raster `<text>` Substitution:** Never replace the vector-outlined `ZEKKO` wordmark paths with un-outlined `<text>` SVG elements.

---

## 5. Signature Brand Element — Dual-Seal Verification Pill

Every block, transaction, address, and AMM swap across the Zekko ecosystem surfaces a compact **Dual-Seal Pill** (`ECDSA/Ed25519 + ML-DSA-65 ✓`) that expands to reveal:
- Exact signature payload sizes (`64 B + 3,309 B`),
- Canonical `ZEKKO_ENV_V1` domain & BLAKE3 preimage hash, and
- A one-click **Re-Verify Locally in Browser WASM** action.
