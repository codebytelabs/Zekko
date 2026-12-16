// SPDX-License-Identifier: MIT OR Apache-2.0
#![allow(clippy::unwrap_used)]
//! Integration tests for S1 — Parallel Transaction Execution.
//!
//! Invariant: for every block, `apply_block_parallel` must produce the same
//! state root as the serial `apply_block`.

use zekko_crypto::signing::Keypair;
use zekko_ledger::{InMemoryLedger, Ledger};
use zekko_types::{Address, Amount, Block, BlockHeader, Hash, Proof, Tx, TxIn, TxKind, TxOut};

fn addr_from_seed(seed: [u8; 32]) -> Address {
    let kp = Keypair::from_seed(seed);
    Address::from_pubkey(&kp.verifying().to_bytes())
}

fn coinbase_tx(height: u64, reward: u128, owner: Address) -> Tx {
    Tx {
        version: 1,
        kind: TxKind::Transfer,
        inputs: vec![],
        outputs: vec![TxOut {
            value: Amount::from_zek(reward),
            owner,
        }],
        fee: Amount::from_zek(0),
        valid_until: height + 100,
    }
}

fn transfer_tx(
    inputs: Vec<(Hash, u32, u128, &Keypair)>,
    outputs: Vec<(u128, Address)>,
    fee: u128,
    valid_until: u64,
) -> Tx {
    let mut tx = Tx {
        version: 1,
        kind: TxKind::Transfer,
        inputs: vec![],
        outputs: outputs
            .into_iter()
            .map(|(v, owner)| TxOut {
                value: Amount::from_zek(v),
                owner,
            })
            .collect(),
        fee: Amount::from_zek(fee),
        valid_until,
    };
    for (prev_tx, prev_idx, _, kp) in &inputs {
        tx.inputs.push(TxIn {
            prev_tx: *prev_tx,
            prev_idx: *prev_idx,
            pubkey: kp.verifying().to_bytes().to_vec(),
            signature: vec![0u8; 64],
        });
    }
    let hash = tx.signing_hash();
    for (_, _, _, kp) in &inputs {
        let sig = kp.sign(&hash.0);
        // Find the input with matching pubkey and set signature
        let pubkey = kp.verifying().to_bytes().to_vec();
        for input in &mut tx.inputs {
            if input.pubkey == pubkey {
                input.signature = sig.to_bytes().to_vec();
            }
        }
    }
    tx
}

fn wrap_block(height: u64, txs: Vec<Tx>) -> Block {
    let txs_root = Hash::of(&bincode::serialize(&txs).unwrap());
    Block {
        header: BlockHeader {
            version: 1,
            height,
            parent: Hash::ZERO,
            timestamp: 0,
            txs_root,
            state_root: Hash::ZERO,
            validators_root: Hash::ZERO,
            proof_hash: Hash::ZERO,
            bls_aggregate_sig: vec![],
        },
        txs,
        proof: Proof::default(),
    }
}

/// Single transfer: serial and parallel must match.
#[test]
fn parallel_equals_serial_single_transfer() {
    use zekko_types::GENESIS_REWARD_ZEK;
    let addr_a = addr_from_seed([1u8; 32]);
    let addr_b = addr_from_seed([2u8; 32]);
    let kp = Keypair::from_seed([1u8; 32]);
    let fee = 1_000_000_000_000_000_000u128;

    let cb = coinbase_tx(0, GENESIS_REWARD_ZEK, addr_a);
    let cb_id = cb.id();
    let block0 = wrap_block(0, vec![cb.clone()]);

    let tx = transfer_tx(
        vec![(cb_id, 0, GENESIS_REWARD_ZEK, &kp)],
        vec![(20_000_000_000_000_000_000, addr_b)],
        fee,
        100,
    );
    let cb1 = coinbase_tx(1, GENESIS_REWARD_ZEK + fee, addr_a);
    let block1 = wrap_block(1, vec![cb1, tx]);

    let ledger1 = InMemoryLedger::new();
    ledger1.apply_block(&block0).unwrap();
    let root_serial = ledger1.apply_block(&block1).unwrap();

    let ledger2 = InMemoryLedger::new();
    ledger2.apply_block(&block0).unwrap();
    let root_parallel = ledger2.apply_block_parallel(&block1).unwrap();

    assert_eq!(root_serial, root_parallel);
}

