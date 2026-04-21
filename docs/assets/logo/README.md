# Zekko Brand Assets

Canonical, pre-sized PNG exports of the Zekko logo for README, docs, web, and social media use.

## Files vendored in this directory

| File                          | Size      | Use                                                   |
| ----------------------------- | --------- | ----------------------------------------------------- |
| `zekko-logo-64.png`           | 64×64     | Favicon / small inline reference                      |
| `zekko-logo-128.png`          | 128×128   | Inline in body copy, sidebar avatars                  |
| `zekko-logo-256.png`          | 256×256   | README header (default web-rendered size)             |
| `zekko-logo-512.png`          | 512×512   | Social preview, cards, larger README sections         |
| `zekko-logo-gray-256.png`     | 256×256   | Gray variant — README on dark backgrounds             |
| `zekko-logo-gray-512.png`     | 512×512   | Gray variant — social preview (dark)                  |

**High-resolution masters** (2048×2048 color + gray, plus the JPEG base) are kept out of Git in `/ZEKKO-logo/` to keep repository weight low. See [`BRAND.md`](../../../BRAND.md) for the full press kit and vector source request process.

## Usage guidelines

**Do:**
- Use the color variant on light backgrounds (white, cream, pale neutrals).
- Use the gray variant on dark backgrounds (navy, slate, black).
- Preserve at least one logo-width of clear space on every side.
- Link the logo to either `https://zekko.org` or the repo root.

**Do not:**
- Re-color, re-stroke, or skew the mark.
- Drop below 48×48 px — use the SVG variant once it ships.
- Apply drop shadows, gradients, or effects that weren't in the source.
- Use the mark in a way that implies official endorsement you don't have.

## Referencing from Markdown

Relative paths for in-repo Markdown:

```markdown
<p align="center">
  <img src="docs/assets/logo/zekko-logo-256.png" alt="Zekko" width="180" height="180">
</p>
```

Absolute URL (raw GitHub) for external sites:

```
https://raw.githubusercontent.com/codebytelabs/Zekko/main/docs/assets/logo/zekko-logo-256.png
```

## Re-exporting

If the brand master changes, regenerate sizes from the 512 variant with:

```bash
DEST=docs/assets/logo
sips -Z 256 "$DEST/zekko-logo-512.png" --out "$DEST/zekko-logo-256.png"
sips -Z 128 "$DEST/zekko-logo-512.png" --out "$DEST/zekko-logo-128.png"
sips -Z  64 "$DEST/zekko-logo-512.png" --out "$DEST/zekko-logo-64.png"
```
