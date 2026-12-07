import { describe, expect, it } from "vitest";
import { freeSpot, overlaps, type Rect } from "./canvasLayout";

const view: Rect = { x: 0, y: 0, w: 800, h: 600 };

describe("freeSpot", () => {
  it("takes the top-left of an empty view", () => {
    expect(freeSpot([], 100, 30, view)).toEqual({ x: 30, y: 30 });
  });

  it("never lands on an existing item, reading left to right", () => {
    const rects = [{ x: 30, y: 30, w: 300, h: 100 }];
    const p = freeSpot(rects, 100, 30, view);
    expect(overlaps({ ...p, w: 100, h: 30 }, rects[0])).toBe(false);
    expect(p.y).toBe(30);
    expect(p.x).toBeGreaterThan(330);
  });

  it("drops to the next free row when a row is full", () => {
    const rects = [{ x: 0, y: 0, w: 800, h: 100 }];
    const p = freeSpot(rects, 100, 30, view);
    expect(p.y).toBeGreaterThanOrEqual(118);
    expect(overlaps({ ...p, w: 100, h: 30 }, rects[0])).toBe(false);
  });

  it("starts from the scrolled view", () => {
    expect(freeSpot([], 100, 30, { x: 200, y: 400, w: 800, h: 600 })).toEqual({ x: 230, y: 430 });
  });

  it("goes to the asked-for spot when it is free, else the nearest free one", () => {
    expect(freeSpot([], 100, 30, view, { x: 300, y: 200 })).toEqual({ x: 300, y: 200 });
    const rects = [{ x: 280, y: 180, w: 120, h: 60 }];
    const p = freeSpot(rects, 100, 30, view, { x: 300, y: 200 });
    expect(overlaps({ x: p.x - 18, y: p.y - 18, w: 136, h: 66 }, rects[0])).toBe(false);
    expect(Math.hypot(p.x - 300, p.y - 200)).toBeLessThan(150);
  });

  it("keeps a series of placements apart", () => {
    const rects: Rect[] = [];
    for (let i = 0; i < 20; i++) {
      const w = 60 + (i % 4) * 50;
      const h = i % 3 ? 26 : 90;
      const p = freeSpot(rects, w, h, view);
      const r = { ...p, w, h };
      expect(rects.some((o) => overlaps(o, r))).toBe(false);
      rects.push(r);
    }
  });
});