/// Many independent transfers — sweet spot for parallel speedup.
#[test]
fn parallel_equals_serial_many_independent_txs() {
    use zekko_types::GENESIS_REWARD_ZEK;
    let mut addrs = Vec::new();
    let mut keypairs = Vec::new();
    for i in 0..16u8 {
        let kp = Keypair::from_seed([i; 32]);
        addrs.push(Address::from_pubkey(&kp.verifying().to_bytes()));
        keypairs.push(kp);
    }
    let fee = 1_000_000_000_000_000_000u128;

    // Block 0: one coinbase with 16 outputs so each address has a distinct UTXO
    let output_value = GENESIS_REWARD_ZEK / 16;
    let cb0 = Tx {
        version: 1,
        kind: TxKind::Transfer,
        inputs: vec![],
        outputs: addrs
            .iter()
            .map(|a| TxOut {
                value: Amount::from_zek(output_value),
                owner: *a,
            })
            .collect(),
        fee: Amount::from_zek(0),
        valid_until: 100,
    };
    let cb0_id = cb0.id();
    let block0 = wrap_block(0, vec![cb0.clone()]);

    let mut txs = Vec::new();
    for (i, kp) in keypairs.iter().enumerate() {
        let recipient = addrs[(i + 1) % addrs.len()];
        txs.push(transfer_tx(
            vec![(cb0_id, i as u32, output_value, kp)],
            vec![(output_value / 2, recipient)],
            fee,
            100,
        ));
    }
    let total_fees = fee * 16;
    let cb1 = coinbase_tx(1, GENESIS_REWARD_ZEK + total_fees, addrs[0]);
    let mut block1_txs = vec![cb1];
    block1_txs.extend(txs);
    let block1 = wrap_block(1, block1_txs);

    let ledger1 = InMemoryLedger::new();
    ledger1.apply_block(&block0).unwrap();
    let root_serial = ledger1.apply_block(&block1).unwrap();

    let ledger2 = InMemoryLedger::new();
    ledger2.apply_block(&block0).unwrap();
    let root_parallel = ledger2.apply_block_parallel(&block1).unwrap();

    assert_eq!(root_serial, root_parallel);
}

/// Double-spend must be rejected by both paths.
#[test]
fn parallel_rejects_double_spend() {
    use zekko_types::GENESIS_REWARD_ZEK;
    let ledger = InMemoryLedger::new();
    let addr = addr_from_seed([1u8; 32]);
    let kp = Keypair::from_seed([1u8; 32]);
    let fee = 1_000_000_000_000_000_000u128;

    let cb = coinbase_tx(0, GENESIS_REWARD_ZEK, addr);
    let cb_id = cb.id();
    let block0 = wrap_block(0, vec![cb]);
    ledger.apply_block(&block0).unwrap();

    let tx_a = transfer_tx(
        vec![(cb_id, 0, GENESIS_REWARD_ZEK, &kp)],
        vec![(30_000_000_000_000_000_000, addr)],
        fee,
        100,
    );
    let tx_b = transfer_tx(
        vec![(cb_id, 0, GENESIS_REWARD_ZEK, &kp)],
        vec![(20_000_000_000_000_000_000, addr)],
        fee,
        100,
    );
    let total_fees = fee * 2;
    let cb1 = coinbase_tx(1, GENESIS_REWARD_ZEK + total_fees, addr);
    let block1 = wrap_block(1, vec![cb1, tx_a, tx_b]);

    let err_serial = ledger.apply_block(&block1).unwrap_err();
    assert!(
        matches!(err_serial, zekko_ledger::LedgerError::DoubleSpend(_)),
        "serial: expected DoubleSpend, got {err_serial:?}"
    );

    let ledger2 = InMemoryLedger::new();
    let cb2 = coinbase_tx(0, GENESIS_REWARD_ZEK, addr);
    ledger2.apply_block(&wrap_block(0, vec![cb2])).unwrap();
    let err_parallel = ledger2.apply_block_parallel(&block1).unwrap_err();
    assert!(
        matches!(err_parallel, zekko_ledger::LedgerError::DoubleSpend(_)),
        "parallel: expected DoubleSpend, got {err_parallel:?}"
    );
}

