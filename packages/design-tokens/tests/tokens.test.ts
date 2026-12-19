// SPDX-License-Identifier: MIT OR Apache-2.0
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ZEKKO_DARK_TOKENS,
  ZEKKO_LIGHT_TOKENS,
  ZEKKO_TYPOGRAPHY,
  contrastRatio,
  meetsWcagAA,
} from '../src/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pkgRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(pkgRoot, '../..');
const assetsDir = path.join(pkgRoot, 'assets');
const docsLogoDir = path.join(repoRoot, 'docs/assets/logo');

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  expect(buf.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
  // IHDR chunk starts at byte 8 (4 len + 4 'IHDR' + 4 width + 4 height)
  const chunkType = buf.subarray(12, 16).toString('ascii');
  expect(chunkType).toBe('IHDR');
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { width, height };
}

describe('@zekko/design-tokens WCAG 2.1 AA contrast compliance', () => {
  it('enforces >= 4.5:1 normal-text contrast on all dark surfaces', () => {
    const darkBgs = [
      ZEKKO_DARK_TOKENS.bgVoid,
      ZEKKO_DARK_TOKENS.bgSurface,
      ZEKKO_DARK_TOKENS.bgRaised,
    ];
    const normalTextFgs = [
      ZEKKO_DARK_TOKENS.inkPrimary,
      ZEKKO_DARK_TOKENS.inkSecondary,
      ZEKKO_DARK_TOKENS.brandPrimary,
      ZEKKO_DARK_TOKENS.brandPrimaryStrong,
      ZEKKO_DARK_TOKENS.brandSignal,
      ZEKKO_DARK_TOKENS.semanticOk,
      ZEKKO_DARK_TOKENS.semanticDanger,
    ];

    for (const bg of darkBgs) {
      for (const fg of normalTextFgs) {
        const ratio = contrastRatio(fg, bg);
        expect(ratio, `${fg} on ${bg} (${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(4.5);
        expect(meetsWcagAA(fg, bg, 'normal')).toBe(true);
      }
    }

    // Muted ink satisfies >= 3.0:1 large text / UI component threshold
    expect(meetsWcagAA(ZEKKO_DARK_TOKENS.inkMuted, ZEKKO_DARK_TOKENS.bgVoid, 'large')).toBe(true);
    expect(meetsWcagAA(ZEKKO_DARK_TOKENS.inkMuted, ZEKKO_DARK_TOKENS.bgSurface, 'large')).toBe(true);
    expect(meetsWcagAA(ZEKKO_DARK_TOKENS.inkMuted, ZEKKO_DARK_TOKENS.bgRaised, 'large')).toBe(true);

    // Primary CTA ink on brand-primary fill
    expect(
      contrastRatio(ZEKKO_DARK_TOKENS.inkOnBrand, ZEKKO_DARK_TOKENS.brandPrimary),
    ).toBeGreaterThanOrEqual(7.0);
  });

  it('enforces >= 4.5:1 normal-text and >= 3.0:1 UI contrast on all light surfaces', () => {
    const lightBgs = [
      ZEKKO_LIGHT_TOKENS.bgVoid,
      ZEKKO_LIGHT_TOKENS.bgSurface,
      ZEKKO_LIGHT_TOKENS.bgRaised,
    ];
    const normalTextFgs = [
      ZEKKO_LIGHT_TOKENS.inkPrimary,
      ZEKKO_LIGHT_TOKENS.inkSecondary,
      ZEKKO_LIGHT_TOKENS.brandPrimaryStrong,
      ZEKKO_LIGHT_TOKENS.brandSignal,
      ZEKKO_LIGHT_TOKENS.semanticOk,
      ZEKKO_LIGHT_TOKENS.semanticDanger,
    ];

    for (const bg of lightBgs) {
      for (const fg of normalTextFgs) {
        const ratio = contrastRatio(fg, bg);
        expect(ratio, `${fg} on ${bg} (${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(4.5);
        expect(meetsWcagAA(fg, bg, 'normal')).toBe(true);
      }
      // Light brand-primary graphical/UI accent satisfies >= 3.0:1
      expect(meetsWcagAA(ZEKKO_LIGHT_TOKENS.brandPrimary, bg, 'large')).toBe(true);
      expect(meetsWcagAA(ZEKKO_LIGHT_TOKENS.inkMuted, bg, 'large')).toBe(true);
    }

    // White ink on light brand-primary-strong button fill
    expect(
      contrastRatio(ZEKKO_LIGHT_TOKENS.inkOnBrand, ZEKKO_LIGHT_TOKENS.brandPrimaryStrong),
    ).toBeGreaterThanOrEqual(4.5);
  });
});

describe('DTCG tokens.json, CSS tokens, and Tailwind preset parity', () => {
  it('matches DTCG tokens.json values with TypeScript constants', () => {
    const raw = fs.readFileSync(path.join(pkgRoot, 'tokens.json'), 'utf8');
    const dtcg = JSON.parse(raw) as {
      color: {
        dark: Record<string, { $value: string }>;
        light: Record<string, { $value: string }>;
      };
    };

    expect(dtcg.color.dark['bg-void']?.$value).toBe(ZEKKO_DARK_TOKENS.bgVoid);
    expect(dtcg.color.dark['bg-surface']?.$value).toBe(ZEKKO_DARK_TOKENS.bgSurface);
    expect(dtcg.color.dark['bg-raised']?.$value).toBe(ZEKKO_DARK_TOKENS.bgRaised);
    expect(dtcg.color.dark['ink-primary']?.$value).toBe(ZEKKO_DARK_TOKENS.inkPrimary);
    expect(dtcg.color.dark['brand-primary']?.$value).toBe(ZEKKO_DARK_TOKENS.brandPrimary);
    expect(dtcg.color.light['bg-void']?.$value).toBe(ZEKKO_LIGHT_TOKENS.bgVoid);
    expect(dtcg.color.light['ink-primary']?.$value).toBe(ZEKKO_LIGHT_TOKENS.inkPrimary);
    expect(dtcg.color.light['brand-primary']?.$value).toBe(ZEKKO_LIGHT_TOKENS.brandPrimary);
  });

  it('includes tabular-nums, focus-visible, reduced-motion, and required fonts in tokens.css', () => {
    const css = fs.readFileSync(path.join(pkgRoot, 'tokens.css'), 'utf8');
    expect(css).toContain('[data-theme="light"]');
    expect(css).toContain('.tabular-nums');
    expect(css).toContain('font-variant-numeric: tabular-nums');
    expect(css).toContain(':focus-visible');
    expect(css).toContain('prefers-reduced-motion: reduce');
    expect(css).toContain(ZEKKO_TYPOGRAPHY.display[0] ?? 'Space Grotesk');
    expect(css).toContain(ZEKKO_TYPOGRAPHY.sans[0] ?? 'IBM Plex Sans');
    expect(css).toContain(ZEKKO_TYPOGRAPHY.mono[0] ?? 'IBM Plex Mono');
  });

  it('exports a valid Tailwind preset', () => {
    const require = createRequire(import.meta.url);
    const preset = require(path.join(pkgRoot, 'tailwind.preset.cjs')) as {
      theme: { extend: { colors: Record<string, unknown>; fontFamily: Record<string, string[]> } };
    };
    expect(preset.theme.extend.colors.void).toBe('var(--bg-void)');
    expect(preset.theme.extend.fontFamily.display).toEqual(['var(--font-display)']);
    expect(preset.theme.extend.fontFamily.mono).toEqual(['var(--font-mono)']);
  });
});

describe('SVG & PNG brand assets integrity', () => {
  const expectedSvgs = [
    { file: 'zekko-mark.svg', viewBox: '0 0 100 100', requireCurrentColor: false },
    { file: 'zekko-mark-mono.svg', viewBox: '0 0 100 100', requireCurrentColor: true },
    { file: 'zekko-wordmark.svg', viewBox: '0 0 324 64', requireCurrentColor: true },
    { file: 'zekko-lockup-dark.svg', viewBox: '0 0 448 100', requireCurrentColor: false },
    { file: 'zekko-lockup-light.svg', viewBox: '0 0 448 100', requireCurrentColor: false },
    { file: 'favicon.svg', viewBox: '0 0 100 100', requireCurrentColor: false },
  ];

  it('validates all SVGs have zero <text>, zero external URLs, zero gradients, and valid viewBoxes', () => {
    for (const dir of [assetsDir, docsLogoDir]) {
      for (const spec of expectedSvgs) {
        const svgPath = path.join(dir, spec.file);
        expect(fs.existsSync(svgPath), `Missing SVG: ${svgPath}`).toBe(true);
        const content = fs.readFileSync(svgPath, 'utf8');

        expect(content).toContain(`viewBox="${spec.viewBox}"`);
        expect(content).not.toMatch(/<text[\s>]/i);
        expect(content).not.toMatch(/<foreignObject[\s>]/i);
        expect(content).not.toMatch(/<linearGradient|<radialGradient/i);
        expect(content).not.toMatch(/xlink:href|https?:\/\/(?!www\.w3\.org\/2000\/svg)/i);
        if (spec.requireCurrentColor) {
          expect(content).toContain('currentColor');
        }
      }
    }
  });

  it('validates all raster PNG deliverables and docs/brand board dimensions', () => {
    const expectedPngs = [
      { file: 'icon-16.png', width: 16, height: 16 },
      { file: 'icon-48.png', width: 48, height: 48 },
      { file: 'icon-128.png', width: 128, height: 128 },
      { file: 'icon-192.png', width: 192, height: 192 },
      { file: 'icon-512.png', width: 512, height: 512 },
      { file: 'og-card-1200x630.png', width: 1200, height: 630 },
    ];

    for (const dir of [assetsDir, docsLogoDir]) {
      for (const spec of expectedPngs) {
        const pngPath = path.join(dir, spec.file);
        expect(fs.existsSync(pngPath), `Missing PNG: ${pngPath}`).toBe(true);
        expect(readPngDimensions(pngPath)).toEqual({
          width: spec.width,
          height: spec.height,
        });
      }
    }

    const boardPath = path.join(repoRoot, 'docs/brand/zekko-brandkit-board.png');
    expect(fs.existsSync(boardPath)).toBe(true);
    expect(readPngDimensions(boardPath)).toEqual({ width: 1800, height: 1350 });
  });
});
