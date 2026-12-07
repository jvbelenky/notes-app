export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Point {
  x: number;
  y: number;
}

const PAD = 18;
const STEP = 10;
const MARGIN = 30;
const snap = (v: number) => Math.round(v / STEP) * STEP;

/**
 * Where a w×h item can go without touching anything in `rects` (kept PAD apart):
 * the nearest free spot to `near`, spiralling out, or else the first free spot
 * reading left to right, top to bottom, from the top of `view`.
 */
export function freeSpot(rects: Rect[], w: number, h: number, view: Rect, near?: Point): Point {
  const free = (x: number, y: number) =>
    x >= 10 &&
    y >= 10 &&
    !rects.some(
      (r) => x < r.x + r.w + PAD && x + w + PAD > r.x && y < r.y + r.h + PAD && y + h + PAD > r.y,
    );
  if (near) {
    const nx = snap(near.x);
    const ny = snap(near.y);
    for (let d = 0; d < 1600; d += 20) {
      for (let i = -d; i <= d; i += 20) {
        for (const [x, y] of [
          [nx + i, ny - d],
          [nx + i, ny + d],
          [nx - d, ny + i],
          [nx + d, ny + i],
        ]) {
          if (free(x, y)) return { x, y };
        }
      }
    }
  }
  const x0 = snap(view.x + MARGIN);
  const y0 = snap(view.y + MARGIN);
  const maxX = Math.max(x0, view.x + view.w - w - MARGIN);
  for (let y = y0; y < y0 + 6000; y += STEP) {
    for (let x = x0; x <= maxX; x += STEP) if (free(x, y)) return { x, y };
  }
  return { x: x0, y: y0 };
}

export const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
