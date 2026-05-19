//! Zekko Light Client — header-chain verification without full node data.
//!
//! Protocol:
//!   1. Start from a trusted genesis header.
//!   2. apply_header() verifies: hash self-consistent, height += 1, parent_hash matches.
//!   3. sync_from() downloads headers from RPC GET /api/header/{height} and applies them.
//!   4. state_root_at(h) returns the verified state root at height h.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct LightHeader {
    pub height:      u64,
    pub parent_hash: [u8; 32],
    pub state_root:  [u8; 32],
    pub timestamp:   u64,
    pub proposer:    [u8; 32],
    /// BLAKE3("zekko-header-v1" || height_le || parent_hash || state_root || timestamp_le || proposer)
    pub hash: [u8; 32],
}

impl LightHeader {
    pub fn compute_hash(&self) -> [u8; 32] {
        *blake3::Hasher::new()
            .update(b"zekko-header-v1")
            .update(&self.height.to_le_bytes())
            .update(&self.parent_hash)
            .update(&self.state_root)
            .update(&self.timestamp.to_le_bytes())
            .update(&self.proposer)
            .finalize().as_bytes()
    }
    pub fn verify_hash(&self) -> bool { self.hash == self.compute_hash() }
}

#[derive(Debug, thiserror::Error)]
pub enum LcError {
    #[error("hash mismatch at h={0}")]          Hash(u64),
    #[error("parent mismatch at h={0}")]         Parent(u64),
    #[error("height gap: expected {1}, got {2}")] Gap(u64, u64, u64),
    #[error("rpc: {0}")]                          Rpc(String),
    #[error("empty chain")]                       Empty,
}

pub struct LightClient {
    headers: BTreeMap<u64, LightHeader>,
    tip:     u64,
}

impl LightClient {
    pub fn new(genesis: LightHeader) -> Self {
        let tip = genesis.height;
        let mut m = BTreeMap::new();
        m.insert(genesis.height, genesis);
        Self { headers: m, tip }
    }

    pub fn tip(&self) -> u64 { self.tip }

    pub fn state_root_at(&self, h: u64) -> Option<[u8; 32]> {
        self.headers.get(&h).map(|hdr| hdr.state_root)
    }

    pub fn apply_header(&mut self, hdr: LightHeader) -> Result<(), LcError> {
        if !hdr.verify_hash() { return Err(LcError::Hash(hdr.height)); }
        let exp = self.tip + 1;
        if hdr.height != exp { return Err(LcError::Gap(self.tip, exp, hdr.height)); }
        let parent = self.headers.get(&self.tip).expect("tip must exist");
        if hdr.parent_hash != parent.hash { return Err(LcError::Parent(hdr.height)); }
        self.tip = hdr.height;
        self.headers.insert(hdr.height, hdr);
        Ok(())
    }

    pub fn apply_headers(&mut self, hdrs: Vec<LightHeader>) -> Result<(), LcError> {
        if hdrs.is_empty() { return Err(LcError::Empty); }
        for h in hdrs { self.apply_header(h)?; }
        Ok(())
    }

    /// Downloads headers from `{rpc}/api/header/{height}` and applies them.
    /// Compile with feature `sync` to enable (brings in reqwest).
    #[cfg(feature = "sync")]
    pub async fn sync_from(&mut self, rpc: &str, from: u64, to: u64) -> Result<u64, LcError> {
        let client = reqwest::Client::new();
        let mut synced = 0u64;
        for h in from..=to {
            let url = format!("{rpc}/api/header/{h}");
            let hdr: LightHeader = client.get(&url).send().await
                .map_err(|e| LcError::Rpc(e.to_string()))?
                .json().await
                .map_err(|e| LcError::Rpc(e.to_string()))?;
            self.apply_header(hdr)?;
            synced += 1;
        }
        Ok(synced)
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn genesis() -> LightHeader {
        let mut h = LightHeader {
            height:0, parent_hash:[0u8;32], state_root:[1u8;32],
            timestamp:1_700_000_000, proposer:[9u8;32], hash:[0u8;32],
        };
        h.hash = h.compute_hash(); h
    }
    fn next(p: &LightHeader) -> LightHeader {
        let mut h = LightHeader {
            height: p.height+1, parent_hash: p.hash,
            state_root: [(p.height+2) as u8; 32],
            timestamp: p.timestamp+3000, proposer:[9u8;32], hash:[0u8;32],
        };
        h.hash = h.compute_hash(); h
    }

    #[test] fn apply_single() {
        let g = genesis(); let h1 = next(&g);
        let mut lc = LightClient::new(g);
        lc.apply_header(h1).unwrap();
        assert_eq!(lc.tip(), 1);
    }
    #[test] fn apply_chain() {
        let g = genesis(); let h1=next(&g); let h2=next(&h1); let h3=next(&h2);
        let mut lc = LightClient::new(g);
        lc.apply_headers(vec![h1,h2,h3]).unwrap();
        assert_eq!(lc.tip(), 3);
    }
    #[test] fn wrong_parent_rejected() {
        let g = genesis(); let mut bad = next(&g);
        bad.parent_hash = [0xff;32]; bad.hash = bad.compute_hash();
        let mut lc = LightClient::new(g);
        assert!(matches!(lc.apply_header(bad), Err(LcError::Parent(_))));
    }
    #[test] fn gap_rejected() {
        let g = genesis(); let h1=next(&g); let h2=next(&h1);
        let mut lc = LightClient::new(g);
        assert!(matches!(lc.apply_header(h2), Err(LcError::Gap(_, _, _))));
    }
    #[test] fn tampered_hash_rejected() {
        let g = genesis(); let mut bad = next(&g);
        bad.hash[0] ^= 0xff;
        let mut lc = LightClient::new(g);
        assert!(matches!(lc.apply_header(bad), Err(LcError::Hash(_))));
    }
    #[test] fn state_root_query() {
        let g = genesis(); let h1=next(&g); let root=h1.state_root;
        let mut lc = LightClient::new(g);
        lc.apply_header(h1).unwrap();
        assert_eq!(lc.state_root_at(1), Some(root));
        assert_eq!(lc.state_root_at(99), None);
    }
}
