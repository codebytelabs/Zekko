// SPDX-License-Identifier: MIT OR Apache-2.0
//! Constant-product AMM (`x * y = k`) quoting, pool views, and hybrid-signed swap verification.
//!
//! All reserve and output calculations use exact 256-bit `mul_div_u128` integer
//! arithmetic with zero floating-point math in state or quoting logic, matching
//! `NodeState::seal_block` bit-for-bit.

use crate::state::{mul_div_u128, now_unix, AmmPoolState, NodeError, NodeState};
use crate::tx::{verify_post_quantum_envelope, AssetId, TxValidationError, MIN_TX_FEE_ZEK};
use serde::{Deserialize, Serialize};
use zekko_types::{Address, HybridEnvelope};

/// Basis-points denominator (`10,000 bps = 100%`).
const BPS_DENOMINATOR: u128 = 10_000;

/// Fixed-point decimal scale (`10^8`) for human-readable spot price formatting.
const SPOT_PRICE_PRECISION: u32 = 8;

/// Canonical JSON swap payload signed inside a client [`HybridEnvelope`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SwapIntent {
    /// Target chain ID (must match the node's active genesis `chain_id`).
    pub chain_id: String,
    /// Trader Bech32m address (`zk1...`, must match envelope public key derivation).
    pub from: String,
    /// Target AMM pool identifier (e.g. `"ZKO-USDC"` or `"ZKO-WBTC"`).
    pub pool_id: String,
    /// Input asset symbol (`"ZKO"`, `"USDC"`, or `"WBTC"`).
    pub token_in: String,
    /// Input swap amount in base units encoded as a decimal string.
    pub amount_in: String,
    /// Minimum acceptable output amount in base units (slippage protection).
    pub min_amount_out: String,
    /// Transaction gas fee in `zek` (`10^-18 ZKO`) encoded as a decimal string.
    pub fee_zek: String,
    /// Trader monotonic account nonce (replay protection).
    pub nonce: u64,
    /// UNIX timestamp (seconds) after which this swap intent is expired.
    pub expires_at_unix: u64,
}

/// AMM pool state enriched with integer-derived human-readable spot prices.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PoolView {
    /// Underlying persisted pool state.
    #[serde(flatten)]
    pub pool: AmmPoolState,
    /// Human-readable spot price of `token_a` denominated in `token_b` (8 decimal places).
    pub spot_price_b_per_a: String,
    /// Human-readable spot price of `token_b` denominated in `token_a` (8 decimal places).
    pub spot_price_a_per_b: String,
}

/// Response returned by `GET /v1/pools` and JSON-RPC `zekko_getPools`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PoolsResponse {
    /// Active AMM liquidity pools.
    pub pools: Vec<PoolView>,
}

/// Query parameters for `GET /v1/swap/quote`.
#[derive(Clone, Debug, Deserialize)]
pub struct SwapQuoteQuery {
    /// AMM pool identifier (`pool` or `pool_id`).
    #[serde(alias = "pool_id")]
    pub pool: String,
    /// Input asset symbol (`ZKO`, `USDC`, or `WBTC`).
    pub token_in: String,
    /// Input amount in base units (decimal string).
    pub amount_in: String,
}

/// Deterministic constant-product swap quote returned by `GET /v1/swap/quote`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SwapQuoteResponse {
    /// AMM pool identifier.
    pub pool_id: String,
    /// Input asset symbol.
    pub token_in: String,
    /// Output asset symbol.
    pub token_out: String,
    /// Input amount in base units (decimal string).
    pub amount_in: String,
    /// Quoted output amount in base units (decimal string).
    pub amount_out: String,
    /// Pool fee deducted from `amount_in` in input base units (decimal string).
    pub fee_amount: String,
    /// Pool fee rate in basis points (e.g. `30` = `0.30%`).
    pub fee_bps: u16,
    /// Estimated price impact in basis points (`0..=10_000`).
    pub price_impact_bps: u64,
    /// Recommended `min_amount_out` with a 1.00% slippage tolerance (decimal string).
    pub min_amount_out_1pct: String,
    /// Current pool input reserve in base units (decimal string).
    pub reserve_in: String,
    /// Current pool output reserve in base units (decimal string).
    pub reserve_out: String,
}

/// Response returned on accepted AMM swap submission.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SubmitSwapResponse {
    /// Deterministic transaction identifier (64-char hex).
    pub tx_id: String,
    /// Initial admission status (`"pending"`).
    pub status: String,
    /// Quoted output amount in base units at admission time (decimal string).
    pub quoted_amount_out: String,
}

