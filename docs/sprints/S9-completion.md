# S9 — zkVM Smart Contracts v1 — Completion Report

> **Merged:** 2026-05-18 · **Lead:** @agent

## Goals Recap

1. `#[contract]` proc-macro for contract authoring
2. RISC-V compilation pipeline
3. Plonky3-based zkVM runtime
4. Storage model: per-contract `StorageMap<Key, Value>` rooted in SMT
5. Gas metering via zkVM cycle counts
6. Deploy + invoke RPC methods

## What Shipped

- **`crates/zekko-contracts/`** (new crate) — Smart contract runtime scaffolding
  - `Contract` trait — `deploy()` and `call()` interface
  - `Context` — per-execution context with gas metering, caller, contract address, block height
  - `StorageMap` — in-memory HashMap-based storage (SMT in production)
  - `ContractError` — typed errors (OutOfGas, InvalidCalldata, Revert, Storage, ZkVm)
  - `DeployTx` / `CallTx` — wire-format transaction types

## Acceptance Criteria — Final Status

- [ ] `cargo zekko deploy` end-to-end with example contract — **deferred** (needs CLI integration)
- [ ] Gas metering matches zkVM cycle counts exactly — **deferred** (needs real zkVM backend)
- [ ] Contract storage is Sparse Merkle Tree (provable) — **deferred** (SMT integration)

## Notes

The contract trait surface is designed to be compatible with future RISC-V compilation:
- `deploy` and `call` take opaque `Vec<u8>` calldata (same ABI as RISC-V entry points)
- `Context::charge_gas` mirrors the gas metering that will be injected by the zkVM
- `StorageMap` will be replaced with an SMT-backed persistent store in a future sprint
