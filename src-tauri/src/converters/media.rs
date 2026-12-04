use crate::converters::ConversionProgressEvent;
use std::collections::VecDeque;
use std::path::Path;
use tauri::{AppHandle, Emitter};
use tauri_plugin_shell::process::{Command, CommandEvent};
use tauri_plugin_shell::ShellExt;

pub fn is_ffmpeg_source(ext: &str) -> bool {
    matches!(
        ext,
        "mp4" | "mkv" | "mov" | "avi" | "webm" | "mp3" | "wav" | "flac" | "aac" | "m4a" | "ogg"
    )
}

pub fn is_ffmpeg_target(source_ext: &str, target_ext: &str) -> bool {
    source_ext == "gif" && matches!(target_ext, "mp4" | "webm" | "mkv")
}

pub fn is_pandoc_doc_ext(ext: &str) -> bool {
    matches!(
        ext,
        "md" | "markdown" | "html" | "htm" | "rtf" | "epub" | "txt" | "docx" | "odt" | "tex"
    )
}

/// Resolves a Tauri sidecar command via `app.shell().sidecar(...)`, checking both
/// `<tool>` and `binaries/<tool>`, then falling back to a local executable or PATH.
pub(crate) fn build_sidecar_command(app: &AppHandle, tool: &str) -> Command {
    let shell = app.shell();

    if let Ok(cmd) = shell.sidecar(tool) {
        return cmd;
    }
    if let Ok(cmd) = shell.sidecar(&format!("binaries/{tool}")) {
        return cmd;
    }

    if let Ok(exe_dir) = std::env::current_exe() {
        if let Some(parent) = exe_dir.parent() {
            for candidate_name in [
                format!("{tool}-x86_64-pc-windows-msvc.exe"),
                format!("{tool}.exe"),
            ] {
                let candidate = parent.join("binaries").join(&candidate_name);
                if candidate.exists() {
                    return shell.command(candidate);
                }
            }
        }
    }

    shell.command(tool)
}

/// Parses an FFmpeg timestamp `HH:MM:SS.xx` into total seconds.
fn parse_ffmpeg_hms(token: &str) -> Option<f64> {
    let clean = token.trim().trim_end_matches(',');
    if clean.is_empty() || clean.eq_ignore_ascii_case("N/A") {
        return None;
    }
    let parts: Vec<&str> = clean.split(':').collect();
    if parts.len() != 3 {
        return None;
    }
    let hours: f64 = parts[0].parse().ok()?;
    let mins: f64 = parts[1].parse().ok()?;
    let secs: f64 = parts[2].parse().ok()?;
    let total = hours * 3600.0 + mins * 60.0 + secs;
    if total.is_finite() && total >= 0.0 {
        Some(total)
    } else {
        None
    }
}

fn extract_duration_secs(line: &str) -> Option<f64> {
    let marker = "Duration:";
    let idx = line.find(marker)?;
    let rest = line[idx + marker.len()..].trim_start();
    let token = rest.split(|c: char| c.is_whitespace() || c == ',').next()?;
    parse_ffmpeg_hms(token)
}

fn extract_time_secs(line: &str) -> Option<f64> {
    let marker = "time=";
    let idx = line.find(marker)?;
    let rest = line[idx + marker.len()..].trim_start();
    let token = rest.split_whitespace().next()?;
    parse_ffmpeg_hms(token)
}

fn build_ffmpeg_args(
    input: &str,
    target_ext: &str,
    output: &str,
    force_transcode: bool,
) -> Vec<String> {
    let mut args = vec![
        "-y".to_string(),
        "-stats".to_string(),
        "-i".to_string(),
        input.to_string(),
    ];

    match target_ext {
        "mp3" => {
            args.extend(["-vn", "-c:a", "libmp3lame", "-q:a", "2"].map(str::to_string));
        }
        "wav" => {
            args.extend(["-vn", "-c:a", "pcm_s16le"].map(str::to_string));
        }
        "aac" | "m4a" => {
            if force_transcode {
                args.extend(["-vn", "-c:a", "aac", "-b:a", "192k"].map(str::to_string));
            } else {
                args.extend(["-vn", "-c:a", "copy"].map(str::to_string));
            }
        }
        "flac" => {
            args.extend(["-vn", "-c:a", "flac"].map(str::to_string));
        }
        "ogg" => {
            args.extend(["-vn", "-c:a", "libvorbis", "-q:a", "5"].map(str::to_string));
        }
        "gif" => {
            args.extend(
                ["-vf", "fps=15,scale=480:-1:flags=lanczos", "-loop", "0"].map(str::to_string),
            );
        }
        "mkv" => {
            if !force_transcode {
                args.extend(["-c", "copy"].map(str::to_string));
            }
        }
        "mp4" | "mov" => {
            if !force_transcode {
                args.extend(["-c", "copy"].map(str::to_string));
            } else {
                args.extend(["-c:v", "libx264", "-c:a", "aac"].map(str::to_string));
            }
        }
        "webm" => {
            args.extend(
                [
                    "-c:v",
                    "libvpx-vp9",
                    "-crf",
                    "30",
                    "-b:v",
                    "0",
                    "-c:a",
                    "libopus",
                ]
                .map(str::to_string),
            );
        }
        _ => {}
    }

    args.push(output.to_string());
    args
}

