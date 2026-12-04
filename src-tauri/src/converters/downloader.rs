use crate::converters::media::{build_sidecar_command, convert_media_ffmpeg};
use crate::converters::{
    resolve_unique_output_path_with_reserved, ConversionCompleteEvent, ConversionErrorEvent,
    ConversionProgressEvent, PlaylistProgressEvent,
};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter};
use tauri_plugin_shell::process::CommandEvent;

/// Resolves the path/directory to pass to `yt-dlp --ffmpeg-location`.
fn resolve_ffmpeg_location() -> Option<String> {
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            // Tauri places bundled externalBin sidecars directly next to the executable.
            if exe_dir.join("ffmpeg.exe").exists() {
                return Some(exe_dir.to_string_lossy().to_string());
            }

            let bin_dir = exe_dir.join("binaries");
            if bin_dir.join("ffmpeg.exe").exists() {
                return Some(bin_dir.to_string_lossy().to_string());
            }
            let triple_bin = bin_dir.join("ffmpeg-x86_64-pc-windows-msvc.exe");
            if triple_bin.exists() {
                return Some(triple_bin.to_string_lossy().to_string());
            }
        }
    }

    // Fallback for `cargo run` dev environments when binaries sit in src-tauri/binaries
    let dev_triple = Path::new("binaries").join("ffmpeg-x86_64-pc-windows-msvc.exe");
    if dev_triple.exists() {
        if let Ok(abs) = std::fs::canonicalize(dev_triple) {
            return Some(abs.to_string_lossy().to_string());
        }
    }

    None
}

/// Parses `[download]  45.2% of ...` lines from `yt-dlp --newline` stdout.
fn parse_ytdlp_percent(line: &str) -> Option<u8> {
    if !line.contains("[download]") {
        return None;
    }
    let pct_idx = line.find('%')?;
    let prefix = line[..pct_idx].trim_end();
    let num_token = prefix.split_whitespace().last()?;
    let val: f64 = num_token.parse().ok()?;
    if val.is_finite() && (0.0..=100.0).contains(&val) {
        Some(val.clamp(1.0, 96.0).round() as u8)
    } else {
        None
    }
}

/// Parses `[download] Downloading item X of Y` lines from `yt-dlp` stdout.
fn parse_playlist_item_progress(line: &str) -> Option<(usize, usize)> {
    let marker = "Downloading item ";
    let idx = line.find(marker)?;
    let rest = &line[idx + marker.len()..];
    let mut parts = rest.split_whitespace();
    let current = parts.next()?.parse::<usize>().ok()?;
    let of_word = parts.next()?;
    if !of_word.eq_ignore_ascii_case("of") {
        return None;
    }
    let total_token = parts.next()?.trim_end_matches(|c: char| !c.is_ascii_digit());
    let total = total_token.parse::<usize>().ok()?;
    if total > 0 {
        Some((current, total))
    } else {
        None
    }
}

/// Extracts an output file path from yt-dlp stdout fallback lines (used especially
/// for `--write-thumbnail --skip-download` where `after_move` does not trigger).
fn extract_output_path_hint(line: &str) -> Option<String> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }

    // `--print after_move:filepath` prints the raw final path on its own line
    if !trimmed.starts_with('[') && Path::new(trimmed).exists() {
        return Some(trimmed.to_string());
    }

    if let Some(idx) = trimmed.find("Destination:") {
        let candidate = trimmed[idx + "Destination:".len()..].trim();
        if !candidate.is_empty() {
            return Some(candidate.to_string());
        }
    }

    if let Some(rest) = trimmed.strip_prefix("[Merger] Merging formats into \"") {
        if let Some(end) = rest.rfind('"') {
            return Some(rest[..end].to_string());
        }
    }

    if let Some(idx) = trimmed.find("Writing video thumbnail") {
        let rest = &trimmed[idx..];
        if let Some(to_idx) = rest.find("to:") {
            let candidate = rest[to_idx + 3..].trim();
            if !candidate.is_empty() {
                return Some(candidate.to_string());
            }
        }
    }

    if let Some(rest) = trimmed.strip_prefix("[ThumbnailsConvertor] Converting thumbnail \"") {
        if let Some(quote_end) = rest.find('"') {
            let orig = &rest[..quote_end];
            if let Some(to_ext) = rest[quote_end..].split_whitespace().last() {
                let converted = Path::new(orig).with_extension(to_ext);
                return Some(converted.to_string_lossy().to_string());
            }
        }
    }

    if let Some(rest) = trimmed.strip_prefix("[download] ") {
        if let Some(path_part) = rest.strip_suffix(" has already been downloaded") {
            let candidate = path_part.trim();
            if !candidate.is_empty() {
                return Some(candidate.to_string());
            }
        }
    }

    None
}

