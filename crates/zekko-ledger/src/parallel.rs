//! Module M2-S1 — Parallel Transaction Execution.
//!
//! Two-phase block validation:
//! 1. Serial: height, reward, supply-cap checks.
//! 2. Parallel: per-tx signature verification + input lookups via `rayon::par_iter`.
//! 3. Serial: cross-tx invariants (double-spend, value conservation) + delta assembly.

#![deny(unsafe_code)]

use rayon::prelude::*;
use std::collections::{HashMap, HashSet, VecDeque};
use zekko_types::{Amount, Block, Hash, Tx, TxKind, Utxo};

use crate::{
    block_coinbase_reward, block_reward, BlockDelta, Head, LedgerError, UnbondingEntry, UtxoEntry,
    MAX_SUPPLY_ZEK, UNBONDING_PERIOD_BLOCKS,
};

/// Parallel block validation. Semantically equivalent to the serial
/// `validate_and_delta`; returns the same `LedgerError` variants.
pub fn validate_and_delta_parallel<L, S>(
    block: &Block,
    head: &Head,
    lookup: L,
    validator_stake: S,
) -> Result<BlockDelta, LedgerError>
where
    L: Fn(&Utxo) -> Option<UtxoEntry> + Sync,
    S: Fn(&[u8]) -> Amount + Sync,
{
    // Phase 1: serial pre-checks
    let expected_height = if head.height == 0 && head.total_issued == 0 {
        0
    } else {
        head.height + 1
    };
    if block.header.height != expected_height {
        return Err(LedgerError::BadHeight {
            got: block.header.height,
            expected: expected_height,
        });
    }
    let subsidy = block_reward(block.header.height);
    let mut total_fees: u128 = 0;
    for tx in block.txs.iter().skip(1) {
        total_fees = total_fees
            .checked_add(tx.fee.0)
            .ok_or(LedgerError::Overflow)?;
    }
    let expected_reward = subsidy
        .checked_add(total_fees)
        .ok_or(LedgerError::Overflow)?;
    let declared_reward = block_coinbase_reward(block);
    if declared_reward != expected_reward {
        return Err(LedgerError::InvalidReward {
            height: block.header.height,
            declared: declared_reward,
            expected: expected_reward,
        });
    }
    let next_total = head
        .total_issued
        .checked_add(subsidy)
        .ok_or(LedgerError::Overflow)?;
    if next_total > MAX_SUPPLY_ZEK {
        return Err(LedgerError::SupplyCapExceeded {
            total: next_total,
            cap: MAX_SUPPLY_ZEK,
        });
    }

    // Phase 2: parallel per-tx validation
    let per_tx: Vec<Result<PerTxValidation, LedgerError>> = block
        .txs
        .par_iter()
        .enumerate()
        .map(|(idx, tx)| validate_tx_parallel(idx, tx, &lookup))
        .collect();

    // Phase 3: serial cross-tx checks + delta assembly
    let mut consumed = Vec::<Utxo>::new();
    let mut created = HashMap::<Utxo, UtxoEntry>::new();
    let mut spent_this_block = HashSet::<Utxo>::new();
    let mut stake_updates: Vec<(Vec<u8>, Amount)> = Vec::new();
    let mut unbonding_additions: Vec<UnbondingEntry> = Vec::new();
    let mut stake_decrements: Vec<(Vec<u8>, Amount)> = Vec::new();
    let mut running_unstake: HashMap<Vec<u8>, u128> = HashMap::new();

    for (idx, tx) in block.txs.iter().enumerate() {
        let per = per_tx[idx].as_ref().map_err(clone_ledger_error)?;

        let mut sum_in = per.sum_in;
        for (u, entry_opt) in per.inputs.iter().zip(&per.live_entries) {
            // Double-spend check
            if !spent_this_block.insert(*u) {
                return Err(LedgerError::DoubleSpend(*u));
            }

            // Resolve UTXO: live set, intra-block created, or unknown
            let entry = if let Some(e) = entry_opt {
                e.clone()
            } else if let Some(e) = created.remove(u) {
                e
            } else {
                return Err(LedgerError::UnknownUtxo(*u));
            };

            // For intra-block spends, add value to sum_in (not counted in phase 2)
            if entry_opt.is_none() {
                sum_in = sum_in
                    .checked_add(entry.value.0)
                    .ok_or(LedgerError::Overflow)?;
            }

            if !created.contains_key(u) {
                consumed.push(*u);
            }
        }

        let sum_out = per.sum_out;

        if tx.inputs.is_empty() {
            if idx != 0 && !matches!(tx.kind, TxKind::Stake { .. }) {
                return Err(LedgerError::NonCoinbaseEmptyInputs { index: idx });
            }
            if let TxKind::Stake { validator_pubkey } = &tx.kind {
                if tx.outputs.len() != 1 {
                    return Err(LedgerError::InvalidStakeTransaction {
                        reason: "stake tx must have exactly one output".into(),
                    });
                }
                let validator_addr = zekko_types::Address::from_pubkey(validator_pubkey);
                if tx.outputs[0].owner != validator_addr {
                    return Err(LedgerError::InvalidStakeTransaction {
                        reason: "stake output must be to the validator address".into(),
                    });
                }
                stake_updates.push((validator_pubkey.clone(), tx.outputs[0].value));
            }
        } else if matches!(tx.kind, TxKind::Stake { .. }) {
            if tx.outputs.len() != 1 {
                return Err(LedgerError::InvalidStakeTransaction {
                    reason: "stake tx must have exactly one output".into(),
                });
            }
            if let TxKind::Stake { validator_pubkey } = &tx.kind {
                let validator_addr = zekko_types::Address::from_pubkey(validator_pubkey);
                if tx.outputs[0].owner != validator_addr {
                    return Err(LedgerError::InvalidStakeTransaction {
                        reason: "stake output must be to the validator address".into(),
                    });
                }
                stake_updates.push((validator_pubkey.clone(), tx.outputs[0].value));
            }
            let total_out = sum_out.checked_add(tx.fee.0).ok_or(LedgerError::Overflow)?;
            if total_out > sum_in {
                return Err(LedgerError::ValueConservation {
                    sum_in,
                    sum_out: total_out,
                    reward: 0,
                });
            }
        } else if let TxKind::Unstake {
            validator_pubkey,
            amount,
            destination,
        } = &tx.kind
        {
            if amount.0 == 0 {
                return Err(LedgerError::InvalidUnstakeTransaction {
                    reason: "unstake amount must be > 0".into(),
                });
            }
            let validator_addr = zekko_types::Address::from_pubkey(validator_pubkey);
            let authorised = tx.inputs.iter().any(|input| {
                zekko_types::Address::from_pubkey(&input.pubkey) == validator_addr
            });
            if !authorised {
                return Err(LedgerError::InvalidUnstakeTransaction {
                    reason: "unstake must be signed by the validator's address".into(),
                });
            }
            let current = validator_stake(validator_pubkey).0;
            let already = running_unstake.get(validator_pubkey).copied().unwrap_or(0);
            let new_total = already.checked_add(amount.0).ok_or(LedgerError::Overflow)?;
            if new_total > current {
                return Err(LedgerError::InvalidUnstakeTransaction {
                    reason: format!(
                        "unstake amount {} exceeds available stake {} (running: {})",
                        amount.0, current, already
                    ),
                });
            }
            running_unstake.insert(validator_pubkey.clone(), new_total);
            let total_out = sum_out.checked_add(tx.fee.0).ok_or(LedgerError::Overflow)?;
            if total_out > sum_in {
                return Err(LedgerError::ValueConservation {
                    sum_in,
                    sum_out: total_out,
                    reward: 0,
                });
            }
            unbonding_additions.push(UnbondingEntry {
                validator_pubkey: validator_pubkey.clone(),
                amount: *amount,
                mature_at_height: block
                    .header
                    .height
                    .checked_add(UNBONDING_PERIOD_BLOCKS)
                    .ok_or(LedgerError::Overflow)?,
                destination: *destination,
            });
            stake_decrements.push((validator_pubkey.clone(), *amount));
        } else {
            let total_out = sum_out.checked_add(tx.fee.0).ok_or(LedgerError::Overflow)?;
            if total_out > sum_in {
                return Err(LedgerError::ValueConservation {
                    sum_in,
                    sum_out: total_out,
                    reward: 0,
                });
            }
        }

        let txid = tx.id();
        for (i, out) in tx.outputs.iter().enumerate() {
            let u = Utxo {
                tx: txid,
                idx: i as u32,
            };
            created.insert(
                u,
                UtxoEntry {
                    owner: out.owner,
                    value: out.value,
                    height: block.header.height,
                },
            );
        }
    }

    let post_head = Head {
        height: block.header.height,
        total_issued: next_total,
        state_root: Hash::ZERO,
        tip_hash: Hash::ZERO,
    };
    Ok(BlockDelta {
        post_head,
        consumed,
        created,
        stake_updates,
        unbonding_additions,
        stake_decrements,
    })
}

