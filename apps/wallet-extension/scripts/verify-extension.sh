#!/usr/bin/env bash
# Verify wallet-extension dist/ + MV3 manifest hygiene (no broad content scripts).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> build"
npm run build

DIST="$ROOT/dist"
MANIFEST="$DIST/manifest.json"

echo "==> check dist artifacts"
test -f "$MANIFEST"
test -f "$DIST/popup.html"
test -f "$DIST/popup.js"
test -f "$DIST/background.js"

echo "==> manifest hygiene"
node <<'NODE'
const fs = require('fs');
const path = require('path');
const manifest = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'dist/manifest.json'), 'utf8'));

if (manifest.manifest_version !== 3) {
  console.error('FAIL: expected manifest_version 3');
  process.exit(1);
}

const scripts = manifest.content_scripts;
if (Array.isArray(scripts) && scripts.length > 0) {
  console.error('FAIL: content_scripts must be absent or empty (got', scripts.length, ')');
  process.exit(1);
}

const blob = JSON.stringify(manifest);
if (/"<all_urls>"/.test(blob) || /<all_urls>/.test(blob)) {
  console.error('FAIL: manifest must not reference <all_urls>');
  process.exit(1);
}

const hosts = manifest.host_permissions || [];
for (const h of hosts) {
  if (h === '<all_urls>' || h === '*://*/*' || h === '*://*/') {
    console.error('FAIL: overly broad host_permissions:', h);
    process.exit(1);
  }
}

console.log('OK: no content_scripts / no <all_urls>; host_permissions =', hosts);
NODE

echo "==> verify-extension OK"
