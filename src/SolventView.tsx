/**
 * Bridge between your existing App state and the dial. No Tauri calls live here:
 * your drag-drop, clipboard, invoke and progress-listener code stays where it is.
 */
import { useEffect, useRef, useState } from "react";
import { SolventDial, domainOf, targetsFor, type DialSource, type DialState } from "./components/solvent-dial";
import { extractFilename } from "./utils/formats";

export interface SolventViewProps {
  /** From your onDragDropEvent handler. */
  isDragging: boolean;
  files: string[];
  /** From your clipboard URL detection. */
  url: string | null;
  playlist: boolean;
  hasPlaylistParam?: boolean;
  onPlaylistChange: (playlist: boolean) => void;
  /** From your progress listeners: 0–100, or null if unknown. */
  progress: number | null;
  detail?: string;
  /** Called before each target starts; reset your progress state here. */
  onJobStart?: () => void;
  /** Wrap your convert_batch invoke. Resolve when finished, throw on failure. */
  convert: (files: string[], format: string) => Promise<unknown>;
  /** Wrap your download_media invoke. Same contract. */
  download: (url: string, format: string, playlist: boolean) => Promise<unknown>;
  onOpenFolder: () => void;
  onOutputFolder: () => void;
  onClose: () => void;
  /** Clear your files / URL state. */
  onClear: () => void;
}

interface Job {
  targetId: string;
  index: number;
  total: number;
  source: DialSource;
  files: string[];
  url: string | null;
}

type Outcome = Extract<DialState, { phase: "done" | "error" }>;

function resolveSource(props: SolventViewProps): DialSource | null {
  const { files, url, playlist, hasPlaylistParam } = props;
  if (files.length > 0) {
    if (files.length === 1 && files[0].startsWith("clipboard:image:")) {
      return { kind: "image", label: "Clipboard Image" };
    }
    if (files.length === 1 && files[0].startsWith("clipboard:text:")) {
      const preview = files[0].slice("clipboard:text:".length).trim().slice(0, 24).replace(/\s+/g, " ");
      return { kind: "text", label: preview ? `Text: ${preview}` : "Clipboard Text" };
    }
    return {
      kind: "files",
      count: files.length,
      label: files.length === 1 ? extractFilename(files[0]) : undefined,
    };
  }
  if (url) {
    return { kind: "url", domain: domainOf(url), playlist, hasPlaylistParam };
  }
  return null;
}

export function SolventView(props: SolventViewProps) {
  const { isDragging, files, url, playlist, progress } = props;
  const [queue, setQueue] = useState<string[]>([]);
  const [job, setJob] = useState<Job | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const busy = useRef(false);

  // New input dismisses the previous result.
  const inputKey = `${files.join("\n")}|${url ?? ""}`;
  useEffect(() => {
    if (inputKey !== "|") setOutcome(null);
  }, [inputKey]);
  useEffect(() => {
    if (isDragging) setOutcome(null);
  }, [isDragging]);

  const source = resolveSource(props);

  const run = async (ids: string[]) => {
    if (busy.current || !source || ids.length === 0) return;
    busy.current = true;
    setOutcome(null);
    try {
      for (let index = 0; index < ids.length; index += 1) {
        props.onJobStart?.();
        setJob({ targetId: ids[index], index, total: ids.length, source, files, url });
        if (source.kind !== "url") await props.convert(files, ids[index]);
        else if (url) await props.download(url, ids[index], playlist);
        // Finished targets leave the queue, so a retry only runs what's left.
        const finished = ids[index];
        setQueue((current) => current.filter((id) => id !== finished));
      }
      const formats = ids.map((id) => id.toUpperCase()).join(", ");
      setOutcome({ phase: "done", detail: `Saved as ${formats}` });
    } catch (error) {
      setOutcome({ phase: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      busy.current = false;
      setJob(null);
    }
  };

  let state: DialState;
  if (job) {
    state = {
      phase: "working",
      source: job.source,
      targetId: job.targetId,
      // The rim arc covers the whole queue, not just the current target.
      progress: progress === null ? null : ((job.index + Math.min(progress, 100) / 100) / job.total) * 100,
      detail: props.detail ?? (job.total > 1 ? `${job.index + 1} of ${job.total}` : undefined),
    };
  } else if (isDragging) state = { phase: "dragging" };
  else if (outcome) state = outcome;
  else if (source) state = { phase: "ready", source };
  else state = { phase: "idle" };

  // Hold the target list steady for the duration of a batch.
  const targets = job ? targetsFor(job.files, job.url) : targetsFor(files, url);

  return (
    <main className="sd-stage">
      <SolventDial
        targets={targets}
        state={state}
        queue={queue}
        onQueueChange={setQueue}
        onRun={run}
        onPlaylistChange={props.onPlaylistChange}
        onOpenFolder={props.onOpenFolder}
        onOutputFolder={props.onOutputFolder}
        onClose={props.onClose}
        onReset={() => {
          setOutcome(null);
          setQueue([]);
          props.onClear();
        }}
        onRetry={() => setOutcome(null)}
      />
    </main>
  );
}