/// Invalid signature must be caught by the parallel path.
#[test]
fn parallel_rejects_bad_signature() {
    use zekko_types::GENESIS_REWARD_ZEK;
    let ledger = InMemoryLedger::new();
    let addr = addr_from_seed([1u8; 32]);
    let kp = Keypair::from_seed([1u8; 32]);
    let bad_kp = Keypair::from_seed([99u8; 32]);
    let fee = 1_000_000_000_000_000_000u128;

    let cb = coinbase_tx(0, GENESIS_REWARD_ZEK, addr);
    let cb_id = cb.id();
    let block0 = wrap_block(0, vec![cb]);
    ledger.apply_block(&block0).unwrap();

    let mut tx = transfer_tx(
        vec![(cb_id, 0, GENESIS_REWARD_ZEK, &bad_kp)],
        vec![(40_000_000_000_000_000_000, addr)],
        fee,
        100,
    );
    tx.inputs[0].pubkey = kp.verifying().to_bytes().to_vec();
    let cb1 = coinbase_tx(1, GENESIS_REWARD_ZEK + fee, addr);
    let block1 = wrap_block(1, vec![cb1, tx]);

    let err = ledger.apply_block_parallel(&block1).unwrap_err();
    assert!(
        matches!(err, zekko_ledger::LedgerError::InvalidSignature { .. }),
        "expected InvalidSignature, got {err:?}"
    );
}

/// Intra-block spending (tx B spends output from tx A) must work.
#[test]
fn parallel_accepts_intra_block_spend() {
    use zekko_types::GENESIS_REWARD_ZEK;
    let addr_a = addr_from_seed([1u8; 32]);
    let addr_b = addr_from_seed([2u8; 32]);
    let kp = Keypair::from_seed([1u8; 32]);
    let fee = 1_000_000_000_000_000_000u128;

    let cb = coinbase_tx(0, GENESIS_REWARD_ZEK, addr_a);
    let cb_id = cb.id();
    let mut tx_a = transfer_tx(
        vec![(cb_id, 0, GENESIS_REWARD_ZEK, &kp)],
        vec![
            (30_000_000_000_000_000_000, addr_a),
            (10_000_000_000_000_000_000, addr_b),
        ],
        fee,
        100,
    );
    let sig_a = kp.sign(&tx_a.signing_hash().0);
    tx_a.inputs[0].signature = sig_a.to_bytes().to_vec();

    let tx_a_id = tx_a.id();
    let tx_b = transfer_tx(
        vec![(tx_a_id, 0, 30_000_000_000_000_000_000, &kp)],
        vec![(25_000_000_000_000_000_000, addr_b)],
        fee,
        100,
    );
    let total_fees = fee * 2;
    let cb1 = coinbase_tx(1, GENESIS_REWARD_ZEK + total_fees, addr_a);
    let block = wrap_block(1, vec![cb1, tx_a, tx_b]);

    let ledger1 = InMemoryLedger::new();
    let cb1_0 = coinbase_tx(0, GENESIS_REWARD_ZEK, addr_a);
    ledger1.apply_block(&wrap_block(0, vec![cb1_0])).unwrap();
    let root_serial = ledger1.apply_block(&block).unwrap();

    let ledger2 = InMemoryLedger::new();
    let cb2_0 = coinbase_tx(0, GENESIS_REWARD_ZEK, addr_a);
    ledger2.apply_block(&wrap_block(0, vec![cb2_0])).unwrap();
    let root_parallel = ledger2.apply_block_parallel(&block).unwrap();

    assert_eq!(root_serial, root_parallel);
}

