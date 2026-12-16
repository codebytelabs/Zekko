#!/usr/bin/env bash
set -euo pipefail

result=$(grep -R -n -E "todo!|unimplemented!|// TODO|// FIXME" crates/ \
  | grep -v "cfg(test)" \
  | grep -v "/tests/" \
  | grep -v -E "S[0-9]+|T[0-9]+(-[0-9]+)?" || true)

if [[ -n "${result}" ]]; then
  echo "Untagged stubs found (missing sprint id like S9):"
  echo "${result}"
  exit 1
fi

echo "All production stubs are sprint-tagged."
