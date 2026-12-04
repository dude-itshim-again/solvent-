pub mod data;
pub mod documents;
pub mod downloader;
pub mod images;
pub mod media;

use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversionProgressEvent {
    pub input_path: String,
    pub target_format: String,
    pub stage: String,
    pub percent: u8,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversionCompleteEvent {
    pub input_path: String,
    pub output_path: String,
    pub target_format: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversionErrorEvent {
    pub input_path: String,
    pub target_format: String,
    pub error: String,
}

#[derive(Clone, Serialize)]
pub struct BatchProgressEvent {
    pub completed: usize,
    pub total: usize,
    pub failed: usize,
    pub current_file: String,
}

#[derive(Clone, Serialize)]
pub struct PlaylistProgressEvent {
    pub current: usize,
    pub total: usize,
}

/// Resolves a collision-free output path inside `output_dir`, appending `_1`, `_2`, ...
/// before the extension if `{stem}.{ext}` already exists on disk or in `reserved`.
pub fn resolve_unique_output_path_with_reserved(
    output_dir: &Path,
    stem: &str,
    ext: &str,
    reserved: Option<&Mutex<HashSet<PathBuf>>>,
) -> Result<PathBuf, String> {
    let clean_ext = ext.trim().trim_start_matches('.');
    let mut guard = reserved.map(|m| m.lock().expect("reserved path mutex poisoned"));

    for idx in 0u64..100_000 {
        let candidate = if idx == 0 {
            output_dir.join(format!("{stem}.{clean_ext}"))
        } else {
            output_dir.join(format!("{stem}_{idx}.{clean_ext}"))
        };

        let already_reserved = guard
            .as_ref()
            .map(|set| set.contains(&candidate))
            .unwrap_or(false);

        if !already_reserved && !candidate.exists() {
            if let Some(ref mut set) = guard {
                set.insert(candidate.clone());
            }
            return Ok(candidate);
        }
    }

    Err("Could not resolve a unique output filename after 100,000 attempts".to_string())
}

/// Minimal dependency-free base64 decoder for staged clipboard payloads.
pub fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();

    if cleaned.len() % 4 != 0 {
        return Err("Invalid base64 length".to_string());
    }

    fn val(b: u8) -> Result<u8, String> {
        match b {
            b'A'..=b'Z' => Ok(b - b'A'),
            b'a'..=b'z' => Ok(b - b'a' + 26),
            b'0'..=b'9' => Ok(b - b'0' + 52),
            b'+' => Ok(62),
            b'/' => Ok(63),
            _ => Err(format!("Invalid base64 byte: {b}")),
        }
    }

    let mut out = Vec::with_capacity((cleaned.len() / 4) * 3);
    for chunk in cleaned.chunks_exact(4) {
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        out.push((a << 2) | (b >> 4));

        if chunk[2] != b'=' {
            let c = val(chunk[2])?;
            out.push((b << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = val(chunk[3])?;
                out.push((c << 6) | d);
            }
        }
    }

    Ok(out)
}
