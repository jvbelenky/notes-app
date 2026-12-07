import type { Note, Tag } from "./types";

export const PALETTE = [
  "blue",
  "purple",
  "cyan",
  "orange",
  "pink",
  "green",
  "red",
  "yellow",
  "gray",
] as const;

/** Projects are arranged by hand: lowest `order` first. */
const byTagOrder = (a: Tag, b: Tag): number => a.order - b.order;
export const childrenOf = (tags: Tag[], id: string): Tag[] =>
  tags.filter((t) => t.parent === id).sort(byTagOrder);
export const topTags = (tags: Tag[]): Tag[] =>
  tags.filter((t) => t.parent === null).sort(byTagOrder);
/** An order after every tag. */
export const lastOrder = (tags: Tag[]): number =>
  tags.reduce((m, t) => Math.max(m, t.order + 1), 0);

export function nextColor(tags: Tag[]): string {
  const used = new Set(tags.map((t) => t.color));
  const free = PALETTE.slice(0, 8).find((c) => !used.has(c));
  return free ?? PALETTE[tags.length % 8];
}

export function deleteTags(
  tags: Tag[],
  notes: Note[],
  ids: string[],
): { tags: Tag[]; notePatches: Map<string, Partial<Note>> } {
  const gone = new Set(ids);
  const kept = tags
    .filter((t) => !gone.has(t.id))
    .map((t) =>
      t.parent !== null && gone.has(t.parent)
        ? { ...t, parent: null, x: null, y: null }
        : t,
    );
  const notePatches = new Map<string, Partial<Note>>();
  for (const n of notes) {
    if (n.tags.some((id) => gone.has(id))) {
      notePatches.set(n.id, { tags: n.tags.filter((id) => !gone.has(id)) });
    }
  }
  return { tags: kept, notePatches };
}

export function fileTag(
  tags: Tag[],
  id: string,
  groupId: string | null,
): Tag[] {
  const group =
    groupId === null ? undefined : tags.find((t) => t.id === groupId);
  return tags.map((t) =>
    t.id !== id
      ? t
      : group
        ? { ...t, parent: group.id, color: group.color, x: null, y: null }
        : { ...t, parent: null },
  );
}

export function groupTags(tags: Tag[], ids: string[], newId: string): Tag[] {
  const first = tags.find((t) => t.id === ids[0]);
  if (!first) return tags;
  const group: Tag = {
    id: newId,
    name: "New group",
    color: first.color,
    parent: null,
    group: true,
    order: first.order,
    x: first.x,
    y: first.y,
  };
  const moved = tags.map((t) =>
    ids.includes(t.id)
      ? { ...t, parent: newId, color: first.color, x: null, y: null }
      : t,
  );
  return [...moved, group];
}

export function cssColor(color: string): string {
  return color.startsWith("#") ? color : `var(--t-${color})`;
}
