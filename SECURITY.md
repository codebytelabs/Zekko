# Security Policy

Thank you for helping keep Zekko and its users safe.

## Supported Versions

Zekko is **pre-mainnet, devnet-only software**. Security updates are applied to the latest `main` branch and the most recent tagged release.

| Version       | Status            | Security fixes |
|---------------|-------------------|----------------|
| `main`        | active devnet     | yes            |
| Latest tag    | active devnet     | yes            |
| Older tags    | not supported     | no             |

There is no production mainnet, no token, and no financial value secured by this software at this time. Once a public testnet (and eventually mainnet) is launched, this policy will be revised and a formal bug bounty program announced.

## Reporting a Vulnerability

**Do not open a public GitHub issue or pull request for a suspected vulnerability.**

Please email **`security@zekko.org`** with:

- A clear description of the issue.
- Steps to reproduce, ideally with a minimal proof-of-concept (commit hash, command line, expected vs. observed behaviour).
- Affected modules / crates.
- Your assessment of impact and severity.
- Optional: any suggested mitigation or fix.

You may encrypt your report with our PGP key — published at <https://zekko.org/.well-known/security.txt> once the public website is live (placeholder pending the move from devnet).

### What to expect

- **Acknowledgement** within 48 hours (best effort while pre-mainnet).
- **Initial triage** within 7 days, including a severity assessment using CVSS 3.1.
- **Coordinated disclosure**: we'll work with you on a timeline and credit you in the changelog and security advisory if you wish.
- We do **not** currently offer monetary bounties; once mainnet launches a formal program will be put in place.

## Scope

In scope:

- All crates under `crates/` (consensus, ledger, mempool, p2p, rpc, stark, zkvm, prover-market, types, crypto, node, cli, sdk).
- Provided devnet operator tooling under `scripts/`.
- The reference Docker stack (`docker-compose.devnet.yml`, `Dockerfile`).
- The bundled wallets and explorer UIs.

Out of scope (please do not file these as security issues):

- Vulnerabilities in third-party dependencies that are already publicly tracked (`cargo audit` advisories).
- Issues that require physical access to the operator's machine or compromised CI credentials.
- Theoretical attacks on stubbed components (e.g. the BLAKE3 placeholder STARK prover) that no longer apply once the real SP1 backend lands.
- Findings purely about devnet ergonomics, log verbosity, or rate-limiting (file a normal issue instead).

## Hardening commitments

Zekko maintains the following defensive practices on `main`:

- `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test --workspace` are required CI gates.
- `cargo audit` runs on every PR.
- Cryptographic primitives (`zekko-crypto`, address scheme, signature paths) require dual review under `CODEOWNERS`.
- Monetary policy invariants in `zekko-ledger` are property-tested.
- All commits are PR-reviewed; direct push to `main` is not permitted.

We welcome reports that identify weaknesses in any of these processes themselves.
