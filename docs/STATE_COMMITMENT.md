# Zekko State Commitment, Genesis, and Signed Block Specification

This document specifies the exact canonical serialization, domain separation tags, BLAKE3 state commitment, block hash, sealer signature, and snapshot format implemented by `zekko-testnet-node`. Any independent implementation can replay a chain from genesis and verify every block byte-for-byte.

All multi-byte integers are encoded in **little-endian (LE)** order. All strings are UTF-8 encoded without a null terminator. All hashes are 32-byte **BLAKE3** digests formatted externally as 64-character lowercase hexadecimal strings.

---

## 1. Domain Separation Tags

All post-quantum hybrid signature envelopes (`HybridEnvelope`) are scoped to the chain's `chain_id` from genesis to prevent cross-chain replay:

| Purpose | Domain Tag |
|---|---|
| User transfers | `{chain_id}:tx:v1` |
| AMM swaps | `{chain_id}:swap:v1` |
| Faucet attestations | `{chain_id}:faucet:v1` |
| Block sealer signatures | `{chain_id}:block:v1` |

For `zekko-testnet-2`, the tags are `zekko-testnet-2:tx:v1`, `zekko-testnet-2:swap:v1`, `zekko-testnet-2:faucet:v1`, and `zekko-testnet-2:block:v1`.

---

## 2. Canonical Genesis & `genesis_hash`

A genesis configuration (`GenesisConfig`) contains:

- `chain_id` (string)
- `chain_name` (string)
- `genesis_timestamp_unix` (u64)
- `faucet_treasury` (`{ address, zko, usdc, wbtc }`)
- `protocol_treasury` (`{ address, zko, usdc, wbtc }`)
- `extra_allocations` (array of `{ address, zko, usdc, wbtc }`, sorted ascending by UTF-8 byte order of `address`)
- `pools` (array of `{ pool_id, token_a, token_b, reserve_a, reserve_b, fee_bps }`, sorted ascending by UTF-8 byte order of `pool_id`)
- `sealer_pubkey` (`null` or `{ scheme, classical_pk_hex, pq_pk_hex, key_id_hex }`)

Canonicalization sorts `extra_allocations` by `address` bytes and `pools` by `pool_id` bytes, then serializes the struct to compact UTF-8 JSON (declaration field order, zero extraneous whitespace):

```text
canonical_genesis_bytes = serde_json_compact(canonicalize(genesis))
genesis_hash            = hex(BLAKE3(canonical_genesis_bytes))
```

`genesis_hash` is exposed via `GET /v1/genesis` and `GET /v1/info`.

### Sealer Identity Pinning

- When `sealer_pubkey` is populated in genesis, both leader and follower nodes strictly reject any block not signed by that exact public key (`scheme`, `classical_pk`, `pq_pk`, and `key_id`).
- When `sealer_pubkey` is `null` (such as the pre-cutover `genesis/zekko-testnet-2.json` template), the leader persists its ML-DSA-65 hybrid sealer keypair in `<data_dir>/sealer.key` (32-byte master seed, Unix permissions `0600`) and commits that public key in block `0`. Followers pin the block `0` sealer public key and reject any subsequent block signed by a different key.

---

## 3. Deterministic State Commitment (`state_root`)

`state_root` commits to the entire post-execution ledger state after applying all transactions and the block reward for a block (and before sealing).

Length-prefixed string encoding helper:

```text
enc_str(s) = (len(s) as u32 LE) || utf8_bytes(s)
```

Empty accounts where `nonce == 0 && zko == 0 && usdc == 0 && wbtc == 0` are excluded so the commitment is invariant to whether zero-state rows exist in storage.

Accounts are sorted strictly ascending by UTF-8 byte order of their canonical Bech32m address (`zk1...`). AMM pools are sorted strictly ascending by UTF-8 byte order of `pool_id`.

```text
BLAKE3(
    b"ZEKKO_STATE_COMMITMENT_v2"          // 25 bytes
 || total_issued_zek (u128 LE)            // 16 bytes
 || total_txs        (u64 LE)             //  8 bytes
 || pq_verified_txs  (u64 LE)             //  8 bytes

 || account_count    (u64 LE)             //  8 bytes (count of non-empty accounts)
 || for each (address, acct) in sorted non-empty accounts:
        enc_str(address)
     || acct.nonce   (u64 LE)             //  8 bytes
     || acct.zko     (u128 LE)            // 16 bytes (base units, zek)
     || acct.usdc    (u128 LE)            // 16 bytes (base units)
     || acct.wbtc    (u128 LE)            // 16 bytes (base units)

 || pool_count       (u64 LE)             //  8 bytes
 || for each (pool_id, pool) in sorted pools:
        enc_str(pool_id)
     || enc_str(pool.token_a)
     || enc_str(pool.token_b)
     || pool.reserve_a  (u128 LE)         // 16 bytes
     || pool.reserve_b  (u128 LE)         // 16 bytes
     || pool.fee_bps    (u16 LE)          //  2 bytes
     || pool.volume_a   (u128 LE)         // 16 bytes
     || pool.swap_count (u64 LE)          //  8 bytes
)
```

