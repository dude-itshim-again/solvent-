import { NODE_SIZE } from "./geometry";
import type { DialTarget } from "./types";

interface DialNodeProps {
  target: DialTarget;
  x: number;
  y: number;
  active: boolean;
  queued: boolean;
  /** True while the dial isn't accepting picks (dragging, working, done, error). */
  locked: boolean;
  onHover: () => void;
  onActivate: (additive: boolean) => void;
}

function appearance({ target, active, queued, locked }: DialNodeProps): string {
  if (active && queued) {
    return "bg-white text-[#0A0A0E] shadow-[0_0_0_4px_rgba(255,255,255,0.24),0_0_24px_rgba(255,255,255,0.65)]";
  }
  if (active) return "bg-white text-[#0A0A0E] shadow-[0_0_24px_rgba(255,255,255,0.65)]";
  if (queued) {
    return "bg-white/10 text-white ring-1 ring-white/50 shadow-[0_0_16px_rgba(255,255,255,0.25)]";
  }
  if (target.disabled) return "text-white/20";
  if (locked) return "text-white/25";
  return "text-white/55";
}

export function DialNode(props: DialNodeProps) {
  const { target, x, y, queued, locked, onHover, onActivate } = props;
  const Icon = target.icon;

  return (
    <button
      type="button"
      data-sd-node=""
      aria-label={target.label}
      aria-pressed={queued}
      disabled={locked || target.disabled}
      className={`absolute grid h-11 w-11 place-items-center rounded-full outline-none transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${appearance(props)}`}
      style={{ left: x - NODE_SIZE / 2, top: y - NODE_SIZE / 2 }}
      onPointerEnter={onHover}
      onFocus={onHover}
      onClick={(event) => onActivate(event.shiftKey || event.ctrlKey || event.metaKey)}
      onContextMenu={(event) => {
        event.preventDefault();
        onActivate(true);
      }}
    >
      <Icon size={20} strokeWidth={1.5} aria-hidden="true" />
    </button>
  );
}