/// Regression test for CRITICAL FIX 1:
/// An intra-block spend signed by Alice's key attempting to spend Bob's output
/// created earlier in the same block must be rejected with `InvalidSignature`
/// in BOTH serial and parallel paths.
#[test]
fn parallel_rejects_intra_block_theft_by_wrong_owner() {
    use zekko_ledger::LedgerError;
    use zekko_types::GENESIS_REWARD_ZEK;

    let kp_alice = Keypair::from_seed([1u8; 32]);
    let addr_alice = addr_from_seed([1u8; 32]);
    let addr_bob = addr_from_seed([2u8; 32]);
    let fee = 1_000_000_000_000_000_000u128;

    let cb0 = coinbase_tx(0, GENESIS_REWARD_ZEK, addr_alice);
    let cb0_id = cb0.id();

    // Tx 1: Alice sends 40 ZKO to Bob.
    let tx1 = transfer_tx(
        vec![(cb0_id, 0, GENESIS_REWARD_ZEK, &kp_alice)],
        vec![(40_000_000_000_000_000_000, addr_bob)],
        fee,
        100,
    );
    let tx1_id = tx1.id();

    // Tx 2: Alice (using her own valid signature) tries to steal Bob's output from Tx 1!
    let tx2_theft = transfer_tx(
        vec![(tx1_id, 0, 40_000_000_000_000_000_000, &kp_alice)],
        vec![(39_000_000_000_000_000_000, addr_alice)],
        fee,
        100,
    );

    let total_fees = fee * 2;
    let cb1 = coinbase_tx(1, zekko_ledger::block_reward(1) + total_fees, addr_alice);
    let malicious_block = wrap_block(1, vec![cb1, tx1, tx2_theft]);

    let ledger_serial = InMemoryLedger::new();
    ledger_serial
        .apply_block(&wrap_block(0, vec![cb0.clone()]))
        .unwrap();
    let serial_err = ledger_serial.apply_block(&malicious_block).unwrap_err();
    assert!(
        matches!(
            serial_err,
            LedgerError::InvalidSignature { input_index: 0, .. }
        ),
        "serial path must reject intra-block theft with InvalidSignature, got {serial_err:?}"
    );

    let ledger_parallel = InMemoryLedger::new();
    ledger_parallel
        .apply_block(&wrap_block(0, vec![cb0]))
        .unwrap();
    let parallel_err = ledger_parallel
        .apply_block_parallel(&malicious_block)
        .unwrap_err();
    assert!(
        matches!(
            parallel_err,
            LedgerError::InvalidSignature { input_index: 0, .. }
        ),
        "parallel path must reject intra-block theft with InvalidSignature, got {parallel_err:?}"
    );
}

#[test]
fn serial_and_parallel_reject_unsupported_shielded_tx_kinds() {
    use zekko_ledger::LedgerError;
    use zekko_types::GENESIS_REWARD_ZEK;

    let addr_alice = addr_from_seed([1u8; 32]);
    let cb0 = coinbase_tx(0, GENESIS_REWARD_ZEK, addr_alice);

    for kind in [
        TxKind::Shield { payload: vec![] },
        TxKind::Spend { payload: vec![] },
        TxKind::Unshield { payload: vec![] },
        TxKind::Shielded { payload: vec![] },
    ] {
        let bad_tx = Tx {
            version: 1,
            kind,
            inputs: vec![],
            outputs: vec![],
            fee: Amount::from_zek(0),
            valid_until: 100,
        };
        let cb1 = coinbase_tx(1, zekko_ledger::block_reward(1), addr_alice);
        let block = wrap_block(1, vec![cb1, bad_tx]);

        let ledger_serial = InMemoryLedger::new();
        ledger_serial
            .apply_block(&wrap_block(0, vec![cb0.clone()]))
            .unwrap();
        let err_serial = ledger_serial.apply_block(&block).unwrap_err();
        assert!(
            matches!(err_serial, LedgerError::UnsupportedTxKind(_)),
            "expected UnsupportedTxKind in serial path, got {err_serial:?}"
        );

        let ledger_parallel = InMemoryLedger::new();
        ledger_parallel
            .apply_block(&wrap_block(0, vec![cb0.clone()]))
            .unwrap();
        let err_parallel = ledger_parallel.apply_block_parallel(&block).unwrap_err();
        assert!(
            matches!(err_parallel, LedgerError::UnsupportedTxKind(_)),
            "expected UnsupportedTxKind in parallel path, got {err_parallel:?}"
        );
    }
}
