// SPDX-License-Identifier: MIT OR Apache-2.0

use crate::in_memory::{UnbondingEntry, UNBONDING_PERIOD_BLOCKS};
use crate::monetary::block_reward;
use crate::utxo::UtxoEntry;
use std::collections::{HashMap, HashSet};
use thiserror::Error;
use tracing::warn;
use zekko_crypto::CryptoError;
use zekko_types::{Address, Amount, Block, Hash, TxKind, Utxo, MAX_SUPPLY_ZEK};
use zekko_types::{SignatureVersion, TxIn};

/// Errors emitted by the ledger.
#[derive(Debug, Error)]
pub enum LedgerError {
    /// Block references a UTXO that does not exist.
    #[error("unknown utxo: {0:?}")]
    UnknownUtxo(Utxo),

    /// Block attempts to spend an output more than once.
    #[error("double spend of utxo: {0:?}")]
    DoubleSpend(Utxo),

    /// Sum of outputs exceeds sum of inputs + reward.
    #[error("value conservation violated (in: {sum_in}, out: {sum_out}, reward: {reward})")]
    ValueConservation {
        /// Total zek in inputs + declared reward.
        sum_in: u128,
        /// Total zek in outputs.
        sum_out: u128,
        /// Declared block reward.
        reward: u128,
    },

    /// The block declares a reward that does not match the schedule.
    #[error("invalid block reward at height {height}: declared {declared}, expected {expected}")]
    InvalidReward {
        /// Block height.
        height: u64,
        /// Reward declared on the block.
        declared: u128,
        /// Correct reward for this height.
        expected: u128,
    },

    /// Stake transaction validation failed.
    #[error("invalid stake transaction: {reason}")]
    InvalidStakeTransaction {
        /// Human-readable reason for failure.
        reason: String,
    },

    /// Unstake transaction validation failed.
    #[error("invalid unstake transaction: {reason}")]
    InvalidUnstakeTransaction {
        /// Human-readable reason for failure.
        reason: String,
    },

    /// Applying this block would exceed the 21T supply cap.
    #[error("supply cap exceeded: total_issued would become {total}, cap {cap}")]
    SupplyCapExceeded {
        /// Proposed post-block cumulative issuance.
        total: u128,
        /// Hard cap.
        cap: u128,
    },

    /// Internal storage error (e.g. redb I/O failure).
    #[error("internal ledger error: {0}")]
    Internal(String),

    /// Block height does not strictly follow the chain head.
    #[error("block height {got} does not extend head at {expected}")]
    BadHeight {
        /// Height on the proposed block.
        got: u64,
        /// Height the ledger expected next.
        expected: u64,
    },

    /// Arithmetic overflow during ledger apply.
    #[error("arithmetic overflow applying block")]
    Overflow,

    /// A transaction other than the coinbase has no inputs.
    #[error("non-coinbase transaction with empty inputs at index {index}")]
    NonCoinbaseEmptyInputs {
        /// Index of the offending transaction in the block.
        index: usize,
    },

    /// Transaction input signature verification failed.
    #[error("invalid signature for input {input_index} of transaction {tx_id}")]
    InvalidSignature {
        /// Transaction ID.
        tx_id: Hash,
        /// Index of the invalid input.
        input_index: usize,
    },

    /// A shielded transaction uses a spent nullifier.
    #[error("double spend of nullifier: {0:?}")]
    DoubleSpendNullifier([u8; 32]),

    /// Shielded transaction deserialization/malformation error.
    #[error("shielded tx error: {0}")]
    ShieldedTxError(String),

    /// Block STARK proof failed verification.
    #[error("invalid block STARK proof at height {height}")]
    InvalidProof {
        /// Block height whose proof was rejected.
        height: u64,
    },

    /// Transaction kind is not supported by this ledger.
    #[error("unsupported transaction kind: {0}")]
    UnsupportedTxKind(String),
}

/// Head of the ledger chain tracking block height, issuance and tip block hash.
#[derive(Debug, Default, Clone, serde::Serialize, serde::Deserialize)]
pub struct Head {
    /// Current block height.
    pub height: u64,
    /// Cumulative ZKO issued so far.
    pub total_issued: u128,
    /// Merkle state root.
    pub state_root: Hash,
    /// Tip block hash.
    pub tip_hash: Hash,
}

