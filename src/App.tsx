import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { readImage, readText } from "@tauri-apps/plugin-clipboard-manager";
import { Command } from "@tauri-apps/plugin-shell";
import { SolventView } from "./SolventView";
import { useOutputSettings } from "./hooks/useOutputSettings";
import {
  BatchProgressPayload,
  ConversionCompletePayload,
  ConversionProgressPayload,
  PlaylistProgressPayload,
} from "./types/converter";
import { parseClipboardUrl, rgbaToBase64Png } from "./utils/formats";

function computeImageSignature(rgba: Uint8Array, width: number, height: number): string {
  const len = rgba.length;
  if (len === 0) return `img:${width}x${height}:0`;
  const step = Math.max(1, Math.floor(len / 16));
  let sample = "";
  for (let i = 0; i < len && sample.length < 32; i += step) {
    sample += rgba[i].toString(16).padStart(2, "0");
  }
  return `img:${width}x${height}:${len}:${sample}`;
}

export function App() {
  const { pinnedFolder, pickOutputFolder, resolveTargetOutputDir } = useOutputSettings();

  const [isDragging, setIsDragging] = useState(false);
  const [files, setFiles] = useState<string[]>([]);
  const [clipboardUrl, setClipboardUrl] = useState<string | null>(null);
  const [playlist, setPlaylist] = useState(false);
  const [hasPlaylistParam, setHasPlaylistParam] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [progressDetail, setProgressDetail] = useState<string | undefined>(undefined);
  const [lastOutputPath, setLastOutputPath] = useState<string | null>(null);
  const [lastOutputDir, setLastOutputDir] = useState<string | null>(null);

  const filesRef = useRef<string[]>(files);
  filesRef.current = files;
  const busyRef = useRef(false);
  const pollingClipboardRef = useRef(false);
  const lastClipboardSigRef = useRef<string>("");
  const hasManualDropRef = useRef(false);
  const batchTotalRef = useRef(0);
  const playlistActiveRef = useRef(false);

  const snapshotCurrentClipboardSig = useCallback(async () => {
    try {
      const text = await readText();
      if (text && text.trim().length > 0) {
        lastClipboardSigRef.current = `text:${text}`;
        return;
      }
    } catch {
      // ignore
    }
    let clipImg: Awaited<ReturnType<typeof readImage>> | null = null;
    try {
      clipImg = await readImage();
      const [rgba, size] = await Promise.all([clipImg.rgba(), clipImg.size()]);
      if (rgba.length > 0 && size.width > 0 && size.height > 0) {
        lastClipboardSigRef.current = computeImageSignature(rgba, size.width, size.height);
      }
    } catch {
      // ignore
    } finally {
      if (clipImg) {
        await clipImg.close().catch(() => {});
      }
    }
  }, []);

  const inspectClipboard = useCallback(
    async (options?: { forceApply?: boolean; checkVisible?: boolean }) => {
      if (busyRef.current || pollingClipboardRef.current) return;
      pollingClipboardRef.current = true;

      try {
        if (options?.checkVisible) {
          const visible = await getCurrentWindow().isVisible().catch(() => true);
          if (!visible) return;
        }

        // 1. Check clipboard text (URL or plain text / Markdown)
        let clipboardText: string | null = null;
        try {
          const text = await readText();
          if (text && text.trim().length > 0) {
            clipboardText = text;
          }
        } catch {
          // Clipboard does not contain text
        }

        if (clipboardText !== null) {
          const sig = `text:${clipboardText}`;
          if (!options?.forceApply && sig === lastClipboardSigRef.current) {
            return;
          }
          // Do not overwrite manually dropped files unless clipboard content actually changed
          if (!options?.forceApply && hasManualDropRef.current && sig === lastClipboardSigRef.current) {
            return;
          }

          lastClipboardSigRef.current = sig;
          hasManualDropRef.current = false;

          const parsed = parseClipboardUrl(clipboardText);
          if (parsed) {
            setFiles([]);
            setClipboardUrl(parsed.url);
            setPlaylist(parsed.isPlaylist);
            setHasPlaylistParam(parsed.hasPlaylistParam);
            setLastOutputPath(null);
          } else {
            setClipboardUrl(null);
            setPlaylist(false);
            setHasPlaylistParam(false);
            setFiles([`clipboard:text:${clipboardText}`]);
            setLastOutputPath(null);
          }
          return;
        }

        // 2. Check clipboard image / screenshot
        let clipImg: Awaited<ReturnType<typeof readImage>> | null = null;
        try {
          clipImg = await readImage();
          const [rgba, size] = await Promise.all([clipImg.rgba(), clipImg.size()]);

          if (rgba.length > 0 && size.width > 0 && size.height > 0) {
            const sig = computeImageSignature(rgba, size.width, size.height);
            if (!options?.forceApply && sig === lastClipboardSigRef.current) {
              return;
            }
            if (!options?.forceApply && hasManualDropRef.current && sig === lastClipboardSigRef.current) {
              return;
            }

            lastClipboardSigRef.current = sig;
            hasManualDropRef.current = false;

            const b64Png = await rgbaToBase64Png(rgba, size.width, size.height);
            setClipboardUrl(null);
            setPlaylist(false);
            setHasPlaylistParam(false);
            setFiles([`clipboard:image:${b64Png}`]);
            setLastOutputPath(null);
            return;
          }
        } catch {
          // Clipboard does not contain an image
        } finally {
          if (clipImg) {
            await clipImg.close().catch(() => {});
          }
        }

        // Clipboard is empty
        if (!hasManualDropRef.current) {
          lastClipboardSigRef.current = "";
        }
      } finally {
        pollingClipboardRef.current = false;
      }
    },
    []
  );

  // Native drag-and-drop via Tauri's onDragDropEvent
  useEffect(() => {
    const webview = getCurrentWebview();
    const unlistenPromise = webview.onDragDropEvent((event) => {
      if (event.payload.type === "enter" || event.payload.type === "over") {
        setIsDragging(true);
      } else if (event.payload.type === "leave") {
        setIsDragging(false);
      } else if (event.payload.type === "drop") {
        setIsDragging(false);
        const droppedPaths = event.payload.paths;
        if (droppedPaths.length > 0) {
          hasManualDropRef.current = true;
          if (!lastClipboardSigRef.current) {
            snapshotCurrentClipboardSig();
          }
          setClipboardUrl(null);
          setPlaylist(false);
          setHasPlaylistParam(false);
          setFiles((prev) => {
            const realFiles = prev.filter((p) => !p.startsWith("clipboard:"));
            const existing = new Set(realFiles);
            const uniqueNew = droppedPaths.filter((p) => !existing.has(p));
            return [...realFiles, ...uniqueNew];
          });
          setLastOutputPath(null);
        }
      }
    });

    return () => {
      unlistenPromise.then((unlisten) => unlisten());
    };
  }, [snapshotCurrentClipboardSig]);

  // Real-time 400ms clipboard watcher + focus/shortcut refresh + Ctrl+V paste
  useEffect(() => {
    const win = getCurrentWindow();

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
        e.preventDefault();
        inspectClipboard({ forceApply: true });
      }
    };

    const onPaste = (e: ClipboardEvent) => {
      const pastedText = e.clipboardData?.getData("text");
      if (pastedText && pastedText.trim().length > 0 && !busyRef.current) {
        e.preventDefault();
        lastClipboardSigRef.current = `text:${pastedText}`;
        hasManualDropRef.current = false;
        const parsed = parseClipboardUrl(pastedText);
        if (parsed) {
          setFiles([]);
          setClipboardUrl(parsed.url);
          setPlaylist(parsed.isPlaylist);
          setHasPlaylistParam(parsed.hasPlaylistParam);
          setLastOutputPath(null);
        } else {
          setClipboardUrl(null);
          setPlaylist(false);
          setHasPlaylistParam(false);
          setFiles([`clipboard:text:${pastedText}`]);
          setLastOutputPath(null);
        }
        return;
      }
      inspectClipboard({ forceApply: true });
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("paste", onPaste);

    const unlistenFocus = win.onFocusChanged(({ payload: focused }) => {
      if (focused) {
        inspectClipboard();
      }
    });

    const unlistenOpened = listen("wheel-opened", () => {
      inspectClipboard();
    });

    inspectClipboard();
    const intervalId = window.setInterval(() => {
      inspectClipboard({ checkVisible: true });
    }, 400);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("paste", onPaste);
      unlistenFocus.then((u) => u());
      unlistenOpened.then((u) => u());
    };
  }, [inspectClipboard]);

  // Listen to Rust conversion-progress, batch-progress, playlist-progress, and completion events
  useEffect(() => {
    const unProgress = listen<ConversionProgressPayload>("conversion-progress", (event) => {
      if (batchTotalRef.current <= 1) {
        setProgress(event.payload.percent);
        if (!playlistActiveRef.current) {
          setProgressDetail(event.payload.stage);
        }
      }
    });

    const unBatchProgress = listen<BatchProgressPayload>("batch-progress", (event) => {
      const { completed, total, current_file } = event.payload;
      batchTotalRef.current = total;
      if (total > 1) {
        setProgress(Math.round((completed / total) * 100));
        setProgressDetail(`${completed} / ${total} · ${current_file}`);
      }
    });

    const unPlaylistProgress = listen<PlaylistProgressPayload>("playlist-progress", (event) => {
      playlistActiveRef.current = true;
      setProgressDetail(`Track ${event.payload.current} / ${event.payload.total}`);
    });

    const unComplete = listen<ConversionCompletePayload>("conversion-complete", (event) => {
      if (batchTotalRef.current <= 1) {
        setLastOutputPath(event.payload.outputPath);
      }
    });

    return () => {
      unProgress.then((u) => u());
      unBatchProgress.then((u) => u());
      unPlaylistProgress.then((u) => u());
      unComplete.then((u) => u());
    };
  }, []);

  const handleJobStart = useCallback(() => {
    setProgress(null);
    setProgressDetail(undefined);
    batchTotalRef.current = 0;
    playlistActiveRef.current = false;
  }, []);

  const runConvert = useCallback(
    async (inputFiles: string[], format: string) => {
      const targetDir = await resolveTargetOutputDir();
      if (!targetDir) {
        throw new Error("Output folder selection cancelled");
      }

      busyRef.current = true;
      batchTotalRef.current = inputFiles.length;
      setLastOutputPath(null);
      setLastOutputDir(targetDir);

      try {
        const outputs = await invoke<string[]>("convert_batch", {
          inputPaths: inputFiles,
          targetFormats: [format],
          outputDir: targetDir,
        });
        if (outputs.length > 0) {
          setLastOutputPath(outputs[outputs.length - 1]);
        }
        return outputs;
      } finally {
        busyRef.current = false;
      }
    },
    [resolveTargetOutputDir]
  );

  const runDownload = useCallback(
    async (url: string, format: string, isPlaylist: boolean) => {
      const targetDir = await resolveTargetOutputDir();
      if (!targetDir) {
        throw new Error("Output folder selection cancelled");
      }

      busyRef.current = true;
      batchTotalRef.current = 1;
      playlistActiveRef.current = isPlaylist;
      setLastOutputPath(null);
      setLastOutputDir(targetDir);

      try {
        const savedPath = await invoke<string>("download_media", {
          url,
          targetFormat: format,
          outputDir: targetDir,
          isPlaylist,
        });
        setLastOutputPath(savedPath);
        return savedPath;
      } finally {
        busyRef.current = false;
      }
    },
    [resolveTargetOutputDir]
  );

  const handleOpenFolder = useCallback(async () => {
    try {
      if (lastOutputPath && lastOutputPath !== lastOutputDir) {
        await Command.create("open-folder", ["/select,", lastOutputPath]).execute();
      } else if (lastOutputDir || pinnedFolder) {
        await Command.create("open-folder", [lastOutputDir || pinnedFolder]).execute();
      }
    } catch (err) {
      console.error("Failed to open output folder:", err);
    }
  }, [lastOutputDir, lastOutputPath, pinnedFolder]);

  const handleClose = useCallback(() => {
    getCurrentWindow().hide().catch(console.error);
  }, []);

  const handleClear = useCallback(() => {
    hasManualDropRef.current = false;
    setFiles([]);
    setClipboardUrl(null);
    setPlaylist(false);
    setHasPlaylistParam(false);
    setProgress(null);
    setProgressDetail(undefined);
    setLastOutputPath(null);
  }, []);

  return (
    <SolventView
      isDragging={isDragging}
      files={files}
      url={clipboardUrl}
      playlist={playlist}
      hasPlaylistParam={hasPlaylistParam}
      onPlaylistChange={setPlaylist}
      progress={progress}
      detail={progressDetail}
      onJobStart={handleJobStart}
      convert={runConvert}
      download={runDownload}
      onOpenFolder={handleOpenFolder}
      onOutputFolder={pickOutputFolder}
      onClose={handleClose}
      onClear={handleClear}
    />
  );
}

export default App;
