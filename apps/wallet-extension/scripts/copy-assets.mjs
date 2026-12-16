import { cpSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const designFonts = join(root, '..', 'packages', 'design', 'src', 'fonts');
const distFonts = join(dist, 'fonts');

mkdirSync(distFonts, { recursive: true });

const copies = [
  [join(root, 'manifest.json'), join(dist, 'manifest.json')],
  [join(root, 'src', 'popup.html'), join(dist, 'popup.html')],
];

for (const [src, dest] of copies) {
  cpSync(src, dest);
}

for (const icon of ['icon16.png', 'icon48.png', 'icon128.png']) {
  const src = join(root, 'src', icon);
  if (existsSync(src)) cpSync(src, join(dist, icon));
}

if (existsSync(designFonts)) {
  for (const f of [
    'ibm-plex-sans-latin-400-normal.woff2',
    'ibm-plex-sans-latin-500-normal.woff2',
    'ibm-plex-sans-latin-600-normal.woff2',
    'ibm-plex-mono-latin-400-normal.woff2',
    'ibm-plex-mono-latin-500-normal.woff2',
  ]) {
    const src = join(designFonts, f);
    if (existsSync(src)) cpSync(src, join(distFonts, f));
  }
}

console.log('Assets copied to dist/');
