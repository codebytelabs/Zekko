// SPDX-License-Identifier: MIT OR Apache-2.0
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const designTokensDir = join(root, '..', '..', 'packages', 'design-tokens');
const designAssetsDir = join(designTokensDir, 'assets');

mkdirSync(dist, { recursive: true });

const copies = [
  [join(root, 'manifest.json'), join(dist, 'manifest.json')],
  [join(root, 'src', 'popup.html'), join(dist, 'popup.html')],
  [join(designTokensDir, 'tokens.css'), join(dist, 'tokens.css')],
  [join(designAssetsDir, 'icon-16.png'), join(dist, 'icon16.png')],
  [join(designAssetsDir, 'icon-48.png'), join(dist, 'icon48.png')],
  [join(designAssetsDir, 'icon-128.png'), join(dist, 'icon128.png')],
];

for (const [src, dest] of copies) {
  if (!existsSync(src)) {
    throw new Error(`Missing required extension asset: ${src}`);
  }
  cpSync(src, dest);
}

console.log('Brand tokens, icons, and extension assets copied to dist/');
