import { useCallback, useEffect, useRef, useState } from "react";
import { downloadDir } from "@tauri-apps/api/path";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { LazyStore } from "@tauri-apps/plugin-store";
import { OutputFolderMode } from "../types/converter";

const STORE_FILE = "solvent-settings.json";
const KEY_MODE = "outputFolderMode";
const KEY_PINNED_DIR = "pinnedOutputDir";

const settingsStore = new LazyStore(STORE_FILE);

export function useOutputSettings() {
  const [outputMode, setOutputMode] = useState<OutputFolderMode>("pinned");
  const [pinnedFolder, setPinnedFolder] = useState<string>("");
  const [ready, setReady] = useState(false);

  const modeRef = useRef<OutputFolderMode>(outputMode);
  const pinnedRef = useRef<string>(pinnedFolder);
  modeRef.current = outputMode;
  pinnedRef.current = pinnedFolder;

  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      try {
        const savedMode = await settingsStore.get<OutputFolderMode>(KEY_MODE);
        const savedDir = await settingsStore.get<string>(KEY_PINNED_DIR);
        const fallbackDir = savedDir || (await downloadDir());

        if (!cancelled) {
          setOutputMode(savedMode === "ask" ? "ask" : "pinned");
          setPinnedFolder(fallbackDir);
          setReady(true);
        }

        if (!savedDir) {
          await settingsStore.set(KEY_PINNED_DIR, fallbackDir);
          await settingsStore.save();
        }
      } catch (err) {
        console.error("Failed to load output folder settings:", err);
        if (!cancelled) setReady(true);
      }
    }

    hydrate();
    return () => {
      cancelled = true;
    };
  }, []);

  const pickOutputFolder = useCallback(async (): Promise<string | null> => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Choose Output Folder",
      defaultPath: pinnedRef.current || undefined,
    });

    if (typeof selected === "string" && selected.trim().length > 0) {
      setPinnedFolder(selected);
      pinnedRef.current = selected;
      await settingsStore.set(KEY_PINNED_DIR, selected);
      await settingsStore.save();
      return selected;
    }
    return null;
  }, []);

  const toggleOutputMode = useCallback(async () => {
    const next: OutputFolderMode = modeRef.current === "pinned" ? "ask" : "pinned";
    setOutputMode(next);
    modeRef.current = next;
    await settingsStore.set(KEY_MODE, next);
    await settingsStore.save();
  }, []);

  const resolveTargetOutputDir = useCallback(async (): Promise<string | null> => {
    if (modeRef.current === "pinned" && pinnedRef.current) {
      return pinnedRef.current;
    }
    return pickOutputFolder();
  }, [pickOutputFolder]);

  // Handle "Change Output Folder" clicked from the Windows system tray menu
  useEffect(() => {
    const unlistenPromise = listen("tray-change-output-folder", async () => {
      const chosen = await pickOutputFolder();
      if (chosen) {
        setOutputMode("pinned");
        modeRef.current = "pinned";
        await settingsStore.set(KEY_MODE, "pinned");
        await settingsStore.save();
      }
    });

    return () => {
      unlistenPromise.then((unlisten) => unlisten());
    };
  }, [pickOutputFolder]);

  return {
    outputMode,
    pinnedFolder,
    ready,
    pickOutputFolder,
    toggleOutputMode,
    resolveTargetOutputDir,
  };
}

