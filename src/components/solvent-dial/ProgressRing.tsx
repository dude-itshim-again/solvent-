interface ProgressRingProps {
  size: number;
  /** 0–100, or null for an indeterminate sweep. */
  progress: number | null;
}

const STROKE = 2.5;

/** Thin arc drawn directly on the dial's rim, starting at 12 o'clock. */
export function ProgressRing({ size, progress }: ProgressRingProps) {
  const center = size / 2;
  const radius = center - STROKE / 2;
  const circumference = 2 * Math.PI * radius;
  const indeterminate = progress === null;
  const fraction = progress === null ? 0.16 : Math.min(Math.max(progress / 100, 0), 1);

  const arc = {
    cx: center,
    cy: center,
    r: radius,
    fill: "none",
    strokeLinecap: "round" as const,
    strokeDasharray: circumference,
    strokeDashoffset: circumference * (1 - fraction),
    transform: `rotate(-90 ${center} ${center})`,
  };

  return (
    <svg
      className="sd-progress pointer-events-none absolute inset-0 overflow-visible"
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="progressbar"
      aria-label="Progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(fraction * 100)}
    >
      <circle cx={center} cy={center} r={radius} fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth={STROKE} />
      <g className={indeterminate ? "sd-spin" : undefined}>
        <circle {...arc} className="sd-arc" strokeWidth={STROKE} />
        <circle {...arc} className="sd-arc-core" strokeWidth={0.9} />
      </g>
    </svg>
  );
}
