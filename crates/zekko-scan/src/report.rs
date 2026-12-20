// SPDX-License-Identifier: MIT OR Apache-2.0
//! Output formatters (`json`, `cbom`, `markdown`, `sarif`) for [`ScanReport`].

use std::collections::{BTreeMap, HashSet};
use std::fmt::Write as _;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use uuid::Uuid;

use crate::error::ScanError;
use crate::model::{AssetType, OutputFormat, ScanMode, ScanReport, Severity};

/// Render a [`ScanReport`] in the requested [`OutputFormat`].
pub fn render_report(report: &ScanReport, format: OutputFormat) -> Result<String, ScanError> {
    match format {
        OutputFormat::Json => render_json(report),
        OutputFormat::Cbom => render_cbom(report),
        OutputFormat::Markdown => Ok(render_markdown(report)),
        OutputFormat::Sarif => render_sarif(report),
    }
}

/// Render structured JSON report.
pub fn render_json(report: &ScanReport) -> Result<String, ScanError> {
    Ok(serde_json::to_string_pretty(report)?)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CbomDocument<'a> {
    #[serde(rename = "$schema")]
    schema: &'static str,
    bom_format: &'static str,
    spec_version: &'static str,
    serial_number: String,
    version: u32,
    metadata: CbomMetadata,
    components: Vec<CbomComponent<'a>>,
    properties: Vec<CbomProperty>,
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
}

#[derive(Serialize)]
struct CbomProperty {
    name: &'static str,
    value: String,
}

/// Render schema-valid CycloneDX 1.6 CBOM JSON.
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
                    name: "zekko:quantumSafe",
                    value: f.quantum_safe.to_string(),
                },
                CbomProperty {
                    name: "zekko:nistStatus",
                    value: f.nist_status.clone(),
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
                    },
                },
                properties,
            }
        })
        .collect();

    let summary_properties = vec![
        CbomProperty {
            name: "zekko:criticalCount",
            value: report.summary.critical.to_string(),
        },
        CbomProperty {
            name: "zekko:highCount",
            value: report.summary.high.to_string(),
        },
        CbomProperty {
            name: "zekko:mediumCount",
            value: report.summary.medium.to_string(),
        },
        CbomProperty {
            name: "zekko:infoCount",
            value: report.summary.info.to_string(),
        },
        CbomProperty {
            name: "zekko:heuristicReadinessScore",
            value: report.summary.quantum_readiness_score.to_string(),
        },
    ];

    let doc = CbomDocument {
        schema: "http://cyclonedx.org/schema/bom-1.6.schema.json",
        bom_format: "CycloneDX",
        spec_version: "1.6",
        serial_number: format!("urn:uuid:{}", Uuid::new_v4()),
        version: 1,
        metadata: CbomMetadata {
            timestamp: format_rfc3339_utc(SystemTime::now()),
            tools: CbomTools {
                components: vec![CbomToolComponent {
                    component_type: "application",
                    name: "zekko-scan",
                    version: env!("CARGO_PKG_VERSION"),
                }],
            },
        },
        components,
        properties: summary_properties,
    };

    Ok(serde_json::to_string_pretty(&doc)?)
}

#[derive(Serialize)]
struct SarifDocument<'a> {
    #[serde(rename = "$schema")]
    schema: &'static str,
    version: &'static str,
    runs: Vec<SarifRun<'a>>,
}

#[derive(Serialize)]
struct SarifRun<'a> {
    tool: SarifTool<'a>,
    results: Vec<SarifResult<'a>>,
}

#[derive(Serialize)]
struct SarifTool<'a> {
    driver: SarifDriver<'a>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifDriver<'a> {
    name: &'static str,
    version: &'static str,
    information_uri: &'static str,
    rules: Vec<SarifRule<'a>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifRule<'a> {
    id: &'a str,
    name: &'a str,
    short_description: SarifMessageRef<'a>,
    help: SarifMessageOwned,
}

#[derive(Serialize)]
struct SarifMessageRef<'a> {
    text: &'a str,
}

