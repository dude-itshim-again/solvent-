import type { LucideIcon } from "lucide-react";

export type Tone = "media" | "document" | "image";
export type PaletteName = Tone | "idle" | "success" | "error";

export interface DialTarget {
  /** Handed back to onRun, e.g. the format string your backend expects. */
  id: string;
  /** Center headline, e.g. "MP3". */
  label: string;
  icon: LucideIcon;
  tone: Tone;
  disabled?: boolean;
}

export type DialSource =
  | { kind: "files"; count: number; label?: string }
  | { kind: "text"; label: string }
  | { kind: "image"; label: string }
  | { kind: "url"; domain: string; playlist: boolean; hasPlaylistParam?: boolean };

export type DialState =
  | { phase: "idle" }
  | { phase: "dragging" }
  | { phase: "ready"; source: DialSource }
  | {
      phase: "working";
      source: DialSource;
      targetId: string;
      /** 0–100, or null when the backend can't report a percentage. */
      progress: number | null;
      detail?: string;
    }
  | { phase: "done"; detail?: string }
  | { phase: "error"; message: string };
