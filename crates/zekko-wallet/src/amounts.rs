// SPDX-License-Identifier: MIT OR Apache-2.0
//! Exact integer decimal parsing and formatting for Zekko testnet assets (zero floating-point math).

use crate::error::WalletError;
use serde::{Deserialize, Serialize};
use std::fmt;
use zekko_types::ZEK_PER_ZKO;

/// Minimum required transaction fee in `zek` (`0.001 ZKO` = `10^15 zek`).
pub const MIN_TX_FEE_ZEK: u128 = ZEK_PER_ZKO / 1_000;

/// Supported testnet assets tracked by `zekko-testnet-node`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Asset {
    /// Native testnet gas and staking asset (`18` decimals, `1 ZKO = 10^18 zek`).
    #[serde(rename = "ZKO")]
    Zko,
    /// Testnet USD Coin (`6` decimals).
    #[serde(rename = "USDC")]
    Usdc,
    /// Testnet Wrapped Bitcoin (`8` decimals).
    #[serde(rename = "WBTC")]
    Wbtc,
}

impl Asset {
    /// Parse an asset symbol case-insensitively (`ZKO`, `USDC`, or `WBTC`).
    pub fn parse(raw: &str) -> Result<Self, WalletError> {
        match raw.trim().to_ascii_uppercase().as_str() {
            "ZKO" => Ok(Self::Zko),
            "USDC" => Ok(Self::Usdc),
            "WBTC" => Ok(Self::Wbtc),
            other => Err(WalletError::UnsupportedAsset(other.to_owned())),
        }
    }

    /// Canonical uppercase wire symbol.
    #[must_use]
    pub const fn symbol(self) -> &'static str {
        match self {
            Self::Zko => "ZKO",
            Self::Usdc => "USDC",
            Self::Wbtc => "WBTC",
        }
    }

    /// Decimal precision for this asset.
    #[must_use]
    pub const fn decimals(self) -> u8 {
        match self {
            Self::Zko => 18,
            Self::Usdc => 6,
            Self::Wbtc => 8,
        }
    }
}

impl fmt::Display for Asset {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.symbol())
    }
}

/// Parse a human-readable decimal amount (e.g. `"12.5"`) into exact `u128` base units.
///
/// Uses pure integer arithmetic to avoid floating-point rounding bugs.
pub fn parse_amount(human: &str, asset: Asset) -> Result<u128, WalletError> {
    let trimmed = human.trim();
    if trimmed.is_empty() {
        return Err(WalletError::InvalidAmount {
            value: human.to_owned(),
            reason: "amount cannot be empty".to_owned(),
        });
    }
    if trimmed.starts_with('-') || trimmed.starts_with('+') {
        return Err(WalletError::InvalidAmount {
            value: human.to_owned(),
            reason: "amount must be an unsigned decimal number".to_owned(),
        });
    }

    let decimals = usize::from(asset.decimals());
    let (whole_str, frac_str) = match trimmed.split_once('.') {
        Some((w, f)) => {
            if f.contains('.') {
                return Err(WalletError::InvalidAmount {
                    value: human.to_owned(),
                    reason: "multiple decimal points".to_owned(),
                });
            }
            if f.is_empty() {
                return Err(WalletError::InvalidAmount {
                    value: human.to_owned(),
                    reason: "trailing decimal point".to_owned(),
                });
            }
            (w, f)
        }
        None => (trimmed, ""),
    };

    if whole_str.is_empty()
        || !whole_str.bytes().all(|b| b.is_ascii_digit())
        || !frac_str.bytes().all(|b| b.is_ascii_digit())
    {
        return Err(WalletError::InvalidAmount {
            value: human.to_owned(),
            reason: "expected digits and optional decimal point".to_owned(),
        });
    }

    if frac_str.len() > decimals {
        return Err(WalletError::InvalidAmount {
            value: human.to_owned(),
            reason: format!(
                "too many decimal places for {asset} (max {decimals}, got {})",
                frac_str.len()
            ),
        });
    }

    let scale = 10u128
        .checked_pow(u32::from(asset.decimals()))
        .ok_or_else(|| WalletError::InvalidAmount {
            value: human.to_owned(),
            reason: "scale overflow".to_owned(),
        })?;

    let whole: u128 = whole_str.parse().map_err(|_| WalletError::InvalidAmount {
        value: human.to_owned(),
        reason: "integer part overflows u128".to_owned(),
    })?;

    let mut padded_frac = String::with_capacity(decimals);
    padded_frac.push_str(frac_str);
    for _ in frac_str.len()..decimals {
        padded_frac.push('0');
    }

    let frac: u128 = if decimals == 0 {
        0
    } else {
        padded_frac
            .parse()
            .map_err(|_| WalletError::InvalidAmount {
                value: human.to_owned(),
                reason: "fractional part invalid".to_owned(),
            })?
    };

    whole
        .checked_mul(scale)
        .and_then(|w| w.checked_add(frac))
        .ok_or_else(|| WalletError::InvalidAmount {
            value: human.to_owned(),
            reason: "total base units overflow u128".to_owned(),
        })
}

