import { describe, expect, it } from "vitest";
import { hitBubble } from "./bubbleHit";

const rect = (l: number, t: number, w: number, h: number) =>
  ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h }) as DOMRect;

const rects = [
  { id: "group", r: rect(0, 0, 300, 200) },
  { id: "sub", r: rect(100, 100, 80, 40) },
];

describe("hitBubble", () => {
  it("a point inside a subproject returns the subproject", () => {
    expect(hitBubble(rects, 120, 120)).toBe("sub");
  });
  it("a point in the group's own area returns the group", () => {
    expect(hitBubble(rects, 20, 20)).toBe("group");
  });
  it("9px outside still hits, 11px outside does not", () => {
    const one = [{ id: "a", r: rect(100, 100, 80, 40) }];
    expect(hitBubble(one, 91, 120)).toBe("a");
    expect(hitBubble(one, 89, 120)).toBeNull();
    expect(hitBubble(one, 120, 149)).toBe("a");
    expect(hitBubble(one, 120, 151)).toBeNull();
  });
});