#[derive(Debug)]
struct PerTxValidation {
    sum_in: u128,
    sum_out: u128,
    inputs: Vec<Utxo>,
    /// UTXO entries found in the live set (None for intra-block spends).
    live_entries: Vec<Option<UtxoEntry>>,
}

/// Phase-2 per-tx validation (parallel).
///
/// Verifies all Ed25519 signatures and looks up inputs in the live UTXO set.
/// Intra-block spends (where an input was produced by an earlier tx in the
/// same block) are **not** errors here; the serial phase resolves them via
/// the `created` map.
fn validate_tx_parallel<L>(idx: usize, tx: &Tx, lookup: &L) -> Result<PerTxValidation, LedgerError>
where
    L: Fn(&Utxo) -> Option<UtxoEntry> + Sync,
{
    let mut sum_in: u128 = 0;
    let signing_hash = tx.signing_hash();
    let mut inputs = Vec::with_capacity(tx.inputs.len());
    let mut live_entries = Vec::with_capacity(tx.inputs.len());

    for (in_idx, input) in tx.inputs.iter().enumerate() {
        let u = Utxo {
            tx: input.prev_tx,
            idx: input.prev_idx,
        };
        inputs.push(u);

        // Signature verification — Ed25519 or Hybrid (S4 post-quantum)
        match input.signature_version() {
            zekko_types::SignatureVersion::Ed25519 => {
                let pk = zekko_crypto::signing::PublicKey::from_bytes(&input.pubkey)
                    .map_err(|_| LedgerError::InvalidSignature {
                        tx_id: tx.id(),
                        input_index: in_idx,
                    })?;
                let sig = zekko_crypto::signing::Signatur::from_bytes(&input.signature)
                    .map_err(|_| LedgerError::InvalidSignature {
                        tx_id: tx.id(),
                        input_index: in_idx,
                    })?;
                if pk.verify(&signing_hash.0, &sig).is_err() {
                    return Err(LedgerError::InvalidSignature {
                        tx_id: tx.id(),
                        input_index: in_idx,
                    });
                }
            }
            #[cfg(feature = "post-quantum")]
            zekko_types::SignatureVersion::Hybrid => {
                if input.pubkey.len() != 32 + 1952 || input.signature.len() < 1 + 64 {
                    return Err(LedgerError::InvalidSignature {
                        tx_id: tx.id(),
                        input_index: in_idx,
                    });
                }
                let (ed_pk_bytes, dil_pk_bytes) = input.pubkey.split_at(32);
                let ed_sig_bytes = &input.signature[1..1 + 64];
                let dil_sig_bytes = &input.signature[1 + 64..];

                let ed_pk = zekko_crypto::signing::PublicKey::from_bytes(ed_pk_bytes)
                    .map_err(|_| LedgerError::InvalidSignature {
                        tx_id: tx.id(),
                        input_index: in_idx,
                    })?;
                let ed_sig = zekko_crypto::signing::Signatur::from_bytes(ed_sig_bytes)
                    .map_err(|_| LedgerError::InvalidSignature {
                        tx_id: tx.id(),
                        input_index: in_idx,
                    })?;
                if ed_pk.verify(&signing_hash.0, &ed_sig).is_err() {
                    return Err(LedgerError::InvalidSignature {
                        tx_id: tx.id(),
                        input_index: in_idx,
                    });
                }

                let dil_pk = zekko_crypto::dilithium::PublicKey::from_bytes(dil_pk_bytes)
                    .map_err(|_| LedgerError::InvalidSignature {
                        tx_id: tx.id(),
                        input_index: in_idx,
                    })?;
                let dil_sig = zekko_crypto::dilithium::Signature::from_bytes(dil_sig_bytes)
                    .map_err(|_| LedgerError::InvalidSignature {
                        tx_id: tx.id(),
                        input_index: in_idx,
                    })?;
                if dil_pk.verify(&signing_hash.0, &dil_sig).is_err() {
                    return Err(LedgerError::InvalidSignature {
                        tx_id: tx.id(),
                        input_index: in_idx,
                    });
                }
            }
            #[cfg(not(feature = "post-quantum"))]
            zekko_types::SignatureVersion::Hybrid => {
                return Err(LedgerError::InvalidSignature {
                    tx_id: tx.id(),
                    input_index: in_idx,
                });
            }
            #[cfg(feature = "post-quantum")]
            zekko_types::SignatureVersion::DilithiumOnly => {
                if input.pubkey.len() != 1952 || input.signature.len() < 2 {
                    return Err(LedgerError::InvalidSignature {
                        tx_id: tx.id(),
                        input_index: in_idx,
                    });
                }
                let dil_sig_bytes = &input.signature[1..];
                let dil_pk = zekko_crypto::dilithium::PublicKey::from_bytes(&input.pubkey)
                    .map_err(|_| LedgerError::InvalidSignature {
                        tx_id: tx.id(),
                        input_index: in_idx,
                    })?;
                let dil_sig = zekko_crypto::dilithium::Signature::from_bytes(dil_sig_bytes)
                    .map_err(|_| LedgerError::InvalidSignature {
                        tx_id: tx.id(),
                        input_index: in_idx,
                    })?;
                if dil_pk.verify(&signing_hash.0, &dil_sig).is_err() {
                    return Err(LedgerError::InvalidSignature {
                        tx_id: tx.id(),
                        input_index: in_idx,
                    });
                }
            }
            #[cfg(not(feature = "post-quantum"))]
            zekko_types::SignatureVersion::DilithiumOnly => {
                return Err(LedgerError::InvalidSignature {
                    tx_id: tx.id(),
                    input_index: in_idx,
                });
            }
        }

        // Live UTXO lookup (may be missing for intra-block spends)
        if let Some(entry) = lookup(&u) {
            if zekko_types::Address::from_pubkey(&input.pubkey) != entry.owner {
                return Err(LedgerError::InvalidSignature {
                    tx_id: tx.id(),
                    input_index: in_idx,
                });
            }
            sum_in = sum_in
                .checked_add(entry.value.0)
                .ok_or(LedgerError::Overflow)?;
            live_entries.push(Some(entry));
        } else {
            live_entries.push(None);
        }
    }

    let mut sum_out: u128 = 0;
    for out in &tx.outputs {
        sum_out = sum_out
            .checked_add(out.value.0)
            .ok_or(LedgerError::Overflow)?;
    }

    if tx.inputs.is_empty() && idx != 0 && !matches!(tx.kind, TxKind::Stake { .. }) {
        return Err(LedgerError::NonCoinbaseEmptyInputs { index: idx });
    }

    Ok(PerTxValidation {
        sum_in,
        sum_out,
        inputs,
        live_entries,
    })
}