/// Verify a transaction input signature against the spending message.
pub fn verify_input_signature(
    input: &TxIn,
    msg: &[u8],
    expected_owner: &Address,
) -> Result<(), CryptoError> {
    fn sig_err() -> CryptoError {
        CryptoError::Signing("invalid input signature".to_string())
    }
    match input.signature_version() {
        SignatureVersion::Ed25519 => {
            if Address::from_pubkey(&input.pubkey) != *expected_owner {
                return Err(sig_err());
            }
            let pk = zekko_crypto::signing::PublicKey::from_bytes(&input.pubkey)
                .map_err(|_| sig_err())?;
            let sig = zekko_crypto::signing::Signature::from_bytes(&input.signature)
                .map_err(|_| sig_err())?;
            pk.verify(msg, &sig).map_err(|_| sig_err())
        }
        #[cfg(feature = "post-quantum")]
        SignatureVersion::Hybrid => {
            use zekko_crypto::mldsa::{MlDsaLevel, MlDsaPublicKey, MlDsaSignature};

            const MLDSA65_PK_LEN: usize = 1952;
            const MLDSA65_SIG_LEN: usize = 3309;

            if input.pubkey.len() != 32 + MLDSA65_PK_LEN
                || input.signature.len() != 1 + 64 + MLDSA65_SIG_LEN
            {
                return Err(sig_err());
            }
            if Address::from_pubkey(&input.pubkey) != *expected_owner {
                return Err(sig_err());
            }
            let (ed_pk_bytes, mldsa_pk_bytes) = input.pubkey.split_at(32);

            // Parse ML-DSA-65 public key
            let mldsa_pk = MlDsaPublicKey::from_bytes(MlDsaLevel::MlDsa65, mldsa_pk_bytes)
                .map_err(|_| sig_err())?;

            // Signature encoding: [0x02, 64 bytes ed_sig, mldsa_sig...]
            let ed_sig_bytes = &input.signature[1..1 + 64];
            let mldsa_sig_bytes = &input.signature[1 + 64..];

            // Verify Ed25519 part
            let ed_pk =
                zekko_crypto::signing::PublicKey::from_bytes(ed_pk_bytes).map_err(|_| sig_err())?;
            let ed_sig = zekko_crypto::signing::Signature::from_bytes(ed_sig_bytes)
                .map_err(|_| sig_err())?;
            ed_pk.verify(msg, &ed_sig).map_err(|_| sig_err())?;

            // Verify ML-DSA-65 part
            let mldsa_sig = MlDsaSignature::from_bytes(MlDsaLevel::MlDsa65, mldsa_sig_bytes)
                .map_err(|_| sig_err())?;
            mldsa_pk.verify(msg, b"", &mldsa_sig).map_err(|_| sig_err())
        }
        #[cfg(not(feature = "post-quantum"))]
        SignatureVersion::Hybrid => Err(sig_err()),
        #[cfg(feature = "post-quantum")]
        SignatureVersion::DilithiumOnly => {
            use zekko_crypto::mldsa::{MlDsaLevel, MlDsaPublicKey, MlDsaSignature};

            const MLDSA65_PK_LEN: usize = 1952;
            const MLDSA65_SIG_LEN: usize = 3309;

            // ML-DSA-65 only: pubkey = 1952 bytes
            if input.pubkey.len() != MLDSA65_PK_LEN || input.signature.len() != 1 + MLDSA65_SIG_LEN
            {
                return Err(sig_err());
            }
            if Address::from_pubkey(&input.pubkey) != *expected_owner {
                return Err(sig_err());
            }
            // Signature encoding: [0x03, mldsa_sig...]
            let mldsa_sig_bytes = &input.signature[1..];
            let mldsa_pk = MlDsaPublicKey::from_bytes(MlDsaLevel::MlDsa65, &input.pubkey)
                .map_err(|_| sig_err())?;
            let mldsa_sig = MlDsaSignature::from_bytes(MlDsaLevel::MlDsa65, mldsa_sig_bytes)
                .map_err(|_| sig_err())?;
            mldsa_pk.verify(msg, b"", &mldsa_sig).map_err(|_| sig_err())
        }
        #[cfg(not(feature = "post-quantum"))]
        SignatureVersion::DilithiumOnly => Err(sig_err()),
    }
}

/// Batch verify multiple transaction input signatures in parallel.
pub fn batch_verify_input_signatures(
    inputs: &[TxIn],
    messages: &[Vec<u8>],
    expected_owners: &[Address],
) -> Result<bool, CryptoError> {
    use rayon::prelude::*;

    if inputs.len() != messages.len() || inputs.len() != expected_owners.len() {
        return Err(CryptoError::Signing(
            "batch verification length mismatch".to_string(),
        ));
    }

    inputs
        .par_iter()
        .zip(messages.par_iter())
        .zip(expected_owners.par_iter())
        .try_for_each(|((input, msg), owner)| verify_input_signature(input, msg, owner))?;

    Ok(true)
}

