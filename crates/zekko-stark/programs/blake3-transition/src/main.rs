//! SP1 guest program — *blake3-transition* — proves a single, well-defined
//! statement to the host:
//!
//! > Given the public inputs `(height, parent_hash, pre_state_root,
//! > txs_root)`, the BLAKE3 digest of their canonical concatenation equals
//! > the public commitment `transition_digest`.
//!
//! This is the **canonical "trivial statement"** used to validate that the
//! end-to-end SP1 wiring works: the host can serialise a `Statement`, ship
//! it as `SP1Stdin`, the guest reads it, computes a deterministic digest,
//! and commits it as the public output. The host then re-derives the
//! expected digest, calls `verify`, and the round-trip succeeds.
//!
//! When the production STARK pipeline replaces this, only the body of
//! `main()` changes — the I/O layout, host-side stdin encoding, and
//! verification path stay identical.
//!
//! # Layout (must match `sp1_backend::encode_stdin` in the host)
//!
//! ```text
//! kind_len (u32 LE) | kind_bytes | public_inputs_bytes
//! ```
//!
//! Public inputs are committed verbatim to `sp1_zkvm::io::commit_slice` so
//! the verifier can reconstruct the `Statement` on the host side.

#![no_main]

sp1_zkvm::entrypoint!(main);

use blake3::Hasher;

/// Domain-separation tag — must match the host's `b"sp1-stark-v1"` constant
/// so that proofs from this guest cannot be mistaken for any other SP1
/// program's output.
const DOMAIN_TAG: &[u8] = b"sp1-stark-v1";

pub fn main() {
    // ----------------------------------------------------------------
    // 1. Read the entire stdin payload as a single byte vector.
    // ----------------------------------------------------------------
    // The host writes the payload via `stdin.write_vec(encoded)`, where
    // `encoded` is the canonical wire format documented above.
    let payload: Vec<u8> = sp1_zkvm::io::read_vec();

    // ----------------------------------------------------------------
    // 2. Compute the BLAKE3 transition digest.
    // ----------------------------------------------------------------
    // The digest is BLAKE3(payload || DOMAIN_TAG). It is sound for the
    // trivial-statement use case: any flip of any bit in the payload
    // produces a different digest, so the host's verifier check is a
    // total function of the public inputs.
    let mut hasher = Hasher::new();
    hasher.update(&payload);
    hasher.update(DOMAIN_TAG);
    let digest = hasher.finalize();

    // ----------------------------------------------------------------
    // 3. Commit the public output.
    // ----------------------------------------------------------------
    // `commit_slice` makes the bytes part of the *public values* of the
    // resulting SP1 proof. Anyone with the proof + verifying key can
    // recover this digest without the witness.
    sp1_zkvm::io::commit_slice(digest.as_bytes());
}
