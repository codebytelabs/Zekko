// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * Package `dist/` into a reproducible release ZIP and SHA256SUMS.txt
 * with zero external dependencies (Node built-ins + system `zip` CLI).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(root, 'dist');
const releaseDir = join(root, 'release');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '1.0.0';
const zipName = `zekko-wallet-extension-v${version}.zip`;
const zipPath = join(releaseDir, zipName);
const checksumPath = join(releaseDir, 'SHA256SUMS.txt');

const REQUIRED_FILES = [
  'manifest.json',
  'popup.html',
  'popup.js',
  'background.js',
  'content.js',
  'inpage.js',
  'tokens.css',
  'icon16.png',
  'icon48.png',
  'icon128.png',
];

if (!existsSync(distDir)) {
  throw new Error(`Missing build directory: ${distDir}. Run "npm run build" first.`);
}

for (const rel of REQUIRED_FILES) {
  const full = join(distDir, rel);
  if (!existsSync(full)) {
    throw new Error(`Missing required extension artifact in dist/: ${rel}`);
  }
}

const distEntries = readdirSync(distDir);
const wasmFiles = distEntries.filter((name) => name.endsWith('.wasm'));
if (wasmFiles.length === 0) {
  throw new Error('Expected at least one compiled .wasm file in dist/.');
}

mkdirSync(releaseDir, { recursive: true });
if (existsSync(zipPath)) {
  rmSync(zipPath, { force: true });
}

execFileSync('zip', ['-r', '-X', zipPath, '.'], {
  cwd: distDir,
  stdio: 'inherit',
});

const zipBytes = readFileSync(zipPath);
const sha256 = createHash('sha256').update(zipBytes).digest('hex');
writeFileSync(checksumPath, `${sha256}  ${zipName}\n`, 'utf8');

const sizeKb = (statSync(zipPath).size / 1024).toFixed(1);
console.log(`Packaged ${zipName} (${sizeKb} KiB, ${wasmFiles.length} WASM module(s))`);
console.log(`SHA-256: ${sha256}`);
console.log(`Checksums written to ${checksumPath}`);
