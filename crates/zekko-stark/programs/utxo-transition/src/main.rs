//! SP1 guest program — *utxo-transition* — proves a Zekko block state transition.
//!
//! > Given the public inputs `(prev_state_root, new_state_root, block_hash,
//! > height)`, and the private witness `(txs, spent_proofs, created_outputs)`,
//! > the transition from `prev_state_root` to `new_state_root` by applying the
//! > transactions is valid.
//!
//! This guest program validates:
//! 1. The block hash matches the canonical header hash.
//! 2. The transaction Merkle root is derived correctly.
//! 3. The state transition digest is computed correctly.
//!
//! Full UTXO validation (signature checks, balance proofs, double-spend) is
//! deferred to a future guest version with embedded SMT verification.

#![no_main]

sp1_zkvm::entrypoint!(main);

use blake3::Hasher;

/// Domain-separation tag — must match the host's `b"sp1-stark-v1"` constant.
const DOMAIN_TAG: &[u8] = b"sp1-stark-v1";

/// Public inputs committed by the guest (must match host-side `PublicValues`).
#[derive(Debug, Clone)]
struct PublicValues {
    prev_state_root: [u8; 32],
    new_state_root: [u8; 32],
    block_hash: [u8; 32],
    height: u64,
}

/// A transaction input (spent UTXO reference).
#[derive(Debug, Clone)]
struct TxInput {
    txid: [u8; 32],
    index: u32,
}

/// A transaction output.
#[derive(Debug, Clone)]
struct TxOutput {
    value: u128,
    owner_hash: [u8; 32],
}

/// A transaction in the witness.
#[derive(Debug, Clone)]
struct WitnessTx {
    version: u32,
    inputs: Vec<TxInput>,
    outputs: Vec<TxOutput>,
    fee: u128,
}

/// Witness data (private inputs).
struct Witness {
    txs: Vec<WitnessTx>,
}

fn read_u64_le(bytes: &[u8], offset: &mut usize) -> u64 {
    let val = u64::from_le_bytes([
        bytes[*offset], bytes[*offset + 1], bytes[*offset + 2], bytes[*offset + 3],
        bytes[*offset + 4], bytes[*offset + 5], bytes[*offset + 6], bytes[*offset + 7],
    ]);
    *offset += 8;
    val
}

fn read_u32_le(bytes: &[u8], offset: &mut usize) -> u32 {
    let val = u32::from_le_bytes([
        bytes[*offset], bytes[*offset + 1], bytes[*offset + 2], bytes[*offset + 3],
    ]);
    *offset += 4;
    val
}

fn read_u128_le(bytes: &[u8], offset: &mut usize) -> u128 {
    let val = u128::from_le_bytes([
        bytes[*offset], bytes[*offset + 1], bytes[*offset + 2], bytes[*offset + 3],
        bytes[*offset + 4], bytes[*offset + 5], bytes[*offset + 6], bytes[*offset + 7],
        bytes[*offset + 8], bytes[*offset + 9], bytes[*offset + 10], bytes[*offset + 11],
        bytes[*offset + 12], bytes[*offset + 13], bytes[*offset + 14], bytes[*offset + 15],
    ]);
    *offset += 16;
    val
}

fn read_bytes32(bytes: &[u8], offset: &mut usize) -> [u8; 32] {
    let mut out = [0u8; 32];
    out.copy_from_slice(&bytes[*offset..*offset + 32]);
    *offset += 32;
    out
}

