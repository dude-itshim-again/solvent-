mod converters;

use converters::{
    data, documents, downloader, images, media, resolve_unique_output_path_with_reserved,
    BatchProgressEvent, ConversionCompleteEvent, ConversionErrorEvent, ConversionProgressEvent,
};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{
    menu::{CheckMenuItem, CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder, SubmenuBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_store::StoreExt;
use tokio::sync::Semaphore;

const SETTINGS_STORE_FILE: &str = "solvent-settings.json";
const HOTKEY_STORE_KEY: &str = "hotkey";
const MAIN_TRAY_ID: &str = "main-tray";

#[derive(Clone, Copy)]
struct HotkeyPreset {
    menu_id: &'static str,
    id: &'static str,
    label: &'static str,
}

const HOTKEY_PRESETS: [HotkeyPreset; 3] = [
    HotkeyPreset {
        menu_id: "hotkey_alt_space",
        id: "alt_space",
        label: "Alt + Space",
    },
    HotkeyPreset {
        menu_id: "hotkey_alt_shift_space",
        id: "alt_shift_space",
        label: "Alt + Shift + Space",
    },
    HotkeyPreset {
        menu_id: "hotkey_ctrl_shift_space",
        id: "ctrl_shift_space",
        label: "Ctrl + Shift + Space",
    },
];

fn preset_to_shortcut(id: &str) -> Shortcut {
    match id {
        "alt_shift_space" => Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::Space),
        "ctrl_shift_space" => {
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space)
        }
        _ => Shortcut::new(Some(Modifiers::ALT), Code::Space),
    }
}

fn preset_by_id(id: &str) -> Option<HotkeyPreset> {
    HOTKEY_PRESETS.iter().copied().find(|p| p.id == id)
}

fn preset_by_menu_id(menu_id: &str) -> Option<HotkeyPreset> {
    HOTKEY_PRESETS.iter().copied().find(|p| p.menu_id == menu_id)
}

fn matches_any_solvent_hotkey(shortcut: &Shortcut) -> bool {
    HOTKEY_PRESETS
        .iter()
        .any(|p| shortcut == &preset_to_shortcut(p.id))
}

fn read_saved_hotkey(app: &AppHandle) -> String {
    if let Ok(store) = app.store(SETTINGS_STORE_FILE) {
        if let Some(val) = store.get(HOTKEY_STORE_KEY) {
            if let Some(s) = val.as_str() {
                if preset_by_id(s).is_some() {
                    return s.to_string();
                }
            }
        }
    }
    "alt_space".to_string()
}

fn save_hotkey_choice(app: &AppHandle, id: &str) {
    if let Ok(store) = app.store(SETTINGS_STORE_FILE) {
        store.set(HOTKEY_STORE_KEY.to_string(), serde_json::json!(id));
        if let Err(err) = store.save() {
            eprintln!("[hotkey] Warning: failed to persist hotkey preference: {err}");
        }
    }
}

/// Clears any stale registration, then attempts the preferred hotkey followed by
/// `Alt+Shift+Space` and `Ctrl+Shift+Space` without ever panicking.
fn register_hotkey_with_fallback(app: &AppHandle, preferred_id: &str) -> Option<HotkeyPreset> {
    #[cfg(desktop)]
    {
        let _ = app.global_shortcut().unregister_all();

        let mut candidates: Vec<HotkeyPreset> = Vec::with_capacity(HOTKEY_PRESETS.len());
        if let Some(pref) = preset_by_id(preferred_id) {
            candidates.push(pref);
        }
        for preset in HOTKEY_PRESETS {
            if !candidates.iter().any(|c| c.id == preset.id) {
                candidates.push(preset);
            }
        }

        for preset in candidates {
            let shortcut = preset_to_shortcut(preset.id);
            match app.global_shortcut().register(shortcut) {
                Ok(()) => {
                    if preset.id != preferred_id {
                        eprintln!(
                            "[hotkey] Preferred shortcut unavailable; fell back to {}",
                            preset.label
                        );
                    }
                    save_hotkey_choice(app, preset.id);
                    return Some(preset);
                }
                Err(err) => {
                    eprintln!(
                        "[hotkey] Warning: failed to register {}: {err}",
                        preset.label
                    );
                }
            }
        }

        eprintln!("[hotkey] Warning: all global shortcut fallbacks failed; use the system tray to open Solvent.");
    }
    None
}