/// Internal typed quote calculation output.
#[derive(Clone, Copy, Debug)]
struct ComputedQuote {
    token_out: AssetId,
    amount_out: u128,
    fee_amount: u128,
    price_impact_bps: u64,
    min_amount_out_1pct: u128,
    reserve_in: u128,
    reserve_out: u128,
}

/// List all AMM pools enriched with integer-derived spot prices.
pub fn list_pool_views(state: &NodeState) -> Result<PoolsResponse, NodeError> {
    let raw_pools = state.list_pools()?;
    let mut pools = Vec::with_capacity(raw_pools.len());
    for pool in raw_pools {
        pools.push(enrich_pool_view(pool)?);
    }
    Ok(PoolsResponse { pools })
}

/// Enrich a single [`AmmPoolState`] with 8-decimal fixed-point spot prices.
pub fn enrich_pool_view(pool: AmmPoolState) -> Result<PoolView, NodeError> {
    let asset_a = AssetId::parse(&pool.token_a)?;
    let asset_b = AssetId::parse(&pool.token_b)?;
    let reserve_a = parse_u128_field(&pool.reserve_a, "reserve_a")?;
    let reserve_b = parse_u128_field(&pool.reserve_b, "reserve_b")?;

    let spot_price_b_per_a = format_spot_price(
        reserve_b,
        asset_b.decimals(),
        reserve_a,
        asset_a.decimals(),
        SPOT_PRICE_PRECISION,
    );
    let spot_price_a_per_b = format_spot_price(
        reserve_a,
        asset_a.decimals(),
        reserve_b,
        asset_b.decimals(),
        SPOT_PRICE_PRECISION,
    );

    Ok(PoolView {
        pool,
        spot_price_b_per_a,
        spot_price_a_per_b,
    })
}

/// Compute a deterministic constant-product quote for a pool stored in `state`.
pub fn quote_swap(
    state: &NodeState,
    pool_id: &str,
    token_in_raw: &str,
    amount_in_raw: &str,
) -> Result<SwapQuoteResponse, NodeError> {
    let trimmed_pool = pool_id.trim();
    if trimmed_pool.is_empty() {
        return Err(NodeError::BadRequest(
            "missing `pool` query parameter".to_owned(),
        ));
    }

    let pool = state.get_pool(trimmed_pool)?;
    let token_in = AssetId::parse(token_in_raw)?;
    let amount_in =
        amount_in_raw
            .trim()
            .parse::<u128>()
            .map_err(|_| TxValidationError::InvalidAmount {
                field: "amount_in",
                value: amount_in_raw.to_owned(),
            })?;
    if amount_in == 0 {
        return Err(TxValidationError::InvalidAmount {
            field: "amount_in",
            value: amount_in_raw.to_owned(),
        }
        .into());
    }

    let computed = compute_quote_for_pool(&pool, token_in, amount_in)?;

    Ok(SwapQuoteResponse {
        pool_id: pool.pool_id,
        token_in: token_in.symbol().to_owned(),
        token_out: computed.token_out.symbol().to_owned(),
        amount_in: amount_in.to_string(),
        amount_out: computed.amount_out.to_string(),
        fee_amount: computed.fee_amount.to_string(),
        fee_bps: pool.fee_bps,
        price_impact_bps: computed.price_impact_bps,
        min_amount_out_1pct: computed.min_amount_out_1pct.to_string(),
        reserve_in: computed.reserve_in.to_string(),
        reserve_out: computed.reserve_out.to_string(),
    })
}

/// Validated swap fields extracted from a verified [`HybridEnvelope`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VerifiedSwap {
    /// Verified trader address.
    pub from_addr: Address,
    /// Canonical Bech32m trader address.
    pub from_bech32: String,
    /// Target pool identifier.
    pub pool_id: String,
    /// Input asset.
    pub token_in: AssetId,
    /// Input amount in base units.
    pub amount_in: u128,
    /// Minimum acceptable output amount in base units.
    pub min_amount_out: u128,
    /// Transaction fee in `zek`.
    pub fee_zek: u128,
    /// Trader monotonic nonce.
    pub nonce: u64,
}

