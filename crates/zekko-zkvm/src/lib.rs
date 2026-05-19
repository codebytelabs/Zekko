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
/// The receipt's proof is produced via the mcc over from [`zekko_stark`].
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

// R6 — AMM smart contract templates
pub mod amm;

/// RISC-V zkVM backend for smart contract execution (R6 of GRAND_PLAN2.md).
#[cfg(feature = "riscv-backend")]
pub mod riscv_backend {
    //! RISC-V zkVM runtime back-end (sprint R6+). Compiled only with
    //! `--features riscv-backend`.
    //!
    //! This module provides a RISC-V virtual machine that can execute
    //! compiled smart contracts and produce STARK proofs of correct execution.

    use super::*;

    /// RISC-V VM configuration.
    #[derive(Clone, Debug)]
    pub struct RiscvConfig {
        /// Maximum memory in bytes.
        pub max_memory: usize,
        /// Maximum number of execution steps.
        pub max_steps: u64,
    }

    impl Default for RiscvConfig {
        fn default() -> Self {
            Self {
                max_memory: 64 * 1024 * 1024, // 64 MB
                max_steps: 1_000_000,
            }
        }
    }

    /// RISC-V virtual machine for smart contract execution.
    #[derive(Debug)]
    pub struct RiscvVm {
        /// VM configuration.
        config: RiscvConfig,
    }

    impl RiscvVm {
        /// Create a new RISC-V VM with default configuration.
        pub fn new() -> Self {
            Self::with_config(RiscvConfig::default())
        }

        /// Create a new RISC-V VM with custom configuration.
        pub fn with_config(config: RiscvConfig) -> Self {
            Self { config }
        }

        /// Load and verify a RISC-V ELF program.
        fn load_program(&self, bytecode: &[u8]) -> Result<(), VmError> {
            // TODO: Implement actual ELF parsing and validation
            // This requires:
            // 1. Parse ELF header
            // 2. Verify RISC-V architecture
            // 3. Load text and data sections
            // 4. Verify program integrity
            //
            // For now, return a stub validation
            let _ = bytecode;
            Ok(())
        }

        /// Execute the RISC-V program with the given input.
        fn execute_program(
            &self,
            program: &Program,
            input: &Input,
        ) -> Result<(Hash, Vec<u8>, u64), VmError> {
            // TODO: Implement actual RISC-V execution
            // This requires:
            // 1. Initialize RISC-V CPU state (registers, PC, memory)
            // 2. Execute instruction fetch-decode-execute cycle
            // 3. Handle syscalls for I/O
            // 4. Track gas consumption
            // 5. Compute state delta and public output
            //
            // For now, use mock semantics similar to MockVm
            let mut state_bytes = Vec::with_capacity(32 + input.calldata.len());
            state_bytes.extend_from_slice(&program.id.0);
            state_bytes.extend_from_slice(&input.calldata);
            let state_delta = Hash::of(&state_bytes);
            let public_output = Hash::of(&state_delta.0).0[..8].to_vec();
            let gas_used = 1u64.saturating_add(input.calldata.len() as u64);

            Ok((state_delta, public_output, gas_used))
        }
    }

    impl Default for RiscvVm {
        fn default() -> Self {
            Self::new()
        }
    }

    impl Vm for RiscvVm {
        fn backend(&self) -> &'static str {
            "riscv"
        }

        fn execute(&self, program: &Program, input: &Input) -> Result<ExecutionReceipt, VmError> {
            // Validate program
            self.load_program(&program.bytecode)?;

            // Execute program
            let (state_delta, public_output, gas_used) = self.execute_program(program, input)?;

            // Check gas limit
            if gas_used > input.gas_limit {
                return Err(VmError::OutOfGas {
                    step: input.gas_limit,
                });
            }

            // TODO: Generate STARK proof of RISC-V execution
            // This requires:
            // 1. Record execution trace (all CPU states)
            // 2. Construct witness for RISC-V AIR
            // 3. Generate STARK proof
            //
            // For now, use mock proof
            let stmt = Statement {
                kind: "zkvm.riscv.v1".into(),
                public_inputs: bincode::serialize(&(
                    program.id,
                    &state_delta,
                    &public_output,
                    gas_used,
                ))
                .map_err(|e| VmError::Panic(e.to_string()))?,
            };
            let proof = MockProver.prove(&stmt, &Witness::default())?;

            tracing::trace!(
                target = "zekko-zkvm",
                program = %program.id,
                gas = gas_used,
                backend = "riscv",
                "execute"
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