async fn run_ytdlp_streaming(
    app: &AppHandle,
    url: &str,
    target_format: &str,
    args: &[String],
    max_percent: u8,
    is_playlist: bool,
) -> Result<Vec<String>, String> {
    let cmd = build_sidecar_command(app, "yt-dlp").args(args);
    let (mut rx, _child) = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn yt-dlp sidecar: {e}"))?;

    let mut last_percent: u8 = 0;
    let mut detected_paths: Vec<String> = Vec::new();
    let mut stderr_lines: Vec<String> = Vec::new();
    let mut stdout_tail: VecDeque<String> = VecDeque::with_capacity(20);
    let mut exit_code: Option<i32> = None;
    let mut spawn_err: Option<String> = None;

    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(bytes) => {
                let line = String::from_utf8_lossy(&bytes).trim().to_string();
                if line.is_empty() {
                    continue;
                }

                if let Some((current, total)) = parse_playlist_item_progress(&line) {
                    // Reset track progress ring for each new playlist item
                    last_percent = 0;
                    let _ = app.emit(
                        "playlist-progress",
                        PlaylistProgressEvent { current, total },
                    );
                    let _ = app.emit(
                        "conversion-progress",
                        ConversionProgressEvent {
                            input_path: url.to_string(),
                            target_format: target_format.to_string(),
                            stage: format!("Track {current} of {total}..."),
                            percent: 2,
                        },
                    );
                } else if let Some(pct) = parse_ytdlp_percent(&line) {
                    let scaled = ((pct as f64 / 100.0) * max_percent as f64)
                        .clamp(1.0, max_percent as f64)
                        .round() as u8;
                    if scaled > last_percent {
                        last_percent = scaled;
                        let _ = app.emit(
                            "conversion-progress",
                            ConversionProgressEvent {
                                input_path: url.to_string(),
                                target_format: target_format.to_string(),
                                stage: format!("Downloading... {scaled}%"),
                                percent: scaled,
                            },
                        );
                    }
                } else if line.contains("[Merger]")
                    || line.contains("[ExtractAudio]")
                    || line.contains("[ThumbnailsConvertor]")
                {
                    let stage = if line.contains("[ExtractAudio]") {
                        "Extracting audio..."
                    } else if line.contains("[ThumbnailsConvertor]") {
                        "Converting thumbnail..."
                    } else {
                        "Merging streams..."
                    };
                    let _ = app.emit(
                        "conversion-progress",
                        ConversionProgressEvent {
                            input_path: url.to_string(),
                            target_format: target_format.to_string(),
                            stage: stage.to_string(),
                            percent: max_percent,
                        },
                    );
                }

                if let Some(hint) = extract_output_path_hint(&line) {
                    if detected_paths.last() != Some(&hint) {
                        detected_paths.push(hint);
                    }
                }

                if stdout_tail.len() >= 20 {
                    stdout_tail.pop_front();
                }
                stdout_tail.push_back(line);
            }
            CommandEvent::Stderr(bytes) => {
                let line = String::from_utf8_lossy(&bytes).trim().to_string();
                if !line.is_empty() {
                    eprintln!("[yt-dlp stderr] {line}");
                    stderr_lines.push(line);
                }
            }
            CommandEvent::Error(err) => {
                spawn_err = Some(err);
            }
            CommandEvent::Terminated(payload) => {
                exit_code = payload.code;
                break;
            }
            _ => {}
        }
    }

    if let Some(err) = spawn_err {
        eprintln!("[yt-dlp error] {err}");
        return Err(format!("yt-dlp process error: {err}"));
    }

    // With `--ignore-errors` in playlist mode, yt-dlp can exit non-zero even when
    // valid tracks succeeded and only private/deleted entries were skipped.
    if exit_code == Some(0) || (is_playlist && !detected_paths.is_empty()) {
        Ok(detected_paths)
    } else {
        let full_stderr = stderr_lines.join("\n");
        let fallback_stdout = stdout_tail.into_iter().collect::<Vec<_>>().join(" | ");
        let detail = if !full_stderr.is_empty() {
            full_stderr
        } else if !fallback_stdout.is_empty() {
            fallback_stdout
        } else {
            "download failed with no error output".to_string()
        };
        let err_msg = format!("yt-dlp failed (code {:?}): {}", exit_code, detail);
        eprintln!("[yt-dlp error] {err_msg}");
        Err(err_msg)
    }
}

