# Sidecar Binaries (`ffmpeg` & `pandoc`)

Solvent's `media.rs` converter uses `tauri-plugin-shell` and is ready to invoke `ffmpeg` and `pandoc` as offline Tauri sidecars.

To bundle them with your Windows build:

1. Download static Windows x64 builds of `ffmpeg.exe` and `pandoc.exe`.
2. Place them in this folder (`src-tauri/binaries/`) with Tauri's required Windows target-triple suffix:
   - `ffmpeg-x86_64-pc-windows-msvc.exe`
   - `pandoc-x86_64-pc-windows-msvc.exe`
3. Add them to `src-tauri/tauri.conf.json` under `bundle.externalBin`:
   ```json
   "externalBin": [
     "binaries/ffmpeg",
     "binaries/pandoc"
   ]
   ```
4. Add `shell:allow-execute` / `shell:allow-spawn` sidecar permissions for `"binaries/ffmpeg"` and `"binaries/pandoc"` in `src-tauri/capabilities/default.json` if invoking from frontend, or run via the Rust `convert_file` command as already wired in `src-tauri/src/converters/media.rs`.

If sidecar binaries are not yet bundled in `externalBin`, `media.rs` also checks `binaries/` next to the executable and system `PATH` as a fallback so local builds succeed immediately.

