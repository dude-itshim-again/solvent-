import type { DialSource, DialState, DialTarget, PaletteName } from "./types";

export interface Palette {
  /** Luminous color at the light source. */
  hi: string;
  /** Deep color the light falls off into. */
  lo: string;
  /** Overall glow intensity, 0–1. */
  strength: number;
}

export const PALETTES: Record<PaletteName, Palette> = {
  idle: { hi: "#C9D4E5", lo: "#465064", strength: 0.36 },
  media: { hi: "#5B9BFF", lo: "#2A5C99", strength: 0.95 },
  document: { hi: "#D9A86C", lo: "#8C6230", strength: 0.95 },
  image: { hi: "#A87FFB", lo: "#5C3B99", strength: 0.95 },
  success: { hi: "#34D399", lo: "#0F6B4C", strength: 0.62 },
  error: { hi: "#F2767A", lo: "#7E2A31", strength: 0.62 },
};

function sourceOf(state: DialState): DialSource | null {
  return state.phase === "ready" || state.phase === "working" ? state.source : null;
}

export function resolvePalette(state: DialState, active: DialTarget | null): PaletteName {
  if (state.phase === "done") return "success";
  if (state.phase === "error") return "error";
  if (sourceOf(state)?.kind === "url") return "image";
  return active?.tone ?? "idle";
}

export function resolveStrength(state: DialState, palette: PaletteName): number {
  if (state.phase === "dragging") return 0.8;
  // Pull the wash back while working so the progress arc reads clearly.
  if (state.phase === "working") return 0.68;
  return PALETTES[palette].strength;
}
