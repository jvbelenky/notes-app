import { describe, expect, it } from "vitest";
import { rowSwipeActions } from "./rowActions";
import { newNote } from "./edits";

const n = (over = {}) => ({ ...newNote("a", 1), content: "x", ...over });
const summary = (a: { id: string; label: string; color: string }) => [
  a.id,
  a.label,
  a.color,
];

describe("rowSwipeActions", () => {
  it.each([
    [
      "new",
      { triage: "new" },
      ["archive", "Archive", "red"],
      ["now", "Now", "orange"],
    ],
    [
      "on",
      { triage: "on" },
      ["archive", "Archive", "red"],
      ["now", "Now", "orange"],
    ],
    [
      "now",
      { triage: "now" },
      ["done", "Done", "red"],
      ["snooze", "Snooze", "purple"],
    ],
    [
      "archived",
      { archived: true },
      ["trash", "Trash", "red"],
      ["back", "Back", "orange"],
    ],
    [
      "trashed",
      { trashedAt: 5 },
      ["deleteForGood", "Delete", "red"],
      ["untrash", "Archive", "purple"],
    ],
  ])("%s", (_, over, left, right) => {
    const r = rowSwipeActions(n(over));
    expect(summary(r.left)).toEqual(left);
    expect(summary(r.right)).toEqual(right);
  });

  it("icons", () => {
    const icons = (o = {}) => {
      const r = rowSwipeActions(n(o));
      return [r.left.icon, r.right.icon];
    };
    expect(icons()).toEqual(["archive", "bolt"]);
    expect(icons({ triage: "now" })).toEqual(["check", "clock"]);
    expect(icons({ archived: true })).toEqual(["trash", "restore"]);
    expect(icons({ trashedAt: 5 })).toEqual(["x", "archive"]);
  });
});
