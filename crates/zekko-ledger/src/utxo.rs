// SPDX-License-Identifier: MIT OR Apache-2.0

use serde::{Deserialize, Serialize};
use zekko_types::{Address, Amount};

/// Stored UTXO state: the amount and owner recorded for each live output.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct UtxoEntry {
    /// Owner address allowed to spend.
    pub owner: Address,
    /// Amount locked.
    pub value: Amount,
    /// Block height at which the output was created.
    pub height: u64,
}
