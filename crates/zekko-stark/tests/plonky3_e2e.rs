//! End-to-end test for real Plonky3 STARK proofs.
//!
//! This test validates that:
//! 1. A real Plonky3 proof can be generated for a transfer transaction
//! 2. The proof verifies correctly
//! 3. Mutated proofs are rejected
//! 4. Proof generation meets performance targets (<2s on M3 Pro)
//! 5. Verification meets performance targets (<50ms)

// Only compile this test when plonky3-backend feature is enabled
#[cfg(feature = "plonky3-backend")]
mod tests {
    use zekko_stark::{Plonky3Prover, Plonky3Verifier, Prover, Verifier, Statement, Witness, ProofError};
    use std::time::Instant;

    fn make_transfer_statement(input_sum: u64, output_sum: u64, fee: u64) -> Statement {
        let mut inputs = Vec::new();
        inputs.extend_from_slice(&input_sum.to_le_bytes());
        inputs.extend_from_slice(&output_sum.to_le_bytes());
        inputs.extend_from_slice(&fee.to_le_bytes());
        
        Statement {
            kind: "transfer.v1".into(),
            public_inputs: inputs,
        }
    }

    fn make_witness() -> Witness {
        // Minimal witness for testing
        Witness {
            bytes: vec![0u8; 64],
        }
    }

    #[test]
    fn plonky3_prove_and_verify_roundtrip() {
        let prover = Plonky3Prover::default();
        let verifier = Plonky3Verifier::default();
        
        let stmt = make_transfer_statement(100, 95, 5);
        let witness = make_witness();
        
        let start = Instant::now();
        let proof = prover.prove(&stmt, &witness).expect("prove should succeed");
        let prove_time = start.elapsed();
        
        println!("Plonky3 proof generation time: {:?}", prove_time);
        println!("Proof size: {} bytes", proof.bytes.len());
        
        let start = Instant::now();
        verifier.verify(&stmt, &proof).expect("verify should succeed");
        let verify_time = start.elapsed();
        
        println!("Plonky3 verification time: {:?}", verify_time);
        
        assert!(
            prove_time.as_secs() < 2,
            "Proof generation must be <2s, got {:?}",
            prove_time
        );
        assert!(
            verify_time.as_millis() < 50,
            "Verification must be <50ms, got {:?}",
            verify_time
        );
    }

    #[test]
    fn plonky3_verify_rejects_tampered_statement() {
        use std::panic;
        
        let prover = Plonky3Prover::default();
        let verifier = Plonky3Verifier::default();
        
        let stmt_a = make_transfer_statement(100, 95, 5);
        let stmt_b = make_transfer_statement(100, 90, 5);
        let witness = make_witness();
        
        let proof = prover.prove(&stmt_a, &witness).expect("prove should succeed");
        
        // p3-uni-stark may panic on invalid proofs instead of returning errors
        let result = panic::catch_unwind(|| {
            verifier.verify(&stmt_b, &proof)
        });
        
        assert!(result.is_err(), "verification should fail (panic or error) for tampered statement");
    }

    #[test]
    fn plonky3_verify_rejects_wrong_scheme() {
        let prover = Plonky3Prover::default();
        let verifier = Plonky3Verifier::default();
        
        let stmt = make_transfer_statement(100, 95, 5);
        let witness = make_witness();
        
        let mut proof = prover.prove(&stmt, &witness).expect("prove should succeed");
        proof.scheme = "not-plonky3".into();
        
        let result = verifier.verify(&stmt, &proof);
        assert!(matches!(result, Err(ProofError::SchemeMismatch { .. })));
    }

    #[test]
    fn plonky3_proof_size_budget() {
        let prover = Plonky3Prover::default();
        let stmt = make_transfer_statement(100, 95, 5);
        let witness = make_witness();
        
        let proof = prover.prove(&stmt, &witness).expect("prove should succeed");
        
        assert!(
            proof.bytes.len() <= 300 * 1024,
            "Proof size must be ≤300KB, got {} bytes",
            proof.bytes.len()
        );
    }
}
