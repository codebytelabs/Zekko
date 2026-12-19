// SPDX-License-Identifier: MIT OR Apache-2.0

/**
 * Supported theme modes in the Zekko dual-register token system.
 */
export type ZekkoThemeMode = 'dark' | 'light';

/**
 * Semantic color palette tokens for a Zekko theme mode.
 */
export interface ZekkoPaletteTokens {
  readonly bgVoid: string;
  readonly bgSurface: string;
  readonly bgRaised: string;
  readonly borderHairline: string;
  readonly borderStrong: string;
  readonly inkPrimary: string;
  readonly inkSecondary: string;
  readonly inkMuted: string;
  readonly inkOnBrand: string;
  readonly brandPrimary: string;
  readonly brandPrimaryStrong: string;
  readonly brandSignal: string;
  readonly semanticOk: string;
  readonly semanticDanger: string;
}

/**
 * Typography family and scale specification.
 */
export interface ZekkoTypographyTokens {
  readonly display: readonly string[];
  readonly sans: readonly string[];
  readonly mono: readonly string[];
}

/**
 * Default dark ("Obsidian Vault") palette tokens.
 */
export const ZEKKO_DARK_TOKENS: ZekkoPaletteTokens = {
  bgVoid: '#06080B',
  bgSurface: '#0D1117',
  bgRaised: '#151B24',
  borderHairline: '#212A36',
  borderStrong: '#334155',
  inkPrimary: '#F2F5F9',
  inkSecondary: '#94A3B8',
  inkMuted: '#64748B',
  inkOnBrand: '#041614',
  brandPrimary: '#14B8A6',
  brandPrimaryStrong: '#0D9488',
  brandSignal: '#D97706',
  semanticOk: '#10B981',
  semanticDanger: '#EF4444',
} as const;

/**
 * Light ("Alabaster Docs") palette tokens.
 */
export const ZEKKO_LIGHT_TOKENS: ZekkoPaletteTokens = {
  bgVoid: '#F8FAFC',
  bgSurface: '#FFFFFF',
  bgRaised: '#F1F5F9',
  borderHairline: '#CBD5E1',
  borderStrong: '#94A3B8',
  inkPrimary: '#0B1220',
  inkSecondary: '#475569',
  inkMuted: '#64748B',
  inkOnBrand: '#FFFFFF',
  brandPrimary: '#0D9488',
  brandPrimaryStrong: '#0F766E',
  brandSignal: '#B45309',
  semanticOk: '#047857',
  semanticDanger: '#B91C1C',
} as const;

/**
 * Map of Zekko palette tokens keyed by theme mode.
 */
export const ZEKKO_THEME_TOKENS: Readonly<Record<ZekkoThemeMode, ZekkoPaletteTokens>> = {
  dark: ZEKKO_DARK_TOKENS,
  light: ZEKKO_LIGHT_TOKENS,
};

/**
 * Canonical OFL font stack pairing.
 */
export const ZEKKO_TYPOGRAPHY: ZekkoTypographyTokens = {
  display: ['Space Grotesk', 'ui-sans-serif', 'system-ui', 'sans-serif'],
  sans: ['IBM Plex Sans', 'ui-sans-serif', 'system-ui', 'sans-serif'],
  mono: ['IBM Plex Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
} as const;

/**
 * RGB triple normalized to 0..255 integer channels.
 */
export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

const HEX_COLOR_RE = /^#([0-9a-fA-F]{6})$/;

/**
 * Parse a 6-digit `#RRGGBB` hex color into RGB channels.
 */
export function parseHexColor(hex: string): RgbColor {
  const match = HEX_COLOR_RE.exec(hex.trim());
  if (!match || !match[1]) {
    throw new Error(`Invalid 6-digit hex color: "${hex}"`);
  }
  const value = Number.parseInt(match[1], 16);
  return {
    r: (value >> 16) & 0xff,
    g: (value >> 8) & 0xff,
    b: value & 0xff,
  };
}

function linearizeChannel(channel255: number): number {
  const srgb = channel255 / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

/**
 * Compute WCAG 2.1 relative luminance (`0.0` .. `1.0`) for a `#RRGGBB` hex color.
 */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = parseHexColor(hex);
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  );
}

/**
 * Compute WCAG 2.1 contrast ratio (`1.0` .. `21.0`) between two `#RRGGBB` colors.
 */
export function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Assert whether a foreground/background pair satisfies WCAG 2.1 AA.
 * - `'normal'`: >= 4.5:1
 * - `'large'` (or UI components/graphical objects): >= 3.0:1
 */
export function meetsWcagAA(
  foregroundHex: string,
  backgroundHex: string,
  level: 'normal' | 'large' = 'normal',
): boolean {
  const threshold = level === 'normal' ? 4.5 : 3.0;
  return contrastRatio(foregroundHex, backgroundHex) >= threshold;
}
