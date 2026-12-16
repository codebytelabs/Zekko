// SPDX-License-Identifier: MIT OR Apache-2.0
//! Deterministic, `.gitignore`-respecting directory walker.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use crate::error::ScanError;

/// Maximum file size scanned in `repo` and `keys` modes (2 MiB).
pub const MAX_SCAN_FILE_BYTES: u64 = 2 * 1024 * 1024;

/// Maximum directory nesting depth traversed by [`walk_repo_files`].
pub const MAX_WALK_DEPTH: usize = 64;

/// Directories always skipped regardless of `.gitignore`.
const ALWAYS_SKIP_DIRS: &[&str] = &[".git", "target", "node_modules"];

#[derive(Clone, Debug)]
struct IgnoreRule {
    base_dir: PathBuf,
    pattern: String,
    dir_only: bool,
    anchored: bool,
    negated: bool,
}

impl IgnoreRule {
    fn parse(base_dir: &Path, raw_line: &str) -> Option<Self> {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            return None;
        }

        let (negated, rest) = if let Some(stripped) = trimmed.strip_prefix('!') {
            (true, stripped)
        } else {
            (false, trimmed)
        };

        let (dir_only, rest) = if let Some(stripped) = rest.strip_suffix('/') {
            (true, stripped)
        } else {
            (false, rest)
        };

        let (anchored, pattern) = if let Some(stripped) = rest.strip_prefix('/') {
            (true, stripped.to_string())
        } else {
            (rest.contains('/'), rest.to_string())
        };

        if pattern.is_empty() {
            return None;
        }

        Some(Self {
            base_dir: base_dir.to_path_buf(),
            pattern,
            dir_only,
            anchored,
            negated,
        })
    }

    fn matches(&self, path: &Path, is_dir: bool) -> bool {
        if self.dir_only && !is_dir {
            return false;
        }

        let rel = match path.strip_prefix(&self.base_dir) {
            Ok(r) => r,
            Err(_) => return false,
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");

        if self.anchored {
            glob_match(&self.pattern, &rel_str)
        } else {
            if glob_match(&self.pattern, &rel_str) {
                return true;
            }
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                return glob_match(&self.pattern, name);
            }
            false
        }
    }
}

/// Simple deterministic glob matcher supporting `*`, `**`, and `?`.
fn glob_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    glob_match_chars(&p, &t)
}

fn glob_match_chars(p: &[char], t: &[char]) -> bool {
    let mut pi = 0usize;
    let mut ti = 0usize;
    let mut star_pi: Option<usize> = None;
    let mut star_ti: usize = 0;

    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_pi = Some(pi);
            star_ti = ti;
            pi += 1;
        } else if let Some(sp) = star_pi {
            pi = sp + 1;
            star_ti += 1;
            ti = star_ti;
        } else {
            return false;
        }
    }

    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }

    pi == p.len()
}

/// Read a UTF-8 file up to `max_bytes`, returning `InvalidTarget` if the file
/// exceeds `max_bytes` or contains invalid UTF-8.
pub(crate) fn read_bounded_to_string(path: &Path, max_bytes: u64) -> Result<String, ScanError> {
    let file = fs::File::open(path).map_err(|source| ScanError::Io {
        path: path.to_path_buf(),
        source,
    })?;
    let mut buf = Vec::new();
    let limit = max_bytes.saturating_add(1);
    file.take(limit)
        .read_to_end(&mut buf)
        .map_err(|source| ScanError::Io {
            path: path.to_path_buf(),
            source,
        })?;
    if buf.len() as u64 > max_bytes {
        return Err(ScanError::InvalidTarget {
            path: path.to_path_buf(),
            reason: format!("file exceeds maximum size of {max_bytes} bytes"),
        });
    }
    String::from_utf8(buf).map_err(|_| ScanError::InvalidTarget {
        path: path.to_path_buf(),
        reason: "file is not valid UTF-8".to_string(),
    })
}

fn load_gitignore_rules(dir: &Path, rules: &mut Vec<IgnoreRule>) {
    let gitignore_path = dir.join(".gitignore");
    let Ok(meta) = fs::symlink_metadata(&gitignore_path) else {
        return;
    };
    if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > MAX_SCAN_FILE_BYTES {
        return;
    }
    if !matches!(is_binary_file(&gitignore_path), Ok(false)) {
        return;
    }
    if let Ok(contents) = read_bounded_to_string(&gitignore_path, MAX_SCAN_FILE_BYTES) {
        for line in contents.lines() {
            if let Some(rule) = IgnoreRule::parse(dir, line) {
                rules.push(rule);
            }
        }
    }
}

fn is_ignored(path: &Path, is_dir: bool, rules: &[IgnoreRule]) -> bool {
    let mut ignored = false;
    for rule in rules {
        if rule.matches(path, is_dir) {
            ignored = !rule.negated;
        }
    }
    ignored
}

/// Returns `true` if the file appears to be binary (contains NUL bytes in its header).
pub fn is_binary_file(path: &Path) -> Result<bool, ScanError> {
    let mut file = fs::File::open(path).map_err(|source| ScanError::Io {
        path: path.to_path_buf(),
        source,
    })?;
    let mut buf = [0u8; 8192];
    let n = file.read(&mut buf).map_err(|source| ScanError::Io {
        path: path.to_path_buf(),
        source,
    })?;
    Ok(buf[..n].contains(&0))
}