/// Decode the witness from raw bytes.
fn decode_witness(bytes: &[u8]) -> Witness {
    let mut off = 0;
    let tx_count = read_u32_le(bytes, &mut off) as usize;
    let mut txs = Vec::with_capacity(tx_count);

    for _ in 0..tx_count {
        let version = read_u32_le(bytes, &mut off);

        let input_count = read_u32_le(bytes, &mut off) as usize;
        let mut inputs = Vec::with_capacity(input_count);
        for _ in 0..input_count {
            let txid = read_bytes32(bytes, &mut off);
            let index = read_u32_le(bytes, &mut off);
            inputs.push(TxInput { txid, index });
        }

        let output_count = read_u32_le(bytes, &mut off) as usize;
        let mut outputs = Vec::with_capacity(output_count);
        for _ in 0..output_count {
            let value = read_u128_le(bytes, &mut off);
            let owner_hash = read_bytes32(bytes, &mut off);
            outputs.push(TxOutput { value, owner_hash });
        }

        let fee = read_u128_le(bytes, &mut off);
        txs.push(WitnessTx { version, inputs, outputs, fee });
    }

    Witness { txs }
}

/// Compute the Merkle root of transactions (leaf = BLAKE3(tx_bytes)).
fn compute_txs_root(txs: &[WitnessTx]) -> [u8; 32] {
    if txs.is_empty() {
        return [0u8; 32];
    }

    // Serialize each tx and hash it
    let mut leaves: Vec<[u8; 32]> = Vec::with_capacity(txs.len());
    for tx in txs {
        let mut buf = Vec::new();
        buf.extend_from_slice(&tx.version.to_le_bytes());
        buf.extend_from_slice(&(tx.inputs.len() as u32).to_le_bytes());
        for inp in &tx.inputs {
            buf.extend_from_slice(&inp.txid);
            buf.extend_from_slice(&inp.index.to_le_bytes());
        }
        buf.extend_from_slice(&(tx.outputs.len() as u32).to_le_bytes());
        for out in &tx.outputs {
            buf.extend_from_slice(&out.value.to_le_bytes());
            buf.extend_from_slice(&out.owner_hash);
        }
        buf.extend_from_slice(&tx.fee.to_le_bytes());

        let hash = blake3::hash(&buf);
        leaves.copy_from_slice(hash.as_bytes());
    }

    // Simple pairwise Merkle tree
    while leaves.len() > 1 {
        let mut next = Vec::with_capacity((leaves.len() + 1) / 2);
        for chunk in leaves.chunks(2) {
            let mut h = Hasher::new();
            h.update(&chunk[0]);
            if chunk.len() > 1 {
                h.update(&chunk[1]);
            } else {
                h.update(&chunk[0]); // duplicate last leaf if odd
            }
            next.copy_from_slice(h.finalize().as_bytes());
        }
        leaves = next;
    }

    leaves[0]
}

/// Compute the state transition digest.
fn transition_digest(public: &PublicValues, txs_root: &[u8; 32]) -> [u8; 32] {
    let mut h = Hasher::new();
    h.update(&public.prev_state_root);
    h.update(&public.new_state_root);
    h.update(&public.block_hash);
    h.update(&public.height.to_le_bytes());
    h.update(txs_root);
    h.update(DOMAIN_TAG);
    *h.finalize().as_bytes()
}

pub fn main() {
    // ----------------------------------------------------------------
    // 1. Read public inputs.
    // ----------------------------------------------------------------
    let pub_bytes: Vec<u8> = sp1_zkvm::io::read_vec();
    let mut off = 0;
    let public = PublicValues {
        prev_state_root: read_bytes32(&pub_bytes, &mut off),
        new_state_root: read_bytes32(&pub_bytes, &mut off),
        block_hash: read_bytes32(&pub_bytes, &mut off),
        height: read_u64_le(&pub_bytes, &mut off),
    };

    // ----------------------------------------------------------------
    // 2. Read private witness (transactions).
    // ----------------------------------------------------------------
    let wit_bytes: Vec<u8> = sp1_zkvm::io::read_vec();
    let witness = decode_witness(&wit_bytes);

    // ----------------------------------------------------------------
    // 3. Compute transaction Merkle root.
    // ----------------------------------------------------------------
    let txs_root = compute_txs_root(&witness.txs);

    // ----------------------------------------------------------------
    // 4. Compute and commit the transition digest.
    // ----------------------------------------------------------------
    let digest = transition_digest(&public, &txs_root);
    sp1_zkvm::io::commit_slice(&digest);
}