/// Center the overlay window on the current mouse cursor position, clamped to the
/// enclosing monitor's physical bounds so the 460x460 wheel never clips off-screen.
fn position_window_at_cursor(app: &AppHandle, window: &WebviewWindow) {
    let win_size = window
        .outer_size()
        .unwrap_or_else(|_| tauri::PhysicalSize::new(460, 460));
    let win_w = win_size.width as f64;
    let win_h = win_size.height as f64;

    let cursor = window
        .cursor_position()
        .or_else(|_| app.cursor_position())
        .ok();

    let monitor = cursor
        .and_then(|pos| app.monitor_from_point(pos.x, pos.y).ok().flatten())
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| window.primary_monitor().ok().flatten());

    if let Some(mon) = monitor {
        let mon_pos = mon.position();
        let mon_size = mon.size();

        let min_x = mon_pos.x as f64;
        let min_y = mon_pos.y as f64;
        let max_x = (mon_pos.x as f64 + mon_size.width as f64 - win_w).max(min_x);
        let max_y = (mon_pos.y as f64 + mon_size.height as f64 - win_h).max(min_y);

        let (desired_x, desired_y) = match cursor {
            Some(pos) => (pos.x - win_w / 2.0, pos.y - win_h / 2.0),
            None => (
                mon_pos.x as f64 + (mon_size.width as f64 - win_w) / 2.0,
                mon_pos.y as f64 + (mon_size.height as f64 - win_h) / 2.0,
            ),
        };

        let clamped_x = desired_x.clamp(min_x, max_x).round() as i32;
        let clamped_y = desired_y.clamp(min_y, max_y).round() as i32;

        let _ = window.set_position(PhysicalPosition::new(clamped_x, clamped_y));
    }
}

fn show_wheel(app: &AppHandle, at_cursor: bool) {
    if let Some(window) = app.get_webview_window("main") {
        if at_cursor {
            position_window_at_cursor(app, &window);
        }
        let _ = window.show();
        let _ = window.set_focus();
        let _ = app.emit("wheel-opened", ());
    }
}

fn toggle_wheel_at_cursor(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_visible().unwrap_or(false) {
            let _ = window.hide();
        } else {
            show_wheel(app, true);
        }
    }
}

/// Decodes `clipboard:text:<utf8>` or `clipboard:image:<base64_png>` into a temporary
/// file so all converters operate uniformly on local `PathBuf`s.
fn materialize_input_path(raw_input: &str) -> Result<(PathBuf, Option<PathBuf>), String> {
    if let Some(text_payload) = raw_input.strip_prefix("clipboard:text:") {
        let tmp_dir = std::env::temp_dir();
        let trimmed = text_payload.trim();
        let ext = if (trimmed.starts_with('{') || trimmed.starts_with('['))
            && serde_json::from_str::<serde_json::Value>(trimmed).is_ok()
        {
            "json"
        } else {
            "md"
        };
        let tmp_path = tmp_dir.join(format!("solvent_clipboard_text.{ext}"));
        std::fs::write(&tmp_path, text_payload.as_bytes())
            .map_err(|e| format!("Failed to stage clipboard text: {e}"))?;
        return Ok((tmp_path.clone(), Some(tmp_path)));
    }

    if let Some(b64_png) = raw_input.strip_prefix("clipboard:image:") {
        let png_bytes = converters::decode_base64(b64_png)?;
        let tmp_dir = std::env::temp_dir();
        let tmp_path = tmp_dir.join("solvent_clipboard_image.png");
        std::fs::write(&tmp_path, &png_bytes)
            .map_err(|e| format!("Failed to stage clipboard image: {e}"))?;
        return Ok((tmp_path.clone(), Some(tmp_path)));
    }

    let path = PathBuf::from(raw_input);
    if !path.exists() {
        return Err(format!("Input file does not exist: {raw_input}"));
    }
    Ok((path, None))
}

