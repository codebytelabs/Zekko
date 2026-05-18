//! Reed-Solomon Forward Error Correction (FEC) for block propagation.
//!
//! Splits a block into data shreds, adds parity shreds, and allows
//! reconstruction from any K-of-N subset.

use reed_solomon_erasure::galois_8::ReedSolomon;
use thiserror::Error;

/// FEC errors.
#[derive(Debug, Error)]
pub enum FecError {
    /// Reed-Solomon encoding failed.
    #[error("reed-solomon encode failed: {0}")]
    Encode(String),
    /// Reed-Solomon reconstruction failed.
    #[error("reed-solomon reconstruction failed: {0}")]
    Reconstruct(String),
    /// Not enough shreds to reconstruct.
    #[error("insufficient shreds: got {got}, need {need}")]
    InsufficientShreds { got: usize, need: usize },
}

/// FEC parameters for a given block.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct FecConfig {
    /// Number of data shreds (K).
    pub data_shards: usize,
    /// Number of parity shreds (N-K).
    pub parity_shards: usize,
}

impl FecConfig {
    /// Total shreds (N).
    pub fn total_shards(&self) -> usize {
        self.data_shards + self.parity_shards
    }

    /// Minimum shreds needed for reconstruction (K).
    pub fn min_shards(&self) -> usize {
        self.data_shards
    }

    /// Default config: 32 data + 32 parity = 64 total shreds.
    /// Allows reconstruction even if 50% of shreds are lost.
    pub fn default_for_block() -> Self {
        Self {
            data_shards: 32,
            parity_shards: 32,
        }
    }
}

/// Encode raw block bytes into N shreds (K data + N-K parity).
///
/// Each shred is padded to the same length. Returns a Vec of `total_shards`
/// byte vectors.
pub fn encode_block(data: &[u8], config: &FecConfig) -> Result<Vec<Vec<u8>>, FecError> {
    let total = config.total_shards();
    let data_shards = config.data_shards;

    // Shard size: ceil(len / data_shards)
    let shard_size = (data.len() + data_shards - 1) / data_shards;

    // Split data into shards, pad last shard
    let mut shards: Vec<Vec<u8>> = Vec::with_capacity(total);
    for i in 0..data_shards {
        let start = i * shard_size;
        let end = ((i + 1) * shard_size).min(data.len());
        let mut shard = data[start..end].to_vec();
        shard.resize(shard_size, 0);
        shards.push(shard);
    }
    for _ in data_shards..total {
        shards.push(vec![0u8; shard_size]);
    }

    let rs = ReedSolomon::new(data_shards, total - data_shards)
        .map_err(|e| FecError::Encode(format!("{:?}", e)))?;

    rs.encode(&mut shards)
        .map_err(|e| FecError::Encode(format!("{:?}", e)))?;

    Ok(shards)
}

/// Reconstruct original data from a subset of shreds.
///
/// `shards` is a Vec of `total_shards` elements where `Some(data)` is present
/// and `None` is missing. At least `data_shards` must be `Some`.
pub fn decode_block(
    shards: &mut [Option<Vec<u8>>],
    config: &FecConfig,
) -> Result<Vec<u8>, FecError> {
    let total = config.total_shards();
    let data_shards = config.data_shards;

    let present = shards.iter().filter(|s| s.is_some()).count();
    if present < data_shards {
        return Err(FecError::InsufficientShreds {
            got: present,
            need: data_shards,
        });
    }

    let rs = ReedSolomon::new(data_shards, total - data_shards)
        .map_err(|e| FecError::Reconstruct(format!("{:?}", e)))?;

    rs.reconstruct(shards)
        .map_err(|e| FecError::Reconstruct(format!("{:?}", e)))?;

    // Concatenate the first `data_shards` shards and trim padding
    let mut result = Vec::new();
    for i in 0..data_shards {
        result.extend_from_slice(&shards[i].as_ref().unwrap());
    }

    // Trim trailing zeros (padding). We don't know the exact original length,
    // so we keep all bytes. Callers should know the expected size or use
    // a length prefix in the serialized data.
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_no_loss() {
        let data = b"hello world, this is a test block for turbine FEC";
        let config = FecConfig {
            data_shards: 4,
            parity_shards: 2,
        };

        let encoded = encode_block(data, &config).unwrap();
        assert_eq!(encoded.len(), 6);

        let mut shards: Vec<Option<Vec<u8>>> =
            encoded.into_iter().map(Some).collect();
        let decoded = decode_block(&mut shards, &config).unwrap();
        assert_eq!(&decoded[..data.len()], data.as_slice());
    }

    #[test]
    fn reconstruct_with_missing_parity() {
        let data = b"some data that we want to recover even if half is lost";
        let config = FecConfig {
            data_shards: 4,
            parity_shards: 4,
        };

        let encoded = encode_block(data, &config).unwrap();
        let mut shards: Vec<Option<Vec<u8>>> = encoded.into_iter().map(Some).collect();

        // Drop all parity shreds (indices 4..8)
        for i in 4..8 {
            shards[i] = None;
        }

        let decoded = decode_block(&mut shards, &config).unwrap();
        assert_eq!(&decoded[..data.len()], data.as_slice());
    }

    #[test]
    fn reconstruct_with_some_data_loss() {
        let data = b"this test drops some data shards and relies on parity";
        let config = FecConfig {
            data_shards: 4,
            parity_shards: 4,
        };

        let encoded = encode_block(data, &config).unwrap();
        let mut shards: Vec<Option<Vec<u8>>> = encoded.into_iter().map(Some).collect();

        // Drop 2 data shreds and 2 parity shreds
        shards[0] = None;
        shards[2] = None;
        shards[5] = None;
        shards[7] = None;

        let decoded = decode_block(&mut shards, &config).unwrap();
        assert_eq!(&decoded[..data.len()], data.as_slice());
    }

    #[test]
    fn insufficient_shreds_fails() {
        let data = b"not enough shreds to reconstruct";
        let config = FecConfig {
            data_shards: 4,
            parity_shards: 2,
        };

        let encoded = encode_block(data, &config).unwrap();
        let mut shards: Vec<Option<Vec<u8>>> = encoded.into_iter().map(Some).collect();

        // Drop 3 of 6 shreds — only 3 left, need 4
        shards[0] = None;
        shards[2] = None;
        shards[4] = None;

        assert!(decode_block(&mut shards, &config).is_err());
    }

    #[test]
    fn default_config_32_32() {
        let data = vec![0xABu8; 1024 * 64]; // 64 KB
        let config = FecConfig::default_for_block();
        let encoded = encode_block(&data, &config).unwrap();
        assert_eq!(encoded.len(), 64);

        let mut shards: Vec<Option<Vec<u8>>> = encoded.into_iter().map(Some).collect();
        // Drop 30 shreds (more than 50% loss)
        for i in 0..30 {
            shards[i] = None;
        }
        let decoded = decode_block(&mut shards, &config).unwrap();
        assert_eq!(&decoded[..data.len()], data.as_slice());
    }
}
