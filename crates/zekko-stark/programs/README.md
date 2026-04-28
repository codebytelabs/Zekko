# SP1 Guest Programs

Each subdirectory here is an **isolated cargo workspace** containing an SP1
guest program (a RISC-V ELF that runs inside the SP1 zkVM). They are not
part of the main Zekko workspace because:

1. They depend on `sp1-zkvm`, which only compiles for the
   `riscv32im-succinct-zkvm-elf` target.
2. The SP1 toolchain (`cargo-prove`) is a heavyweight install
   (~2 GB toolchain artefacts) that we do not want to force on every Zekko
   contributor.

The host crate (`zekko-stark`, when built with `--features sp1-real`)
loads the compiled ELF via `include_bytes!` and feeds it into
`sp1_sdk::ProverClient` to produce / verify real STARK proofs.

---

## blake3-transition

Trivial state-transition program used by the **C2 milestone** of Zekko's
STARK integration to prove that the end-to-end SP1 wiring works.

### What it proves

> Given the public inputs `(height, parent_hash, pre_state_root,
> txs_root)` encoded as the `Statement` wire format, the BLAKE3 digest of
> the canonical concatenation equals the public commitment
> `transition_digest`.

This is intentionally trivial: the goal is to validate the
**plumbing**, not the cryptography. Production block proofs will replace
the body of `main()` with a real state-transition circuit; the I/O
contract stays the same.

### Building the ELF

You need the SP1 toolchain (one-time install):

```sh
curl -L https://sp1.succinct.xyz | bash
sp1up
```

Then, from the repo root:

```sh
./scripts/build-sp1-elf.sh
```

This produces:

```
crates/zekko-stark/programs/blake3-transition/elf/blake3-transition.elf
```

which is what `zekko-stark`'s `build.rs` looks for. The ELF is small
(~50 KB) and is checked into git so downstream developers don't need
`cargo-prove` to use the real prover.

### Verifying the ELF

```sh
sha256sum crates/zekko-stark/programs/blake3-transition/elf/blake3-transition.elf
```

The digest is committed to `elf/blake3-transition.elf.sha256`. When the
guest source changes, regenerate both files atomically.

---

## Adding a new guest program

1. Copy `blake3-transition/` to the new program's directory.
2. Update `name` in its `Cargo.toml`.
3. Edit `src/main.rs` to implement the new statement.
4. Add a corresponding host-side `Statement` builder in
   `crates/zekko-stark/src/lib.rs` (mirror `encode_stdin` exactly).
5. Update `scripts/build-sp1-elf.sh` to also compile the new program.
