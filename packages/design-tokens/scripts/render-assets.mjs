// SPDX-License-Identifier: MIT OR Apache-2.0
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pkgRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(pkgRoot, '../..');
const assetsDir = path.join(pkgRoot, 'assets');
const docsLogoDir = path.join(repoRoot, 'docs/assets/logo');
const docsBrandDir = path.join(repoRoot, 'docs/brand');

function loadPlaywright() {
  try {
    const require = createRequire(import.meta.url);
    return require('playwright');
  } catch {
    const globalRoot = execSync('npm root -g', { encoding: 'utf8' }).trim();
    const require = createRequire(path.join(globalRoot, 'package.json'));
    return require('playwright');
  }
}

const { chromium } = loadPlaywright();

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

function resolveChromeExecutable() {
  for (const candidate of CHROME_CANDIDATES) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

const markSvg = fs.readFileSync(path.join(assetsDir, 'zekko-mark.svg'), 'utf8');
const lockupDarkSvg = fs.readFileSync(path.join(assetsDir, 'zekko-lockup-dark.svg'), 'utf8');
const lockupLightSvg = fs.readFileSync(path.join(assetsDir, 'zekko-lockup-light.svg'), 'utf8');

async function renderSvgToPng(context, svgMarkup, size, outPath) {
  const page = await context.newPage();
  try {
    const viewportDim = Math.max(1024, size + 64);
    await page.setViewportSize({ width: viewportDim, height: viewportDim });
    const scaledSvg = svgMarkup
      .replace(/width="[^"]*"/, `width="${size}"`)
      .replace(/height="[^"]*"/, `height="${size}"`);
    await page.setContent(`<!doctype html>
<html>
<head>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { background: transparent; }
  #svg-stage { width: ${size}px; height: ${size}px; display: block; overflow: hidden; }
  #svg-stage svg { display: block; width: ${size}px; height: ${size}px; }
</style>
</head>
<body><div id="svg-stage">${scaledSvg}</div></body>
</html>`);
    await page.locator('#svg-stage').screenshot({ path: outPath, omitBackground: true });
  } finally {
    await page.close();
  }
}

function buildOgCardHtml() {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600&family=Space+Grotesk:wght@600;700&display=swap" rel="stylesheet" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body {
    width: 1200px;
    height: 630px;
    background: #06080B;
    color: #F2F5F9;
    font-family: "IBM Plex Sans", -apple-system, BlinkMacSystemFont, sans-serif;
    overflow: hidden;
  }
  .canvas {
    position: relative;
    width: 1200px;
    height: 630px;
    padding: 56px 64px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    background-image:
      linear-gradient(to right, rgba(33, 42, 54, 0.35) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(33, 42, 54, 0.35) 1px, transparent 1px);
    background-size: 60px 60px;
  }
  .frame {
    position: absolute;
    inset: 24px;
    border: 1px solid #212A36;
    pointer-events: none;
  }
  .top-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    z-index: 1;
  }
  .lockup svg {
    height: 52px;
    width: auto;
    display: block;
  }
  .net-pill {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 10px 18px;
    background: #0D1117;
    border: 1px solid #212A36;
    border-radius: 6px;
    font-family: "IBM Plex Mono", ui-monospace, SFMono-Regular, monospace;
    font-size: 15px;
    font-weight: 500;
    color: #14B8A6;
    letter-spacing: 0.04em;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: #10B981;
  }
  .hero {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 48px;
    z-index: 1;
  }
  .headline-col {
    max-width: 740px;
  }
  .eyebrow {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 14px;
    font-weight: 600;
    letter-spacing: 0.04em;
    color: #14B8A6;
    margin-bottom: 18px;
  }
  h1 {
    font-family: "Space Grotesk", -apple-system, sans-serif;
    font-size: 56px;
    line-height: 1.06;
    letter-spacing: -0.03em;
    font-weight: 700;
    color: #F2F5F9;
    margin-bottom: 20px;
  }
  .sub {
    font-size: 21px;
    line-height: 1.45;
    color: #94A3B8;
  }
  .seal-card {
    width: 310px;
    background: #0D1117;
    border: 1px solid #212A36;
    border-top: 2px solid #14B8A6;
    border-radius: 8px;
    padding: 20px 22px;
    font-family: "IBM Plex Mono", ui-monospace, monospace;
  }
  .seal-label {
    font-size: 12px;
    font-weight: 600;
    color: #94A3B8;
    margin-bottom: 10px;
  }
  .seal-row {
    display: flex;
    justify-content: space-between;
    font-size: 13px;
    padding: 7px 0;
    border-bottom: 1px solid #212A36;
    font-variant-numeric: tabular-nums;
  }
  .seal-row:last-child { border-bottom: none; padding-bottom: 0; }
  .seal-key { color: #94A3B8; }
  .seal-val { color: #F2F5F9; font-weight: 500; }
  .seal-ok { color: #10B981; font-weight: 600; }
  .bottom-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 20px;
    border-top: 1px solid #212A36;
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 14px;
    color: #94A3B8;
    z-index: 1;
  }
  .bottom-right { color: #F2F5F9; }
</style>
</head>
<body>
  <div class="canvas">
    <div class="frame"></div>
    <div class="top-row">
      <div class="lockup">${lockupDarkSvg}</div>
      <div class="net-pill"><span class="dot"></span>zekko-testnet-1 (FIPS 204)</div>
    </div>
    <div class="hero">
      <div class="headline-col">
        <div class="eyebrow">Sovereign Lattice Vault</div>
        <h1>Post-Quantum Hybrid Custody &amp; Live PQ Testnet</h1>
        <p class="sub">Dual-layer ECDSA / Ed25519 + NIST FIPS 204 ML-DSA-65 signatures verified in pure Rust and client-side WebAssembly.</p>
      </div>
      <div class="seal-card">
        <div class="seal-label">Dual-Seal Verification</div>
        <div class="seal-row"><span class="seal-key">Format</span><span class="seal-val">ZEKKO_ENV_V1</span></div>
        <div class="seal-row"><span class="seal-key">Classical</span><span class="seal-val">Ed25519 (64 B)</span></div>
        <div class="seal-row"><span class="seal-key">PQ Lattice</span><span class="seal-val">ML-DSA-65 (3,309 B)</span></div>
        <div class="seal-row"><span class="seal-key">Status</span><span class="seal-ok">VERIFIED</span></div>
      </div>
    </div>
    <div class="bottom-row">
      <div style="display:flex;gap:24px;"><span>Rust Workspace</span><span>262 KiB WASM SDK</span><span>Chrome MV3 Extension</span></div>
      <span class="bottom-right">zekko.org</span>
    </div>
  </div>
</body>
</html>`;
}

function buildBrandkitBoardHtml() {
  const swatchesDark = [
    { name: 'Void', hex: '#06080B', role: 'Canvas', ratio: 'Base' },
    { name: 'Surface', hex: '#0D1117', role: 'Panel', ratio: '1.08:1' },
    { name: 'Raised', hex: '#151B24', role: 'Hover', ratio: '1.17:1' },
    { name: 'Hairline', hex: '#212A36', role: '1px Rule', ratio: '1.41:1' },
    { name: 'Platinum', hex: '#F2F5F9', role: 'Ink 1°', ratio: '18.3:1' },
    { name: 'Slate', hex: '#94A3B8', role: 'Ink 2°', ratio: '7.82:1' },
    { name: 'Teal', hex: '#14B8A6', role: 'Brand 1°', ratio: '8.06:1' },
    { name: 'Deep Teal', hex: '#0D9488', role: 'Light 1°', ratio: '3.74:1' },
    { name: 'Amber', hex: '#D97706', role: 'PQ Warn', ratio: '6.29:1' },
    { name: 'Emerald', hex: '#10B981', role: 'Verified', ratio: '7.90:1' },
    { name: 'Crimson', hex: '#EF4444', role: 'Reject', ratio: '5.33:1' },
    { name: 'Alabaster', hex: '#F8FAFC', role: 'Docs Bg', ratio: '17.9:1' },
  ];

  const swatchHtml = swatchesDark
    .map(
      (s) => `
      <div class="swatch">
        <div class="swatch-chip" style="background:${s.hex};"></div>
        <div class="swatch-meta">
          <div class="swatch-name">${s.name}</div>
          <div class="swatch-hex">${s.hex}</div>
          <div class="swatch-role">${s.role} · ${s.ratio}</div>
        </div>
      </div>`,
    )
    .join('');

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600&family=Space+Grotesk:wght@500;600;700&display=swap" rel="stylesheet" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body {
    width: 1800px;
    height: 1350px;
    background: #06080B;
    color: #F2F5F9;
    font-family: "IBM Plex Sans", -apple-system, BlinkMacSystemFont, sans-serif;
    overflow: hidden;
  }
  .board {
    width: 1800px;
    height: 1350px;
    padding: 36px;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .board-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 14px;
    border-bottom: 1px solid #212A36;
  }
  .board-title {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .board-title-badge {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 12px;
    font-weight: 600;
    color: #14B8A6;
    background: rgba(20, 184, 166, 0.12);
    border: 1px solid rgba(20, 184, 166, 0.35);
    padding: 5px 10px;
    border-radius: 4px;
  }
  .board-title h1 {
    font-family: "Space Grotesk", -apple-system, sans-serif;
    font-size: 24px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .board-meta {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 13px;
    color: #94A3B8;
    font-variant-numeric: tabular-nums;
  }
  .grid {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    grid-template-rows: repeat(3, 1fr);
    gap: 20px;
  }
  .panel {
    background: #0D1117;
    border: 1px solid #212A36;
    border-radius: 8px;
    padding: 22px 24px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    overflow: hidden;
  }
  .panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 12px;
    font-weight: 500;
    color: #94A3B8;
  }
  .panel-idx { color: #14B8A6; font-weight: 600; }
  .panel-foot {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 11px;
    color: #64748B;
    border-top: 1px solid #212A36;
    padding-top: 10px;
    display: flex;
    justify-content: space-between;
  }
  .center-stage {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .mark-hero svg { width: 196px; height: 196px; display: block; }
  /* Panel 2: Anatomy */
  .anatomy-box {
    position: relative;
    width: 210px;
    height: 210px;
    background-image:
      linear-gradient(to right, rgba(148, 163, 184, 0.12) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(148, 163, 184, 0.12) 1px, transparent 1px);
    background-size: 21px 21px;
    border: 1px dashed #334155;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .anatomy-legend {
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 11px;
    color: #94A3B8;
  }
  .legend-item { display: flex; align-items: center; gap: 8px; }
  .legend-bar { width: 12px; height: 4px; border-radius: 1px; }
  /* Panel 3: Lockups */
  .lockup-stack {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 14px;
  }
  .lockup-tile {
    padding: 22px 24px;
    border-radius: 6px;
    border: 1px solid #212A36;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .lockup-tile.dark { background: #06080B; }
  .lockup-tile.light { background: #F8FAFC; border-color: #CBD5E1; }
  .lockup-tile svg { height: 44px; width: auto; display: block; }
  .tile-tag {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 11px;
  }
  /* Panel 4: Swatches */
  .swatch-grid {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 10px;
    align-content: center;
    padding: 8px 0;
  }
  .swatch {
    background: #151B24;
    border: 1px solid #212A36;
    border-radius: 6px;
    padding: 7px;
  }
  .swatch-chip {
    height: 30px;
    border-radius: 4px;
    border: 1px solid rgba(255,255,255,0.08);
    margin-bottom: 6px;
  }
  .swatch-name { font-size: 11px; font-weight: 600; color: #F2F5F9; }
  .swatch-hex { font-family: "IBM Plex Mono", monospace; font-size: 10px; color: #14B8A6; }
  .swatch-role { font-family: "IBM Plex Mono", monospace; font-size: 9px; color: #94A3B8; }
  /* Panel 5: Typography */
  .type-specimen {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 14px;
  }
  .type-display {
    font-family: "Space Grotesk", -apple-system, sans-serif;
    font-size: 32px;
    font-weight: 700;
    letter-spacing: -0.03em;
    line-height: 1.05;
    color: #F2F5F9;
  }
  .type-body {
    font-size: 14px;
    line-height: 1.5;
    color: #94A3B8;
  }
  .type-mono {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    background: #06080B;
    border: 1px solid #212A36;
    border-radius: 6px;
    padding: 10px 12px;
    color: #14B8A6;
    display: flex;
    justify-content: space-between;
  }
  /* Panel 6: Dual-Seal */
  .dual-seal-wrap {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 12px;
  }
  .dual-seal-card {
    background: #06080B;
    border: 1px solid #212A36;
    border-left: 3px solid #10B981;
    border-radius: 6px;
    padding: 14px 16px;
  }
  .ds-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
  }
  .ds-pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 4px 10px;
    border-radius: 9999px;
    background: rgba(16, 185, 129, 0.14);
    border: 1px solid rgba(16, 185, 129, 0.4);
    font-family: "IBM Plex Mono", monospace;
    font-size: 11px;
    color: #10B981;
    font-weight: 600;
  }
  .ds-btn {
    padding: 5px 10px;
    border-radius: 4px;
    background: #14B8A6;
    color: #041614;
    font-family: "IBM Plex Mono", monospace;
    font-size: 11px;
    font-weight: 600;
  }
  .ds-meta {
    font-family: "IBM Plex Mono", monospace;
    font-size: 11px;
    color: #94A3B8;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    font-variant-numeric: tabular-nums;
  }
  /* Panel 7: Scale test */
  .scale-row {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 16px;
  }
  .scale-strip {
    display: flex;
    align-items: flex-end;
    justify-content: space-around;
    background: #06080B;
    border: 1px solid #212A36;
    border-radius: 6px;
    padding: 18px 14px;
  }
  .scale-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
  }
  .scale-item span {
    font-family: "IBM Plex Mono", monospace;
    font-size: 10px;
    color: #94A3B8;
    font-variant-numeric: tabular-nums;
  }
  /* Panel 8: Product UI */
  .ui-mock {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 12px;
  }
  .ui-navbar {
    background: #06080B;
    border: 1px solid #212A36;
    border-radius: 6px;
    padding: 12px 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .ui-brand { display: flex; align-items: center; gap: 10px; }
  .ui-brand svg { width: 24px; height: 24px; }
  .ui-brand-text { font-family: "Space Grotesk", sans-serif; font-weight: 700; font-size: 15px; letter-spacing: 0.04em; }
  .ui-links {
    display: flex;
    gap: 12px;
    font-size: 11px;
    color: #94A3B8;
  }
  .ui-links b { color: #F2F5F9; font-weight: 600; }
  .ui-wallet {
    font-family: "IBM Plex Mono", monospace;
    font-size: 11px;
    padding: 5px 10px;
    border-radius: 4px;
    background: #151B24;
    border: 1px solid #14B8A6;
    color: #14B8A6;
  }
  .ui-metrics {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
  }
  .ui-stat {
    background: #06080B;
    border: 1px solid #212A36;
    border-radius: 6px;
    padding: 12px;
  }
  .ui-stat-k { font-size: 11px; color: #94A3B8; margin-bottom: 4px; }
  .ui-stat-v { font-family: "IBM Plex Mono", monospace; font-size: 13px; font-weight: 600; color: #F2F5F9; font-variant-numeric: tabular-nums; white-space: nowrap; }
  /* Panel 9: Misuse */
  .misuse-grid {
    flex: 1;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
    padding: 8px 0;
  }
  .misuse-card {
    background: #06080B;
    border: 1px solid rgba(239, 68, 68, 0.35);
    border-radius: 6px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .misuse-demo { height: 52px; display: flex; align-items: center; justify-content: center; }
  .misuse-label {
    font-family: "IBM Plex Mono", monospace;
    font-size: 10px;
    color: #EF4444;
    text-align: center;
  }
</style>
</head>
<body>
  <div class="board">
    <div class="board-header">
      <div class="board-title">
        <span class="board-title-badge">Zekko v1.0 Brand System</span>
        <h1>Sovereign Lattice Vault — Visual Identity Board</h1>
      </div>
      <div class="board-meta">zekko-testnet-1 · NIST FIPS 204 ML-DSA-65 + Classical Hybrid</div>
    </div>

    <div class="grid">
      <!-- 1. Primary Mark -->
      <div class="panel">
        <div class="panel-head"><span>Primary Mark</span><span class="panel-idx">01 / 09</span></div>
        <div class="center-stage mark-hero">${markSvg}</div>
        <div class="panel-foot"><span>Interlocked Dual-Lattice Z Seal</span><span>100×100 Grid</span></div>
      </div>

      <!-- 2. Construction & Anatomy -->
      <div class="panel">
        <div class="panel-head"><span>Geometry &amp; Anatomy</span><span class="panel-idx">02 / 09</span></div>
        <div class="center-stage" style="gap: 24px;">
          <div class="anatomy-box">
            <svg viewBox="0 0 100 100" width="180" height="180">
              <polygon fill="none" stroke="#334155" stroke-width="0.8" stroke-dasharray="2 2" points="24,4 76,4 96,24 96,76 76,96 24,96 4,76 4,24" />
              <rect x="25" y="25" width="50" height="50" fill="none" stroke="#475569" stroke-width="0.6" stroke-dasharray="2 2" />
              <line x1="0" y1="50" x2="100" y2="50" stroke="#334155" stroke-width="0.5" />
              <line x1="50" y1="0" x2="50" y2="100" stroke="#334155" stroke-width="0.5" />
              <path fill="#14B8A6" fill-opacity="0.35" stroke="#14B8A6" stroke-width="0.8" fill-rule="evenodd" d="M24,4 H76 L96,24 V76 L76,96 H24 L4,76 V24 Z M27,11 L11,27 V73 L27,89 H73 L89,73 V27 L73,11 Z" />
              <polygon fill="#F2F5F9" fill-opacity="0.85" points="25,25 61,25 50,36 25,36" />
              <polygon fill="#F2F5F9" fill-opacity="0.85" points="50,64 75,64 75,75 39,75" />
              <polygon fill="#14B8A6" points="67,25 75,25 75,33 33,75 25,75 25,67" />
            </svg>
          </div>
          <div class="anatomy-legend">
            <div class="legend-item"><span class="legend-bar" style="background:#F2F5F9"></span>Classical Bar (11u)</div>
            <div class="legend-item"><span class="legend-bar" style="background:#14B8A6"></span>PQ Shear (45° · 11.3u)</div>
            <div class="legend-item"><span class="legend-bar" style="background:#F2F5F9"></span>Lattice Bar (11u)</div>
            <div class="legend-item"><span class="legend-bar" style="background:#64748B"></span>4.24u Miter Seam</div>
            <div class="legend-item"><span class="legend-bar" style="background:#0D9488"></span>7u Octagon Seal</div>
          </div>
        </div>
        <div class="panel-foot"><span>180° Rotational Symmetry</span><span>Clearspace ≥ 0.5× Mark</span></div>
      </div>

      <!-- 3. Dual-Theme Lockups -->
      <div class="panel">
        <div class="panel-head"><span>Horizontal Lockups</span><span class="panel-idx">03 / 09</span></div>
        <div class="lockup-stack">
          <div class="lockup-tile dark">
            ${lockupDarkSvg}
            <span class="tile-tag" style="color:#94A3B8">Dark Default</span>
          </div>
          <div class="lockup-tile light">
            ${lockupLightSvg}
            <span class="tile-tag" style="color:#475569">Light Docs</span>
          </div>
        </div>
        <div class="panel-foot"><span>Vector Outlined Wordmark</span><span>Zero Font Dependencies</span></div>
      </div>

      <!-- 4. Sovereign Palette -->
      <div class="panel">
        <div class="panel-head"><span>Sovereign Color Tokens</span><span class="panel-idx">04 / 09</span></div>
        <div class="swatch-grid">${swatchHtml}</div>
        <div class="panel-foot"><span>WCAG 2.1 AA Verified</span><span>Zero Purple / Zero Neon</span></div>
      </div>

      <!-- 5. Typography -->
      <div class="panel">
        <div class="panel-head"><span>Typography &amp; Tabular Numerals</span><span class="panel-idx">05 / 09</span></div>
        <div class="type-specimen">
          <div class="type-display">Space Grotesk 700 · Quantum-Safe Custody</div>
          <div class="type-body">IBM Plex Sans 400/500 — Institutional clarity across explorer tables, custody workflows, and cryptographic documentation.</div>
          <div class="type-mono">
            <span>zk1q9x7v...4m2p</span>
            <span>100.0000 tZKO</span>
            <span>0.48 ms</span>
          </div>
        </div>
        <div class="panel-foot"><span>Display / Sans / Mono</span><span>font-variant-numeric: tabular-nums</span></div>
      </div>

      <!-- 6. Signature Element: Dual-Seal Pill -->
      <div class="panel">
        <div class="panel-head"><span>Signature Element: Dual-Seal</span><span class="panel-idx">06 / 09</span></div>
        <div class="dual-seal-wrap">
          <div class="dual-seal-card">
            <div class="ds-top">
              <span class="ds-pill">✓ Ed25519 + ML-DSA-65</span>
              <span class="ds-btn">Re-Verify WASM</span>
            </div>
            <div class="ds-meta">
              <span>PREIMAGE: 0x9c4a...18f2</span>
              <span>ENVELOPE: ZEKKO_ENV_V1</span>
              <span>CLASSICAL: 64 B VALID</span>
              <span>PQ LATTICE: 3,309 B VALID</span>
            </div>
          </div>
          <div style="font-size:12px;color:#94A3B8;line-height:1.45;">Every block, transfer, and AMM swap exposes an expandable Dual-Seal pill with client-side browser WASM verification.</div>
        </div>
        <div class="panel-foot"><span>Cryptographic Honesty</span><span>Client-Side FIPS 204</span></div>
      </div>

      <!-- 7. Scale Test -->
      <div class="panel">
        <div class="panel-head"><span>Optical Scale Stress Test</span><span class="panel-idx">07 / 09</span></div>
        <div class="scale-row">
          <div class="scale-strip">
            <div class="scale-item"><div style="width:16px;height:16px;">${markSvg.replace(/width="100"/, 'width="16"').replace(/height="100"/, 'height="16"')}</div><span>16px</span></div>
            <div class="scale-item"><div style="width:32px;height:32px;">${markSvg.replace(/width="100"/, 'width="32"').replace(/height="100"/, 'height="32"')}</div><span>32px</span></div>
            <div class="scale-item"><div style="width:64px;height:64px;">${markSvg.replace(/width="100"/, 'width="64"').replace(/height="100"/, 'height="64"')}</div><span>64px</span></div>
            <div class="scale-item"><div style="width:112px;height:112px;">${markSvg.replace(/width="100"/, 'width="112"').replace(/height="100"/, 'height="112"')}</div><span>112px</span></div>
          </div>
        </div>
        <div class="panel-foot"><span>16px Favicon Ready</span><span>No Sub-Pixel Clogging</span></div>
      </div>

      <!-- 8. Product Control-Room Strip -->
      <div class="panel">
        <div class="panel-head"><span>Product Register Preview</span><span class="panel-idx">08 / 09</span></div>
        <div class="ui-mock">
          <div class="ui-navbar">
            <div class="ui-brand">${markSvg}<span class="ui-brand-text">ZEKKO</span></div>
            <div class="ui-links"><b>Explorer</b><span>Faucet</span><span>Swap</span><span>Docs</span></div>
            <div class="ui-wallet">zk1q9x...4m2p</div>
          </div>
          <div class="ui-metrics">
            <div class="ui-stat"><div class="ui-stat-k">Network</div><div class="ui-stat-v">zekko-testnet-1</div></div>
            <div class="ui-stat"><div class="ui-stat-k">Block Cadence</div><div class="ui-stat-v">2.0 s target</div></div>
            <div class="ui-stat"><div class="ui-stat-k">PQ Envelope</div><div class="ui-stat-v" style="color:#10B981">FIPS 204</div></div>
          </div>
        </div>
        <div class="panel-foot"><span>Unified Shell Header</span><span>Persistent Wallet Drawer</span></div>
      </div>

      <!-- 9. Misuse Rules -->
      <div class="panel">
        <div class="panel-head"><span>Prohibited Misuse</span><span class="panel-idx">09 / 09</span></div>
        <div class="misuse-grid">
          <div class="misuse-card">
            <div class="misuse-demo" style="background:#581C87;width:70px;border-radius:6px;border:1px solid #C084FC;">
              <div style="width:36px;height:36px;">${markSvg.replace(/width="100"/, 'width="36"').replace(/height="100"/, 'height="36"')}</div>
            </div>
            <div class="misuse-label">× Off-Brand Purple Cliché</div>
          </div>
          <div class="misuse-card">
            <div class="misuse-demo" style="transform:scaleX(1.65) skewX(-16deg);">
              <div style="width:42px;height:42px;">${markSvg.replace(/width="100"/, 'width="42"').replace(/height="100"/, 'height="42"')}</div>
            </div>
            <div class="misuse-label">× Stretch or Skew</div>
          </div>
          <div class="misuse-card">
            <div class="misuse-demo" style="transform:rotate(22deg);">
              <div style="width:42px;height:42px;">${markSvg.replace(/width="100"/, 'width="42"').replace(/height="100"/, 'height="42"')}</div>
            </div>
            <div class="misuse-label">× Off-Axis Rotation</div>
          </div>
          <div class="misuse-card">
            <div class="misuse-demo" style="opacity:0.25;">
              <div style="width:42px;height:42px;">${markSvg.replace(/width="100"/, 'width="42"').replace(/height="100"/, 'height="42"')}</div>
            </div>
            <div class="misuse-label">× Low-Contrast Washout</div>
          </div>
        </div>
        <div class="panel-foot"><span>Zero AI Clichés</span><span>Strict Token Discipline</span></div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

async function main() {
  fs.mkdirSync(docsLogoDir, { recursive: true });
  fs.mkdirSync(docsBrandDir, { recursive: true });

  const executablePath = resolveChromeExecutable();
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  try {
    const context = await browser.newContext({ deviceScaleFactor: 1 });

    // 1. Render transparent PNG icons from zekko-mark.svg
    for (const size of [16, 48, 128, 192, 512]) {
      const outPath = path.join(assetsDir, `icon-${size}.png`);
      await renderSvgToPng(context, markSvg, size, outPath);
      console.log(`Rendered ${path.relative(repoRoot, outPath)}`);
    }

    // Also render 64 & 256 compatibility PNGs directly into docs/assets/logo for README compatibility
    for (const [size, name] of [
      [64, 'zekko-logo-64.png'],
      [128, 'zekko-logo-128.png'],
      [256, 'zekko-logo-256.png'],
      [512, 'zekko-logo-512.png'],
    ]) {
      const outPath = path.join(docsLogoDir, name);
      await renderSvgToPng(context, markSvg, size, outPath);
      console.log(`Rendered ${path.relative(repoRoot, outPath)}`);
    }

    // 2. Render OG card (1200x630)
    const ogPage = await context.newPage();
    await ogPage.setViewportSize({ width: 1200, height: 630 });
    await ogPage.setContent(buildOgCardHtml(), { waitUntil: 'load', timeout: 15000 });
    await ogPage.evaluate(() => document.fonts?.ready).catch(() => {});
    const ogPath = path.join(assetsDir, 'og-card-1200x630.png');
    await ogPage.screenshot({ path: ogPath });
    await ogPage.close();
    console.log(`Rendered ${path.relative(repoRoot, ogPath)}`);

    // 3. Render 3x3 Brandkit Board (1800x1350)
    const boardPage = await context.newPage();
    await boardPage.setViewportSize({ width: 1800, height: 1350 });
    await boardPage.setContent(buildBrandkitBoardHtml(), { waitUntil: 'load', timeout: 15000 });
    await boardPage.evaluate(() => document.fonts?.ready).catch(() => {});
    const boardPath = path.join(docsBrandDir, 'zekko-brandkit-board.png');
    await boardPage.screenshot({ path: boardPath });
    await boardPage.close();
    console.log(`Rendered ${path.relative(repoRoot, boardPath)}`);
  } finally {
    await browser.close();
  }

  // 4. Sync all canonical assets from packages/design-tokens/assets -> docs/assets/logo
  const canonicalAssets = [
    'zekko-mark.svg',
    'zekko-mark-mono.svg',
    'zekko-wordmark.svg',
    'zekko-lockup-dark.svg',
    'zekko-lockup-light.svg',
    'favicon.svg',
    'icon-16.png',
    'icon-48.png',
    'icon-128.png',
    'icon-192.png',
    'icon-512.png',
    'og-card-1200x630.png',
  ];
  for (const file of canonicalAssets) {
    fs.copyFileSync(path.join(assetsDir, file), path.join(docsLogoDir, file));
  }
  // Remove obsolete legacy gray PNGs
  for (const legacy of ['zekko-logo-gray-256.png', 'zekko-logo-gray-512.png']) {
    const p = path.join(docsLogoDir, legacy);
    if (fs.existsSync(p)) {
      fs.unlinkSync(p);
    }
  }
  console.log('Synced canonical assets to docs/assets/logo/');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