Local node telemetry (`last_block_time_ms`, `avg_block_time_ms`, `interval_samples`) and mempool state are intentionally **excluded** from the state commitment.

---

## 4. Transactions Root (`txs_root`)

Each transaction identifier `tx_id` is:

```text
tx_id = hex(BLAKE3(
    b"ZEKKO_TX_ID_v1"
 || envelope.signing_preimage()
 || (len(classical_sig) as u32 LE) || classical_sig
 || (len(pq_sig)        as u32 LE) || pq_sig
))
```

For the ordered list of transactions confirmed in a block:

```text
txs_root = hex(BLAKE3(
    b"ZEKKO_TXS_ROOT_v1"
 || (len(txs) as u64 LE)
 || for each tx in txs: utf8_bytes(tx.tx_id)
))
```

---

## 5. Block Hash & Sealer Signature

```text
block_hash = hex(BLAKE3(
    b"ZEKKO_BLOCK_HASH_v2"
 || height         (u64 LE)
 || utf8_bytes(prev_hash)      // 64 lowercase hex chars (genesis: 64 '0's)
 || utf8_bytes(state_root)     // 64 lowercase hex chars
 || utf8_bytes(txs_root)       // 64 lowercase hex chars
 || timestamp_unix (u64 LE)
 || tx_count       (u64 LE)
))
```

Every sealed block attaches two fields to `BlockSummary` (exposed in `/v1/blocks`, `/v1/blocks/:height`, and `/v1/sync/blocks`):

- `sealer_pubkey`: lowercase hex encoding of `scheme.id() (1 byte) || classical_pk || pq_pk`.
- `sealer_sig`: a `HybridEnvelope` signed with domain `"{chain_id}:block:v1"` and payload equal to `utf8_bytes(block_hash)`.

---

## 6. Determinism & Follower Verification Rules

When replaying a block at height `H` (from `/v1/sync/blocks` or snapshot `import`), a verifier checks atomically inside a single `redb` write transaction:

1. `height == local_height + 1` and `prev_hash == local_tip_hash` (for height `0`, `prev_hash == 0x00..00` and `txs` is empty).
2. `sealer_pubkey` and `sealer_sig` are present, use a post-quantum scheme, carry domain `"{chain_id}:block:v1"`, have payload equal to `block.hash`, pass full classical + FIPS 204 ML-DSA verification, match each other, and match the pinned genesis sealer public key.
3. `len(txs) == header.tx_count` and PQ-verified count matches `header.pq_tx_count`.
4. Every transaction in order:
   - `tx_id` equals recomputed `compute_tx_id(tx.envelope)` and has not been seen earlier in the block or ledger.
   - `tx.envelope` passes full hybrid PQ signature verification under the chain's domain tag.
   - Expiration (`expires_at_unix`) is checked against `block.timestamp_unix`, never wall-clock time.
   - Record fields match signed envelope payload fields.
   - Transfer, faucet, and constant-product AMM swap execution uses exact `u128` / 256-bit `mul_div_u128` integer arithmetic with zero floating-point operations and zero randomness.
5. `block_reward_zek` equals `min(block_reward_for_height(H), MAX_SUPPLY_ZEK - total_issued_so_far)`.
6. Recomputed `state_root` equals `header.state_root` and recomputed `block_hash` equals `header.hash`.

If **any** check fails, the `redb` write transaction is aborted and no state is written.

---

## 7. Snapshot Format (`.jsonl`)

Snapshots exported via `zekko-testnet-node export --data-dir <dir> --out <path>` use UTF-8 newline-delimited JSON:

- Line 1: `{"type":"genesis","genesis":{...GenesisConfig...},"genesis_hash":"<64-hex>"}`
- Lines `2..N`: `{"type":"block","block":{...BlockDetail...}}` in strictly ascending height order starting at height `0`.

`zekko-testnet-node import --data-dir <dir> --in <path>` stages a fresh temporary `redb`, verifies line 1's `genesis_hash`, runs `apply_genesis_block` on height `0` and `apply_verified_block` on every subsequent block, and moves `testnet.redb` into `<data_dir>` only after every block passes verification.