pub async fn download_media_ytdlp(
    app: &AppHandle,
    url: &str,
    target_format: &str,
    output_dir: &Path,
    is_playlist: bool,
) -> Result<String, String> {
    let trimmed_url = url.trim();
    if !(trimmed_url.starts_with("http://") || trimmed_url.starts_with("https://")) {
        return Err("URL must start with http:// or https://".to_string());
    }

    tokio::fs::create_dir_all(output_dir)
        .await
        .map_err(|e| format!("Failed to create output directory: {e}"))?;

    let normalized_target = target_format.trim().to_lowercase();

    let _ = app.emit(
        "conversion-progress",
        ConversionProgressEvent {
            input_path: trimmed_url.to_string(),
            target_format: normalized_target.clone(),
            stage: if is_playlist {
                "Fetching playlist...".to_string()
            } else {
                "Fetching media info...".to_string()
            },
            percent: 5,
        },
    );

    let result: Result<String, String> = async {
        let ffmpeg_loc = resolve_ffmpeg_location();

        if normalized_target == "gif" {
            let tmp_dir = std::env::temp_dir();
            let unique_id = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let tmp_template = tmp_dir
                .join(format!("solvent_dl_{unique_id}_%(playlist_index)02d_%(title)s.%(ext)s"))
                .to_string_lossy()
                .to_string();

            let mut args = vec![
                if is_playlist {
                    "--yes-playlist".to_string()
                } else {
                    "--no-playlist".to_string()
                },
                "--windows-filenames".to_string(),
                "--newline".to_string(),
                "--no-simulate".to_string(),
                "--print".to_string(),
                "after_move:filepath".to_string(),
                "-f".to_string(),
                "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/bv*[height<=720]+ba/b"
                    .to_string(),
                "--merge-output-format".to_string(),
                "mp4".to_string(),
                "-o".to_string(),
                tmp_template,
            ];
            if is_playlist {
                args.push("--ignore-errors".to_string());
            }
            if let Some(ref loc) = ffmpeg_loc {
                args.push("--ffmpeg-location".to_string());
                args.push(loc.clone());
            }
            args.push(trimmed_url.to_string());

            let downloaded_tmps = run_ytdlp_streaming(
                app,
                trimmed_url,
                &normalized_target,
                &args,
                75,
                is_playlist,
            )
            .await?;

            let existing_tmps: Vec<PathBuf> = downloaded_tmps
                .into_iter()
                .map(PathBuf::from)
                .filter(|p| p.exists())
                .collect();

            if existing_tmps.is_empty() {
                return Err(
                    "yt-dlp did not produce a temporary video for GIF conversion".to_string()
                );
            }

            let mut last_gif_path = String::new();
            let total_gifs = existing_tmps.len();
            for (idx, tmp_path) in existing_tmps.into_iter().enumerate() {
                let raw_stem = tmp_path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("animation");
                let prefix = format!("solvent_dl_{unique_id}_");
                let stripped = raw_stem.strip_prefix(&prefix).unwrap_or(raw_stem);
                let clean_stem = if !is_playlist {
                    stripped.strip_prefix("NA_").unwrap_or(stripped)
                } else {
                    stripped
                };

                let gif_output = resolve_unique_output_path_with_reserved(
                    output_dir,
                    clean_stem,
                    "gif",
                    None,
                )?;

                let _ = app.emit(
                    "conversion-progress",
                    ConversionProgressEvent {
                        input_path: trimmed_url.to_string(),
                        target_format: normalized_target.clone(),
                        stage: if total_gifs > 1 {
                            format!("Encoding GIF {}/{total_gifs}...", idx + 1)
                        } else {
                            "Encoding GIF...".to_string()
                        },
                        percent: 80 + (((idx + 1) * 18) / total_gifs) as u8,
                    },
                );

                let conv_res =
                    convert_media_ffmpeg(app, trimmed_url, &tmp_path, "gif", &gif_output).await;
                let _ = std::fs::remove_file(&tmp_path);
                conv_res?;

                last_gif_path = gif_output.to_string_lossy().to_string();
            }

            return Ok(last_gif_path);
        }

        let out_template = if is_playlist {
            output_dir
                .join("%(playlist_title)s")
                .join("%(playlist_index)02d - %(title)s.%(ext)s")
                .to_string_lossy()
                .to_string()
        } else {
            output_dir
                .join("%(title)s.%(ext)s")
                .to_string_lossy()
                .to_string()
        };

        let mut args = vec![
            if is_playlist {
                "--yes-playlist".to_string()
            } else {
                "--no-playlist".to_string()
            },
            "--windows-filenames".to_string(),
            "--newline".to_string(),
            "-o".to_string(),
            out_template,
        ];

        if is_playlist {
            args.push("--ignore-errors".to_string());
        }

        if let Some(ref loc) = ffmpeg_loc {
            args.push("--ffmpeg-location".to_string());
            args.push(loc.clone());
        }

        match normalized_target.as_str() {
            "mp4_best" | "mp4-best" | "mp4" => {
                args.extend([
                    "--no-simulate".to_string(),
                    "--print".to_string(),
                    "after_move:filepath".to_string(),
                    "-f".to_string(),
                    "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b".to_string(),
                    "--merge-output-format".to_string(),
                    "mp4".to_string(),
                ]);
            }
            "mp4_1080" | "mp4-1080" | "1080p" => {
                args.extend([
                    "--no-simulate".to_string(),
                    "--print".to_string(),
                    "after_move:filepath".to_string(),
                    "-f".to_string(),
                    "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b".to_string(),
                    "--merge-output-format".to_string(),
                    "mp4".to_string(),
                ]);
            }
            "mp3" => {
                args.extend([
                    "--no-simulate".to_string(),
                    "--print".to_string(),
                    "after_move:filepath".to_string(),
                    "-x".to_string(),
                    "--audio-format".to_string(),
                    "mp3".to_string(),
                    "--audio-quality".to_string(),
                    "0".to_string(),
                ]);
            }
            "wav" => {
                args.extend([
                    "--no-simulate".to_string(),
                    "--print".to_string(),
                    "after_move:filepath".to_string(),
                    "-x".to_string(),
                    "--audio-format".to_string(),
                    "wav".to_string(),
                ]);
            }
            "thumbnail" | "jpg" | "thumb" => {
                args.extend([
                    "--write-thumbnail".to_string(),
                    "--skip-download".to_string(),
                    "--convert-thumbnails".to_string(),
                    "jpg".to_string(),
                ]);
            }
            other => {
                return Err(format!("Unsupported download format: {other}"));
            }
        }

        args.push(trimmed_url.to_string());

        let paths = run_ytdlp_streaming(
            app,
            trimmed_url,
            &normalized_target,
            &args,
            98,
            is_playlist,
        )
        .await?;

        let final_path = paths
            .into_iter()
            .last()
            .unwrap_or_else(|| output_dir.to_string_lossy().to_string());

        Ok(final_path)
    }
    .await;

    match &result {
        Ok(final_path) => {
            let _ = app.emit(
                "conversion-complete",
                ConversionCompleteEvent {
                    input_path: trimmed_url.to_string(),
                    output_path: final_path.clone(),
                    target_format: normalized_target.clone(),
                },
            );
            let _ = app.emit(
                "conversion-progress",
                ConversionProgressEvent {
                    input_path: trimmed_url.to_string(),
                    target_format: normalized_target,
                    stage: "Done".to_string(),
                    percent: 100,
                },
            );
        }
        Err(err_msg) => {
            let _ = app.emit(
                "conversion-error",
                ConversionErrorEvent {
                    input_path: trimmed_url.to_string(),
                    target_format: normalized_target,
                    error: err_msg.clone(),
                },
            );
        }
    }

    result
}
