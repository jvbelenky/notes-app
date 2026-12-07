/** The smallest bubble whose rect, grown by `pad`, contains the point: a subproject beats its group. */
export function hitBubble(
  rects: { id: string; r: DOMRect }[],
  x: number,
  y: number,
  pad = 10,
): string | null {
  let best: string | null = null;
  let area = Infinity;
  for (const { id, r } of rects) {
    if (
      x > r.left - pad &&
      x < r.right + pad &&
      y > r.top - pad &&
      y < r.bottom + pad &&
      r.width * r.height < area
    ) {
      best = id;
      area = r.width * r.height;
    }
  }
  return best;
}
