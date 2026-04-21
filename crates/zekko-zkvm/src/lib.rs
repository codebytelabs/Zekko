//! Module M3 — zkVM: privacy-native contract execution.
//!
//! Contracts are bytecode programs (today: mock ops; future: RISC-V or WASM).
//! Execution produces a [`ExecutionReceipt`] that bundles the post-state hash,
//! gas consumed, and a STARK proof of correct execution (via [`zekko_stark`]).
//! Verifiers check the proof instead of re-executing.
//!
//! The default back-end is a deterministic **mock VM** useful for devnet and
//! tests. A production `wasmtime`-backed VM lands behind the
//! `wasmtime-backend` feature.

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

use serde::{Deserialize, Serialize};
use thiserror::Error;
use tracing::trace;
use zekko_stark::{MockProver, Prover as _, Statement, Witness};
use zekko_types::{Hash, Proof};

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors raised by the zkVM.
#[derive(Debug, Error)]
pub enum VmError {
    /// Program bytes failed to decode.
    #[error("invalid program: {0}")]
    InvalidProgram(String),

    /// Execution exceeded the declared gas limit.
    #[error("out of gas at step {step}")]
    OutOfGas {
        /// Step at which execution halted.
        step: u64,
    },

    /// Runtime error inside the contract.
    #[error("contract panicked: {0}")]
    Panic(String),

    /// Proof-system failure.
    #[error("proof error: {0}")]
    Proof(#[from] zekko_stark::ProofError),
}

// ---------------------------------------------------------------------------
// Program / Input / Receipt
// ---------------------------------------------------------------------------

/// A zkVM program. Today just opaque bytes — future revisions will interpret
/// this as a compiled WASM module or RISC-V ELF image.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize, Default)]
pub struct Program {
    /// Stable identifier (BLAKE3 of `bytecode`).
    pub id: Hash,
    /// Program bytecode.
    pub bytecode: Vec<u8>,
}

impl Program {
    /// Construct from raw bytecode; `id` is derived deterministically.
    pub fn new(bytecode: Vec<u8>) -> Self {
        let id = Hash::of(&bytecode);
        Self { id, bytecode }
    }
}

/// Input passed to the contract. Opaque — callers define the schema.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize, Default)]
pub struct Input {
    /// Input calldata (may be a ciphertext from the encrypted mempool).
    pub calldata: Vec<u8>,
    /// Gas limit for this execution (in zkVM instruction units).
    pub gas_limit: u64,
}

/// Result of running a program — state delta + proof.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct ExecutionReceipt {
    /// Program that was executed.
    pub program: Hash,
    /// State delta hash (private intermediate state not revealed).
    pub state_delta: Hash,
    /// Public output of the contract (if any).
    pub public_output: Vec<u8>,
    /// Gas used.
    pub gas_used: u64,
    /// STARK proof of correct execution.
    pub proof: Proof,
}

// ---------------------------------------------------------------------------
// Trait
// ---------------------------------------------------------------------------

/// A zkVM that can execute programs and produce STARK-backed receipts.
pub trait Vm: Send + Sync {
    /// Identifier for the zkVM back-end.
    fn backend(&self) -> &'static str;

    /// Execute `program` with `input`, returning an [`ExecutionReceipt`].
    fn execute(&self, program: &Program, input: &Input) -> Result<ExecutionReceipt, VmError>;
}

// ---------------------------------------------------------------------------
// Mock VM
// ---------------------------------------------------------------------------

/// Deterministic, gas-metered mock VM used for tests and devnet.
///
/// Semantics:
/// - state_delta = BLAKE3(program.id || input.calldata)
/// - public_output = BLAKE3(state_delta)[0..8]
/// - gas_used = min(input.gas_limit, 1 + calldata_len)
///
/// The receipt's proof is produced via the mock prover from [`zekko_stark`].
#[derive(Debug, Default, Clone, Copy)]
pub struct MockVm;

impl Vm for MockVm {
    fn backend(&self) -> &'static str {
        "mock"
    }

    fn execute(&self, program: &Program, input: &Input) -> Result<ExecutionReceipt, VmError> {
        let gas_used = 1u64.saturating_add(input.calldata.len() as u64);
        if gas_used > input.gas_limit {
            return Err(VmError::OutOfGas {
                step: input.gas_limit,
            });
        }

        let mut state_bytes = Vec::with_capacity(32 + input.calldata.len());
        state_bytes.extend_from_slice(&program.id.0);
        state_bytes.extend_from_slice(&input.calldata);
        let state_delta = Hash::of(&state_bytes);
        let public_output = Hash::of(&state_delta.0).0[..8].to_vec();

        let stmt = Statement {
            kind: "zkvm.mock.v1".into(),
            public_inputs: bincode::serialize(&(
                program.id,
                &state_delta,
                &public_output,
                gas_used,
            ))
            .map_err(|e| VmError::Panic(e.to_string()))?,
        };
        let proof = MockProver.prove(&stmt, &Witness::default())?;

        trace!(
            target = "zekko-zkvm",
            program = %program.id,
            gas = gas_used,
            "mock execute"
        );

        Ok(ExecutionReceipt {
            program: program.id,
            state_delta,
            public_output,
            gas_used,
            proof,
        })
    }
}

/// Wasmtime-backed zkVM (feature-gated placeholder).
#[cfg(feature = "wasmtime-backend")]
pub mod wasmtime_backend {
    //! Production WASM runtime back-end (sprint S6+). Compiled only with
    //! `--features wasmtime-backend`.

    use super::*;

    /// Placeholder type so downstream compile-checks work.
    #[derive(Debug, Default)]
    pub struct WasmtimeVm;

    impl Vm for WasmtimeVm {
        fn backend(&self) -> &'static str {
            "wasmtime"
        }

        fn execute(&self, _program: &Program, _input: &Input) -> Result<ExecutionReceipt, VmError> {
            Err(VmError::Panic("wasmtime backend not yet wired".into()))
        }
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use zekko_stark::{MockProver, Verifier as _};

    #[test]
    fn mock_vm_runs_and_proof_verifies() {
        let vm = MockVm;
        let prog = Program::new(b"fib-v1".to_vec());
        let input = Input {
            calldata: vec![1, 1, 2, 3],
            gas_limit: 1000,
        };
        let receipt = vm.execute(&prog, &input).unwrap();

        // Reconstruct the public statement and verify the proof.
        let stmt = Statement {
            kind: "zkvm.mock.v1".into(),
            public_inputs: bincode::serialize(&(
                receipt.program,
                &receipt.state_delta,
                &receipt.public_output,
                receipt.gas_used,
            ))
            .unwrap(),
        };
        assert!(MockProver.verify(&stmt, &receipt.proof).is_ok());
    }

    #[test]
    fn mock_vm_runs_out_of_gas() {
        let vm = MockVm;
        let prog = Program::new(b"x".to_vec());
        let input = Input {
            calldata: vec![0u8; 100],
            gas_limit: 1,
        };
        assert!(matches!(
            vm.execute(&prog, &input),
            Err(VmError::OutOfGas { .. })
        ));
    }

    #[test]
    fn mock_vm_is_deterministic() {
        let vm = MockVm;
        let prog = Program::new(b"det".to_vec());
        let input = Input {
            calldata: b"abc".to_vec(),
            gas_limit: 1000,
        };
        let r1 = vm.execute(&prog, &input).unwrap();
        let r2 = vm.execute(&prog, &input).unwrap();
        assert_eq!(r1, r2);
    }
}
