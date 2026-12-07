import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openRepo } from "./idb";
import type { Note, Tag } from "../model/types";

let n = 0;
const uniqueName = () => `notes-test-${++n}`;

const note: Note = {
  id: "n1",
  type: "plain",
  content: "hello",
  title: "T",
  createdAt: 1,
  editedAt: 2,
  tags: ["t1"],
  order: 0,
  archived: false,
  trashedAt: null,
  triage: "new",
  triageDue: 0,
  snoozeStep: 0,
  deleted: false,
  fieldTimes: { tags: 3 },
};
const tag: Tag = {
  id: "t1",
  name: "work",
  color: "#f00",
  parent: null,
  group: false,
  order: 0,
  x: null,
  y: null,
};

afterEach(() => vi.restoreAllMocks());

describe("idb repo", () => {
  it("round-trips a note and a tag, and deletes a tag", async () => {
    const repo = await openRepo(uniqueName());
    await repo.putNote(note);
    await repo.putTag(tag);
    const all = await repo.loadAll();
    expect(all.notes).toEqual([note]);
    expect(all.tags).toEqual([tag]);
    await repo.deleteTag("t1");
    expect((await repo.loadAll()).tags).toEqual([]);
  });

  it("persists ui settings across reopen", async () => {
    const name = uniqueName();
    const a = await openRepo(name);
    await a.putUi("railWidth", 300);
    const b = await openRepo(name);
    expect((await b.loadAll()).ui).toEqual({ railWidth: 300 });
  });

  it("failed write keeps state and reports", async () => {
    const repo = await openRepo(uniqueName());
    await repo.putNote(note);
    const spy = vi
      .spyOn(IDBDatabase.prototype, "transaction")
      .mockImplementation(() => {
        throw new Error("disk full");
      });
    await expect(repo.putNote({ ...note, content: "changed" })).rejects.toThrow(
      /Not saved/,
    );
    spy.mockRestore();
    expect((await repo.loadAll()).notes[0].content).toBe("hello");
  });
});