fn clone_ledger_error(e: &LedgerError) -> LedgerError {
    match e {
        LedgerError::UnknownUtxo(u) => LedgerError::UnknownUtxo(*u),
        LedgerError::DoubleSpend(u) => LedgerError::DoubleSpend(*u),
        LedgerError::ValueConservation {
            sum_in,
            sum_out,
            reward,
        } => LedgerError::ValueConservation {
            sum_in: *sum_in,
            sum_out: *sum_out,
            reward: *reward,
        },
        LedgerError::InvalidReward {
            height,
            declared,
            expected,
        } => LedgerError::InvalidReward {
            height: *height,
            declared: *declared,
            expected: *expected,
        },
        LedgerError::InvalidStakeTransaction { reason } => LedgerError::InvalidStakeTransaction {
            reason: reason.clone(),
        },
        LedgerError::InvalidUnstakeTransaction { reason } => {
            LedgerError::InvalidUnstakeTransaction {
                reason: reason.clone(),
            }
        }
        LedgerError::SupplyCapExceeded { total, cap } => LedgerError::SupplyCapExceeded {
            total: *total,
            cap: *cap,
        },
        LedgerError::Internal(s) => LedgerError::Internal(s.clone()),
        LedgerError::BadHeight { got, expected } => LedgerError::BadHeight {
            got: *got,
            expected: *expected,
        },
        LedgerError::Overflow => LedgerError::Overflow,
        LedgerError::NonCoinbaseEmptyInputs { index } => {
            LedgerError::NonCoinbaseEmptyInputs { index: *index }
        }
        LedgerError::InvalidSignature { tx_id, input_index } => LedgerError::InvalidSignature {
            tx_id: *tx_id,
            input_index: *input_index,
        },
    }
}

