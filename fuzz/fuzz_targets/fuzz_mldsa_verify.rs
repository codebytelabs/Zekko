#![no_main]

use libfuzzer_sys::fuzz_target;
use zekko_crypto::mldsa::{MlDsaLevel, MlDsaPublicKey, MlDsaSignature, MAX_CONTEXT_LEN};

const LEVELS: [MlDsaLevel; 3] = [
    MlDsaLevel::MlDsa44,
    MlDsaLevel::MlDsa65,
    MlDsaLevel::MlDsa87,
];

fuzz_target!(|data: &[u8]| {
    let Some((&selector, rest)) = data.split_first() else {
        return;
    };

    let level = LEVELS[usize::from(selector) % LEVELS.len()];
    let pk_len = level.pk_len();
    let sig_len = level.sig_len();

    if rest.len() < pk_len {
        let _ = MlDsaPublicKey::from_bytes(level, rest);
        return;
    }

    let (pk_bytes, after_pk) = rest.split_at(pk_len);
    if after_pk.len() < sig_len {
        let _ = MlDsaPublicKey::from_bytes(level, pk_bytes);
        let _ = MlDsaSignature::from_bytes(level, after_pk);
        return;
    }

    let (sig_bytes, tail) = after_pk.split_at(sig_len);
    let (ctx, msg) = if let Some((&ctx_len_byte, msg_and_ctx)) = tail.split_first() {
        let ctx_len = usize::from(ctx_len_byte)
            .min(MAX_CONTEXT_LEN)
            .min(msg_and_ctx.len());
        msg_and_ctx.split_at(ctx_len)
    } else {
        (&[][..], &[][..])
    };

    if let (Ok(pk), Ok(sig)) = (
        MlDsaPublicKey::from_bytes(level, pk_bytes),
        MlDsaSignature::from_bytes(level, sig_bytes),
    ) {
        let _ = pk.verify(msg, ctx, &sig);
    }
});