/// Format exact `u128` base units into a human-readable decimal string without trailing zeros.
#[must_use]
pub fn format_amount(base_units: u128, asset: Asset) -> String {
    let decimals = usize::from(asset.decimals());
    if decimals == 0 {
        return base_units.to_string();
    }
    let scale = 10u128.saturating_pow(u32::from(asset.decimals()));
    let whole = base_units / scale;
    let frac = base_units % scale;
    if frac == 0 {
        return whole.to_string();
    }
    let frac_padded = format!("{frac:0>decimals$}");
    let frac_trimmed = frac_padded.trim_end_matches('0');
    format!("{whole}.{frac_trimmed}")
}

/// Format a base-unit decimal string (as returned by node RPC) into a human-readable string.
#[must_use]
pub fn format_base_unit_str(raw: &str, asset: Asset) -> String {
    match raw.trim().parse::<u128>() {
        Ok(units) => format_amount(units, asset),
        Err(_) => raw.to_owned(),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;

    #[test]
    fn parse_and_format_roundtrip_all_assets() {
        assert_eq!(parse_amount("1", Asset::Zko).unwrap(), ZEK_PER_ZKO);
        assert_eq!(parse_amount("0.001", Asset::Zko).unwrap(), MIN_TX_FEE_ZEK);
        assert_eq!(format_amount(MIN_TX_FEE_ZEK, Asset::Zko), "0.001");
        assert_eq!(parse_amount("12.345678", Asset::Usdc).unwrap(), 12_345_678);
        assert_eq!(format_amount(12_345_678, Asset::Usdc), "12.345678");
        assert_eq!(parse_amount("5000", Asset::Usdc).unwrap(), 5_000_000_000);
        assert_eq!(format_amount(5_000_000_000, Asset::Usdc), "5000");
        assert_eq!(parse_amount("0.5", Asset::Wbtc).unwrap(), 50_000_000);
        assert_eq!(format_amount(50_000_000, Asset::Wbtc), "0.5");
        assert_eq!(parse_amount("0", Asset::Zko).unwrap(), 0);
        assert_eq!(format_amount(0, Asset::Zko), "0");
    }

    #[test]
    fn parse_amount_rejects_bad_inputs() {
        assert!(parse_amount("", Asset::Zko).is_err());
        assert!(parse_amount("-1", Asset::Zko).is_err());
        assert!(parse_amount("1.", Asset::Zko).is_err());
        assert!(parse_amount(".5", Asset::Zko).is_err());
        assert!(parse_amount("1.2.3", Asset::Zko).is_err());
        assert!(parse_amount("0.1234567", Asset::Usdc).is_err());
        assert!(parse_amount("1.000000001", Asset::Wbtc).is_err());
        assert!(parse_amount("abc", Asset::Zko).is_err());
    }
}
