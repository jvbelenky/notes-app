export type Gesture = "pending" | "tap" | "scroll" | "swipe" | "hold";

/** A finger held this long without moving picks the row up. */
export const LONG_PRESS_MS = 420;
/** A mouse held this long on a row without moving opens the tag bubbles. */
export const DESKTOP_HOLD_MS = 450;

const HOLD_SLOP = 8;
const TAP_SLOP = 6;
const SWIPE_MIN = 10;
const SWIPE_RATIO = 1.3;

/** What a touch is so far, from how far it has moved and for how long. */
export function classify(s: {
  dx: number;
  dy: number;
  ms: number;
  ended: boolean;
  kind: "row" | "project";
}): Gesture {
  const moved = Math.hypot(s.dx, s.dy);
  if (moved > HOLD_SLOP) {
    const sideways = Math.abs(s.dx) > SWIPE_MIN && Math.abs(s.dx) > SWIPE_RATIO * Math.abs(s.dy);
    return s.kind === "row" && sideways ? "swipe" : "scroll";
  }
  if (s.ms >= LONG_PRESS_MS) return "hold";
  if (s.ended && moved < TAP_SLOP) return "tap";
  return "pending";
}
