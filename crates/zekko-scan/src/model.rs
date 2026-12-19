// SPDX-License-Identifier: MIT OR Apache-2.0
//! Core data models for scan findings, severity thresholds, and CBOM reports.

use clap::ValueEnum;
use serde::{Deserialize, Serialize};
use zekko_types::CryptoScheme;

/// Finding severity ordered from lowest (`Info`) to highest (`Critical`).
#[derive(
    Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, ValueEnum,
)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    /// Informational note (e.g. PQ-ready or hash-protected address).
    Info,
    /// Medium risk (e.g. Round-3 Dilithium, EVM `ecrecover`, unspent `0x` address).
    Medium,
    /// High risk (e.g. classical-only signing deps, ECC/Ed25519 keys, exposed pubkeys, Bitcoin addresses).
    High,
    /// Critical risk (e.g. RSA private/public keys, raw exposed secp256k1 pubkeys / P2PK).
    Critical,
}

impl Severity {
    /// Uppercase label for tables and human-readable reports.
    pub const fn label(self) -> &'static str {
        match self {
            Self::Info => "INFO",
            Self::Medium => "MEDIUM",
            Self::High => "HIGH",
            Self::Critical => "CRITICAL",
        }
    }
}

/// Scanner execution mode.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ScanMode {
    /// Repository / directory scan.
    Repo,
    /// Wallet address / public key export scan.
    Keys,
}

/// Supported CLI output formats.
#[derive(Clone, Copy, Debug, PartialEq, Eq, ValueEnum)]
pub enum OutputFormat {
    /// Structured JSON report.
    Json,
    /// Executive Markdown report with remediation table.
    Markdown,
    /// CycloneDX 1.6-compatible CBOM JSON.
    Cbom,
    /// SARIF 2.1.0 JSON for GitHub Code Scanning and CI security tabs.
    Sarif,
}

/// CycloneDX 1.6 cryptographic asset type.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum AssetType {
    /// Cryptographic algorithm or dependency.
    #[serde(rename = "algorithm")]
    Algorithm,
    /// Key material, PEM/SSH key, or public address.
    #[serde(rename = "related-crypto-material")]
    RelatedCryptoMaterial,
}

/// A single quantum-exposure finding.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CryptoFinding {
    /// Deterministic finding identifier (e.g. `ZK-RSA-001`).
    pub id: String,
    /// Risk severity.
    pub severity: Severity,
    /// Finding category (`pem-ssh-key`, `dependency-manifest`, etc.).
    pub category: String,
    /// Short finding title.
    pub title: String,
    /// Detailed explanation of the quantum exposure.
    pub description: String,
    /// File path and optional line number (`path:line`).
    pub location: String,
    /// Detected algorithm or dependency name.
    pub detected_algorithm: String,
    /// CycloneDX algorithm primitive (`signature`, `pke`, `hash`, etc.).
    pub primitive: String,
    /// Whether the detected asset is quantum-safe.
    pub quantum_safe: bool,
    /// NIST / PQC migration status tag.
    pub nist_status: String,
    /// CycloneDX asset type.
    pub asset_type: AssetType,
    /// Recommended Zekko `CryptoScheme` upgrade, if applicable.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recommended_scheme: Option<CryptoScheme>,
    /// Actionable remediation guidance.
    pub remediation: String,
}

/// Summary counts and 0–100 quantum readiness score.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanSummary {
    /// Number of `CRITICAL` findings.
    pub critical: usize,
    /// Number of `HIGH` findings.
    pub high: usize,
    /// Number of `MEDIUM` findings.
    pub medium: usize,
    /// Number of `INFO` findings.
    pub info: usize,
    /// Aggregate quantum readiness score in `0..=100`.
    pub quantum_readiness_score: u8,
}

impl ScanSummary {
    /// Compute summary counts and readiness score from a slice of findings.
    pub fn from_findings(findings: &[CryptoFinding]) -> Self {
        let mut critical = 0usize;
        let mut high = 0usize;
        let mut medium = 0usize;
        let mut info = 0usize;

        for f in findings {
            match f.severity {
                Severity::Critical => critical = critical.saturating_add(1),
                Severity::High => high = high.saturating_add(1),
                Severity::Medium => medium = medium.saturating_add(1),
                Severity::Info => info = info.saturating_add(1),
            }
        }

        let penalty = critical
            .saturating_mul(25)
            .saturating_add(high.saturating_mul(15))
            .saturating_add(medium.saturating_mul(5));
        let score = 100usize.saturating_sub(penalty).min(100) as u8;

        Self {
            critical,
            high,
            medium,
            info,
            quantum_readiness_score: score,
        }
    }
}

/// Complete scan report produced by `repo` or `keys` mode.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    /// Scanned directory or file path.
    pub target: String,
    /// Scan mode (`repo` or `keys`).
    pub mode: ScanMode,
    /// Ordered list of findings.
    pub findings: Vec<CryptoFinding>,
    /// Aggregated counts and score.
    pub summary: ScanSummary,
}

impl ScanReport {
    /// Construct a new [`ScanReport`] and compute its [`ScanSummary`].
    pub fn new(
        target: impl Into<String>,
        mode: ScanMode,
        mut findings: Vec<CryptoFinding>,
    ) -> Self {
        findings.sort_by(|a, b| {
            b.severity
                .cmp(&a.severity)
                .then_with(|| a.location.cmp(&b.location))
                .then_with(|| a.id.cmp(&b.id))
        });
        let summary = ScanSummary::from_findings(&findings);
        Self {
            target: target.into(),
            mode,
            findings,
            summary,
        }
    }

    /// Returns `true` if any finding meets or exceeds `threshold`.
    pub fn exceeds_threshold(&self, threshold: Severity) -> bool {
        self.findings.iter().any(|f| f.severity >= threshold)
    }
}