/// Directed conflict graph for transactions within a single block.
#[derive(Debug)]
pub struct TxConflictGraph {
    pub num_txs: usize,
    /// `dependencies[i]` = tx indices that tx `i` depends on (earlier tx produces an output consumed by i).
    pub dependencies: Vec<Vec<usize>>,
    /// `conflicts[i]` = tx indices that conflict with tx `i` (both spend same pre-existing UTXO).
    pub conflicts: Vec<Vec<usize>>,
}

impl TxConflictGraph {
    pub fn from_block(block: &Block) -> Self {
        let n = block.txs.len();
        let mut deps: Vec<Vec<usize>> = vec![vec![]; n];
        let mut conflicts: Vec<Vec<usize>> = vec![vec![]; n];
        let mut output_to_tx: HashMap<Utxo, usize> = HashMap::new();
        for (idx, tx) in block.txs.iter().enumerate() {
            let txid = tx.id();
            for (out_idx, _) in tx.outputs.iter().enumerate() {
                output_to_tx.insert(
                    Utxo {
                        tx: txid,
                        idx: out_idx as u32,
                    },
                    idx,
                );
            }
        }
        let mut input_to_first_tx: HashMap<Utxo, usize> = HashMap::new();
        for (idx, tx) in block.txs.iter().enumerate() {
            for input in &tx.inputs {
                let u = Utxo {
                    tx: input.prev_tx,
                    idx: input.prev_idx,
                };
                if let Some(&producer) = output_to_tx.get(&u) {
                    if producer < idx {
                        deps[idx].push(producer);
                    }
                }
                if let Some(&first) = input_to_first_tx.get(&u) {
                    if first != idx {
                        conflicts[idx].push(first);
                        conflicts[first].push(idx);
                    }
                } else {
                    input_to_first_tx.insert(u, idx);
                }
            }
        }
        Self {
            num_txs: n,
            dependencies: deps,
            conflicts,
        }
    }

