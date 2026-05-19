//! zkVM contract execution wrapper.
//!
//! Bridges the high-level [`Contract`] trait with the low-level [`zekko_zkvm::Vm`]
//! back-end. A contract call is encoded as a [`Program`] + [`Input`], executed in
//! the zkVM guest, and returned as an [`ExecutionTrace`] together with the
//! resulting state delta.

use serde::{Deserialize, Serialize};
use zekko_stark::{Prover as _, Statement, Witness};
use zekko_types::{Hash, Proof};
use zekko_zkvm::{ExecutionReceipt, Input, Program, Vm};
use zekko_shielded::{ShieldedProver, ShieldedVerifier};

use crate::{ContractError, Context, StorageMap};
use crate::proof_glue::ProofGlue;

// ---------------------------------------------------------------------------
// Wire types
// ---------------------------------------------------------------------------

/// A contract call request: method selector + ABI-encoded arguments.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct ContractCall {
    /// Method selector (first 4 bytes of method name hash, or custom schema).
    pub selector: Vec<u8>,
    /// ABI-encoded arguments.
    pub args: Vec<u8>,
}

impl ContractCall {
    /// Flatten into a single calldata blob for the zkVM.
    pub fn encode(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.selector.len() + self.args.len());
        out.extend_from_slice(&self.selector);
        out.extend_from_slice(&self.args);
        out
    }
}

/// Delta produced by a contract execution: storage writes + emitted logs.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct StateDelta {
    /// New or updated storage entries.
    pub writes: Vec<(Vec<u8>, Vec<u8>)>,
    /// Deleted storage keys.
    pub deletes: Vec<Vec<u8>>,
    /// Opaque log events.
    pub logs: Vec<Vec<u8>>,
}

impl StateDelta {
    /// Compute the delta hash used in the receipt.
    pub fn hash(&self) -> Hash {
        let bytes = bincode::serialize(self).expect("StateDelta is always serializable");
        Hash::of(&bytes)
    }

    /// Apply this delta onto an in-memory [`StorageMap`].
    pub fn apply(&self, storage: &mut StorageMap) {
        for (k, v) in &self.writes {
            storage.set(k.clone(), v.clone());
        }
        for k in &self.deletes {
            // StorageMap currently lacks remove; we write empty sentinel.
            storage.set(k.clone(), vec![]);
        }
    }
}

/// Full execution trace returned after running a contract in the zkVM.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct ExecutionTrace {
    /// Hash of the program (contract bytecode) that was executed.
    pub program_id: Hash,
    /// Public output bytes returned by the contract.
    pub public_output: Vec<u8>,
    /// Gas consumed.
    pub gas_used: u64,
    /// State delta (writes / deletes / logs).
    pub delta: StateDelta,
    /// zkVM execution receipt (includes STARK proof).
    pub receipt: ExecutionReceipt,
}

// ---------------------------------------------------------------------------
// zkVM executor
// ---------------------------------------------------------------------------

/// Runs a [`ContractCall`] inside the zkVM guest and returns the trace + delta.
///
/// In the current mock back-end the "guest" is the host itself; with a real
/// RISC-V zkVM this will serialize the call, execute inside the VM, and
/// deserialize the trace.
pub fn execute_contract_call<V: Vm>(
    vm: &V,
    program: &Program,
    call: &ContractCall,
    gas_limit: u64,
) -> Result<ExecutionTrace, ContractError> {
    let input = Input {
        calldata: call.encode(),
        gas_limit,
    };

    let receipt = vm
        .execute(program, &input)
        .map_err(|e| ContractError::ZkVm(e.to_string()))?;

    // In a real zkVM the guest would return a structured journal; here we
    // synthesise the delta from the receipt so downstream code can remain
    // unchanged when the real back-end lands.
    let delta = decode_guest_journal(&receipt.public_output);

    Ok(ExecutionTrace {
        program_id: receipt.program,
        public_output: receipt.public_output.clone(),
        gas_used: receipt.gas_used,
        delta,
        receipt,
    })
}

/// Decode the guest journal into a [`StateDelta`].
///
/// Mock back-end: the first 8 bytes of `public_output` are the gas_used
/// rest is ignored.  In a real guest the journal will be a bincode-encoded
/// [`StateDelta`].  For now we return an empty delta so compilation succeeds
/// and tests can inject deltas manually.
fn decode_guest_journal(public_output: &[u8]) -> StateDelta {
    let _ = public_output;
    StateDelta {
        writes: vec![],
        deletes: vec![],
        logs: vec![],
    }
}

