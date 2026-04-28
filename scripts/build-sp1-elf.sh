#!/usr/bin/env bash
# build-sp1-elf.sh — compile every SP1 guest program under
# `crates/zekko-stark/programs/` to its `elf/` subdirectory.
#
# Pre-reqs: SP1 toolchain (`cargo-prove`) on PATH.
#   curl -L https://sp1.succinct.xyz | bash && sp1up
#
# Outputs (per program):
#   crates/zekko-stark/programs/<NAME>/elf/<NAME>.elf
#   crates/zekko-stark/programs/<NAME>/elf/<NAME>.elf.sha256
#
# The host crate's `build.rs` looks for the first path; the second is a
# reproducibility checkpoint committed alongside the binary.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROGRAMS_DIR="${REPO_ROOT}/crates/zekko-stark/programs"

# ---- pre-flight: cargo-prove on PATH? -------------------------------------
if ! command -v cargo-prove >/dev/null 2>&1; then
  cat >&2 <<'EOF'
error: `cargo-prove` not found on PATH.

Install the SP1 toolchain first:

    curl -L https://sp1.succinct.xyz | bash
    sp1up

Then re-run this script.
EOF
  exit 1
fi

cargo prove --version >&2

# ---- discover guest programs ----------------------------------------------
shopt -s nullglob
PROGRAMS=()
for dir in "${PROGRAMS_DIR}"/*/; do
  if [[ -f "${dir}/Cargo.toml" ]]; then
    PROGRAMS+=("${dir%/}")
  fi
done

if [[ ${#PROGRAMS[@]} -eq 0 ]]; then
  echo "no guest programs found under ${PROGRAMS_DIR}" >&2
  exit 1
fi

# ---- build each program ---------------------------------------------------
for prog_dir in "${PROGRAMS[@]}"; do
  name="$(basename "${prog_dir}")"
  echo "==> building ${name}"
  (
    cd "${prog_dir}"
    # `cargo prove build` produces the ELF under `target/elf-compilation/`
    # (older SDKs) or `elf/` (newer SDKs); we normalise both into `elf/`.
    cargo prove build --output-directory elf
  )

  # Locate the compiled ELF and copy it to the canonical name.
  elf_dir="${prog_dir}/elf"
  if [[ ! -d "${elf_dir}" ]]; then
    echo "expected ${elf_dir} after build, not found" >&2
    exit 1
  fi
  src_elf="$(find "${elf_dir}" -type f -name "*.elf" -o -name "${name}" | head -n1)"
  if [[ -z "${src_elf}" ]]; then
    # Some SDK versions emit the ELF without an extension.
    src_elf="$(find "${elf_dir}" -type f -name "${name}*" | head -n1)"
  fi
  if [[ -z "${src_elf}" ]]; then
    echo "could not locate compiled ELF in ${elf_dir}" >&2
    exit 1
  fi
  dst_elf="${elf_dir}/${name}.elf"
  if [[ "${src_elf}" != "${dst_elf}" ]]; then
    cp -f "${src_elf}" "${dst_elf}"
  fi

  # Reproducibility checkpoint — committed to git alongside the ELF.
  if command -v sha256sum >/dev/null 2>&1; then
    (cd "${elf_dir}" && sha256sum "${name}.elf" > "${name}.elf.sha256")
  elif command -v shasum >/dev/null 2>&1; then
    (cd "${elf_dir}" && shasum -a 256 "${name}.elf" > "${name}.elf.sha256")
  fi
  echo "    ok: ${dst_elf}"
done

echo
echo "all guest programs built. To use the real SP1 prover:"
echo
echo "    cargo build -p zekko-stark --features sp1-real"
echo "    cargo test  -p zekko-stark --features sp1-real -- --ignored"
echo
