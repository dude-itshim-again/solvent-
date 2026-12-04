interface DialChassisProps {
  /** Screen-space angle of the light source, in degrees. */
  angle: number;
  complete: boolean;
}

/** Obsidian body, directional glow, specular rim. Purely decorative. */
export function DialChassis({ angle, complete }: DialChassisProps) {
  // Light layers are authored at 12 o'clock and rotated into place, so the
  // glow travels around the rim instead of cutting across the center.
  const orbit = { transform: `rotate(${angle + 90}deg)` };

  return (
    <>
      <div aria-hidden className="sd-orbit sd-halo pointer-events-none absolute inset-0 rounded-full" style={orbit} />

      {/* Every child ignores the pointer, so empty dial space drags the window. */}
      <div data-tauri-drag-region className="sd-face absolute inset-0 overflow-hidden rounded-full bg-[#08080B]">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="sd-orbit absolute inset-0" style={orbit}>
            <div className="sd-wash" />
            <div className="sd-bloom" />
          </div>
          <div className="sd-shade absolute inset-0" />
          <div className="sd-grain absolute inset-0" />
          <div className="sd-glass absolute inset-0 rounded-full" />
        </div>
      </div>

      <div aria-hidden className="sd-ring sd-ring-metal pointer-events-none absolute inset-0" />
      <div aria-hidden className="sd-orbit sd-ring sd-ring-lit pointer-events-none absolute inset-0" style={orbit} />

      {complete && <div aria-hidden className="sd-pulse pointer-events-none absolute inset-0 rounded-full" />}
    </>
  );
}