/// Validate a single transaction against the current UTXO set.
///
/// Returns `Ok(())` when every input references a live UTXO, the signature
/// verifies, and value conservation holds.  This is a lightweight
/// pre-filter for mempool drains so that an invalid tx cannot destroy an
/// entire batch of otherwise valid txs.
pub fn validate_tx(
    tx: &zekko_types::Tx,
    lookup: impl Fn(&Utxo) -> Option<UtxoEntry>,
    _is_nullifier_spent: impl Fn(&[u8; 32]) -> bool,
) -> Result<(), LedgerError> {
    if matches!(
        tx.kind,
        TxKind::Shielded { .. }
            | TxKind::Shield { .. }
            | TxKind::Spend { .. }
            | TxKind::Unshield { .. }
    ) {
        return Err(LedgerError::UnsupportedTxKind(
            "shielded transactions are not supported".into(),
        ));
    }

    if tx.inputs.is_empty() {
        return Err(LedgerError::NonCoinbaseEmptyInputs { index: 0 });
    }

    let mut sum_in: u128 = 0;
    let signing_hash = tx.signing_hash();

    for (in_idx, input) in tx.inputs.iter().enumerate() {
        let u = Utxo {
            tx: input.prev_tx,
            idx: input.prev_idx,
        };
        let entry = lookup(&u).ok_or(LedgerError::UnknownUtxo(u))?;

        verify_input_signature(input, &signing_hash.0, &entry.owner).map_err(|_| {
            LedgerError::InvalidSignature {
                tx_id: tx.id(),
                input_index: in_idx,
            }
        })?;

        sum_in = sum_in
            .checked_add(entry.value.0)
            .ok_or(LedgerError::Overflow)?;
    }

    let mut sum_out: u128 = 0;
    for out in &tx.outputs {
        sum_out = sum_out
            .checked_add(out.value.0)
            .ok_or(LedgerError::Overflow)?;
    }

    let total_out = sum_out.checked_add(tx.fee.0).ok_or(LedgerError::Overflow)?;
    if sum_in < total_out {
        return Err(LedgerError::ValueConservation {
            sum_in,
            sum_out: total_out,
            reward: 0,
        });
    }

    if let TxKind::Stake { validator_pubkey } = &tx.kind {
        let _ = validate_stake_tx(tx, validator_pubkey)?;
    }

    Ok(())
}

/// Validate structural and authentication invariants for a `TxKind::Stake` transaction.
///
/// Requires:
/// - non-empty inputs (enforced before/here),
/// - at least one output (`outputs[0]` is the locked stake; `outputs[1..]` are optional change),
/// - strictly positive stake amount (`outputs[0].value > 0`),
/// - `outputs[0].owner == Address::from_pubkey(validator_pubkey)`,
/// - input 0's pubkey resolves to the validator address (preventing unauthenticated stake tampering).
pub(crate) fn validate_stake_tx(
    tx: &zekko_types::Tx,
    validator_pubkey: &[u8],
) -> Result<Amount, LedgerError> {
    let first_input = tx
        .inputs
        .first()
        .ok_or(LedgerError::NonCoinbaseEmptyInputs { index: 0 })?;
    let stake_out = tx
        .outputs
        .first()
        .ok_or_else(|| LedgerError::InvalidStakeTransaction {
            reason: "stake tx must have at least one output".into(),
        })?;
    if stake_out.value.0 == 0 {
        return Err(LedgerError::InvalidStakeTransaction {
            reason: "stake amount must be > 0".into(),
        });
    }
    let validator_addr = Address::from_pubkey(validator_pubkey);
    if stake_out.owner != validator_addr {
        return Err(LedgerError::InvalidStakeTransaction {
            reason: "stake output must be to the validator address".into(),
        });
    }
    if Address::from_pubkey(&first_input.pubkey) != validator_addr {
        return Err(LedgerError::InvalidStakeTransaction {
            reason: "stake tx input 0 must be signed by the validator's address".into(),
        });
    }
    Ok(stake_out.value)
}

/// Delta produced by validating a block against a head + UTXO set snapshot.
#[derive(Debug)]
pub struct BlockDelta {
    pub(crate) post_head: Head,
    pub(crate) consumed: Vec<Utxo>,
    pub(crate) created: HashMap<Utxo, UtxoEntry>,
    /// Net additive stake changes per validator (Stake txs).
    pub(crate) stake_updates: Vec<(Vec<u8>, Amount)>,
    /// New unbonding entries from `Unstake` txs in this block.
    pub(crate) unbonding_additions: Vec<UnbondingEntry>,
    /// Stake decrements per validator from `Unstake` txs in this block.
    /// Applied to the registry alongside `stake_updates`.
    pub(crate) stake_decrements: Vec<(Vec<u8>, Amount)>,
    /// Shielded nullifiers spent in this block.
    #[allow(dead_code)] // read in in_memory.rs apply_block / apply_block_parallel
    pub(crate) spent_nullifiers: Vec<[u8; 32]>,
}

