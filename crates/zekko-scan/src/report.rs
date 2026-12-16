// SPDX-License-Identifier: MIT OR Apache-2.0
//! Output formatters (`json`, `cbom`, `markdown`) for [`ScanReport`].

use std::collections::BTreeMap;
use std::fmt::Write as _;

use chrono::Utc;
use serde::Serialize;
use uuid::Uuid;

use crate::error::ScanError;
use crate::model::{AssetType, OutputFormat, ScanMode, ScanReport, ScanSummary};

/// Render a [`ScanReport`] in the requested [`OutputFormat`].
pub fn render_report(report: &ScanReport, format: OutputFormat) -> Result<String, ScanError> {
    match format {
        OutputFormat::Json => render_json(report),
        OutputFormat::Cbom => render_cbom(report),
        OutputFormat::Markdown => Ok(render_markdown(report)),
    }
}

/// Render structured JSON report.
pub fn render_json(report: &ScanReport) -> Result<String, ScanError> {
    Ok(serde_json::to_string_pretty(report)?)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CbomDocument<'a> {
    bom_format: &'static str,
    spec_version: &'static str,
    serial_number: String,
    version: u32,
    metadata: CbomMetadata,
    components: Vec<CbomComponent<'a>>,
    summary: ScanSummary,
}

#[derive(Serialize)]
struct CbomMetadata {
    timestamp: String,
    tools: CbomTools,
}

#[derive(Serialize)]
struct CbomTools {
    components: Vec<CbomToolComponent>,
}

