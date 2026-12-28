// SPDX-License-Identifier: MIT OR Apache-2.0
import type { DocGuide } from './types';

export const HONESTY_DOC_GUIDES: readonly DocGuide[] = [
  {
    slug: 'what-zekko-is',
    title: 'What Zekko Is (and Is Not)',
    shortTitle: 'What Zekko Is',
    category: 'Getting Started',
    summary:
      'A direct truth table covering post-quantum signatures, privacy, EVM compatibility, audit status, benchmarks, and consensus.',
    readingTime: '4 min read',
    sourcePath: 'docs/plans/ZEKKO_SOVEREIGNTY_UX_MASTER_PLAN.md',
    keywords: [
      'honesty',
      'truth table',
      'privacy',
      'zk-snark',
      'evm',
      'metamask',
      'audit',
      'tps',
      'consensus',
      'single-operator',
      'roadmap',
    ],
    sections: [
      {
        id: 'short-positioning',
        heading: 'The Short Summary',
        blocks: [
          {
            type: 'callout',
            tone: 'info',
            title: 'Current Reality',
            text: 'Zekko is an open-source **post-quantum signature toolkit and offline scanner**, plus a **public reference testnet** operated for testing and evaluation. One operator seals blocks today. Multi-sealer PoA is planned next. No privacy features exist. Not audited.',
          },
          {
            type: 'paragraph',
            text: 'This page exists so you do not have to guess what ships today versus what is planned. If you need production custody, private transactions, native EVM execution, listed MetaMask support (Flask Developer Preview only), or a decentralized validator set right now, Zekko does not provide those today.',
          },
        ],
      },
      {
        id: 'truth-table',
        heading: 'Capability Truth Table',
        blocks: [
          {
            type: 'table',
            caption: 'Verified status as of the current developer preview',
            headers: ['Area', 'Status', 'Plain-Language Fact'],
            rows: [
              [
                'Post-quantum signatures (NIST FIPS 204 ML-DSA-65 hybrid)',
                'YES',
                'Implemented in pure Rust (zero C-FFI), browser WebAssembly (`@zekko/pq-sdk`), and an offline CycloneDX 1.6 CBOM + SARIF 2.1.0 scanner (`zekko-scan`). Hybrid envelopes verify with AND semantics: both the classical signature and ML-DSA must pass.',
              ],
              [
                'Privacy / shielded transactions (Zcash / Monero / zk-SNARKs)',
                'NO',
                'No privacy or zero-knowledge proof code exists. `zekko-types` contains unimplemented placeholder variants only (`Shielded`, `Shield`, `Spend`). Groth16 and PLONK SNARKs rely on elliptic curves and are not quantum-safe. Hash-based STARK privacy is a future research track only.',
              ],
              [
                'EVM / MetaMask compatibility',
                'NO (SNAP PREVIEW)',
                "NO native EVM execution. Raw MetaMask cannot sign ML-DSA-65 on its own. However, Zekko ships `@zekko/snap` (Developer Preview on MetaMask Flask), which runs Zekko's FIPS 204 ML-DSA-65 WASM inside MetaMask's sandbox with zero network permissions; public `snaps.metamask.io` directory listing requires a third-party audit.",
              ],
              [
                'Independent third-party security audit',
                'PENDING',
                'No independent third-party cryptographic or protocol audit has been completed. ML-DSA is standardized in NIST FIPS 204, but Zekko is not a FIPS-validated module. Do not use for production custody, real assets, or customer secrets.',
              ],
              [
                'Network TPS / throughput claims',
                'SINGLE-NODE MEASURED',
                'Single local loopback node (`zekko-testnet-2`, Apple M3 Pro, 10 senders, `2s` active sealer): `485.44 tx/s` transfers and `268.00 tx/s` AMM swaps (`docs/BENCHMARKS_NETWORK.md`). Not multi-validator WAN consensus TPS. Standalone signature verify: `114.63 µs` native, `162.00 µs` WASM (`docs/BENCHMARKS_PQ.md`).',
              ],
              [
                'Decentralized / immutable consensus',
                'NOT YET',
                'Not immutable and not decentralized today. `zekko-testnet-2` ships signed blocks, deterministic BLAKE3 state commitments (`docs/STATE_COMMITMENT.md`), published `genesis/zekko-testnet-2.json`, snapshot `export`/`import`, and verifying follower mode (`ZEKKO_FOLLOW_URL`), but block production remains single-operator until Wave 3 multi-sealer PoA.',
              ],
            ],
          },
        ],
      },
      {
        id: 'measured-vs-unmeasured',
        heading: 'What We Have Measured (and What We Have Not)',
        blocks: [
          {
            type: 'list',
            items: [
              '**Measured locally:** `HybridEd25519MlDsa65` verifies in `114.63 µs` native (`~8,702` envelopes/sec on one Apple M3 Pro core) and `162.00 µs` in Node.js WASM (`246.36 KiB` gzipped bundle). These numbers cover standalone signature verification only, not network TPS.',
              '**Measured in source checks:** `0 unsafe` blocks across core Rust crates (`#![deny(unsafe_code)]`), plus `cargo audit`, `cargo deny`, `gitleaks`, and fuzz targets.',
              '**Measured on single local loopback node (`docs/BENCHMARKS_NETWORK.md`):** `485.44 tx/s` sustained transfers (2,000 txs, 2 blocks) and `268.00 tx/s` AMM swaps (500 txs, 1 block) on Apple M3 Pro (`2s` active sealer, 10 senders). **Not** multi-validator WAN consensus TPS.',
              '**Verified in kill-switch drill (`docs/KILL_SWITCH_DRILL.md`):** With `zekko.network` unused and the leader killed via `SIGKILL`, 24-word recovery, follower reads, WASM signature re-verification, and snapshot `export`/`import` all pass offline.',
              '**Not measured / not completed:** Multi-validator WAN consensus throughput, P2P gossip overhead, independent cryptographic audit, or FIPS module validation.',
            ],
          },
          {
            type: 'paragraph',
            text: 'See [Benchmarks & KAT](/docs/benchmarks-and-kat) for full tables and reproduction commands, and [Security & Audit](/docs/security-and-audit) for hardening controls and disclosure policy.',
          },
        ],
      },
      {
        id: 'wallet-and-keys',
        heading: 'How Wallets and Backups Work',
        blocks: [
          {
            type: 'paragraph',
            text: 'The built-in browser wallet is named **Zekko Wallet (this browser)**. It keeps your keys encrypted in local browser storage and never sends private keys to the testnet RPC node.',
          },
          {
            type: 'list',
            items: [
              '**Wallet password:** Encrypts your wallet on this device only (minimum 12 characters in the new wallet flow).',
              '**24 recovery words:** Your real backup (shipped in `zekko-testnet-2` alongside legacy 64-character hex seed restore and the `zekko-wallet` Rust CLI). If you lose your 24 recovery words and clear this browser, funds are gone.',
              '**Default account type:** Ed25519 + ML-DSA-65. Other signature options live under Advanced settings.',
              '**Three wallet paths on `/wallet`:** Browser Web Wallet (24 recovery words), MetaMask Snap (Flask Developer Preview via `@zekko/snap`), and Native Zekko Wallets (Chrome MV3 Extension + `zekko-wallet` CLI).',
              "**MetaMask Snap (Developer Preview):** Raw MetaMask cannot natively sign ML-DSA-65. Zekko ships `@zekko/snap` for MetaMask Flask only, running pure-Rust FIPS 204 ML-DSA-65 WASM inside MetaMask's SES sandbox with zero network permissions. Public `snaps.metamask.io` listing requires a third-party audit.",
            ],
          },
        ],
      },
      {
        id: 'roadmap',
        heading: 'Planned Roadmap (Not Shipped Yet)',
        blocks: [
          {
            type: 'table',
            headers: ['Wave', 'Planned Scope', 'Status'],
            rows: [
              [
                'Wave 1 (shipped)',
                'Signed blocks, published `genesis/zekko-testnet-2.json`, real BLAKE3 state commitment (`docs/STATE_COMMITMENT.md`), verifying follower mode (`ZEKKO_FOLLOW_URL`), snapshot export/import, 24 recovery words, and honesty docs.',
                'Shipped',
              ],
              [
                'Wave 2 (shipped)',
                '`zekko-wallet` Rust CLI (offline signing, Argon2id keystore), `zekko-testnet-2` cutover live on Railway leader (`https://testnet-rpc.zekko.network`) and Stockholm VM7 verifying follower (`https://vm7-rpc.zekko.network`), honest single-node load benchmarks (`docs/BENCHMARKS_NETWORK.md`), and kill-switch drill (`docs/KILL_SWITCH_DRILL.md`).',
                'Shipped',
              ],
              [
                'Wave 3 (planned)',
                'Rotating multi-sealer PoA consensus for liveness, grant-funded third-party security audit, public `snaps.metamask.io` listing for `@zekko/snap` (requires audit), and hash-based STARK privacy research spike.',
                'Research / planned',
              ],
            ],
          },
        ],
      },
      {
        id: 'verify-yourself',
        heading: 'Verify Everything Yourself',
        blocks: [
          {
            type: 'list',
            items: [
              'Read [If zekko.network Goes Away](/docs/if-zekko-disappears) for key recovery and follower verification steps.',
              'Inspect the offline scanner in [CBOM Scanner](/docs/cbom-scanner) or run it with zero network access.',
              'Check live test-node health on [Status](/status) and remember test assets have no monetary value.',
            ],
          },
        ],
      },
    ],
  },
  {
    slug: 'if-zekko-disappears',
    title: 'If zekko.network Goes Away',
    shortTitle: 'If zekko.network Goes Away',
    category: 'Getting Started',
    summary:
      'Plain-language guide to keeping your keys, verifying chain history independently, and understanding what still depends on a single operator today.',
    readingTime: '5 min read',
    sourcePath: 'docs/IF_ZEKKO_DISAPPEARS.md',
    keywords: [
      'sovereignty',
      'recovery',
      '24 recovery words',
      'bip-39',
      'follower',
      'ZEKKO_FOLLOW_URL',
      'genesis',
      'snapshot',
      'single-operator',
      'offline',
      'self-host',
    ],
    sections: [
      {
        id: 'plain-language',
        heading: 'The Short Answer (Plain Language First)',
        blocks: [
          {
            type: 'paragraph',
            text: 'If the `zekko.network` website goes offline tomorrow, **your keys stay yours**. Your **24 recovery words** (shipped in `zekko-testnet-2` alongside legacy 64-character hex seed restore and the `zekko-wallet` Rust CLI) derive the exact same `zk1...` address offline with zero server access.',
          },
          {
            type: 'callout',
            tone: 'warning',
            title: 'Honest Disclosure: Single-Operator Block Production Today',
            text: 'Block production is **single-operator today**. If Zekko shuts down its block sealer before Wave 3 multi-sealer PoA ships, **new blocks stop being produced** until another sealer is authorized. Your keys and verified `zekko-testnet-2` chain history survive independently.',
          },
          {
            type: 'paragraph',
            text: 'This guide explains four things in plain terms: how your backup works, how to run a verifying follower node once `zekko-testnet-2` rolls out, how to point wallets or scripts at your own node, and what still depends on the operator right now.',
          },
        ],
      },
      {
        id: 'your-keys',
        heading: '1. Your Keys Work Offline (24 Recovery Words)',
        blocks: [
          {
            type: 'paragraph',
            text: 'In **Zekko Wallet (this browser)**, your **wallet password** only encrypts the wallet stored inside that one browser profile. It is not a cloud account. Your real backup is your **24 recovery words** (BIP-39 English, 256-bit entropy mapped directly to the existing 32-byte master seed).',
          },
          {
            type: 'list',
            items: [
              'If you keep your **24 recovery words** (or legacy 64-character hex seed), you can recreate the exact same `zk1...` address offline in any compatible wallet or CLI.',
              'If you lose your recovery words and clear browser storage, nobody (including Zekko) can recover your keys.',
              'Key derivation is deterministic and open source: `zekko-crypto` (Rust) and `@zekko/pq-sdk` (TypeScript/WASM) use the same domain-separated BLAKE3 KDF contexts (`zekko-pq-v1 classical-key` and `zekko-pq-v1 mldsa-key`).',
              'A standalone Rust CLI (`zekko-wallet` with 24 recovery words, Argon2id + AES-256-GCM keystore, and offline signing) is now shipped in `crates/zekko-wallet` so you do not need a browser at all.',
              'Independent wallet options include the `zekko-wallet` CLI (`crates/zekko-wallet`), the Chrome MV3 Extension (`apps/wallet-extension`), and `@zekko/snap` (MetaMask Flask Developer Preview in `packages/zekko-snap`). The CLI and Chrome Extension use your 24 recovery words directly; `@zekko/snap` derives deterministically inside MetaMask from `snap_getEntropy` with zero network permissions.',
            ],
          },
          {
            type: 'code',
            language: 'typescript',
            filename: 'offline-derive.ts',
            code: `import { initPqSdk, deriveKeypairFromSeed } from '@zekko/pq-sdk';

await initPqSdk();
// 32-byte seed decoded from your 24 recovery words (or legacy 64-char hex seed)
const kp = deriveKeypairFromSeed('hybrid-ed25519-mldsa65', seedHex);
console.log('Key ID:', kp.keyIdHex);`,
          },
        ],
      },
      {
        id: 'follower-node',
        heading: '2. Run an Independent Verifying Follower Node',
        blocks: [
          {
            type: 'callout',
            tone: 'info',
            title: 'Shipped in zekko-testnet-2',
            text: 'Verifying follower mode (`ZEKKO_FOLLOW_URL`), published `genesis/zekko-testnet-2.json`, signed blocks, deterministic BLAKE3 state commitments (`docs/STATE_COMMITMENT.md`), and offline snapshot `export`/`import` are **shipped in `zekko-testnet-2`** and tested end-to-end in `docs/KILL_SWITCH_DRILL.md`.',
          },
          {
            type: 'paragraph',
            text: 'With `zekko-testnet-2`, anyone can pull blocks from a leader (or import a published snapshot) and verify every step locally instead of trusting the website:',
          },
          {
            type: 'list',
            items: [
              'Check the sealer signature on each block against the live `zekko-testnet-2` sealer key (genesis hash `72e31b20f2d52a4a107baaf4d0addc9f0bd9981b499a3278b519992dd8506485`, block `#0` `sealer_pubkey` fingerprint `1431ddac74ab106c2c6da872a5842adadf17885f39c9fa40dd3524f03db6d888...` from `/v1/genesis` and `/v1/blocks/0`).',
              'Check `prev_hash` linkage from the genesis hash to the latest block.',
              'Verify every transaction envelope signature (both classical and ML-DSA legs).',
              'Deterministically re-execute faucet, transfer, and swap transitions.',
              'Confirm the resulting state commitment matches the block header, rejecting any mismatch.',
            ],
          },
          {
            type: 'code',
            language: 'bash',
            filename: 'run-follower.sh',
            code: `# Run a verifying follower node against a leader RPC
ZEKKO_LISTEN=127.0.0.1:26657 \\
ZEKKO_DATA_DIR=./zekko-follower-data \\
ZEKKO_GENESIS_PATH=./genesis/zekko-testnet-2.json \\
ZEKKO_FOLLOW_URL=https://testnet-rpc.zekko.network \\
  cargo run --locked -p zekko-testnet-node

# Export offline (works on leader OR follower data dirs with no sealer.key)
zekko-testnet-node export --data-dir ./zekko-follower-data --out chain.jsonl

# Verify and import into a fresh directory
zekko-testnet-node import --data-dir ./zekko-restored --in chain.jsonl

# Standalone offline CLI wallet (create 24 words, sign offline, inspect address)
cargo run --locked -p zekko-wallet -- new
cargo run --locked -p zekko-wallet -- address`,
          },
          {
            type: 'paragraph',
            text: 'See `docs/KILL_SWITCH_DRILL.md` to reproduce the offline kill-switch drill (`scripts/drill/kill_switch_drill.mjs`) and `docs/BENCHMARKS_NETWORK.md` for measured single-node loopback load results.',
          },
        ],
      },
      {
        id: 'point-your-client',
        heading: '3. Point Any Wallet or RPC Client at Your Own Node',
        blocks: [
          {
            type: 'paragraph',
            text: 'The web interface (`apps/web`) is open source under `MIT OR Apache-2.0`. You never have to rely on `zekko.network` to read balances or inspect transactions once you have a local or community node URL.',
          },
          {
            type: 'code',
            language: 'bash',
            filename: 'use-own-node.sh',
            code: `# Query your own node directly (default port 26657)
curl -s http://127.0.0.1:26657/health | jq
curl -s http://127.0.0.1:26657/v1/address/zk1youraddresshere | jq

# Run apps/web locally against your node
cd apps/web && NEXT_PUBLIC_ZEKKO_RPC_URL=http://127.0.0.1:26657 npm run dev`,
          },
          {
            type: 'paragraph',
            text: 'Follower nodes serve the same read endpoints (`/health`, `/v1/info`, `/v1/blocks`, `/v1/address/:addr`, `POST /rpc` read calls) and reject `POST` write transactions with an error pointing at the active leader while block production remains single-operator.',
          },
        ],
      },
      {
        id: 'operator-honesty',
        heading: '4. What Survives Today vs. What Depends on the Operator',
        blocks: [
          {
            type: 'table',
            headers: ['Thing you care about', 'With zekko-testnet-2 today (single operator)', 'After Wave 3 multi-sealer PoA'],
            rows: [
              [
                'Your keys & `zk1...` address',
                'Survives offline via your 24 recovery words, legacy 64-hex seed, `zekko-wallet` CLI, Chrome MV3 Extension, or MetaMask Flask with `@zekko/snap` (derived from `snap_getEntropy`).',
                'Same.',
              ],
              [
                'Verified chain history',
                'Survives via verifying followers and exported snapshots (`genesis/zekko-testnet-2.json`).',
                'Same.',
              ],
              [
                'Reading balances via RPC',
                'Any verifying follower serves identical read RPC.',
                'Same.',
              ],
              [
                'Producing new blocks (liveness)',
                'Stops if the single operator goes offline (`HTTP 409` on follower writes).',
                'Multi-sealer PoA planned in Wave 3 so multiple authorized sealers keep blocks moving.',
              ],
              [
                'Web UI (`zekko.network`)',
                'Hosted site goes down, but source stays open to self-host alongside `zekko-wallet` CLI, Chrome MV3 Extension, and `@zekko/snap` (MetaMask Flask).',
                'Same.',
              ],
            ],
          },
        ],
      },
      {
        id: 'technical-details',
        heading: 'Technical Details & Further Reading',
        blocks: [
          {
            type: 'list',
            items: [
              'Cryptographic primitives: pure-Rust `fips204` (ML-DSA-44/65/87), `ed25519-dalek`, `k256` (secp256k1 canonical low-S), and `blake3`.',
              'Wire format: `ZEKKO_ENV_V1` (`HybridEnvelope`) with public-key-bound preimages and strict `2 MiB` decode cap. See [Architecture](/docs/architecture).',
              'Address encoding: Bech32m with HRP `"zk"` (`zk1...`) over the 32-byte `ZEKKO_HYBRID_ID_v1` key digest.',
              'Cross-language test vectors: `test-vectors/hybrid_envelope_v1.json` locks deterministic Rust and TypeScript/WASM agreement.',
              'Repo mirror of this guide: `docs/IF_ZEKKO_DISAPPEARS.md`. See also [What Zekko Is (and Is Not)](/docs/what-zekko-is).',
            ],
          },
        ],
      },
    ],
  },
];
