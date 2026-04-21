<p align="center">
  <img src="docs/assets/logo/zekko-logo-256.png" alt="Zekko" width="180" height="180">
</p>

# Zekko Brand & Press Kit

Canonical identity, color, typography, and asset distribution guidelines for the Zekko project.

---

## 1. Mark

The Zekko mark is a circular glyph representing the protocol's continuous proof-chain. It ships in two tones:

| Variant | Preview                                                         | When to use                                     |
| ------- | --------------------------------------------------------------- | ----------------------------------------------- |
| Color   | <img src="docs/assets/logo/zekko-logo-128.png" width="72">      | Default. Light backgrounds. Primary surfaces.   |
| Gray    | <img src="docs/assets/logo/zekko-logo-gray-256.png" width="72"> | Secondary / utilitarian. Dark backgrounds.      |

Vector (SVG) source is forthcoming; in the interim the highest-quality raster is the 2048 px PNG master in `/ZEKKO-logo/` (kept out of Git — see §4).

## 2. Clear space & minimum size

- **Clear space:** one mark-width on every side.
- **Minimum raster:** 48 × 48 px. Use a larger variant above this threshold.
- **No transforms:** never skew, rotate, or re-color the mark. Use a full opacity version always.

## 3. Typography

For long-form docs and product surfaces, prefer a modern neutral grotesque. Recommended stack:

```
Inter, "Helvetica Neue", Helvetica, Arial, system-ui, sans-serif
```

Code, hashes, and on-chain identifiers use a monospaced face:

```
"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace
```

## 4. Asset distribution

| Where                         | What                                    | Notes                                                   |
| ----------------------------- | --------------------------------------- | ------------------------------------------------------- |
| `docs/assets/logo/`           | 64 / 128 / 256 / 512 PNG (color + gray) | Vendored into Git; renders directly in GitHub Markdown. |
| `/ZEKKO-logo/` (**gitignored**) | Masters + iOS/Android icon sets + JPG | Use `git lfs` or an external CDN when publishing.       |

> Rationale: we keep the Git tree small by vendoring only what the README and docs actually use. The `ZEKKO-logo/` directory holds the 2048 px masters and platform icon sets for distribution to design/press; it is explicitly git-ignored.

## 5. Naming and ticker

- **Name:** *Zekko*
- **Ticker:** **ZKO** (capital letters, no prefix)
- **Base unit:** *zek* (10⁻⁸ ZKO — identical precision to Bitcoin's satoshi)

Never use the lowercase `zekko` in titles. Never pluralize (`ZKOs` is OK in body copy; prefer `ZKO` as the mass-noun form: "5,000 ZKO").

## 6. Social preview (GitHub)

GitHub recommends 1280×640 px for repo social previews. The 2048 master can be crop-mounted on a dark card with the name set in Inter-Bold; an approved social card is tracked as `docs/assets/social/social-card.png` (coming soon).

## 7. Usage outside the project

Fine uses (no permission required):

- Linking to Zekko.
- Blog posts, articles, and academic papers about the protocol.
- Community tools and dashboards that clearly credit Zekko.

Requires written permission:

- Commercial products that incorporate the mark into their own branding.
- Anything that implies official partnership, endorsement, or custody of ZKO.

Contact `brand@zekko.org` (placeholder) for the latter.

---

*This page supersedes any other branding instructions. Contributions to clarify rules are welcome via PR to `BRAND.md`.*
