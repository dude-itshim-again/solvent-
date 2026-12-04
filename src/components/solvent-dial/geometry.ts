import { useState } from "react";

export const MAX_TARGETS = 8;
export const DIAL_SIZE = 380;
export const NODE_SIZE = 44;
/** Node orbit radius as a fraction of the dial diameter (140px on a 380px dial). */
export const ORBIT_RATIO = 140 / 380;

/** Screen-space angle in degrees (0 = 3 o'clock, clockwise) of node `index`. */
export function nodeAngle(index: number, count: number): number {
  const step = 360 / count;
  // Even counts leave 12 and 6 o'clock free for the close and folder buttons.
  // Odd counts can't center both gaps, so nodes keep a quarter step clear instead.
  const offset = count % 2 === 0 ? step / 2 : step / 4;
  return -90 - offset + index * step;
}

export function polar(center: number, radius: number, degrees: number) {
  const radians = (degrees * Math.PI) / 180;
  return {
    x: center + radius * Math.cos(radians),
    y: center + radius * Math.sin(radians),
  };
}

function shortestDelta(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180;
}

/**
 * Unwraps a target angle so CSS always rotates the short way round
 * (node 8 → node 1 moves +45°, not −315°). `null` holds the last position.
 */
export function useOrbitAngle(target: number | null, initial = -90): number {
  const [angle, setAngle] = useState(target ?? initial);
  if (target === null) return angle;

  const delta = shortestDelta(angle, target);
  if (Math.abs(delta) < 0.01) return angle;

  setAngle(angle + delta);
  return angle + delta;
}
