//! Build script for `zekko-stark`.
//!
//! Detects whether SP1 guest ELFs are present. Prefers the UTXO transition
//! guest (`programs/utxo-transition/elf/utxo-transition.elf`) over the
//! legacy BLAKE3 stub. Emits `cfg(sp1_elf_present)` and env vars so the
//! host crate can `include_bytes!` the ELF and wire up the real SDK.

use std::path::PathBuf;

fn main() {
    println!("cargo:rustc-check-cfg=cfg(sp1_elf_present)");

    let manifest_dir = PathBuf::from(
        std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR is always set by cargo"),
    );

    // Prefer the utxo-transition ELF; fall back to blake3-transition.
    let utxo_elf = manifest_dir
        .join("programs")
        .join("utxo-transition")
        .join("elf")
        .join("utxo-transition.elf");
    let blake3_elf = manifest_dir
        .join("programs")
        .join("blake3-transition")
        .join("elf")
        .join("blake3-transition.elf");

    let elf_path = if utxo_elf.is_file() {
        utxo_elf
    } else if blake3_elf.is_file() {
        blake3_elf
    } else {
        return; // no ELF → stub only
    };

    println!("cargo:rerun-if-changed={}", elf_path.display());
    println!(
        "cargo:rerun-if-changed={}",
        elf_path.parent().unwrap().display()
    );
    // Always set the legacy env var name so real_impl doesn't need changes.
    println!("cargo:rustc-env=SP1_BLAKE3_ELF_PATH={}", elf_path.display());
    println!("cargo:rustc-cfg=sp1_elf_present");
}
