#![no_main]

use libfuzzer_sys::fuzz_target;
use zekko_crypto::agility::verify_envelope;
use zekko_types::HybridEnvelope;

fuzz_target!(|data: &[u8]| {
    if let Ok(env) = HybridEnvelope::from_bytes(data) {
        let _ = verify_envelope(&env);
    }

    if let Ok(json) = std::str::from_utf8(data) {
        if let Ok(env) = HybridEnvelope::from_json(json) {
            let _ = verify_envelope(&env);
        }
    }
});
