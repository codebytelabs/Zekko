// SPDX-License-Identifier: MIT OR Apache-2.0
//! CLI entrypoint for `zekko-scan`.

#![deny(unsafe_code)]

use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::ExitCode;

use clap::{Args, Parser, Subcommand};
use zekko_scan::{
    render_report, scan_keys_file, scan_repo, OutputFormat, ScanError, ScanReport, Severity,
};

#[derive(Debug, Parser)]
#[command(
    name = "zekko-scan",
    version,
    about = "Offline-first Quantum-Exposure & CycloneDX CBOM Scanner"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Debug, Args)]
struct SharedScanArgs {
    /// Output format.
    #[arg(long, value_enum, default_value_t = OutputFormat::Markdown)]
    format: OutputFormat,
    /// Optional output file path (prints to stdout if omitted).
    #[arg(long)]
    out: Option<PathBuf>,
    /// Exit with code 2 if any finding meets or exceeds this severity (critical, high, medium, low).
    #[arg(long, value_name = "LEVEL", value_parser = parse_fail_on)]
    fail_on: Option<Severity>,
    /// Exit with code 2 if quantum readiness score (0..=100) is strictly below this threshold.
    #[arg(long, value_name = "SCORE", value_parser = parse_fail_under)]
    fail_under: Option<u8>,
}

#[derive(Debug, Subcommand)]
enum Commands {
    /// Scan a repository directory for quantum-vulnerable keys, dependencies, and patterns.
    Repo {
        /// Path to the repository or file to scan.
        path: PathBuf,
        #[command(flatten)]
        args: SharedScanArgs,
    },
    /// Scan a newline-delimited or JSON file of wallet addresses / public keys.
    Keys {
        /// Path to the keys / addresses file.
        file: PathBuf,
        #[command(flatten)]
        args: SharedScanArgs,
    },
}

fn parse_fail_on(raw: &str) -> Result<Severity, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "critical" => Ok(Severity::Critical),
        "high" => Ok(Severity::High),
        "medium" => Ok(Severity::Medium),
        "low" | "info" => Ok(Severity::Info),
        _ => Err(format!(
            "invalid --fail-on value '{raw}': expected critical, high, medium, or low"
        )),
    }
}

fn parse_fail_under(raw: &str) -> Result<u8, String> {
    let val: u8 = raw
        .trim()
        .parse()
        .map_err(|_| format!("invalid --fail-under value '{raw}': expected integer 0..=100"))?;
    if val > 100 {
        return Err(format!(
            "invalid --fail-under value {val}: must be in 0..=100"
        ));
    }
    Ok(val)
}

fn run(cli: Cli) -> Result<ExitCode, ScanError> {
    let (report, args): (ScanReport, SharedScanArgs) = match cli.command {
        Commands::Repo { path, args } => (scan_repo(&path)?, args),
        Commands::Keys { file, args } => (scan_keys_file(&file)?, args),
    };

    let rendered = render_report(&report, args.format)?;

    if let Some(out_path) = args.out {
        fs::write(&out_path, rendered.as_bytes()).map_err(|source| ScanError::Io {
            path: out_path,
            source,
        })?;
    } else {
        let mut stdout = std::io::stdout().lock();
        if let Err(err) = writeln!(stdout, "{rendered}") {
            if err.kind() != std::io::ErrorKind::BrokenPipe {
                return Err(ScanError::Io {
                    path: PathBuf::from("<stdout>"),
                    source: err,
                });
            }
        }
    }

    let mut gate_failed = false;

    if let Some(min_score) = args.fail_under {
        if report.summary.quantum_readiness_score < min_score {
            let mut stderr = std::io::stderr().lock();
            let _ = writeln!(
                stderr,
                "zekko-scan policy gate failed: quantum readiness score {}/100 is below --fail-under {min_score}",
                report.summary.quantum_readiness_score
            );
            gate_failed = true;
        }
    }

    if let Some(threshold) = args.fail_on {
        if report.exceeds_threshold(threshold) {
            let mut stderr = std::io::stderr().lock();
            let label = match threshold {
                Severity::Info => "low",
                _ => threshold.label(),
            };
            let _ = writeln!(
                stderr,
                "zekko-scan policy gate failed: finding(s) meet or exceed --fail-on {}",
                label.to_ascii_lowercase()
            );
            gate_failed = true;
        }
    }

    if gate_failed {
        return Ok(ExitCode::from(2));
    }

    Ok(ExitCode::SUCCESS)
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    match run(cli) {
        Ok(code) => code,
        Err(err) => {
            let mut stderr = std::io::stderr().lock();
            let _ = writeln!(stderr, "zekko-scan error: {err}");
            ExitCode::from(1)
        }
    }
}
