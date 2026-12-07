import { describe, expect, it } from "vitest";
import {
  PALETTE,
  childrenOf,
  cssColor,
  deleteTags,
  fileTag,
  groupTags,
  nextColor,
  topTags,
} from "./tags";
import { newNote } from "./edits";
import type { Tag } from "./types";

const tag = (id: string, over: Partial<Tag> = {}): Tag => ({
  id,
  name: id,
  color: "blue",
  parent: null,
  group: false,
  order: 0,
  x: null,
  y: null,
  ...over,
});

describe("tags", () => {
  it("childrenOf and topTags", () => {
    const ts = [
      tag("g1", { group: true }),
      tag("t1", { parent: "g1" }),
      tag("t2"),
    ];
    expect(childrenOf(ts, "g1").map((t) => t.id)).toEqual(["t1"]);
    expect(topTags(ts).map((t) => t.id)).toEqual(["g1", "t2"]);
  });

  it("childrenOf and topTags come in hand-arranged order", () => {
    const ts = [
      tag("b", { order: 2 }),
      tag("a", { order: 1 }),
      tag("g", { group: true, order: 0.5 }),
      tag("k2", { parent: "g", order: 3 }),
      tag("k1", { parent: "g", order: -1 }),
    ];
    expect(topTags(ts).map((t) => t.id)).toEqual(["g", "a", "b"]);
    expect(childrenOf(ts, "g").map((t) => t.id)).toEqual(["k1", "k2"]);
  });

  it("deleteTags strips ids from notes and promotes children", () => {
    const ts = [
      tag("g1", { group: true }),
      tag("t1", { parent: "g1", x: 3, y: 4 }),
      tag("t2"),
    ];
    const notes = [
      { ...newNote("a", 1), tags: ["g1", "t2"] },
      { ...newNote("b", 1), tags: ["t2"] },
    ];
    const r = deleteTags(ts, notes, ["g1"]);
    expect(r.tags.map((t) => t.id)).toEqual(["t1", "t2"]);
    const t1 = r.tags.find((t) => t.id === "t1")!;
    expect(t1.parent).toBeNull();
    expect(t1.x).toBeNull();
    expect(t1.y).toBeNull();
    expect([...r.notePatches.keys()]).toEqual(["a"]);
    expect(r.notePatches.get("a")!.tags).toEqual(["t2"]);
  });

  it("deleteTags handles a group and its child together", () => {
    const ts = [
      tag("g1", { group: true }),
      tag("t1", { parent: "g1" }),
      tag("t2"),
    ];
    const r = deleteTags(
      ts,
      [{ ...newNote("a", 1), tags: ["t1", "g1"] }],
      ["g1", "t1"],
    );
    expect(r.tags.map((t) => t.id)).toEqual(["t2"]);
    expect(r.notePatches.get("a")!.tags).toEqual([]);
  });

  it("nextColor skips used slots and gray", () => {
    expect(nextColor([])).toBe("blue");
    expect(
      nextColor([tag("a", { color: "blue" }), tag("b", { color: "purple" })]),
    ).toBe("cyan");
    expect(nextColor([tag("a", { color: "gray" })])).toBe("blue");
    const all = PALETTE.slice(0, 8).map((c, i) => tag("t" + i, { color: c }));
    expect(nextColor(all)).toBe(PALETTE[0]);
    expect(nextColor([...all, tag("x", { color: "gray" })])).toBe(PALETTE[1]);
  });

  it("fileTag into a group takes its color", () => {
    const ts = [
      tag("g", { group: true, color: "blue" }),
      tag("t", { color: "red" }),
    ];
    const r = fileTag(ts, "t", "g");
    expect(r.find((t) => t.id === "t")).toMatchObject({
      parent: "g",
      color: "blue",
    });
    const out = fileTag(r, "t", null);
    expect(out.find((t) => t.id === "t")).toMatchObject({
      parent: null,
      color: "blue",
    });
  });

  it("groupTags makes a group with the first tag color", () => {
    const ts = [
      tag("a", { color: "green" }),
      tag("b", { color: "red" }),
      tag("c"),
    ];
    const r = groupTags(ts, ["a", "b"], "g");
    const g = r.find((t) => t.id === "g")!;
    expect(g).toMatchObject({ group: true, color: "green", parent: null });
    expect(r.find((t) => t.id === "a")).toMatchObject({
      parent: "g",
      color: "green",
    });
    expect(r.find((t) => t.id === "b")).toMatchObject({
      parent: "g",
      color: "green",
    });
    expect(r.find((t) => t.id === "c")!.parent).toBeNull();
  });

  it("cssColor", () => {
    expect(cssColor("blue")).toBe("var(--t-blue)");
    expect(cssColor("#ff00aa")).toBe("#ff00aa");
  });
});