/// Verify a [`HybridEnvelope`] wrapping a [`SwapIntent`] for an explicit `expected_chain_id`
/// and `expected_swap_domain` at timestamp `now_unix`.
pub fn verify_and_parse_swap_intent(
    envelope: &HybridEnvelope,
    now_unix: u64,
    expected_chain_id: &str,
    expected_swap_domain: &str,
) -> Result<VerifiedSwap, TxValidationError> {
    let derived_addr = verify_post_quantum_envelope(envelope, expected_swap_domain)?;
    let derived_bech32 = derived_addr.to_bech32m();

    let intent: SwapIntent = serde_json::from_slice(&envelope.payload)
        .map_err(|e| TxValidationError::InvalidPayload(e.to_string()))?;

    if intent.chain_id != expected_chain_id {
        return Err(TxValidationError::WrongChainId {
            expected: expected_chain_id.to_owned(),
            actual: intent.chain_id,
        });
    }

    if intent.expires_at_unix < now_unix {
        return Err(TxValidationError::Expired {
            expires_at_unix: intent.expires_at_unix,
            now_unix,
        });
    }

    let from_addr =
        Address::parse_bech32m(&intent.from).map_err(|e| TxValidationError::InvalidAddress {
            address: intent.from.clone(),
            reason: e.to_string(),
        })?;
    if from_addr != derived_addr {
        return Err(TxValidationError::SignerMismatch {
            derived: derived_bech32,
            claimed: intent.from,
        });
    }

    let token_in = AssetId::parse(&intent.token_in)?;
    let amount_in =
        intent
            .amount_in
            .trim()
            .parse::<u128>()
            .map_err(|_| TxValidationError::InvalidAmount {
                field: "amount_in",
                value: intent.amount_in.clone(),
            })?;
    if amount_in == 0 {
        return Err(TxValidationError::InvalidAmount {
            field: "amount_in",
            value: intent.amount_in,
        });
    }
    let min_amount_out = intent.min_amount_out.trim().parse::<u128>().map_err(|_| {
        TxValidationError::InvalidAmount {
            field: "min_amount_out",
            value: intent.min_amount_out.clone(),
        }
    })?;
    let fee_zek =
        intent
            .fee_zek
            .trim()
            .parse::<u128>()
            .map_err(|_| TxValidationError::InvalidAmount {
                field: "fee_zek",
                value: intent.fee_zek.clone(),
            })?;
    if fee_zek < MIN_TX_FEE_ZEK {
        return Err(TxValidationError::FeeTooLow {
            actual: fee_zek,
            min: MIN_TX_FEE_ZEK,
        });
    }

    Ok(VerifiedSwap {
        from_addr,
        from_bech32: derived_bech32,
        pool_id: intent.pool_id.trim().to_owned(),
        token_in,
        amount_in,
        min_amount_out,
        fee_zek,
        nonce: intent.nonce,
    })
}

/// Verify a client-signed [`HybridEnvelope`] wrapping a [`SwapIntent`] and admit it
/// to the node mempool if quote, slippage, nonce, and balance checks pass.
pub fn verify_and_submit_swap(
    state: &NodeState,
    envelope: HybridEnvelope,
) -> Result<SubmitSwapResponse, NodeError> {
    let ts = now_unix();
    let chain_id = state.chain_id();
    let swap_domain = state.swap_domain();
    let verified = verify_and_parse_swap_intent(&envelope, ts, chain_id, &swap_domain)?;

    let pool = state.get_pool(&verified.pool_id)?;
    let computed = compute_quote_for_pool(&pool, verified.token_in, verified.amount_in)?;

    if computed.amount_out < verified.min_amount_out {
        return Err(NodeError::SwapFailed(format!(
            "slippage limit exceeded: quoted {} < min_amount_out {}",
            computed.amount_out, verified.min_amount_out
        )));
    }

    let rec = state.enqueue_verified_swap(
        envelope,
        verified.from_addr,
        pool.pool_id,
        verified.token_in,
        verified.amount_in,
        computed.token_out,
        verified.min_amount_out,
        computed.amount_out,
        computed.fee_amount,
        verified.fee_zek,
        verified.nonce,
    )?;

    Ok(SubmitSwapResponse {
        tx_id: rec.tx_id,
        status: rec.status,
        quoted_amount_out: computed.amount_out.to_string(),
    })
}

