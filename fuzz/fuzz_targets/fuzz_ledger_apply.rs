// SPDX-License-Identifier: MIT OR Apache-2.0
#![no_main]

use bincode::Options as _;
use libfuzzer_sys::fuzz_target;
use zekko_ledger::{InMemoryLedger, Ledger};
use zekko_types::Block;

/// Cap bincode deserialization size so libFuzzer cannot trigger false OOM
/// crashes on crafted huge length prefixes.
const MAX_BLOCK_BYTES: u64 = 64 * 1024;

fuzz_target!(|data: &[u8]| {
    let block = bincode::DefaultOptions::new()
        .with_fixint_encoding()
        .allow_trailing_bytes()
        .with_limit(MAX_BLOCK_BYTES)
        .deserialize::<Block>(data);

    if let Ok(block) = block {
        let ledger_seq = InMemoryLedger::new();
        let ledger_par = InMemoryLedger::new();

        let res_seq = ledger_seq.apply_block(&block);
        let res_par = ledger_par.apply_block_parallel(&block);

        if let (Ok(root_seq), Ok(root_par)) = (res_seq, res_par) {
            assert_eq!(root_seq, root_par);
        }
    }
});
