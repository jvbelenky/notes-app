import { openDB } from "idb";
import type { Note, Tag } from "../model/types";

export interface Repo {
  loadAll(): Promise<{
    notes: Note[];
    tags: Tag[];
    ui: Record<string, unknown>;
  }>;
  putNote(n: Note): Promise<void>;
  putTag(t: Tag): Promise<void>;
  deleteTag(id: string): Promise<void>;
  putUi(key: string, value: unknown): Promise<void>;
}

async function guard(write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch (cause) {
    throw new Error("Not saved: " + cause, { cause });
  }
}

export async function openRepo(name = "notes"): Promise<Repo> {
  const db = await openDB(name, 1, {
    upgrade(d) {
      d.createObjectStore("notes", { keyPath: "id" });
      d.createObjectStore("tags", { keyPath: "id" });
      d.createObjectStore("ui");
    },
  });
  return {
    async loadAll() {
      const tx = db.transaction(["notes", "tags", "ui"]);
      const [notes, tags, keys, values] = await Promise.all([
        tx.objectStore("notes").getAll(),
        tx.objectStore("tags").getAll(),
        tx.objectStore("ui").getAllKeys(),
        tx.objectStore("ui").getAll(),
      ]);
      const ui: Record<string, unknown> = {};
      keys.forEach((k, i) => (ui[String(k)] = values[i]));
      return { notes, tags, ui };
    },
    putNote: (n) => guard(() => db.put("notes", structuredClone(n))),
    putTag: (t) => guard(() => db.put("tags", structuredClone(t))),
    deleteTag: (id) => guard(() => db.delete("tags", id)),
    putUi: (key, value) =>
      guard(() => db.put("ui", structuredClone(value), key)),
  };
}
