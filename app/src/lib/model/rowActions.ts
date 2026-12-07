import { placeOf } from "./lifecycle";
import type { Note } from "./types";

export type RowActionId =
  | "archive"
  | "now"
  | "done"
  | "snooze"
  | "trash"
  | "back"
  | "deleteForGood"
  | "untrash";

export interface RowAction {
  id: RowActionId;
  label: string;
  icon: string;
  color: "red" | "orange" | "purple";
}

const A = {
  archive: { id: "archive", label: "Archive", icon: "archive", color: "red" },
  now: { id: "now", label: "Now", icon: "bolt", color: "orange" },
  done: { id: "done", label: "Done", icon: "check", color: "red" },
  snooze: { id: "snooze", label: "Snooze", icon: "clock", color: "purple" },
  trash: { id: "trash", label: "Trash", icon: "trash", color: "red" },
  back: { id: "back", label: "Back", icon: "restore", color: "orange" },
  deleteForGood: {
    id: "deleteForGood",
    label: "Delete",
    icon: "x",
    color: "red",
  },
  untrash: {
    id: "untrash",
    label: "Archive",
    icon: "archive",
    color: "purple",
  },
} satisfies Record<RowActionId, RowAction>;

export function rowSwipeActions(n: Note): {
  left: RowAction;
  right: RowAction;
} {
  const place = placeOf(n);
  if (place === "archived") return { left: A.trash, right: A.back };
  if (place === "trashed") return { left: A.deleteForGood, right: A.untrash };
  if (n.triage === "now") return { left: A.done, right: A.snooze };
  return { left: A.archive, right: A.now };
}
