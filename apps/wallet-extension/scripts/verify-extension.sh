#!/usr/bin/env bash
# Verify wallet-extension dist/ + MV3 least-privilege manifest hygiene.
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
test -f "$DIST/content.js"
test -f "$DIST/inpage.js"
test -f "$DIST/tokens.css"
test -f "$DIST/icon16.png"
test -f "$DIST/icon48.png"
test -f "$DIST/icon128.png"

echo "==> manifest hygiene"
node <<'NODE'
const fs = require('fs');
const path = require('path');
const manifest = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'dist/manifest.json'), 'utf8'));

if (manifest.manifest_version !== 3) {
  console.error('FAIL: expected manifest_version 3');
  process.exit(1);
}

const blob = JSON.stringify(manifest);
for (const forbidden of ['<all_urls>', '*://*/*', '*://*/', 'http://*/*', 'https://*/*']) {
  if (blob.includes(forbidden)) {
    console.error('FAIL: manifest must not contain overly broad pattern:', forbidden);
    process.exit(1);
  }
}

const ALLOWED_DAPP_MATCHES = new Set([
  'https://zekko.network/*',
  'https://*.zekko.network/*',
  'https://*.vercel.app/*',
  'http://127.0.0.1/*',
  'http://localhost/*',
]);

const ALLOWED_HOST_PERMISSIONS = new Set([
  ...ALLOWED_DAPP_MATCHES,
  'https://*.up.railway.app/*',
]);

const hosts = manifest.host_permissions || [];
if (!Array.isArray(hosts) || hosts.length === 0) {
  console.error('FAIL: host_permissions must be explicitly scoped');
  process.exit(1);
}
for (const h of hosts) {
  if (!ALLOWED_HOST_PERMISSIONS.has(h)) {
    console.error('FAIL: unapproved host_permissions entry:', h);
    process.exit(1);
  }
}

const scripts = manifest.content_scripts;
if (!Array.isArray(scripts) || scripts.length !== 1) {
  console.error('FAIL: expected exactly 1 content_scripts entry');
  process.exit(1);
}
const cs = scripts[0];
if (!Array.isArray(cs.js) || cs.js.length !== 1 || cs.js[0] !== 'content.js') {
  console.error('FAIL: content_scripts must only inject content.js');
  process.exit(1);
}
if (!Array.isArray(cs.matches) || cs.matches.length === 0) {
  console.error('FAIL: content_scripts.matches must be non-empty');
  process.exit(1);
}
for (const m of cs.matches) {
  if (!ALLOWED_DAPP_MATCHES.has(m)) {
    console.error('FAIL: unapproved content_scripts match:', m);
    process.exit(1);
  }
}

const war = manifest.web_accessible_resources;
if (!Array.isArray(war) || war.length !== 1) {
  console.error('FAIL: expected 1 web_accessible_resources entry for inpage.js');
  process.exit(1);
}
if (!Array.isArray(war[0].resources) || war[0].resources.join(',') !== 'inpage.js') {
  console.error('FAIL: web_accessible_resources must only expose inpage.js');
  process.exit(1);
}
for (const m of war[0].matches || []) {
  if (!ALLOWED_DAPP_MATCHES.has(m)) {
    console.error('FAIL: unapproved web_accessible_resources match:', m);
    process.exit(1);
  }
}

const csp = manifest.content_security_policy?.extension_pages || '';
for (const req of ["default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "object-src 'none'"]) {
  if (!csp.includes(req)) {
    console.error('FAIL: extension_pages CSP missing directive:', req);
    process.exit(1);
  }
}
const connectMatch = csp.match(/connect-src\s+([^;]+)/);
if (!connectMatch) {
  console.error('FAIL: extension_pages CSP missing connect-src');
  process.exit(1);
}
const connectTokens = connectMatch[1].trim().split(/\s+/);
for (const tok of connectTokens) {
  if (tok === '*' || tok === 'https:' || tok === 'http:' || tok === 'http://*:*') {
    console.error('FAIL: overly broad connect-src token:', tok);
    process.exit(1);
  }
}

console.log('OK: least-privilege content_scripts, web_accessible_resources, host_permissions, and CSP verified.');
NODE

echo "==> verify-extension OK"
