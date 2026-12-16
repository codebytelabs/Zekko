// SPDX-License-Identifier: MIT OR Apache-2.0
//! Error types for `zekko-scan`.

use std::path::PathBuf;
use thiserror::Error;

/// Errors returned by the quantum-exposure scanner.
#[derive(Debug, Error)]
pub enum ScanError {
    /// Filesystem I/O error while reading a target file or directory.
    #[error("I/O error at {path}: {source}")]
    Io {
        /// Path that caused the I/O error.
        path: PathBuf,
        /// Underlying OS error.
        #[source]
        source: std::io::Error,
    },

    /// Target path does not exist or is of an unexpected type.
    #[error("invalid scan target {path}: {reason}")]
    InvalidTarget {
        /// Target path.
        path: PathBuf,
        /// Reason the target is invalid.
        reason: String,
    },

    /// JSON serialization error when rendering output.
    #[error("JSON serialization error: {0}")]
    Serialization(#[from] serde_json::Error),

    /// Input format parsing error (e.g. malformed JSON keys file).
    #[error("parse error in {path}: {reason}")]
    Parse {
        /// File being parsed.
        path: PathBuf,
        /// Description of the parse failure.
        reason: String,
    },
}