    pub fn is_conflict_free(&self) -> bool {
        self.conflicts.iter().all(|v| v.is_empty())
    }

    pub fn topological_order(&self) -> Option<Vec<usize>> {
        let mut in_degree: Vec<usize> = self.dependencies.iter().map(|d| d.len()).collect();
        let mut queue: VecDeque<usize> =
            (0..self.num_txs).filter(|&i| in_degree[i] == 0).collect();
        let mut order = Vec::with_capacity(self.num_txs);
        while let Some(u) = queue.pop_front() {
            order.push(u);
            for v in 0..self.num_txs {
                if self.dependencies[v].contains(&u) {
                    in_degree[v] -= 1;
                    if in_degree[v] == 0 {
                        queue.push_back(v);
                    }
                }
            }
        }
        if order.len() == self.num_txs {
            Some(order)
        } else {
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use zekko_crypto::signing::Keypair;
    use zekko_types::{Address, Amount, Block, BlockHeader, Proof, Tx, TxIn, TxKind, TxOut};

    fn sample_address() -> Address {
        let kp = Keypair::from_seed([42u8; 32]);
        Address::from_pubkey(&kp.verifying().to_bytes())
    }

    fn coinbase_tx(height: u64, reward: u128) -> Tx {
        Tx {
            version: 1,
            kind: TxKind::Transfer,
            inputs: vec![],
            outputs: vec![TxOut {
                value: Amount::from_zek(reward),
                owner: sample_address(),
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
        for (prev_tx, prev_idx, _, keypair) in &inputs {
            let mut input = TxIn {
                prev_tx: *prev_tx,
                prev_idx: *prev_idx,
                pubkey: keypair.verifying().to_bytes().to_vec(),
                signature: vec![0u8; 64],
            };
            let signing_hash = tx.signing_hash();
            let sig = keypair.sign(&signing_hash.0);
            input.signature = sig.to_bytes().to_vec();
            tx.inputs.push(input);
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

    #[test]
    fn conflict_graph_detects_double_spend() {
        let addr = sample_address();
        let kp = Keypair::from_seed([1u8; 32]);
        let shared_utxo = Hash::of(b"shared");
        let cb = coinbase_tx(0, 100);
        let tx_a = transfer_tx(vec![(shared_utxo, 0, 50, &kp)], vec![(40, addr)], 10, 100);
        let tx_b = transfer_tx(vec![(shared_utxo, 0, 50, &kp)], vec![(30, addr)], 20, 100);
        let block = wrap_block(0, vec![cb, tx_a, tx_b]);
        let graph = TxConflictGraph::from_block(&block);
        assert!(!graph.is_conflict_free());
        assert_eq!(graph.conflicts[1].len(), 1);
        assert_eq!(graph.conflicts[2].len(), 1);
    }

    #[test]
    fn conflict_graph_detects_intra_block_dependency() {
        let addr = sample_address();
        let kp = Keypair::from_seed([1u8; 32]);
        let cb = coinbase_tx(0, 100);
        let cb_id = cb.id();
        let tx_a = transfer_tx(
            vec![(cb_id, 0, 100, &kp)],
            vec![(50, addr), (30, addr)],
            20,
            100,
        );
        let tx_a_id = tx_a.id();
        let tx_b = transfer_tx(vec![(tx_a_id, 0, 50, &kp)], vec![(40, addr)], 10, 100);
        let block = wrap_block(0, vec![cb, tx_a, tx_b]);
        let graph = TxConflictGraph::from_block(&block);
        assert!(graph.is_conflict_free());
        assert!(graph.dependencies[2].contains(&1));
    }

    #[test]
    fn topological_order_respects_dependencies() {
        let addr = sample_address();
        let kp = Keypair::from_seed([1u8; 32]);
        let cb = coinbase_tx(0, 100);
        let cb_id = cb.id();
        let tx_a = transfer_tx(
            vec![(cb_id, 0, 100, &kp)],
            vec![(50, addr), (30, addr)],
            20,
            100,
        );
        let tx_a_id = tx_a.id();
        let tx_b = transfer_tx(vec![(tx_a_id, 0, 50, &kp)], vec![(40, addr)], 10, 100);
        let block = wrap_block(0, vec![cb, tx_a, tx_b]);
        let graph = TxConflictGraph::from_block(&block);
        let order = graph.topological_order().unwrap();
        let pos_a = order.iter().position(|&x| x == 1).unwrap();
        let pos_b = order.iter().position(|&x| x == 2).unwrap();
        assert!(pos_a < pos_b);
    }
}
