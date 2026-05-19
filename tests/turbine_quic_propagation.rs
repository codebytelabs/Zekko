//! Integration test for Turbine block propagation over QUIC transport.

use zekko_p2p::{turbine::shred_block, fec::FecConfig};
use zekko_types::Hash;

#[test]
fn turbine_shred_and_reassemble() {
    let block_hash = Hash([1u8; 32]);
    let block_data = vec![2u8; 1024 * 100]; // 100KB block
    
    let config = FecConfig {
        data_shards: 4,
        parity_shards: 2,
    };
    
    // Shred the block
    let shred_set = shred_block(
        block_hash,
        &block_data,
        &config,
        |_| vec![3u8; 64], // Mock signature
    ).expect("shredding should succeed");
    
    assert_eq!(shred_set.shreds.len(), 6); // 4 data + 2 parity
    assert_eq!(shred_set.config.data_shards, 4);
    
    // Reassemble from all shreds
    let mut shreds: Vec<Option<zekko_p2p::turbine::Shred>> = shred_set
        .shreds
        .into_iter()
        .map(Some)
        .collect();
    
    let reassembled = zekko_p2p::turbine::reassemble_block(
        block_hash,
        &mut shreds,
        &config,
    ).expect("reassembly should succeed");
    
    assert_eq!(reassembled, block_data);
}

#[test]
fn turbine_reassemble_with_missing_shreds() {
    let block_hash = Hash([1u8; 32]);
    let block_data = vec![2u8; 1024 * 100];
    
    let config = FecConfig {
        data_shards: 4,
        parity_shards: 2,
    };
    
    let shred_set = shred_block(
        block_hash,
        &block_data,
        &config,
        |_| vec![3u8; 64],
    ).expect("shredding should succeed");
    
    // Simulate losing 1 data shard (recoverable with 2 parity)
    let mut shreds: Vec<Option<zekko_p2p::turbine::Shred>> = shred_set
        .shreds
        .into_iter()
        .enumerate()
        .map(|(i, s)| if i == 0 { None } else { Some(s) })
        .collect();
    
    let reassembled = zekko_p2p::turbine::reassemble_block(
        block_hash,
        &mut shreds,
        &config,
    ).expect("reassembly with FEC should succeed");
    
    assert_eq!(reassembled, block_data);
}

#[test]
fn turbine_reassemble_fails_with_too_many_losses() {
    let block_hash = Hash([1u8; 32]);
    let block_data = vec![2u8; 1024 * 100];
    
    let config = FecConfig {
        data_shards: 4,
        parity_shards: 2,
    };
    
    let shred_set = shred_block(
        block_hash,
        &block_data,
        &config,
        |_| vec![3u8; 64],
    ).expect("shredding should succeed");
    
    // Lose 3 shards (unrecoverable with only 2 parity)
    let mut shreds: Vec<Option<zekko_p2p::turbine::Shred>> = shred_set
        .shreds
        .into_iter()
        .enumerate()
        .map(|(i, s)| if i < 3 { None } else { Some(s) })
        .collect();
    
    let result = zekko_p2p::turbine::reassemble_block(
        block_hash,
        &mut shreds,
        &config,
    );
    
    assert!(result.is_err(), "reassembly should fail with too many lost shards");
}
