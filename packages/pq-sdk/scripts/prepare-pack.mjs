// SPDX-License-Identifier: MIT OR Apache-2.0

import { appendFileSync } from 'node:fs';

// wasm-pack's generated .gitignore excludes all bindings. An .npmignore
// takes precedence for npm while keeping the build outputs ignored by Git.
for (const dir of ['wasm', 'wasm-node']) {
  appendFileSync(new URL(`../${dir}/.npmignore`, import.meta.url), '');
}