fn compute_quote_for_pool(
    pool: &AmmPoolState,
    token_in: AssetId,
    amount_in: u128,
) -> Result<ComputedQuote, NodeError> {
    let asset_a = AssetId::parse(&pool.token_a)?;
    let asset_b = AssetId::parse(&pool.token_b)?;
    let reserve_a = parse_u128_field(&pool.reserve_a, "reserve_a")?;
    let reserve_b = parse_u128_field(&pool.reserve_b, "reserve_b")?;

    let (token_out, reserve_in, reserve_out) = if token_in == asset_a {
        (asset_b, reserve_a, reserve_b)
    } else if token_in == asset_b {
        (asset_a, reserve_b, reserve_a)
    } else {
        return Err(NodeError::BadRequest(format!(
            "asset `{}` is not part of pool `{}`",
            token_in.symbol(),
            pool.pool_id
        )));
    };

    if reserve_in == 0 || reserve_out == 0 {
        return Err(NodeError::SwapFailed(format!(
            "pool `{}` has zero liquidity",
            pool.pool_id
        )));
    }

    let fee_bps = u128::from(pool.fee_bps);
    if fee_bps >= BPS_DENOMINATOR {
        return Err(NodeError::SwapFailed("invalid pool fee_bps".to_owned()));
    }

    let fee_amount = mul_div_u128(amount_in, fee_bps, BPS_DENOMINATOR)
        .ok_or_else(|| NodeError::SwapFailed("fee calculation overflow".to_owned()))?;
    let amount_in_after_fee = amount_in
        .checked_sub(fee_amount)
        .ok_or_else(|| NodeError::SwapFailed("fee subtraction underflow".to_owned()))?;
    if amount_in_after_fee == 0 {
        return Err(NodeError::SwapFailed(
            "amount_in too small after fee".to_owned(),
        ));
    }

    let denominator = reserve_in
        .checked_add(amount_in_after_fee)
        .ok_or_else(|| NodeError::SwapFailed("reserve addition overflow".to_owned()))?;
    let amount_out = mul_div_u128(amount_in_after_fee, reserve_out, denominator)
        .ok_or_else(|| NodeError::SwapFailed("swap output calculation overflow".to_owned()))?;
    if amount_out == 0 || amount_out >= reserve_out {
        return Err(NodeError::SwapFailed(
            "insufficient pool liquidity for requested swap size".to_owned(),
        ));
    }

    let impact_bps_u128 = mul_div_u128(amount_in_after_fee, BPS_DENOMINATOR, denominator)
        .unwrap_or(BPS_DENOMINATOR)
        .min(BPS_DENOMINATOR);
    let price_impact_bps = u64::try_from(impact_bps_u128).unwrap_or(10_000);

    let min_amount_out_1pct = mul_div_u128(amount_out, 99, 100)
        .unwrap_or_else(|| amount_out.saturating_sub(amount_out / 100));

    Ok(ComputedQuote {
        token_out,
        amount_out,
        fee_amount,
        price_impact_bps,
        min_amount_out_1pct,
        reserve_in,
        reserve_out,
    })
}

fn parse_u128_field(raw: &str, field: &'static str) -> Result<u128, NodeError> {
    raw.trim().parse::<u128>().map_err(|_| {
        NodeError::Validation(TxValidationError::InvalidAmount {
            field,
            value: raw.to_owned(),
        })
    })
}

/// Format `(num_reserve / 10^num_decimals) / (den_reserve / 10^den_decimals)`
/// as a decimal string with `frac_digits` fractional digits using pure `u128` math.
fn format_spot_price(
    num_reserve: u128,
    num_decimals: u8,
    den_reserve: u128,
    den_decimals: u8,
    frac_digits: u32,
) -> String {
    if num_reserve == 0 || den_reserve == 0 {
        return format!("0.{}", "0".repeat(frac_digits as usize));
    }

    let mut num = num_reserve;
    let mut den = den_reserve;

    // Multiply `num` by 10^(den_decimals + frac_digits) and `den` by 10^num_decimals,
    // cancelling common powers of 10 first to avoid unnecessary u128 growth.
    let num_pow = u32::from(den_decimals).saturating_add(frac_digits);
    let den_pow = u32::from(num_decimals);

    let scaled = if num_pow >= den_pow {
        let extra = num_pow - den_pow;
        if extra <= 38 {
            if let Some(q) = mul_div_u128(num, 10u128.pow(extra), den) {
                q
            } else {
                scale_pair_power10(&mut num, &mut den, extra);
                num.checked_div(den).unwrap_or(0)
            }
        } else {
            scale_pair_power10(&mut num, &mut den, extra);
            num.checked_div(den).unwrap_or(0)
        }
    } else {
        let extra = den_pow - num_pow;
        if extra <= 38 {
            let q = num.checked_div(den).unwrap_or(0);
            q / 10u128.pow(extra)
        } else {
            scale_pair_power10(&mut den, &mut num, extra);
            num.checked_div(den).unwrap_or(0)
        }
    };
    let divisor = 10u128.pow(frac_digits);
    let whole = scaled / divisor;
    let frac = scaled % divisor;
    format!("{whole}.{frac:0width$}", width = frac_digits as usize)
}

/// Multiply `grow` by `10^power` without overflowing `u128` by dividing `shrink`
/// by `10` whenever multiplying `grow` would overflow.
fn scale_pair_power10(grow: &mut u128, shrink: &mut u128, power: u32) {
    for _ in 0..power {
        if let Some(next) = grow.checked_mul(10) {
            *grow = next;
        } else {
            *shrink /= 10;
            if *shrink == 0 {
                *shrink = 1;
                break;
            }
        }
    }
}
