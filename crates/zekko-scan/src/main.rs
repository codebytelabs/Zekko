// SPDX-License-Identifier: MIT OR Apache-2.0
//! CLI entrypoint for `zekko-scan`.

#![deny(unsafe_code)]

use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::ExitCode;

use clap::{Parser, Subcommand};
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

#[derive(Debug, Subcommand)]
enum Commands {
    /// Scan a repository directory for quantum-vulnerable keys, dependencies, and patterns.
    Repo {
        /// Path to the repository or file to scan.
        path: PathBuf,
        /// Output format.
        #[arg(long, value_enum, default_value_t = OutputFormat::Markdown)]
        format: OutputFormat,
        /// Optional output file path (prints to stdout if omitted).
        #[arg(long)]
        out: Option<PathBuf>,
        /// Exit with code 2 if any finding meets or exceeds this severity.
        #[arg(long, value_enum)]
        fail_on: Option<Severity>,
    },
    /// Scan a newline-delimited or JSON file of wallet addresses / public keys.
    Keys {
        /// Path to the keys / addresses file.
        file: PathBuf,
        /// Output format.
        #[arg(long, value_enum, default_value_t = OutputFormat::Markdown)]
        format: OutputFormat,
        /// Optional output file path (prints to stdout if omitted).
        #[arg(long)]
        out: Option<PathBuf>,
        /// Exit with code 2 if any finding meets or exceeds this severity.
        #[arg(long, value_enum)]
        fail_on: Option<Severity>,
    },
}

fn run(cli: Cli) -> Result<ExitCode, ScanError> {
    let (report, format, out, fail_on): (
        ScanReport,
        OutputFormat,
        Option<PathBuf>,
        Option<Severity>,
    ) = match cli.command {
        Commands::Repo {
            path,
            format,
            out,
            fail_on,
        } => (scan_repo(&path)?, format, out, fail_on),
        Commands::Keys {
            file,
            format,
            out,
            fail_on,
        } => (scan_keys_file(&file)?, format, out, fail_on),
    };

    let rendered = render_report(&report, format)?;

    if let Some(out_path) = out {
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

    if let Some(threshold) = fail_on {
        if report.exceeds_threshold(threshold) {
            return Ok(ExitCode::from(2));
        }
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
