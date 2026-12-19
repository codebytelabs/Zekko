#!/usr/bin/env bash
set -euo pipefail

missing=$(
  {
    find crates -name "*.rs"
    find apps \( -path '*/node_modules' -o -path '*/.next' -o -path '*/dist' \) -prune -o \( -name "*.ts" -o -name "*.tsx" \) ! -name "next-env.d.ts" -print
    find packages/design-tokens packages/zekko-provider \( -path '*/node_modules' -o -path '*/dist' \) -prune -o \( -name "*.ts" -o -name "*.tsx" \) -print
  } | xargs grep -L "SPDX-License-Identifier" 2>/dev/null || true
)

if [[ -n "${missing}" ]]; then
  echo "Missing SPDX headers in:"
  echo "${missing}"
  exit 1
fi

echo "All Rust and TypeScript source files contain SPDX headers."
