#![no_main]

use libfuzzer_sys::fuzz_target;
use zekko_ledger::{InMemoryLedger, Ledger};
use zekko_types::Block;

fuzz_target!(|data: &[u8]| {
    if let Ok(block) = bincode::deserialize::<Block>(data) {
        let ledger_seq = InMemoryLedger::new();
        let ledger_par = InMemoryLedger::new();

        let res_seq = ledger_seq.apply_block(&block);
        let res_par = ledger_par.apply_block_parallel(&block);

        if let (Ok(root_seq), Ok(root_par)) = (res_seq, res_par) {
            assert_eq!(root_seq, root_par);
        }
    }
});