fn infer_source_extension(raw_input: &str) -> String {
    if let Some(text_payload) = raw_input.strip_prefix("clipboard:text:") {
        let trimmed = text_payload.trim();
        if (trimmed.starts_with('{') || trimmed.starts_with('['))
            && serde_json::from_str::<serde_json::Value>(trimmed).is_ok()
        {
            return "json".to_string();
        }
        return "md".to_string();
    }
    if raw_input.starts_with("clipboard:image:") {
        return "png".to_string();
    }
    Path::new(raw_input)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase()
}

fn display_name_for_input(raw_input: &str) -> String {
    if raw_input.starts_with("clipboard:text:") {
        return "Clipboard Text".to_string();
    }
    if raw_input.starts_with("clipboard:image:") {
        return "Clipboard Image".to_string();
    }
    Path::new(raw_input)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(raw_input)
        .to_string()
}

fn is_compatible_pair(source_ext: &str, target_ext: &str) -> bool {
    if source_ext.is_empty() || target_ext.is_empty() || source_ext == target_ext {
        return false;
    }

    if images::is_image_ext(source_ext) {
        return images::is_image_ext(target_ext)
            || target_ext == "pdf"
            || (source_ext == "gif" && media::is_ffmpeg_target("gif", target_ext));
    }

    if media::is_ffmpeg_source(source_ext) {
        let is_video_source = matches!(source_ext, "mp4" | "mkv" | "mov" | "avi" | "webm");
        if is_video_source {
            return matches!(
                target_ext,
                "mp3" | "wav" | "gif" | "mkv" | "mp4" | "mov" | "webm" | "aac" | "m4a" | "flac" | "ogg"
            );
        }
        // Audio sources
        return matches!(
            target_ext,
            "mp3" | "wav" | "flac" | "aac" | "m4a" | "ogg" | "mkv" | "mp4"
        );
    }

    if data::is_tabular_read_ext(source_ext) {
        return data::is_tabular_write_ext(target_ext);
    }

    if media::is_pandoc_doc_ext(source_ext) || documents::is_text_like_ext(source_ext) {
        return media::is_pandoc_doc_ext(target_ext);
    }

    false
}

fn emit_progress(app: &AppHandle, input: &str, target: &str, stage: &str, percent: u8) {
    let _ = app.emit(
        "conversion-progress",
        ConversionProgressEvent {
            input_path: input.to_string(),
            target_format: target.to_string(),
            stage: stage.to_string(),
            percent,
        },
    );
}

