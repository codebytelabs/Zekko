# If zekko.network Goes Away

> Mirrors [`/docs/if-zekko-disappears`](https://zekko.network/docs/if-zekko-disappears).
> Plain-language explanation first, technical details after.

## The Short Answer

If the `zekko.network` website goes offline tomorrow, **your keys stay yours**. Your **24 recovery words** (shipped in `zekko-testnet-2` alongside legacy 64-character hex seed restore and the `zekko-wallet` Rust CLI) derive the exact same `zk1...` address offline with zero server access.

**Honest disclosure:** Block production is **single-operator today**. If Zekko shuts down its block sealer before Wave 3 multi-sealer PoA ships, **new blocks stop being produced** until another sealer is authorized. Your keys and verified `zekko-testnet-2` chain history survive independently.

## 1. Your Keys Work Offline (24 Recovery Words)

In **Zekko Wallet (this browser)**, your **wallet password** only encrypts the wallet stored inside that one browser profile. It is not a cloud account. Your real backup is your **24 recovery words** (BIP-39 English, 256-bit entropy mapped directly to the existing 32-byte master seed).

- Keep your **24 recovery words** (or legacy 64-character hex seed) safe offline. Any compatible wallet or CLI derives the exact same `zk1...` address.
- If you lose your recovery words and clear browser storage, nobody (including Zekko) can recover your keys.
- Key derivation is deterministic and open source: `zekko-crypto` (Rust) and `@zekko/pq-sdk` (TypeScript/WASM) use identical domain-separated BLAKE3 KDF contexts (`zekko-pq-v1 classical-key` and `zekko-pq-v1 mldsa-key`).
- A standalone Rust CLI (`zekko-wallet`, shipped in `crates/zekko-wallet`) adds 24 recovery words, an Argon2id + AES-256-GCM keystore, and offline signing so you do not need a browser.
- Independent wallet options include:
  - **`zekko-wallet` CLI** (`crates/zekko-wallet`): offline Rust wallet using 24 recovery words and an Argon2id + AES-256-GCM keystore.
  - **Chrome MV3 Extension** (`apps/wallet-extension`): local browser-extension signing using your 24 recovery words with zero network requests (`connect-src 'none'`).
  - **`@zekko/snap` MetaMask Flask Snap** (`packages/zekko-snap`): Developer Preview running pure-Rust FIPS 204 ML-DSA-65 WASM inside MetaMask's SES sandbox with zero network permissions, deriving keys from MetaMask's `snap_getEntropy` (public `snaps.metamask.io` listing pending third-party audit).

```ts
import { initPqSdk, deriveKeypairFromSeed } from '@zekko/pq-sdk';

await initPqSdk();
// 32-byte seed decoded from your 24 recovery words (or legacy 64-char hex seed)
const kp = deriveKeypairFromSeed('hybrid-ed25519-mldsa65', seedHex);
console.log('Key ID:', kp.keyIdHex);
```

## 2. Run an Independent Verifying Follower Node

> **Shipped in `zekko-testnet-2`:** Verifying follower mode (`ZEKKO_FOLLOW_URL`), published `genesis/zekko-testnet-2.json`, signed blocks, deterministic BLAKE3 state commitments ([`docs/STATE_COMMITMENT.md`](./STATE_COMMITMENT.md)), and offline snapshot `export`/`import` are shipped and verified in [`docs/KILL_SWITCH_DRILL.md`](./KILL_SWITCH_DRILL.md).

With `zekko-testnet-2`, anyone can pull blocks from a leader (or import a published snapshot) and verify every step locally instead of trusting the website:

1. Check the sealer signature on each block against the live `zekko-testnet-2` sealer key (genesis hash `72e31b20f2d52a4a107baaf4d0addc9f0bd9981b499a3278b519992dd8506485`, block `#0` `sealer_pubkey` fingerprint `1431ddac74ab106c2c6da872a5842adadf17885f39c9fa40dd3524f03db6d888...` from `/v1/genesis` and `/v1/blocks/0`).
2. Check `prev_hash` linkage from the genesis hash to the latest block.
3. Verify every transaction envelope signature (both classical and ML-DSA legs).
4. Deterministically re-execute faucet, transfer, and swap transitions.
5. Confirm the resulting state commitment matches the block header, rejecting any mismatch.

```bash
# Run a verifying follower node against a leader RPC
ZEKKO_LISTEN=127.0.0.1:26657 \
ZEKKO_DATA_DIR=./zekko-follower-data \
ZEKKO_GENESIS_PATH=./genesis/zekko-testnet-2.json \
ZEKKO_FOLLOW_URL=https://testnet-rpc.zekko.network \
  cargo run --locked -p zekko-testnet-node

# Export offline (works on leader OR follower data dirs with no sealer.key)
zekko-testnet-node export --data-dir ./zekko-follower-data --out chain.jsonl

# Verify and import into a fresh directory
zekko-testnet-node import --data-dir ./zekko-restored --in chain.jsonl

# Standalone offline CLI wallet (create 24 words, inspect address, sign offline)
cargo run --locked -p zekko-wallet -- new
cargo run --locked -p zekko-wallet -- address
```

See [`docs/KILL_SWITCH_DRILL.md`](./KILL_SWITCH_DRILL.md) to reproduce the full offline kill-switch drill (`scripts/drill/kill_switch_drill.mjs`) and [`docs/BENCHMARKS_NETWORK.md`](./BENCHMARKS_NETWORK.md) for measured single-node loopback load results.

## 3. Point Any Wallet or RPC Client at Your Own Node

The web app (`apps/web`) is open source under `MIT OR Apache-2.0`. You do not have to rely on `zekko.network` to read balances or inspect transactions once you have a local or community node URL.

```bash
# Query your own node directly (default port 26657)
curl -s http://127.0.0.1:26657/health | jq
curl -s http://127.0.0.1:26657/v1/address/zk1youraddresshere | jq

# Run apps/web locally against your node
cd apps/web && NEXT_PUBLIC_ZEKKO_RPC_URL=http://127.0.0.1:26657 npm run dev
```

Follower nodes serve the same read endpoints (`/health`, `/v1/info`, `/v1/blocks`, `/v1/address/:addr`, `POST /rpc` read calls) and reject `POST` write transactions with an error pointing at the active leader while block production remains single-operator.

## 4. What Survives Today vs. What Depends on the Operator

| Thing you care about | With `zekko-testnet-2` today (single operator) | After Wave 3 multi-sealer PoA |
|---|---|---|
| Your keys & `zk1...` address | Survives offline via your 24 recovery words, legacy 64-hex seed, `zekko-wallet` CLI, Chrome MV3 Extension, or MetaMask Flask with `@zekko/snap` (derived from `snap_getEntropy`). | Same. |
| Verified chain history | Survives via verifying followers and exported snapshots (`genesis/zekko-testnet-2.json`). | Same. |
| Reading balances via RPC | Any verifying follower serves identical read RPC. | Same. |
| Producing new blocks (liveness) | Stops if the single operator goes offline (`HTTP 409` on follower writes). | Multi-sealer PoA planned in Wave 3 so multiple authorized sealers keep blocks moving. |
| Web UI (`zekko.network`) | Hosted site goes down, but source stays open to self-host alongside `zekko-wallet` CLI, Chrome MV3 Extension, and `@zekko/snap` (MetaMask Flask). | Same. |

## Technical Details & Further Reading

- Cryptographic primitives: pure-Rust `fips204` (ML-DSA-44/65/87), `ed25519-dalek`, `k256` (secp256k1 canonical low-S), and `blake3`.
- Wire format: `ZEKKO_ENV_V1` (`HybridEnvelope`) with public-key-bound preimages and a strict `2 MiB` decode cap.
- Address encoding: Bech32m with HRP `"zk"` (`zk1...`) over the 32-byte `ZEKKO_HYBRID_ID_v1` key digest.
- Cross-language test vectors: `test-vectors/hybrid_envelope_v1.json` locks deterministic Rust and TypeScript/WASM agreement.
- See also: [`docs/STATE_COMMITMENT.md`](./STATE_COMMITMENT.md), [`docs/BENCHMARKS_NETWORK.md`](./BENCHMARKS_NETWORK.md), [`docs/KILL_SWITCH_DRILL.md`](./KILL_SWITCH_DRILL.md), `/docs/what-zekko-is` ("What Zekko Is (and Is Not)"), `STATUS.md`, and `SECURITY.md`.