#[derive(Serialize)]
struct SarifMessageOwned {
    text: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifResult<'a> {
    rule_id: &'a str,
    level: &'static str,
    message: SarifMessageOwned,
    locations: Vec<SarifLocation<'a>>,
    properties: SarifResultProperties<'a>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifLocation<'a> {
    physical_location: SarifPhysicalLocation<'a>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifPhysicalLocation<'a> {
    artifact_location: SarifArtifactLocation<'a>,
    #[serde(skip_serializing_if = "Option::is_none")]
    region: Option<SarifRegion>,
}

#[derive(Serialize)]
struct SarifArtifactLocation<'a> {
    uri: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SarifRegion {
    start_line: usize,
}

#[derive(Serialize)]
struct SarifResultProperties<'a> {
    severity: &'static str,
    algorithm: &'a str,
    remediation: &'a str,
}

fn sarif_level(severity: Severity) -> &'static str {
    match severity {
        Severity::Critical | Severity::High => "error",
        Severity::Medium => "warning",
        Severity::Info => "note",
    }
}

fn parse_location(location: &str) -> (&str, Option<usize>) {
    if let Some((path, line_str)) = location.rsplit_once(':') {
        if let Ok(line) = line_str.parse::<usize>() {
            if line >= 1 {
                return (path, Some(line));
            }
            return (path, None);
        }
    }
    (location, None)
}

/// Render a spec-valid SARIF 2.1.0 JSON report for GitHub Code Scanning and CI gates.
pub fn render_sarif(report: &ScanReport) -> Result<String, ScanError> {
    let mut seen_rule_ids: HashSet<&str> = HashSet::new();
    let mut rules = Vec::new();
    let mut results = Vec::with_capacity(report.findings.len());

    for f in &report.findings {
        if seen_rule_ids.insert(f.id.as_str()) {
            rules.push(SarifRule {
                id: &f.id,
                name: &f.title,
                short_description: SarifMessageRef { text: &f.title },
                help: SarifMessageOwned {
                    text: format!("{}\n\nRemediation: {}", f.description, f.remediation),
                },
            });
        }

        let (uri, start_line) = parse_location(&f.location);
        results.push(SarifResult {
            rule_id: &f.id,
            level: sarif_level(f.severity),
            message: SarifMessageOwned {
                text: format!(
                    "{} ({}): {} — {}",
                    f.title, f.detected_algorithm, f.description, f.remediation
                ),
            },
            locations: vec![SarifLocation {
                physical_location: SarifPhysicalLocation {
                    artifact_location: SarifArtifactLocation { uri },
                    region: start_line.map(|line| SarifRegion { start_line: line }),
                },
            }],
            properties: SarifResultProperties {
                severity: f.severity.label(),
                algorithm: &f.detected_algorithm,
                remediation: &f.remediation,
            },
        });
    }

    let doc = SarifDocument {
        schema: "https://json.schemastore.org/sarif-2.1.0.json",
        version: "2.1.0",
        runs: vec![SarifRun {
            tool: SarifTool {
                driver: SarifDriver {
                    name: "zekko-scan",
                    version: env!("CARGO_PKG_VERSION"),
                    information_uri: "https://github.com/codebytelabs/Zekko",
                    rules,
                },
            },
            results,
        }],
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
        "- **Quantum Readiness Score (heuristic):** **{}/100**\n",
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

/// Format a [`SystemTime`] as an RFC 3339 UTC timestamp (`YYYY-MM-DDTHH:MM:SSZ`).
///
/// Uses Howard Hinnant's `civil_from_days` algorithm so `zekko-scan` avoids any
/// external date/time crate dependency.
fn format_rfc3339_utc(time: SystemTime) -> String {
    let total_secs = time
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let days = (total_secs / 86_400) as i64;
    let secs_of_day = total_secs % 86_400;
    let hour = secs_of_day / 3_600;
    let minute = (secs_of_day % 3_600) / 60;
    let second = secs_of_day % 60;

    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };

    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}Z")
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

    #[test]
    fn format_rfc3339_utc_known_timestamps() {
        use std::time::Duration;

        assert_eq!(format_rfc3339_utc(UNIX_EPOCH), "1970-01-01T00:00:00Z");
        // 2024-02-29T12:34:56Z (leap day)
        assert_eq!(
            format_rfc3339_utc(UNIX_EPOCH + Duration::from_secs(1_709_210_096)),
            "2024-02-29T12:34:56Z"
        );
        // 2000-03-01T00:00:00Z (century leap year boundary)
        assert_eq!(
            format_rfc3339_utc(UNIX_EPOCH + Duration::from_secs(951_868_800)),
            "2000-03-01T00:00:00Z"
        );
    }
}
