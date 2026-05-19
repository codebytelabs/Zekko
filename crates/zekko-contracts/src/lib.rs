//! zkVM Smart Contract Runtime (S9).
//!
//! Developers write `impl Contract for MyContract` and the runtime
//! handles RISC-V compilation, gas metering, and Plonky3 proof generation.
//!
//! **Status:** scaffold — the trait surface is stable; the zkVM back-end
//! (RISC-V compilation + Plonky3 AIR) lands in a future sprint.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use zekko_types::{Address, Amount};

// ---------------------------------------------------------------------------
// Contract trait
// ---------------------------------------------------------------------------

/// A smart contract that can be deployed and called on the zkVM.
pub trait Contract: Send + Sync {
    /// Deploy the contract with constructor `calldata`.
    fn deploy(&mut self, ctx: &mut Context, calldata: Vec<u8>) -> Result<Vec<u8>, ContractError>;

    /// Call a contract method with `calldata`.
    fn call(&mut self, ctx: &mut Context, calldata: Vec<u8>) -> Result<Vec<u8>, ContractError>;
}

// ---------------------------------------------------------------------------
// Execution context
// ---------------------------------------------------------------------------

/// Per-contract execution context.
#[derive(Clone, Debug, Default)]
pub struct Context {
    /// Caller address.
    pub caller: Address,
    /// Contract address.
    pub contract: Address,
    /// Value transferred to the contract in this call.
    pub value: Amount,
    /// Gas limit for this execution.
    pub gas_limit: u64,
    /// Gas consumed so far.
    pub gas_used: u64,
    /// Block height at execution time.
    pub block_height: u64,
    /// Contract storage.
    pub storage: StorageMap,
}

pub mod storage_smt;
pub mod proof_glue;

impl Context {
    /// Create a new context.
    pub fn new(caller: Address, contract: Address, gas_limit: u64) -> Self {
        Self {
            caller,
            contract,
            value: Amount(0),
            gas_limit,
            gas_used: 0,
            block_height: 0,
            storage: StorageMap::new(),
        }
    }