#[derive(Serialize)]
struct CbomToolComponent {
    #[serde(rename = "type")]
    component_type: &'static str,
    name: &'static str,
    version: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CbomComponent<'a> {
    #[serde(rename = "type")]
    component_type: &'static str,
    #[serde(rename = "bom-ref")]
    bom_ref: String,
    name: &'a str,
    crypto_properties: CbomCryptoProperties<'a>,
    properties: Vec<CbomProperty>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CbomCryptoProperties<'a> {
    asset_type: AssetType,
    algorithm_properties: CbomAlgorithmProperties<'a>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CbomAlgorithmProperties<'a> {
    primitive: &'a str,
    quantum_safe: bool,
    nist_status: &'a str,
}

#[derive(Serialize)]
struct CbomProperty {
    name: &'static str,
    value: String,
}

/// Render CycloneDX 1.6-compatible CBOM JSON.
pub fn render_cbom(report: &ScanReport) -> Result<String, ScanError> {
    let components = report
        .findings
        .iter()
        .enumerate()
        .map(|(idx, f)| {
            let mut properties = vec![
                CbomProperty {
                    name: "zekko:findingId",
                    value: f.id.clone(),
                },
                CbomProperty {
                    name: "zekko:severity",
                    value: f.severity.label().to_string(),
                },
                CbomProperty {
                    name: "zekko:location",
                    value: f.location.clone(),
                },
                CbomProperty {
                    name: "zekko:remediation",
                    value: f.remediation.clone(),
                },
            ];
            if let Some(scheme) = f.recommended_scheme {
                properties.push(CbomProperty {
                    name: "zekko:recommendedScheme",
                    value: scheme.canonical_name().to_string(),
                });
            }

            CbomComponent {
                component_type: "cryptographic-asset",
                bom_ref: format!("crypto-asset-{idx}-{}", f.id),
                name: &f.detected_algorithm,
                crypto_properties: CbomCryptoProperties {
                    asset_type: f.asset_type,
                    algorithm_properties: CbomAlgorithmProperties {
                        primitive: &f.primitive,
                        quantum_safe: f.quantum_safe,
                        nist_status: &f.nist_status,
                    },
                },
                properties,
            }
        })
        .collect();

    let doc = CbomDocument {
        bom_format: "CycloneDX",
        spec_version: "1.6",
        serial_number: format!("urn:uuid:{}", Uuid::new_v4()),
        version: 1,
        metadata: CbomMetadata {
            timestamp: Utc::now().to_rfc3339(),
            tools: CbomTools {
                components: vec![CbomToolComponent {
                    component_type: "application",
                    name: "zekko-scan",
                    version: env!("CARGO_PKG_VERSION"),
                }],
            },
        },
        components,
        summary: report.summary,
    };

    Ok(serde_json::to_string_pretty(&doc)?)
}

/// Render an executive Markdown summary and remediation table.
pub fn render_markdown(report: &ScanReport) -> String {
    let mut out = String::new();
    let mode_label = match report.mode {
        ScanMode::Repo => "Repository Scan",
        ScanMode::Keys => "Keys & Address Scan",
    };

    let _ = writeln!(out, "# Zekko Quantum-Exposure & CBOM Report\n");
    let _ = writeln!(out, "- **Target:** `{}`", escape_md(&report.target));
    let _ = writeln!(out, "- **Mode:** {mode_label}");
    let _ = writeln!(
        out,
        "- **Quantum Readiness Score:** **{}/100**\n",
        report.summary.quantum_readiness_score
    );

    let _ = writeln!(out, "## Summary\n");
    let _ = writeln!(out, "| Severity | Count |");
    let _ = writeln!(out, "|---|---:|");
    let _ = writeln!(out, "| CRITICAL | {} |", report.summary.critical);
    let _ = writeln!(out, "| HIGH | {} |", report.summary.high);
    let _ = writeln!(out, "| MEDIUM | {} |", report.summary.medium);
    let _ = writeln!(out, "| INFO | {} |\n", report.summary.info);

    if report.findings.is_empty() {
        let _ = writeln!(
            out,
            "No quantum-vulnerable cryptographic assets were detected."
        );
        return out;
    }

    let _ = writeln!(out, "## Findings\n");
    let _ = writeln!(
        out,
        "| Severity | Algorithm | Location | Finding | Recommended `CryptoScheme` |"
    );
    let _ = writeln!(out, "|---|---|---|---|---|");

    let mut scheme_actions: BTreeMap<&'static str, Vec<String>> = BTreeMap::new();

    for f in &report.findings {
        let scheme_str = f.recommended_scheme.map_or("—", |s| s.canonical_name());
        let _ = writeln!(
            out,
            "| {} | `{}` | `{}` | {} | `{}` |",
            f.severity.label(),
            escape_md(&f.detected_algorithm),
            escape_md(&f.location),
            escape_md(&f.title),
            scheme_str
        );

        if let Some(scheme) = f.recommended_scheme {
            scheme_actions
                .entry(scheme.canonical_name())
                .or_default()
                .push(format!("`{}` ({})", escape_md(&f.location), f.remediation));
        }
    }

    if !scheme_actions.is_empty() {
        let _ = writeln!(out, "\n## Remediation Plan\n");
        for (scheme_name, items) in scheme_actions {
            let _ = writeln!(out, "### Upgrade to `CryptoScheme::{scheme_name}`\n");
            for item in items {
                let _ = writeln!(out, "- {item}");
            }
            let _ = writeln!(out);
        }
    }

    out
}

fn escape_md(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '|' => out.push_str("\\|"),
            '`' => out.push('\''),
            '\r' | '\n' => out.push(' '),
            '[' => out.push_str("\\["),
            ']' => out.push_str("\\]"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(ch),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{CryptoFinding, Severity};
    use zekko_types::CryptoScheme;

    #[test]
    fn markdown_escapes_injection_in_target_and_location() {
        let injected_target =
            "repo`| [evil](https://evil.test) <script>alert(1)</script>\r\n## Injected";
        let injected_location = "src/a`|b[x](http://x)<img src=x>\n|col|:1";

        let finding = CryptoFinding {
            id: "ZK-TEST-001".to_string(),
            severity: Severity::High,
            category: "test".to_string(),
            title: "Test Finding".to_string(),
            description: "desc".to_string(),
            location: injected_location.to_string(),
            detected_algorithm: "secp256k1".to_string(),
            primitive: "signature".to_string(),
            quantum_safe: false,
            nist_status: "vulnerable-shor".to_string(),
            asset_type: AssetType::RelatedCryptoMaterial,
            recommended_scheme: Some(CryptoScheme::HybridSecp256k1MlDsa65),
            remediation: "Upgrade scheme.".to_string(),
        };

        let report = ScanReport::new(injected_target.to_string(), ScanMode::Repo, vec![finding]);
        let md = render_markdown(&report);

        assert!(!md.contains("<script>"));
        assert!(!md.contains("<img"));
        assert!(!md.contains("\n## Injected"));
        assert!(!md.contains("[evil](https://evil.test)"));
        assert!(!md.contains("[x](http://x)"));
        assert!(md.contains("&lt;script&gt;"));
        assert!(md.contains("\\[evil\\]"));
        assert!(md.contains("\\|"));

        // Verify the table row stayed on a single line (no newline injection).
        let finding_rows: Vec<&str> = md
            .lines()
            .filter(|l| l.starts_with("| HIGH | `secp256k1` |"))
            .collect();
        assert_eq!(finding_rows.len(), 1);
        assert!(finding_rows[0].contains("src/a'\\|b\\[x\\]"));

        // Verify remediation plan bullet also escapes f.location.
        let plan_lines: Vec<&str> = md.lines().filter(|l| l.starts_with("- `src/a")).collect();
        assert_eq!(plan_lines.len(), 1);
        assert!(plan_lines[0].contains("&lt;img src=x&gt;"));
    }
}
