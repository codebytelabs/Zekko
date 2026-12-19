// SPDX-License-Identifier: MIT OR Apache-2.0
//! Offline-first Quantum-Exposure & CycloneDX CBOM Scanner (`zekko-scan`).

#![deny(unsafe_code)]
#![warn(missing_docs, missing_debug_implementations, rust_2018_idioms)]

pub mod error;
pub mod keys_scanner;
pub mod model;
pub mod repo_scanner;
pub mod report;
pub mod walker;

pub use error::ScanError;
pub use keys_scanner::scan_keys_file;
pub use model::{
    AssetType, CryptoFinding, OutputFormat, ScanMode, ScanReport, ScanSummary, Severity,
};
pub use repo_scanner::scan_repo;
pub use report::{render_cbom, render_json, render_markdown, render_report, render_sarif};
