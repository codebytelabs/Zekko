//! Build script for `zekko-stark`.
//!
//! Sole responsibility: detect whether the SP1 guest ELF
//! (`programs/blake3-transition/elf/blake3-transition.elf`) is present in
//! the source tree. If it is, emit `cfg(sp1_elf_present)` so the host
//! crate can `include_bytes!` it and wire up the real SDK-backed
//! `Sp1Prover` / `Sp1Verifier`. If it is missing, fall back to the
//! BLAKE3 stub. This lets `cargo build --features sp1-real` succeed even
//! before `scripts/build-sp1-elf.sh` has been run; the user just gets a
//! one-time runtime warning telling them to build the ELF.

use std::path::PathBuf;

fn main() {
    // Always declare the cfg so rustc 1.80+ does not warn about
    // `unexpected_cfgs` when the feature is disabled or the ELF is absent.
    println!("cargo:rustc-check-cfg=cfg(sp1_elf_present)");

    let manifest_dir = PathBuf::from(
        std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR is always set by cargo"),
    );
    let elf_path = manifest_dir
        .join("programs")
        .join("blake3-transition")
        .join("elf")
        .join("blake3-transition.elf");

    // Re-run the build script when the ELF (or its parent dir) changes.
    println!("cargo:rerun-if-changed={}", elf_path.display());
    println!(
        "cargo:rerun-if-changed={}",
        elf_path.parent().unwrap().display()
    );

    if elf_path.is_file() {
        // Expose the canonical path to `lib.rs` via an env var so
        // `include_bytes!` can resolve it portably (works even when
        // OUT_DIR / CARGO_MANIFEST_DIR differ, e.g. in cross-builds).
        println!("cargo:rustc-env=SP1_BLAKE3_ELF_PATH={}", elf_path.display());
        println!("cargo:rustc-cfg=sp1_elf_present");
    }
}