async fn execute_single_conversion(
    app: &AppHandle,
    input_path: &str,
    normalized_target: &str,
    out_dir_path: &Path,
    emit_detail_events: bool,
    reserved_paths: Option<&Mutex<HashSet<PathBuf>>>,
) -> Result<String, String> {
    if emit_detail_events {
        emit_progress(app, input_path, normalized_target, "Preparing input...", 10);
    }

    let (source_path, temp_cleanup) = materialize_input_path(input_path)?;

    let result: Result<String, String> = async {
        tokio::fs::create_dir_all(out_dir_path)
            .await
            .map_err(|e| format!("Failed to create output directory: {e}"))?;

        let stem = source_path
            .file_stem()
            .and_then(|s| s.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("converted");

        let output_path = resolve_unique_output_path_with_reserved(
            out_dir_path,
            stem,
            normalized_target,
            reserved_paths,
        )?;

        let source_ext = source_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();

        if emit_detail_events {
            emit_progress(app, input_path, normalized_target, "Starting...", 5);
        }

        if media::is_ffmpeg_source(&source_ext)
            || media::is_ffmpeg_target(&source_ext, normalized_target)
        {
            media::convert_media_ffmpeg(
                app,
                input_path,
                &source_path,
                normalized_target,
                &output_path,
            )
            .await?;
        } else if is_pure_rust_pair(&source_ext, normalized_target) {
            if emit_detail_events {
                emit_progress(app, input_path, normalized_target, "Converting...", 45);
            }
            let src_clone = source_path.clone();
            let out_clone = output_path.clone();
            let ext_clone = source_ext.clone();
            let tgt_clone = normalized_target.to_string();

            tokio::task::spawn_blocking(move || {
                run_pure_rust_converter(&src_clone, &ext_clone, &tgt_clone, &out_clone)
            })
            .await
            .map_err(|e| format!("Background conversion task panicked: {e}"))??;
        } else if media::is_pandoc_doc_ext(&source_ext)
            && media::is_pandoc_doc_ext(normalized_target)
        {
            if emit_detail_events {
                emit_progress(app, input_path, normalized_target, "Running Pandoc...", 45);
            }
            let pandoc_res = media::convert_doc_pandoc(
                app,
                &source_path,
                &source_ext,
                normalized_target,
                &output_path,
            )
            .await;

            if let Err(pandoc_err) = pandoc_res {
                if documents::is_text_like_ext(&source_ext) && normalized_target == "docx" {
                    let src_clone = source_path.clone();
                    let out_clone = output_path.clone();
                    tokio::task::spawn_blocking(move || {
                        documents::text_to_docx(&src_clone, &out_clone)
                    })
                    .await
                    .map_err(|e| format!("Background conversion task panicked: {e}"))??;
                } else {
                    return Err(pandoc_err);
                }
            }
        } else {
            if emit_detail_events {
                emit_progress(app, input_path, normalized_target, "Converting...", 45);
            }
            media::convert_doc_pandoc(
                app,
                &source_path,
                &source_ext,
                normalized_target,
                &output_path,
            )
            .await?;
        }

        let final_path = output_path.to_string_lossy().to_string();
        if emit_detail_events {
            emit_progress(app, input_path, normalized_target, "Finalizing...", 95);
            let _ = app.emit(
                "conversion-complete",
                ConversionCompleteEvent {
                    input_path: input_path.to_string(),
                    output_path: final_path.clone(),
                    target_format: normalized_target.to_string(),
                },
            );
            emit_progress(app, input_path, normalized_target, "Done", 100);
        }

        Ok(final_path)
    }
    .await;

    if let Some(tmp) = temp_cleanup {
        let _ = std::fs::remove_file(tmp);
    }

    if emit_detail_events {
        if let Err(ref err_msg) = result {
            let _ = app.emit(
                "conversion-error",
                ConversionErrorEvent {
                    input_path: input_path.to_string(),
                    target_format: normalized_target.to_string(),
                    error: err_msg.clone(),
                },
            );
        }
    }

    result
}

#[tauri::command]
async fn convert_file(
    app: AppHandle,
    input_path: String,
    target_format: String,
    output_dir: String,
) -> Result<String, String> {
    let normalized_target = target_format.trim().trim_start_matches('.').to_lowercase();
    if normalized_target.is_empty() {
        return Err("Target format cannot be empty".to_string());
    }

    let out_dir_path = PathBuf::from(&output_dir);
    if output_dir.trim().is_empty() {
        return Err("Output directory cannot be empty".to_string());
    }

    let handle = tokio::spawn(async move {
        execute_single_conversion(
            &app,
            &input_path,
            &normalized_target,
            &out_dir_path,
            true,
            None,
        )
        .await
    });

    handle
        .await
        .map_err(|e| format!("Conversion task failed to join: {e}"))?
}

enum BatchJob {
    Single {
        input_path: String,
        target_format: String,
        label: String,
    },
    MergedImagesToPdf {
        input_paths: Vec<String>,
        label: String,
    },
}

#[tauri::command]
async fn convert_batch(
    app: AppHandle,
    input_paths: Vec<String>,
    target_formats: Vec<String>,
    output_dir: String,
) -> Result<Vec<String>, String> {
    if input_paths.is_empty() {
        return Err("No input files provided".to_string());
    }
    if output_dir.trim().is_empty() {
        return Err("Output directory cannot be empty".to_string());
    }

    let normalized_targets: Vec<String> = target_formats
        .into_iter()
        .map(|t| t.trim().trim_start_matches('.').to_lowercase())
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>();

    if normalized_targets.is_empty() {
        return Err("No target formats selected".to_string());
    }

    let out_dir_path = PathBuf::from(&output_dir);
    tokio::fs::create_dir_all(&out_dir_path)
        .await
        .map_err(|e| format!("Failed to create output directory: {e}"))?;

    // Separate image inputs so 2+ images targeting PDF merge into one multi-page PDF
    let image_inputs: Vec<String> = input_paths
        .iter()
        .filter(|p| images::is_image_ext(&infer_source_extension(p)))
        .cloned()
        .collect();
    let merge_images_pdf = image_inputs.len() >= 2 && normalized_targets.iter().any(|t| t == "pdf");

    let mut jobs: Vec<BatchJob> = Vec::new();
    let mut seen_targets = HashSet::new();

    for target in &normalized_targets {
        if !seen_targets.insert(target.clone()) {
            continue;
        }

        if target == "pdf" && merge_images_pdf {
            jobs.push(BatchJob::MergedImagesToPdf {
                input_paths: image_inputs.clone(),
                label: format!("{} images -> PDF", image_inputs.len()),
            });
        }

        for input in &input_paths {
            let src_ext = infer_source_extension(input);
            if target == "pdf" && merge_images_pdf && images::is_image_ext(&src_ext) {
                continue;
            }
            if !is_compatible_pair(&src_ext, target) {
                continue;
            }
            let file_name = display_name_for_input(input);
            jobs.push(BatchJob::Single {
                input_path: input.clone(),
                target_format: target.clone(),
                label: format!("{file_name} -> {}", target.to_uppercase()),
            });
        }
    }

    if jobs.is_empty() {
        return Err("No compatible file/format pairs in this batch".to_string());
    }

    let total = jobs.len();
    let semaphore = Arc::new(Semaphore::new(4));
    let completed = Arc::new(AtomicUsize::new(0));
    let failed = Arc::new(AtomicUsize::new(0));
    let reserved_paths = Arc::new(Mutex::new(HashSet::<PathBuf>::new()));
    let single_item_mode = total == 1;

    let mut handles = Vec::with_capacity(total);

    for job in jobs {
        let app_clone = app.clone();
        let out_dir = out_dir_path.clone();
        let sem = Arc::clone(&semaphore);
        let done_counter = Arc::clone(&completed);
        let fail_counter = Arc::clone(&failed);
        let reserved = Arc::clone(&reserved_paths);

        let handle = tokio::spawn(async move {
            let _permit = sem
                .acquire()
                .await
                .map_err(|e| format!("Semaphore error: {e}"))?;

            let (job_label, job_result) = match job {
                BatchJob::Single {
                    input_path,
                    target_format,
                    label,
                } => {
                    let res = execute_single_conversion(
                        &app_clone,
                        &input_path,
                        &target_format,
                        &out_dir,
                        single_item_mode,
                        Some(reserved.as_ref()),
                    )
                    .await;
                    (label, res)
                }
                BatchJob::MergedImagesToPdf { input_paths, label } => {
                    let out_dir_clone = out_dir.clone();
                    let reserved_clone = Arc::clone(&reserved);
                    let res = tokio::task::spawn_blocking(move || -> Result<String, String> {
                        let mut materialized = Vec::with_capacity(input_paths.len());
                        let mut temp_cleanups = Vec::new();
                        for raw in &input_paths {
                            let (path, tmp) = materialize_input_path(raw)?;
                            materialized.push(path);
                            if let Some(t) = tmp {
                                temp_cleanups.push(t);
                            }
                        }

                        let first_stem = materialized
                            .first()
                            .and_then(|p| p.file_stem())
                            .and_then(|s| s.to_str())
                            .filter(|s| !s.is_empty())
                            .unwrap_or("images");

                        let pdf_path = resolve_unique_output_path_with_reserved(
                            &out_dir_clone,
                            &format!("{first_stem}_merged"),
                            "pdf",
                            Some(reserved_clone.as_ref()),
                        )?;

                        let pdf_res = images::images_to_pdf(&materialized, &pdf_path);
                        for tmp in temp_cleanups {
                            let _ = std::fs::remove_file(tmp);
                        }
                        pdf_res?;
                        Ok(pdf_path.to_string_lossy().to_string())
                    })
                    .await
                    .map_err(|e| format!("PDF merge task panicked: {e}"))
                    .and_then(|inner| inner);

                    (label, res)
                }
            };

            let failed_now = if job_result.is_err() {
                fail_counter.fetch_add(1, Ordering::SeqCst) + 1
            } else {
                fail_counter.load(Ordering::SeqCst)
            };
            let completed_now = done_counter.fetch_add(1, Ordering::SeqCst) + 1;

            let _ = app_clone.emit(
                "batch-progress",
                BatchProgressEvent {
                    completed: completed_now,
                    total,
                    failed: failed_now,
                    current_file: job_label,
                },
            );

            job_result
        });

        handles.push(handle);
    }

    let mut outputs = Vec::new();
    let mut first_error: Option<String> = None;

    for h in handles {
        match h.await {
            Ok(Ok(out_path)) => outputs.push(out_path),
            Ok(Err(err)) => {
                if first_error.is_none() {
                    first_error = Some(err);
                }
            }
            Err(join_err) => {
                if first_error.is_none() {
                    first_error = Some(format!("Task panicked: {join_err}"));
                }
            }
        }
    }

    if outputs.is_empty() {
        return Err(first_error.unwrap_or_else(|| "All conversions in batch failed".to_string()));
    }

    Ok(outputs)
}

#[tauri::command]
async fn download_media(
    app: AppHandle,
    url: String,
    target_format: String,
    output_dir: String,
    is_playlist: bool,
) -> Result<String, String> {
    if output_dir.trim().is_empty() {
        return Err("Output directory cannot be empty".to_string());
    }
    let out_dir_path = PathBuf::from(&output_dir);

    let handle = tokio::spawn(async move {
        downloader::download_media_ytdlp(&app, &url, &target_format, &out_dir_path, is_playlist)
            .await
    });

    handle
        .await
        .map_err(|e| format!("Download task failed to join: {e}"))?
}

fn is_pure_rust_pair(source_ext: &str, target_ext: &str) -> bool {
    if images::is_image_ext(source_ext)
        && (images::is_image_ext(target_ext) || target_ext == "pdf")
    {
        return true;
    }

    // Route MD/HTML/RTF/EPUB/TXT <-> DOCX via Pandoc; keep pure-Rust docx-rs for .log or identical text copies
    if source_ext == "log" && (target_ext == "docx" || target_ext == "txt" || target_ext == "md") {
        return true;
    }

    if data::is_tabular_read_ext(source_ext) && data::is_tabular_write_ext(target_ext) {
        return true;
    }

    false
}

fn run_pure_rust_converter(
    source_path: &Path,
    source_ext: &str,
    target_ext: &str,
    output_path: &Path,
) -> Result<(), String> {
    if images::is_image_ext(source_ext) {
        if target_ext == "pdf" {
            return images::images_to_pdf(&[source_path.to_path_buf()], output_path);
        }
        return images::convert_image(source_path, target_ext, output_path);
    }

    if documents::is_text_like_ext(source_ext) {
        if target_ext == "docx" {
            return documents::text_to_docx(source_path, output_path);
        }
        if target_ext == "txt" || target_ext == "md" {
            std::fs::copy(source_path, output_path)
                .map_err(|e| format!("Failed to write {target_ext} file: {e}"))?;
            return Ok(());
        }
    }

    if data::is_tabular_read_ext(source_ext) && data::is_tabular_write_ext(target_ext) {
        return data::convert_data(source_path, source_ext, target_ext, output_path);
    }

    Err(format!(
        "No pure-Rust converter registered for .{source_ext} -> .{target_ext}"
    ))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let active_hotkey_id: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));

            #[cfg(desktop)]
            {
                app.handle().plugin(
                    tauri_plugin_global_shortcut::Builder::new()
                        .with_handler(move |app_handle, shortcut, event| {
                            if event.state() == ShortcutState::Pressed
                                && matches_any_solvent_hotkey(shortcut)
                            {
                                toggle_wheel_at_cursor(app_handle);
                            }
                        })
                        .build(),
                )?;

                let preferred = read_saved_hotkey(app.handle());
                if let Some(registered) = register_hotkey_with_fallback(app.handle(), &preferred) {
                    if let Ok(mut guard) = active_hotkey_id.lock() {
                        *guard = Some(registered.id.to_string());
                    }
                }
            }

            let current_hotkey_id = active_hotkey_id
                .lock()
                .ok()
                .and_then(|g| g.clone());

            let hotkey_items: Vec<(&'static str, CheckMenuItem<tauri::Wry>)> = HOTKEY_PRESETS
                .iter()
                .map(|preset| {
                    let item = CheckMenuItemBuilder::with_id(preset.menu_id, preset.label)
                        .checked(current_hotkey_id.as_deref() == Some(preset.id))
                        .build(app)?;
                    Ok((preset.id, item))
                })
                .collect::<tauri::Result<Vec<_>>>()?;

            let hotkey_submenu = SubmenuBuilder::new(app, "Hotkey")
                .items(
                    &hotkey_items
                        .iter()
                        .map(|(_, item)| item as &dyn tauri::menu::IsMenuItem<tauri::Wry>)
                        .collect::<Vec<_>>(),
                )
                .build()?;

            let open_item = MenuItemBuilder::with_id("open_wheel", "Open Wheel").build(app)?;
            let output_folder_item =
                MenuItemBuilder::with_id("change_output_folder", "Change Output Folder")
                    .build(app)?;
            let quit_item = MenuItemBuilder::with_id("quit", "Quit").build(app)?;

            let tray_menu = MenuBuilder::new(app)
                .items(&[&open_item, &output_folder_item, &hotkey_submenu, &quit_item])
                .build()?;

            let tray_icon = app
                .default_window_icon()
                .cloned()
                .ok_or_else(|| "Missing default window icon".to_string())?;

            let tooltip_hotkey = current_hotkey_id
                .as_deref()
                .and_then(preset_by_id)
                .map(|p| p.label)
                .unwrap_or("Tray Only");

            let hotkey_items_for_events = hotkey_items.clone();
            let active_hotkey_for_events = Arc::clone(&active_hotkey_id);

            TrayIconBuilder::with_id(MAIN_TRAY_ID)
                .icon(tray_icon)
                .tooltip(format!("Solvent — Offline File Converter ({tooltip_hotkey})"))
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app_handle, event| {
                    let event_id = event.id().as_ref();
                    if let Some(target_preset) = preset_by_menu_id(event_id) {
                        #[cfg(desktop)]
                        {
                            let _ = app_handle.global_shortcut().unregister_all();
                            let shortcut = preset_to_shortcut(target_preset.id);
                            match app_handle.global_shortcut().register(shortcut) {
                                Ok(()) => {
                                    save_hotkey_choice(app_handle, target_preset.id);
                                    if let Ok(mut guard) = active_hotkey_for_events.lock() {
                                        *guard = Some(target_preset.id.to_string());
                                    }
                                    for (id, item) in &hotkey_items_for_events {
                                        let _ = item.set_checked(*id == target_preset.id);
                                    }
                                    if let Some(tray) = app_handle.tray_by_id(MAIN_TRAY_ID) {
                                        let _ = tray.set_tooltip(Some(format!(
                                            "Solvent — Offline File Converter ({})",
                                            target_preset.label
                                        )));
                                    }
                                }
                                Err(err) => {
                                    eprintln!(
                                        "[hotkey] Warning: failed to switch to {}: {err}",
                                        target_preset.label
                                    );
                                    let prev_id = active_hotkey_for_events
                                        .lock()
                                        .ok()
                                        .and_then(|g| g.clone());
                                    if let Some(ref prev) = prev_id {
                                        let _ = app_handle
                                            .global_shortcut()
                                            .register(preset_to_shortcut(prev));
                                    }
                                    for (id, item) in &hotkey_items_for_events {
                                        let _ = item.set_checked(prev_id.as_deref() == Some(*id));
                                    }
                                }
                            }
                        }
                        return;
                    }

                    match event_id {
                        "open_wheel" => {
                            show_wheel(app_handle, true);
                        }
                        "change_output_folder" => {
                            show_wheel(app_handle, false);
                            let _ = app_handle.emit("tray-change-output-folder", ());
                        }
                        "quit" => {
                            app_handle.exit(0);
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_wheel_at_cursor(tray.app_handle());
                    }
                })
                .build(app)?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![convert_file, convert_batch, download_media])
        .run(tauri::generate_context!())
        .expect("error while running Solvent Tauri application");
}
