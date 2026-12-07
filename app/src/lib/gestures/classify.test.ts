import { describe, expect, it } from "vitest";
import { classify, DESKTOP_HOLD_MS, LONG_PRESS_MS } from "./classify";

const row = (dx: number, dy: number, ms: number, ended = false) =>
  classify({ dx, dy, ms, ended, kind: "row" });

describe("classify", () => {
  it("has the hold thresholds", () => {
    expect(LONG_PRESS_MS).toBe(420);
    expect(DESKTOP_HOLD_MS).toBe(450);
  });

  it("is pending while still and short", () => {
    expect(row(0, 0, 100)).toBe("pending");
    expect(row(3, 4, 419)).toBe("pending");
  });

  it("holds at 420 ms with at most 8 px of movement", () => {
    expect(row(0, 0, 420)).toBe("hold");
    expect(row(0, 8, 600)).toBe("hold");
    expect(row(0, 9, 600)).toBe("scroll");
  });

  it("swipes sideways on rows only", () => {
    expect(row(11, 0, 50)).toBe("swipe");
    expect(row(-11, 8, 50)).toBe("swipe");
    expect(row(10, 0, 50)).toBe("scroll");
    expect(row(13, 10, 50)).toBe("scroll");
    expect(classify({ dx: 30, dy: 0, ms: 50, ended: false, kind: "project" })).toBe("scroll");
  });

  it("scrolls when moved more than 8 px otherwise", () => {
    expect(row(0, 9, 50)).toBe("scroll");
    expect(row(6, 7, 50)).toBe("scroll");
  });

  it("taps when ended early with under 6 px of movement", () => {
    expect(row(0, 0, 100, true)).toBe("tap");
    expect(row(5, 4, 419, true)).toBe("pending");
    expect(row(5, 0, 419, true)).toBe("tap");
    expect(row(0, 0, 420, true)).toBe("hold");
  });
});