/// Convenience helper: build a [`Program`] from raw contract bytecode.
pub fn program_from_bytecode(bytecode: Vec<u8>) -> Program {
    Program::new(bytecode)
}

/// Wrap an [`ExecutionReceipt`] into a Plonky3-compatible [`Statement`]
/// that can be fed into [`zekko_stark::Verifier`].
pub fn receipt_to_statement(receipt: &ExecutionReceipt) -> Result<Statement, ContractError> {
    let stmt = Statement {
        kind: "zkvm.contract.v1".into(),
        public_inputs: bincode::serialize(&(
            receipt.program,
            &receipt.state_delta,
            &receipt.public_output,
            receipt.gas_used,
        ))
        .map_err(|e| ContractError::ZkVm(format!("serialize statement: {e}")))?,
    };
    Ok(stmt)
}

/// Generate a real proof for an execution trace using Plonky3 prover.
pub fn prove_trace(trace: &ExecutionTrace) -> Result<Proof, ContractError> {
    // Serialize the execution receipt for proving
    let receipt_bytes = bincode::serialize(&trace.receipt)
        .map_err(|e| ContractError::ZkVm(format!("serialize receipt: {e}")))?;
    
    // Use ShieldedProver to generate a STARK proof
    let proof_bytes = ShieldedProver::prove_spend_from_bytes(&receipt_bytes)
        .map_err(|e| ContractError::ZkVm(format!("prove trace: {e}")))?;
    
    // Convert to Zekko Proof format
    Ok(Proof {
        scheme: "plonky3".to_string(),
        proof: proof_bytes,
    })
}

/// Verify a proof for an execution trace using Plonky3 verifier.
pub fn verify_trace(trace: &ExecutionTrace, proof: &Proof) -> Result<bool, ContractError> {
    let receipt_bytes = bincode::serialize(&trace.receipt)
        .map_err(|e| ContractError::ZkVm(format!("serialize receipt: {e}")))?;
    
    ShieldedVerifier::verify_spend_from_bytes(&proof.proof, &receipt_bytes)
        .map_err(|e| ContractError::ZkVm(format!("verify trace: {e}")))
}

/// Generate a mock proof for an execution trace (devnet / test only).
#[deprecated(note = "Use prove_trace instead")]
pub fn mock_prove_trace(trace: &ExecutionTrace) -> Result<Proof, ContractError> {
    prove_trace(trace)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use zekko_zkvm::MockVm;

    #[test]
    fn contract_call_encode_roundtrip() {
        let call = ContractCall {
            selector: vec![0x01, 0x02, 0x03, 0x04],
            args: vec![0xaa, 0xbb],
        };
        let encoded = call.encode();
        assert_eq!(encoded, vec![0x01, 0x02, 0x03, 0x04, 0xaa, 0xbb]);
    }

    #[test]
    fn mock_vm_executes_call() {
        let vm = MockVm;
        let program = program_from_bytecode(b"test-contract".to_vec());
        let call = ContractCall {
            selector: vec![0x01],
            args: vec![0x0a, 0x0b],
        };
        let trace = execute_contract_call(&vm, &program, &call, 1000).unwrap();
        assert_eq!(trace.program_id, program.id);
        assert!(trace.gas_used > 0);
        assert!(trace.gas_used <= 1000);
    }

    #[test]
    fn state_delta_hash_is_deterministic() {
        let d1 = StateDelta {
            writes: vec![(vec![1], vec![2])],
            deletes: vec![],
            logs: vec![vec![3]],
        };
        let d2 = d1.clone();
        assert_eq!(d1.hash(), d2.hash());
    }

    #[test]
    fn mock_prove_trace_ok() {
        let vm = MockVm;
        let program = program_from_bytecode(b"x".to_vec());
        let call = ContractCall {
            selector: vec![],
            args: vec![],
        };
        let trace = execute_contract_call(&vm, &program, &call, 1000).unwrap();
        let proof = mock_prove_trace(&trace).unwrap();
        assert_eq!(proof.scheme, zekko_stark::MOCK_SCHEME);
    }
}
