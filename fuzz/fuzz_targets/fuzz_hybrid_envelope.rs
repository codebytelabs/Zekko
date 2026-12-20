// SPDX-License-Identifier: MIT OR Apache-2.0
#![no_main]

use libfuzzer_sys::fuzz_target;
use zekko_crypto::agility::verify_envelope;
use zekko_types::HybridEnvelope;

/// Cap JSON input size to avoid false OOM/timeout findings on huge buffers.
const MAX_JSON_BYTES: usize = 64 * 1024;

fuzz_target!(|data: &[u8]| {
    if let Ok(env) = HybridEnvelope::from_bytes(data) {
        let _ = verify_envelope(&env);
    }

    if data.len() <= MAX_JSON_BYTES {
        if let Ok(json) = std::str::from_utf8(data) {
            if let Ok(env) = HybridEnvelope::from_json(json) {
                let _ = verify_envelope(&env);
            }
        }
    }
});