/// Walk `root` deterministically, respecting `.gitignore`, skipping `.git/`, `target/`,
/// `node_modules/`, and files larger than 2 MiB or binary files.
pub fn walk_repo_files(root: &Path) -> Result<Vec<PathBuf>, ScanError> {
    if !root.exists() {
        return Err(ScanError::InvalidTarget {
            path: root.to_path_buf(),
            reason: "path does not exist".to_string(),
        });
    }
    if root.is_file() {
        let meta = fs::metadata(root).map_err(|source| ScanError::Io {
            path: root.to_path_buf(),
            source,
        })?;
        if meta.len() > MAX_SCAN_FILE_BYTES || is_binary_file(root)? {
            return Ok(Vec::new());
        }
        return Ok(vec![root.to_path_buf()]);
    }
    if !root.is_dir() {
        return Err(ScanError::InvalidTarget {
            path: root.to_path_buf(),
            reason: "target is neither a file nor a directory".to_string(),
        });
    }

    let mut out = Vec::new();
    let mut rules = Vec::new();
    walk_dir(root, 0, &mut rules, &mut out)?;
    out.sort();
    Ok(out)
}

fn walk_dir(
    dir: &Path,
    depth: usize,
    rules: &mut Vec<IgnoreRule>,
    out: &mut Vec<PathBuf>,
) -> Result<(), ScanError> {
    if depth > MAX_WALK_DEPTH {
        return Ok(());
    }

    let saved_len = rules.len();
    load_gitignore_rules(dir, rules);

    let entries = fs::read_dir(dir).map_err(|source| ScanError::Io {
        path: dir.to_path_buf(),
        source,
    })?;

    let mut sorted_entries = Vec::new();
    for entry_res in entries {
        let entry = entry_res.map_err(|source| ScanError::Io {
            path: dir.to_path_buf(),
            source,
        })?;
        sorted_entries.push(entry.path());
    }
    sorted_entries.sort();

    for path in sorted_entries {
        let meta = fs::symlink_metadata(&path).map_err(|source| ScanError::Io {
            path: path.clone(),
            source,
        })?;

        // Skip symlinks to avoid cycles.
        if meta.file_type().is_symlink() {
            continue;
        }

        let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        let is_dir = meta.is_dir();

        if is_dir && ALWAYS_SKIP_DIRS.contains(&file_name) {
            continue;
        }

        if is_ignored(&path, is_dir, rules) {
            continue;
        }

        if is_dir {
            walk_dir(&path, depth + 1, rules, out)?;
        } else if meta.is_file() {
            if meta.len() > MAX_SCAN_FILE_BYTES {
                continue;
            }
            if is_binary_file(&path)? {
                continue;
            }
            out.push(path);
        }
    }

    rules.truncate(saved_len);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::error::Error;
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    struct TestDir(PathBuf);

    impl TestDir {
        fn new(label: &str) -> Result<Self, Box<dyn Error>> {
            let id = COUNTER.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "zekko_walker_test_{label}_{}_{id}",
                std::process::id()
            ));
            if path.exists() {
                fs::remove_dir_all(&path)?;
            }
            fs::create_dir_all(&path)?;
            Ok(Self(path))
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn deep_recursion_guard_caps_walk_depth() -> Result<(), Box<dyn Error>> {
        let dir = TestDir::new("depth")?;
        let mut cur = dir.0.clone();
        let mut shallow_file = PathBuf::new();
        let mut deep_file = PathBuf::new();

        for level in 1..=(MAX_WALK_DEPTH + 6) {
            cur = cur.join(format!("d{level}"));
            fs::create_dir(&cur)?;
            if level == 10 {
                shallow_file = cur.join("ok.rs");
                fs::write(&shallow_file, "fn ok() {}\n")?;
            }
            if level == MAX_WALK_DEPTH + 5 {
                deep_file = cur.join("too_deep.rs");
                fs::write(&deep_file, "fn deep() {}\n")?;
            }
        }

        let files = walk_repo_files(&dir.0)?;
        assert!(files.contains(&shallow_file));
        assert!(!files.contains(&deep_file));
        Ok(())
    }

    #[test]
    fn single_file_mode_enforces_size_and_binary_checks() -> Result<(), Box<dyn Error>> {
        let dir = TestDir::new("single_file")?;

        let large_file = dir.0.join("large.txt");
        let oversized = vec![b'a'; (MAX_SCAN_FILE_BYTES as usize) + 1];
        fs::write(&large_file, oversized)?;
        assert!(walk_repo_files(&large_file)?.is_empty());

        let bin_file = dir.0.join("blob.bin");
        fs::write(&bin_file, b"hello\0world")?;
        assert!(walk_repo_files(&bin_file)?.is_empty());

        let normal_file = dir.0.join("ok.rs");
        fs::write(&normal_file, "fn main() {}\n")?;
        assert_eq!(walk_repo_files(&normal_file)?, vec![normal_file]);
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn gitignore_symlink_is_skipped() -> Result<(), Box<dyn Error>> {
        use std::os::unix::fs::symlink;

        let dir = TestDir::new("gitignore_symlink")?;
        let external = dir.0.join("external_rules");
        fs::write(&external, "secret.rs\n")?;
        let repo_dir = dir.0.join("repo");
        fs::create_dir(&repo_dir)?;
        symlink(&external, repo_dir.join(".gitignore"))?;
        let target_file = repo_dir.join("secret.rs");
        fs::write(&target_file, "fn secret() {}\n")?;

        let files = walk_repo_files(&repo_dir)?;
        assert!(
            files.contains(&target_file),
            "symlinked .gitignore must not be loaded"
        );
        Ok(())
    }
}
