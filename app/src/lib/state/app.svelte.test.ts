import { expect, it } from "vitest";
import { AppState } from "./app.svelte";
import { openRepo } from "../db/idb";

// Runs in the browser project, where $state fields are real proxies
// (the node project compiles runes in SSR mode, so plain objects).
it("persists notes, tags and ui held in reactive state", async () => {
  const repo = await openRepo(`app-browser-${crypto.randomUUID()}`);
  const app = new AppState();
  await app.init(repo);
  const n = app.createNote();
  app.editContent(n.id, { content: "saved" });
  const tag = app.addTag({ name: "work" });
  app.toggleTag(n.id, tag.id);
  app.setUi("expanded", [tag.id]);
  app.undo();
  await app.flush();
  expect(app.toast?.text ?? "").not.toMatch(/^Not saved/);
  const back = await repo.loadAll();
  expect(back.notes[0].content).toBe("saved");
  expect(back.tags.map((t) => t.name)).toEqual(["work"]);
  expect(back.ui.expanded).toEqual([tag.id]);
});

it("a stale toast that is still showing just closes", async () => {
  const repo = await openRepo(`app-browser-${crypto.randomUUID()}`);
  const app = new AppState();
  await app.init(repo);
  const n = app.createNote();
  app.answer(n.id, "letGo");
  app.addTag({ name: "x" });
  app.toast!.undo!();
  expect(app.notes[0].archived).toBe(true);
  expect(app.tags).toHaveLength(1);
  expect(app.toast).toBe(null);
  await app.flush();
});

it("a new tag discarded unnamed leaves no toast, no undo and no stored tag", async () => {
  const repo = await openRepo(`app-browser-${crypto.randomUUID()}`);
  const app = new AppState();
  await app.init(repo);
  const t = app.addTag({ name: "" });
  app.discardNewTag(t.id);
  expect(app.toast).toBe(null);
  expect(app.canUndo).toBe(false);
  expect(app.undo()).toBe(false);
  await app.flush();
  expect(app.tags).toEqual([]);
  expect((await repo.loadAll()).tags).toEqual([]);
});