    /// Deduct `cost` from remaining gas. Returns error if out of gas.
    pub fn charge_gas(&mut self, cost: u64) -> Result<(), ContractError> {
        let new_used = self.gas_used.saturating_add(cost);
        if new_used > self.gas_limit {
            return Err(ContractError::OutOfGas {
                limit: self.gas_limit,
                used: new_used,
            });
        }
        self.gas_used = new_used;
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

/// Per-contract key-value storage backed by an in-memory HashMap.
/// In production this is a Sparse Merkle Tree (SMT) rooted in the ledger.
#[derive(Clone, Debug, Default)]
pub struct StorageMap {
    /// Underlying key-value store.
    inner: HashMap<Vec<u8>, Vec<u8>>,
}

impl StorageMap {
    /// Create empty storage.
    pub fn new() -> Self {
        Self {
            inner: HashMap::new(),
        }
    }

    /// Read a key.
    pub fn get(&self, key: &[u8]) -> Option<&Vec<u8>> {
        self.inner.get(key)
    }

    /// Write a key.
    pub fn set(&mut self, key: Vec<u8>, value: Vec<u8>) {
        self.inner.insert(key, value);
    }

    /// Number of entries.
    pub fn len(&self) -> usize {
        self.inner.len()
    }

    /// Is storage empty?
    pub fn is_empty(&self) -> bool {
        self.inner.is_empty()
    }
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Contract execution errors.
#[derive(Debug, thiserror::Error)]
pub enum ContractError {
    /// Out of gas.
    #[error("out of gas: limit={limit}, used={used}")]
    OutOfGas { limit: u64, used: u64 },
    /// Invalid calldata.
    #[error("invalid calldata: {0}")]
    InvalidCalldata(String),
    /// Revert with message.
    #[error("revert: {0}")]
    Revert(String),
    /// Storage error.
    #[error("storage: {0}")]
    Storage(String),
    /// zkVM proof error.
    #[error("zkvm: {0}")]
    ZkVm(String),
}

// ---------------------------------------------------------------------------
// Deployment / Call wire types
// ---------------------------------------------------------------------------

/// A contract deployment transaction.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct DeployTx {
    /// Contract bytecode (RISC-V ELF or compiled zkVM image).
    pub bytecode: Vec<u8>,
    /// Constructor calldata.
    pub calldata: Vec<u8>,
    /// Value transferred to contract.
    pub value: Amount,
    /// Gas limit.
    pub gas_limit: u64,
}

/// A contract call transaction.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct CallTx {
    /// Target contract address.
    pub contract: Address,
    /// Method selector + encoded args.
    pub calldata: Vec<u8>,
    /// Value transferred.
    pub value: Amount,
    /// Gas limit.
    pub gas_limit: u64,
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    struct Counter {
        count: u64,
    }

    impl Contract for Counter {
        fn deploy(&mut self, ctx: &mut Context, _calldata: Vec<u8>) -> Result<Vec<u8>, ContractError> {
            ctx.storage.set(b"count".to_vec(), vec![0, 0, 0, 0, 0, 0, 0, 0]);
            Ok(vec![])
        }

        fn call(&mut self, ctx: &mut Context, calldata: Vec<u8>) -> Result<Vec<u8>, ContractError> {
            ctx.charge_gas(10)?;
            match calldata.get(0) {
                Some(0x01) => {
                    // increment
                    let mut buf = [0u8; 8];
                    buf.copy_from_slice(ctx.storage.get(b"count").unwrap());
                    let val = u64::from_le_bytes(buf) + 1;
                    ctx.storage.set(b"count".to_vec(), val.to_le_bytes().to_vec());
                    Ok(val.to_le_bytes().to_vec())
                }
                Some(0x02) => {
                    // get
                    Ok(ctx.storage.get(b"count").unwrap().clone())
                }
                _ => Err(ContractError::InvalidCalldata(
                    "unknown method".to_string(),
                )),
            }
        }
    }

    #[test]
    fn counter_contract_lifecycle() {
        let mut counter = Counter { count: 0 };
        let mut ctx = Context::new(Address([1u8; 32]), Address([2u8; 32]), 1000);

        // Deploy
        counter.deploy(&mut ctx, vec![]).unwrap();
        assert_eq!(ctx.storage.get(b"count").unwrap(), &[0; 8]);

        // Increment
        let res = counter.call(&mut ctx, vec![0x01]).unwrap();
        assert_eq!(res, 1u64.to_le_bytes().to_vec());
        assert_eq!(ctx.gas_used, 10);

        // Get
        let res = counter.call(&mut ctx, vec![0x02]).unwrap();
        assert_eq!(res, 1u64.to_le_bytes().to_vec());
    }

    #[test]
    fn out_of_gas_reverts() {
        let mut counter = Counter { count: 0 };
        let mut ctx = Context::new(Address([1u8; 32]), Address([2u8; 32]), 5);
        counter.deploy(&mut ctx, vec![]).unwrap();
        // First call uses 10 gas, but limit is 5.
        assert!(counter.call(&mut ctx, vec![0x01]).is_err());
    }

    #[test]
    fn storage_map_basic() {
        let mut map = StorageMap::new();
        map.set(b"foo".to_vec(), b"bar".to_vec());
        assert_eq!(map.get(b"foo"), Some(&b"bar".to_vec()));
        assert!(map.get(b"baz").is_none());
    }

    #[test]
    fn deploy_tx_serializes() {
        let tx = DeployTx {
            bytecode: vec![0x55; 100],
            calldata: vec![0x01, 0x02],
            value: Amount(500),
            gas_limit: 1_000_000,
        };
        let bytes = bincode::serialize(&tx).unwrap();
        let tx2: DeployTx = bincode::deserialize(&bytes).unwrap();
        assert_eq!(tx.bytecode, tx2.bytecode);
        assert_eq!(tx.gas_limit, tx2.gas_limit);
    }
}