/// Shared validation + delta extraction.
pub fn validate_and_delta(
    block: &Block,
    head: &Head,
    mut lookup: impl FnMut(&Utxo) -> Option<UtxoEntry>,
    mut validator_stake: impl FnMut(&[u8]) -> Amount,
    _is_nullifier_spent: impl FnMut(&[u8; 32]) -> bool,
) -> Result<BlockDelta, LedgerError> {
    // 1) Height check.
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

    // 2) Reward check.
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

    // 3) Supply cap.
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

    // 4) Per-tx validation and delta extraction.
    let mut consumed = Vec::<Utxo>::new();
    let mut created = HashMap::<Utxo, UtxoEntry>::new();
    let mut spent_this_block = HashSet::<Utxo>::new();
    let spent_nullifiers = Vec::<[u8; 32]>::new();
    let mut stake_updates: Vec<(Vec<u8>, Amount)> = Vec::new();
    let mut unbonding_additions: Vec<UnbondingEntry> = Vec::new();
    let mut stake_decrements: Vec<(Vec<u8>, Amount)> = Vec::new();
    let mut running_unstake: HashMap<Vec<u8>, u128> = HashMap::new();

    for (idx, tx) in block.txs.iter().enumerate() {
        if matches!(
            tx.kind,
            TxKind::Shielded { .. }
                | TxKind::Shield { .. }
                | TxKind::Spend { .. }
                | TxKind::Unshield { .. }
        ) {
            return Err(LedgerError::UnsupportedTxKind(
                "shielded transactions are not supported".into(),
            ));
        }

        let mut sum_in: u128 = 0;
        let signing_hash = tx.signing_hash();

        for (in_idx, input) in tx.inputs.iter().enumerate() {
            let u = Utxo {
                tx: input.prev_tx,
                idx: input.prev_idx,
            };
            if !spent_this_block.insert(u) {
                return Err(LedgerError::DoubleSpend(u));
            }
            let entry = created.remove(&u).or_else(|| {
                let e = lookup(&u)?;
                consumed.push(u);
                Some(e)
            });
            let entry = entry.ok_or(LedgerError::UnknownUtxo(u))?;

            if verify_input_signature(input, &signing_hash.0, &entry.owner).is_err() {
                return Err(LedgerError::InvalidSignature {
                    tx_id: tx.id(),
                    input_index: in_idx,
                });
            }

            sum_in = sum_in
                .checked_add(entry.value.0)
                .ok_or(LedgerError::Overflow)?;
        }

        let mut sum_out: u128 = 0;
        for out in &tx.outputs {
            sum_out = sum_out
                .checked_add(out.value.0)
                .ok_or(LedgerError::Overflow)?;
        }

        if tx.inputs.is_empty() {
            if idx != 0 || !matches!(tx.kind, TxKind::Transfer) {
                return Err(LedgerError::NonCoinbaseEmptyInputs { index: idx });
            }
        } else if let TxKind::Stake { validator_pubkey } = &tx.kind {
            let stake_amount = validate_stake_tx(tx, validator_pubkey)?;
            let total_out = sum_out.checked_add(tx.fee.0).ok_or(LedgerError::Overflow)?;
            if total_out > sum_in {
                return Err(LedgerError::ValueConservation {
                    sum_in,
                    sum_out: total_out,
                    reward: 0,
                });
            }
            stake_updates.push((validator_pubkey.clone(), stake_amount));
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
            let validator_addr = Address::from_pubkey(validator_pubkey);
            let authorised = tx
                .inputs
                .iter()
                .any(|input| Address::from_pubkey(&input.pubkey) == validator_addr);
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
        let is_stake_tx = matches!(tx.kind, TxKind::Stake { .. });
        for (i, out) in tx.outputs.iter().enumerate() {
            // For Stake txs, outputs[0] is locked as validator stake and MUST NOT
            // enter the spendable UTXO set. Change outputs (outputs[1..]) remain spendable.
            if is_stake_tx && i == 0 {
                continue;
            }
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
        spent_nullifiers,
    })
}

/// Determine the coinbase reward declared inside a block.
pub fn block_coinbase_reward(block: &Block) -> u128 {
    let Some(first) = block.txs.first() else {
        return 0;
    };
    if !first.inputs.is_empty() || !matches!(first.kind, TxKind::Transfer) {
        warn!(target = "zekko-ledger", "first tx is not a coinbase");
        return 0;
    }
    first.outputs.iter().map(|o| o.value.0).sum()
}