async fn run_ffmpeg_streaming(
    app: &AppHandle,
    event_input_path: &str,
    target_ext: &str,
    args: &[String],
) -> Result<(), String> {
    let cmd = build_sidecar_command(app, "ffmpeg").args(args);
    let (mut rx, _child) = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn ffmpeg sidecar: {e}"))?;

    let mut total_duration: Option<f64> = None;
    let mut last_percent: u8 = 0;
    let mut stderr_tail: VecDeque<String> = VecDeque::with_capacity(20);
    let mut exit_code: Option<i32> = None;
    let mut spawn_err: Option<String> = None;

    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stderr(bytes) => {
                let line = String::from_utf8_lossy(&bytes).trim().to_string();
                if line.is_empty() {
                    continue;
                }

                if stderr_tail.len() >= 20 {
                    stderr_tail.pop_front();
                }
                stderr_tail.push_back(line.clone());

                if total_duration.is_none() {
                    if let Some(dur) = extract_duration_secs(&line) {
                        if dur > 0.0 {
                            total_duration = Some(dur);
                        }
                    }
                }

                if let (Some(total), Some(current)) = (total_duration, extract_time_secs(&line)) {
                    let pct = ((current / total) * 100.0).clamp(1.0, 99.0).round() as u8;
                    if pct > last_percent {
                        last_percent = pct;
                        let _ = app.emit(
                            "conversion-progress",
                            ConversionProgressEvent {
                                input_path: event_input_path.to_string(),
                                target_format: target_ext.to_string(),
                                stage: format!("Converting... {pct}%"),
                                percent: pct,
                            },
                        );
                    }
                }
            }
            CommandEvent::Error(err) => {
                spawn_err = Some(err);
            }
            CommandEvent::Terminated(payload) => {
                exit_code = payload.code;
                break;
            }
            CommandEvent::Stdout(_) | _ => {}
        }
    }

    if let Some(err) = spawn_err {
        return Err(format!("ffmpeg process error: {err}"));
    }

    if exit_code == Some(0) {
        Ok(())
    } else {
        let tail = stderr_tail.into_iter().collect::<Vec<_>>().join(" | ");
        Err(format!(
            "ffmpeg exited with code {:?}: {}",
            exit_code,
            if tail.is_empty() {
                "unknown error"
            } else {
                &tail
            }
        ))
    }
}

/// Converts audio/video media via `app.shell().sidecar("ffmpeg")` with live
/// stderr progress streaming. Prefers `-c copy` for container swaps and
/// falls back to transcoding if stream-copy is incompatible.
pub async fn convert_media_ffmpeg(
    app: &AppHandle,
    event_input_path: &str,
    input_path: &Path,
    target_ext: &str,
    output_path: &Path,
) -> Result<(), String> {
    let input_str = input_path.to_string_lossy().to_string();
    let output_str = output_path.to_string_lossy().to_string();

    let args = build_ffmpeg_args(&input_str, target_ext, &output_str, false);
    match run_ffmpeg_streaming(app, event_input_path, target_ext, &args).await {
        Ok(()) => Ok(()),
        Err(first_err) => {
            if matches!(target_ext, "mp4" | "mov" | "mkv" | "aac" | "m4a") {
                let _ = app.emit(
                    "conversion-progress",
                    ConversionProgressEvent {
                        input_path: event_input_path.to_string(),
                        target_format: target_ext.to_string(),
                        stage: "Transcoding...".to_string(),
                        percent: 5,
                    },
                );
                let fallback_args = build_ffmpeg_args(&input_str, target_ext, &output_str, true);
                run_ffmpeg_streaming(app, event_input_path, target_ext, &fallback_args).await
            } else {
                Err(first_err)
            }
        }
    }
}

/// Universal document conversion via `app.shell().sidecar("pandoc")`
/// supporting MD, HTML, RTF, EPUB, TXT <-> DOCX and cross-conversions.
pub async fn convert_doc_pandoc(
    app: &AppHandle,
    input_path: &Path,
    source_ext: &str,
    target_ext: &str,
    output_path: &Path,
) -> Result<(), String> {
    let from_fmt = match source_ext {
        "md" | "markdown" | "txt" => "markdown",
        "htm" => "html",
        "tex" => "latex",
        other => other,
    };
    let to_fmt = match target_ext {
        "md" | "markdown" => "markdown",
        "htm" => "html",
        "tex" => "latex",
        "txt" => "plain",
        other => other,
    };

    let args = vec![
        "-f".to_string(),
        from_fmt.to_string(),
        "-t".to_string(),
        to_fmt.to_string(),
        "-o".to_string(),
        output_path.to_string_lossy().to_string(),
        input_path.to_string_lossy().to_string(),
    ];

    let output = build_sidecar_command(app, "pandoc")
        .args(&args)
        .output()
        .await
        .map_err(|e| format!("Failed to run pandoc sidecar: {e}"))?;

    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(format!(
            "pandoc conversion failed (code {:?}): {}",
            output.status.code(),
            if stderr.is_empty() {
                "unknown error"
            } else {
                &stderr
            }
        ))
    }
}
