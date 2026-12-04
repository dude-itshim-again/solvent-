import { useRef, useState, type CSSProperties } from "react";
import { DialCenter } from "./DialCenter";
import { DialChassis } from "./DialChassis";
import { DialControls } from "./DialControls";
import { DialNode } from "./DialNode";
import { ProgressRing } from "./ProgressRing";
import { DIAL_SIZE, MAX_TARGETS, ORBIT_RATIO, nodeAngle, polar, useOrbitAngle } from "./geometry";
import { PALETTES, resolvePalette, resolveStrength } from "./theme";
import type { DialState, DialTarget } from "./types";
import { useDialInput } from "./useDialInput";
import "./solvent-dial.css";

export interface SolventDialProps {
  /** Up to 8; extras are ignored. */
  targets: DialTarget[];
  state: DialState;
  /** Ids queued for multi-target runs (controlled). */
  queue: string[];
  onQueueChange: (ids: string[]) => void;
  /** Start converting / downloading these targets. */
  onRun: (ids: string[]) => void;
  /** When true, a plain click queues instead of running immediately. */
  multiTarget?: boolean;
  /** A node was clicked before anything was loaded (e.g. open a file picker). */
  onIdleActivate?: (id: string) => void;
  onPlaylistChange?: (playlist: boolean) => void;
  onOpenFolder: () => void;
  onOutputFolder: () => void;
  onClose: () => void;
  onReset?: () => void;
  onRetry?: () => void;
  onCancel?: () => void;
}

export function SolventDial(props: SolventDialProps) {
  const { state, queue, onQueueChange, onRun, multiTarget = false } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const [pickedId, setPickedId] = useState<string | null>(null);

  const targets = props.targets.slice(0, MAX_TARGETS);
  const enabled = targets.filter((target) => !target.disabled);
  const queued = queue.filter((id) => enabled.some((target) => target.id === id));
  const interactive = state.phase === "idle" || state.phase === "ready";

  const picked = enabled.find((target) => target.id === pickedId) ?? null;
  let active: DialTarget | null = null;
  if (state.phase === "idle") active = picked;
  else if (state.phase === "ready") active = picked ?? enabled[0] ?? null;
  else if (state.phase === "working") active = targets.find((target) => target.id === state.targetId) ?? null;

  const activeIndex = active ? targets.indexOf(active) : -1;
  const angle = useOrbitAngle(activeIndex >= 0 ? nodeAngle(activeIndex, targets.length) : null);

  const paletteName = resolvePalette(state, active);
  const palette = PALETTES[paletteName];

  const toggleQueued = (id: string) =>
    onQueueChange(queued.includes(id) ? queued.filter((item) => item !== id) : [...queued, id]);

  const activate = (target: DialTarget, additive: boolean) => {
    if (!interactive) return;
    setPickedId(target.id);
    if (additive || multiTarget || queued.length > 0) toggleQueued(target.id);
    else if (state.phase === "ready") onRun([target.id]);
    else props.onIdleActivate?.(target.id);
  };

  const runQueue = () => {
    if (state.phase === "ready" && queued.length > 0) onRun(queued);
  };

  useDialInput(rootRef, {
    onStep: (direction) => {
      if (!interactive || enabled.length === 0) return;
      const current = active ? enabled.indexOf(active) : -1;
      const next =
        current < 0
          ? direction > 0 ? 0 : enabled.length - 1
          : (current + direction + enabled.length) % enabled.length;
      setPickedId(enabled[next].id);
    },
    onEnter: ({ shift, command }) => {
      if (state.phase === "done") props.onOpenFolder();
      else if (state.phase === "error") (props.onRetry ?? props.onReset)?.();
      else if (command && queued.length > 0) runQueue();
      else if (active) activate(active, shift);
    },
    onEscape: () => {
      if (state.phase === "working") return;
      if (queued.length > 0) onQueueChange([]);
      else if (state.phase === "idle") {
        if (pickedId !== null) setPickedId(null);
        else props.onClose();
      } else props.onReset?.();
    },
  });

  const center = DIAL_SIZE / 2;
  const style = {
    width: DIAL_SIZE,
    height: DIAL_SIZE,
    "--sd-hi": palette.hi,
    "--sd-lo": palette.lo,
    "--sd-strength": resolveStrength(state, paletteName),
  } as CSSProperties;

  return (
    <div
      ref={rootRef}
      className="sd-root relative select-none"
      style={style}
      data-phase={state.phase}
      data-palette={paletteName}
      // Mouse clicks never take focus, so Enter always follows the lit node.
      // Keyboard (Tab) focus is unaffected.
      onMouseDown={(event) => {
        if ((event.target as Element).closest("button")) event.preventDefault();
      }}
      // With nothing loaded, leaving the dial returns it to the idle silver glow.
      onPointerLeave={() => state.phase === "idle" && setPickedId(null)}
    >
      <DialChassis angle={angle} complete={state.phase === "done"} />

      {state.phase === "working" && <ProgressRing size={DIAL_SIZE} progress={state.progress} />}
      {state.phase === "done" && <ProgressRing size={DIAL_SIZE} progress={100} />}

      {targets.map((target, index) => {
        const { x, y } = polar(center, DIAL_SIZE * ORBIT_RATIO, nodeAngle(index, targets.length));
        return (
          <DialNode
            key={target.id}
            target={target}
            x={x}
            y={y}
            active={target === active}
            queued={queued.includes(target.id)}
            locked={!interactive}
            onHover={() => interactive && setPickedId(target.id)}
            onActivate={(additive) => activate(target, additive)}
          />
        );
      })}

      <DialCenter
        state={state}
        active={active}
        queuedCount={queued.length}
        onRunQueue={runQueue}
        onOpenFolder={props.onOpenFolder}
        onPlaylistChange={props.onPlaylistChange}
        onReset={props.onReset}
        onRetry={props.onRetry}
        onCancel={props.onCancel}
      />

      <DialControls onClose={props.onClose} onOutputFolder={props.onOutputFolder} />
    </div>
  );
}
