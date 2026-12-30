import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppState } from './app.svelte';
import { openRepo, type Repo } from '../db/idb';
import { bootApp } from '../db/boot';
import { newNote } from '../model/edits';
import { DAY, ladderAt, morningAfter } from '../model/lifecycle';
import { presetAt } from '../ui/noteActions';
import { setEditor, type EditorHandle } from '../ui/editorHandle';
import { mergeNote } from '../sync/merge';
import type { Note } from '../model/types';
import type { InboxItem } from '../claude/apply';

let dbCount = 0;
const plainCopy = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const freshRepo = () => openRepo(`app-test-${++dbCount}`);

let t = 1_000_000;
const clock = () => t;

async function setup(repo?: Repo) {
	const app = new AppState();
	await app.init(repo ?? (await freshRepo()), clock);
	return app;
}

function failingRepo(inner: Repo): Repo {
	const fail = () => Promise.reject(new Error('quota'));
	return { ...inner, putNote: fail, putTag: fail, deleteTag: fail, putUi: fail };
}

beforeEach(() => {
	t = 1_000_000;
});

describe('AppState', () => {
	it('undo restores organising fields only', async () => {
		const app = await setup();
		const n = app.createNote();
		app.editContent(n.id, { content: 'first' });
		app.answer(n.id, 'letGo');
		expect(app.notes[0].archived).toBe(true);
		app.editContent(n.id, { content: 'typed later' });
		expect(app.undo()).toBe(true);
		expect(app.notes[0].archived).toBe(false);
		expect(app.notes[0].content).toBe('typed later');
	});

	it('organising shows no toast', async () => {
		const app = await setup();
		const n = app.createNote();
		app.answer(n.id, 'trash');
		expect(app.toast).toBe(null);
		app.undo();
		expect(app.notes[0].trashedAt).toBe(null);
		expect(app.canRedo).toBe(true);
	});

	it('createNote reuses a blank note', async () => {
		const app = await setup();
		const a = app.createNote();
		const b = app.createNote();
		expect(b.id).toBe(a.id);
		expect(app.notes).toHaveLength(1);
		expect(app.ui.currentId).toBe(a.id);
		app.editContent(a.id, { content: 'x' });
		expect(app.createNote().id).not.toBe(a.id);
	});

	it('a reused blank note is new again, on top of the Stream', async () => {
		const app = await setup();
		const blank = app.createNote();
		const tag = app.addTag({ name: 'work' });
		app.toggleTag(blank.id, tag.id);
		app.answer(blank.id, 'snooze');
		expect(app.notes[0].triage).toBe('on');
		app.editContent(blank.id, { content: 'for now' });
		t += 1000;
		const other = app.createNote();
		app.editContent(other.id, { content: 'other' });
		app.editContent(blank.id, { content: '' });
		t += 1000;
		const reused = app.createNote();
		expect(reused.id).toBe(blank.id);
		expect(reused).toMatchObject({
			order: t,
			createdAt: t,
			editedAt: t,
			tags: [],
			triage: 'new',
			triageDue: 0,
			snoozeStep: 0
		});
		expect(reused.order).toBeGreaterThan(other.order);
		expect(reused.fieldTimes.order).toBe(t);
		while (app.undo());
		expect(app.notes.find((n) => n.id === blank.id)!.order).toBe(t);
	});

	it('setPinned pins without an edit or a toast, and undo unpins', async () => {
		const app = await setup();
		const n = app.createNote();
		app.editContent(n.id, { content: 'pin me' });
		const edited = app.notes[0].editedAt;
		app.toast = null;
		t += 10;
		app.setPinned(n.id, true);
		expect(app.notes[0].pinned).toBe(true);
		expect(app.notes[0].fieldTimes.pinned).toBe(t);
		expect(app.notes[0].editedAt).toBe(edited);
		expect(app.toast).toBeNull();
		expect(app.canUndo).toBe(true);
		expect(app.undo()).toBe(true);
		expect(app.notes[0].pinned).toBe(false);
		expect(app.redo()).toBe(true);
		expect(app.notes[0].pinned).toBe(true);
	});

	it('setPinned to what a note already is leaves no step', async () => {
		const app = await setup();
		const n = app.createNote();
		app.setPinned(n.id, false);
		expect(app.canUndo).toBe(false);
	});

	it('setPinned takes several notes as one step', async () => {
		const app = await setup();
		const a = app.createNote();
		app.editContent(a.id, { content: 'a' });
		const b = app.createNote();
		app.editContent(b.id, { content: 'b' });
		app.setPinned([a.id, b.id], true);
		expect(app.notes.every((n) => n.pinned)).toBe(true);
		app.undo();
		expect(app.notes.some((n) => n.pinned)).toBe(false);
	});

	it('a pin survives a reload; old notes without one load unpinned', async () => {
		const repo = await freshRepo();
		const app = await setup(repo);
		const n = app.createNote();
		app.editContent(n.id, { content: 'kept on top' });
		app.setPinned(n.id, true);
		const { pinned: _p, ...old } = { ...newNote('old', t), content: 'from before pins' };
		await repo.putNote(old as Note);
		await app.flush();
		const again = await setup(repo);
		expect(again.notes.find((x) => x.id === n.id)!.pinned).toBe(true);
		expect(again.notes.find((x) => x.id === 'old')!.pinned).toBe(false);
	});

	it('a blank new note can be snoozed, and keeps the snooze once typed into', async () => {
		const app = await setup();
		const n = app.createNote();
		app.answer(n.id, 'snooze');
		expect(app.notes[0].triage).toBe('on');
		t += 10;
		app.editContent(n.id, { content: 'call the bank' });
		expect(app.notes[0]).toMatchObject({
			triage: 'on',
			triageDue: presetAt('tomorrow', 1_000_000)
		});
	});

	it('answer keep sets next morning', async () => {
		const app = await setup();
		const n = app.createNote();
		t += 5000;
		app.answer(n.id, 'keep');
		expect(app.notes[0].triage).toBe('now');
		expect(app.notes[0].triageDue).toBe(morningAfter(t));
		expect(app.notes[0].fieldTimes.triage).toBe(t);
		expect(app.notes[0].fieldTimes.triageDue).toBe(t);
	});

	it('answer snooze climbs the ladder, stamping snoozeStep', async () => {
		const app = await setup();
		const n = app.createNote();
		t += 5000;
		expect(app.snoozeName(n.id)).toBe('tomorrow');
		app.answer(n.id, 'snooze');
		const ft = app.notes[0].fieldTimes;
		expect(ft.triage).toBe(t);
		expect(ft.triageDue).toBe(t);
		expect(ft.snoozeStep).toBe(t);
		expect(app.notes[0].triageDue).toBe(ladderAt(0, t));
		expect(app.notes[0].snoozeStep).toBe(1);
		expect(app.snoozeName(n.id)).toBe('3 days');
		t += 5000;
		app.answer(n.id, 'snooze');
		expect(app.notes[0].triageDue).toBe(ladderAt(1, t));
		app.answer(n.id, 'snooze');
		expect(app.notes[0].triageDue).toBe(ladderAt(2, t));
		expect(app.snoozeName(n.id)).toBe('2 weeks');
	});

	it('a chosen snooze is used once and still climbs the ladder', async () => {
		const app = await setup();
		const n = app.createNote();
		t += 5000;
		app.snoozeUntil(n.id, presetAt('month', t));
		expect(app.notes[0].triageDue).toBe(presetAt('month', t));
		expect(app.notes[0].snoozeStep).toBe(1);
		expect(app.notes[0].fieldTimes.snoozeStep).toBe(t);
		app.answer(n.id, 'snooze');
		expect(app.notes[0].triageDue).toBe(ladderAt(1, t));
	});

	it('keep, restore and an edit start the ladder over; undo puts it back', async () => {
		const app = await setup();
		const n = app.createNote();
		app.answer(n.id, 'snooze');
		app.answer(n.id, 'snooze');
		app.answer(n.id, 'keep');
		expect(app.notes[0].snoozeStep).toBe(0);
		app.undo();
		expect(app.notes[0].snoozeStep).toBe(2);
		app.answer(n.id, 'letGo');
		app.answer(n.id, 'restore');
		expect(app.notes[0].snoozeStep).toBe(0);
		app.answer(n.id, 'snooze');
		app.editContent(n.id, { content: 'more' });
		expect(app.notes[0].snoozeStep).toBe(0);
	});

	it('an old stored snooze length is ignored', async () => {
		const repo = await freshRepo();
		await repo.putUi('snoozeLength', 'month');
		const app = await setup(repo);
		expect('snoozeLength' in app.ui).toBe(false);
		const n = app.createNote();
		app.answer(n.id, 'snooze');
		expect(app.notes[0].triageDue).toBe(ladderAt(0, t));
	});

	it('the snoozed-notes setting starts at fade and keeps an unknown value from breaking it', async () => {
		expect((await setup()).ui.snoozedNotes).toBe('fade');
		const repo = await freshRepo();
		await repo.putUi('snoozedNotes', 'sideways');
		expect((await setup(repo)).ui.snoozedNotes).toBe('fade');
		const ok = await freshRepo();
		await ok.putUi('snoozedNotes', 'tuck');
		expect((await setup(ok)).ui.snoozedNotes).toBe('tuck');
	});

	it('load converts old Now notes once, quietly', async () => {
		const repo = await freshRepo();
		await repo.putNote({
			...newNote('old', 0),
			content: 'a',
			triage: 'now',
			triageDue: 0,
			fieldTimes: { triage: 500 }
		});
		const app = await setup(repo);
		expect(app.notes[0].triageDue).toBe(morningAfter(t));
		expect(app.notes[0].editedAt).toBe(0);
		expect(app.toast).toBe(null);
		expect(app.canUndo).toBe(false);
		await app.flush();
		t += 3 * DAY;
		const again = await setup(repo);
		expect(again.notes[0].triageDue).toBe(morningAfter(1_000_000));
	});

	it('a stale device converting later does not undo a newer snooze', async () => {
		const old = (): Note => ({
			...newNote('old', 0),
			content: 'a',
			triage: 'now',
			triageDue: 0,
			fieldTimes: { triage: 500 }
		});
		const repoA = await freshRepo();
		await repoA.putNote(old());
		const a = await setup(repoA);
		t += 1000;
		a.snoozeUntil('old', presetAt('month', t));
		const fromA = a.noteSnapshot('old')!;
		t += 5 * DAY;
		const repoB = await freshRepo();
		await repoB.putNote(old());
		const b = await setup(repoB);
		const { note } = mergeNote(b.noteSnapshot('old')!, fromA, {
			localContentDirty: false,
			agreedEditedAt: 0,
			now: t,
			newId: () => 'v'
		});
		expect(note.triage).toBe('on');
		expect(note.triageDue).toBe(fromA.triageDue);
	});

	it('the conversion is stamped at the old answer', async () => {
		const repo = await freshRepo();
		await repo.putNote({
			...newNote('old', 0),
			content: 'a',
			triage: 'now',
			triageDue: 0,
			fieldTimes: { triage: 500 }
		});
		const app = await setup(repo);
		expect(app.notes[0].fieldTimes.triageDue).toBe(500);
	});

	it('an old Now note arriving from sync is converted too', async () => {
		const app = await setup();
		await app.applyRemote(
			[
				{
					...newNote('old', 0),
					content: 'a',
					triage: 'now',
					triageDue: 0,
					fieldTimes: { triage: 500 }
				}
			],
			[]
		);
		const n = app.notes.find((x) => x.id === 'old')!;
		expect(n.triageDue).toBe(morningAfter(t));
		expect(n.fieldTimes.triageDue).toBe(500);
	});

	it('keep stamps triageDue no older than triage, even with a clock behind', async () => {
		const repo = await freshRepo();
		await repo.putNote({
			...newNote('n', 0),
			content: 'a',
			triage: 'on',
			triageDue: 0,
			fieldTimes: { triage: t + 5000, triageDue: t - 10 }
		});
		const app = await setup(repo);
		app.answer('n', 'keep');
		const ft = app.notes[0].fieldTimes;
		expect(ft.triageDue).toBeGreaterThanOrEqual(ft.triage!);
		const due = app.notes[0].triageDue;
		await app.flush();
		t += 3 * DAY;
		expect((await setup(repo)).notes[0].triageDue).toBe(due);
	});

	it('editContent stamps only the snoozeStep reset in fieldTimes', async () => {
		const app = await setup();
		const n = app.createNote();
		t += 10;
		app.editContent(n.id, { content: 'hello', title: 'T' });
		expect(app.notes[0].fieldTimes).toEqual({ snoozeStep: t });
		expect(app.notes[0].editedAt).toBe(t);
		expect(app.canUndo).toBe(false);
	});

	it('write listeners hear each landed write, local or remote, until removed', async () => {
		const app = await setup();
		const heard: [string, boolean][] = [];
		const other: string[] = [];
		const off = app.addWriteListener((key, local) => heard.push([key, local]));
		app.addWriteListener((key) => other.push(key));
		const n = app.createNote();
		await app.flush();
		await app.applyRemote([{ ...app.noteSnapshot(n.id)!, content: 'remote' }], []);
		await app.applyRemote([{ ...app.noteSnapshot(n.id)!, content: 'quiet' }], [], { quiet: true });
		expect(heard).toEqual([
			[`note:${n.id}`, true],
			[`note:${n.id}`, false]
		]);
		off();
		app.addTag({ name: 'later' });
		await app.flush();
		expect(heard).toHaveLength(2);
		expect(other).toHaveLength(3);
	});

	it('persists reactive notes, tags and ui', async () => {
		const repo = await freshRepo();
		const app = await setup(repo);
		const n = app.createNote();
		app.editContent(n.id, { content: 'saved' });
		const tag = app.addTag({ name: 'work' });
		app.toggleTag(n.id, tag.id);
		app.setUi('compact', true);
		await app.flush();
		expect(app.toast?.text ?? '').not.toMatch(/^Not saved/);
		const back = await setup(repo);
		expect(back.notes[0].content).toBe('saved');
		expect(back.notes[0].tags).toEqual([tag.id]);
		expect(back.tags.map((x) => x.name)).toEqual(['work']);
		expect(back.ui.compact).toBe(true);
		expect(back.ui.view).toBe('notes');
	});

	it('init purges trash older than 30 days', async () => {
		const repo = await freshRepo();
		const old = { ...newNote('old', 0), content: 'a', trashedAt: t - 31 * DAY };
		const recent = { ...newNote('recent', 0), content: 'b', trashedAt: t - DAY };
		await repo.putNote(old);
		await repo.putNote(recent);
		const app = await setup(repo);
		expect(app.notes.find((n) => n.id === 'old')!.deleted).toBe(true);
		expect(app.notes.find((n) => n.id === 'recent')!.deleted).toBe(false);
		await app.flush();
		const { notes } = await repo.loadAll();
		expect(notes.find((n) => n.id === 'old')!.deleted).toBe(true);
	});

	it("storage failure keeps state and shows 'Not saved'", async () => {
		const app = await setup(failingRepo(await freshRepo()));
		const n = app.createNote();
		app.editContent(n.id, { content: 'kept' });
		await app.flush();
		expect(app.notes[0].content).toBe('kept');
		expect(app.toast?.text).toBe('Not saved');
	});

	it('redo after undo reapplies', async () => {
		const app = await setup();
		const n = app.createNote();
		app.answer(n.id, 'keep');
		app.undo();
		expect(app.notes[0].triage).toBe('new');
		expect(app.redo()).toBe(true);
		expect(app.notes[0].triage).toBe('now');
		expect(app.redo()).toBe(false);
	});

	it('a new action clears redo', async () => {
		const app = await setup();
		const n = app.createNote();
		app.answer(n.id, 'keep');
		app.undo();
		expect(app.canRedo).toBe(true);
		app.answer(n.id, 'letGo');
		expect(app.canRedo).toBe(false);
		expect(app.redo()).toBe(false);
	});

	it('undo brings back a note deleted for good', async () => {
		const app = await setup();
		const n = app.createNote();
		app.answer(n.id, 'trash');
		app.answer(n.id, 'deleteForGood');
		expect(app.notes[0].deleted).toBe(true);
		app.undo();
		expect(app.notes[0].deleted).toBe(false);
		expect(app.notes[0].trashedAt).toBe(t);
	});

	it('tag changes are undoable, including deletes', async () => {
		const app = await setup();
		const n = app.createNote();
		const a = app.addTag({ name: 'a' });
		app.setTags(n.id, [a.id]);
		app.deleteTags([a.id]);
		expect(app.tags).toHaveLength(0);
		expect(app.notes[0].tags).toEqual([]);
		app.undo();
		expect(app.tags.map((x) => x.id)).toEqual([a.id]);
		expect(app.notes[0].tags).toEqual([a.id]);
		app.undo();
		expect(app.notes[0].tags).toEqual([]);
		app.undo();
		expect(app.tags).toHaveLength(0);
	});

	it('reorder places a note between neighbours', async () => {
		const app = await setup();
		const a = app.createNote();
		app.editContent(a.id, { content: 'a' });
		const b = app.createNote();
		app.editContent(b.id, { content: 'b' });
		const c = app.createNote();
		app.editContent(c.id, { content: 'c' });
		app.notes[0].order = 30;
		app.notes[1].order = 20;
		app.notes[2].order = 10;
		app.reorder(c.id, a.id, b.id);
		expect(app.notes[2].order).toBe(25);
		expect(app.notes[2].fieldTimes.order).toBe(t);
	});

	it('reorderTag places a project between its neighbours, with Undo', async () => {
		const app = await setup();
		const a = app.addTag({ name: 'a' });
		const b = app.addTag({ name: 'b' });
		const c = app.addTag({ name: 'c' });
		expect([a.order, b.order, c.order]).toEqual([0, 1, 2]);
		app.reorderTag(c.id, a.id, b.id);
		expect(app.tags.find((x) => x.id === c.id)!.order).toBe(0.5);
		app.reorderTag(a.id, null, b.id);
		expect(app.tags.find((x) => x.id === a.id)!.order).toBe(0);
		app.reorderTag(a.id, c.id, null);
		expect(app.tags.find((x) => x.id === a.id)!.order).toBe(1.5);
		app.undo();
		expect(app.tags.find((x) => x.id === a.id)!.order).toBe(0);
	});

	it('a new tag goes after the last, even after a delete', async () => {
		const app = await setup();
		const a = app.addTag({ name: 'a' });
		app.addTag({ name: 'b' });
		app.deleteTags([a.id]);
		expect(app.addTag({ name: 'c' }).order).toBe(2);
	});

	it('fileProject files a project into a group, at its end, with Undo', async () => {
		const app = await setup();
		const g = app.addTag({ name: 'g', group: true, color: 'green' });
		app.addTag({ name: 'k', parent: g.id, color: 'green' });
		const p = app.addTag({ name: 'p' });
		app.fileProject(p.id, g.id);
		const moved = app.tags.find((x) => x.id === p.id)!;
		expect(moved.parent).toBe(g.id);
		expect(moved.color).toBe('blue');
		app.undo();
		expect(app.tags.find((x) => x.id === p.id)!.parent).toBe(null);
	});

	it('fileProject into its own descendant changes nothing', async () => {
		const app = await setup();
		const a = app.addTag({ name: 'a' });
		const b = app.addTag({ name: 'b', parent: a.id });
		const before = JSON.stringify(app.tags);
		app.fileProject(a.id, b.id);
		expect(JSON.stringify(app.tags)).toBe(before);
	});

	it('emptyTrash deletes every trashed note in one undo step', async () => {
		const app = await setup();
		const a = app.createNote();
		app.editContent(a.id, { content: 'a' });
		const b = app.createNote();
		app.editContent(b.id, { content: 'b' });
		app.answer(a.id, 'trash');
		app.answer(b.id, 'trash');
		app.emptyTrash();
		expect(app.notes.every((n) => n.deleted)).toBe(true);
		app.undo();
		expect(app.notes.every((n) => !n.deleted)).toBe(true);
	});

	it('a stale toast undo does not revert a later change', async () => {
		const app = await setup();
		const a = app.createNote();
		app.editContent(a.id, { content: 'a' });
		const b = app.createNote();
		const tag = app.addTag({ name: 'x' });
		app.answer(a.id, 'deleteForGood');
		const deleteUndo = app.toast!.undo!;
		app.toggleTag(b.id, tag.id);
		deleteUndo();
		expect(app.notes.find((n) => n.id === a.id)!.deleted).toBe(true);
		expect(app.notes.find((n) => n.id === b.id)!.tags).toEqual([tag.id]);
	});

	it('a stale toast that is still showing just closes', async () => {
		const app = await setup();
		const a = app.createNote();
		app.answer(a.id, 'deleteForGood');
		app.addTag({ name: 'x' });
		app.toast!.undo!();
		expect(app.notes[0].deleted).toBe(true);
		expect(app.tags).toHaveLength(1);
		expect(app.toast).toBe(null);
	});

	it('recoloring a group leaves its children alone, undo restores it', async () => {
		const app = await setup();
		const a = app.addTag({ name: 'a', color: 'blue' });
		const b = app.addTag({ name: 'b', color: 'red' });
		const g = app.nestTags([a.id, b.id]);
		app.recolorTag(g.id, 'green');
		expect(app.tags.map((t) => t.color)).toEqual(['blue', 'red', 'green']);
		app.undo();
		expect(app.tags.map((t) => t.color)).toEqual(['blue', 'red', 'blue']);
	});

	it('tagging and untagging show no toast, and Ctrl+Z history keeps them', async () => {
		const app = await setup();
		const n = app.createNote();
		const tag = app.addTag({ name: 'x' });
		app.toggleTag(n.id, tag.id);
		app.toggleTag(n.id, tag.id);
		app.setTags(n.id, [tag.id]);
		expect(app.toast).toBe(null);
		app.undo();
		expect(app.notes[0].tags).toEqual([]);
	});

	it('editTags makes several tag changes one undo step', async () => {
		const app = await setup();
		const a = app.addTag({ name: 'a', x: 10, y: 10 });
		const b = app.addTag({ name: 'b', x: 50, y: 10 });
		app.editTags(() => {
			app.moveTagOnCanvas(a.id, null, null);
			app.moveTagOnCanvas(b.id, 90, 90);
		});
		expect(app.tags.map((t) => [t.x, t.y])).toEqual([
			[null, null],
			[90, 90]
		]);
		app.undo();
		expect(app.tags.map((t) => [t.x, t.y])).toEqual([
			[10, 10],
			[50, 10]
		]);
		app.editTags(() => app.renameTag(a.id, 'z'));
		expect(app.tags[0].name).toBe('z');
		app.undo();
		expect(app.tags[0].name).toBe('a');
	});

	it('placing tags is not a change: nothing to undo', async () => {
		const app = await setup();
		const a = app.addTag({ name: 'a' });
		app.undo();
		app.redo();
		app.placeTags({ [a.id]: { x: 30, y: 40 } });
		expect(app.tags[0]).toMatchObject({ x: 30, y: 40 });
		expect(app.canRedo).toBe(false);
		app.undo();
		expect(app.tags).toEqual([]);
	});

	it('placeInside stores places inside a membrane, one step with filing', async () => {
		const app = await setup();
		const g = app.addTag({ name: 'g' });
		const a = app.addTag({ name: 'a', parent: g.id });
		const b = app.addTag({ name: 'b' });
		app.editTags(() => {
			app.fileTag(b.id, g.id, { px: 0.5, py: 0 });
			app.placeInside(new Map([[a.id, { px: -0.5, py: 0.25 }]]));
		});
		expect(app.tags.find((t) => t.id === a.id)).toMatchObject({ px: -0.5, py: 0.25 });
		expect(app.tags.find((t) => t.id === b.id)).toMatchObject({ parent: g.id, px: 0.5, py: 0 });
		app.undo();
		expect(app.tags.find((t) => t.id === a.id)?.px ?? null).toBeNull();
		expect(app.tags.find((t) => t.id === b.id)?.parent).toBeNull();
	});

	it('naming a tag just made is part of making it', async () => {
		const app = await setup();
		const t = app.addTag({ name: '' });
		app.renameTag(t.id, 'fresh');
		app.undo();
		expect(app.tags).toEqual([]);
		expect(app.canUndo).toBe(false);
	});

	it('a group just made by grouping, left unnamed, lets its tags go', async () => {
		const app = await setup();
		const a = app.addTag({ name: 'a', x: 10, y: 10 });
		const b = app.addTag({ name: 'b', x: 60, y: 10 });
		app.editTags(() => {
			const g = app.nestTags([a.id, b.id]);
			app.moveTagOnCanvas(g.id, 200, 200);
		});
		const g = app.tags.find((t) => t.group)!;
		app.discardNewTag(g.id);
		expect(app.tags.map((t) => [t.name, t.parent, t.x])).toEqual([
			['a', null, 10],
			['b', null, 60]
		]);
		expect(app.canRedo).toBe(false);
		app.undo();
		expect(app.tags.map((t) => t.name)).toEqual(['a']);
	});

	it('discarding a new tag whose making was undone leaves later changes alone', async () => {
		const app = await setup();
		const g = app.addTag({ name: 'g', group: true });
		const t = app.addTag({ name: '' });
		app.undo();
		app.editTags(() => app.recolorTag(g.id, 'red'));
		app.discardNewTag(t.id);
		expect(app.tags.map((x) => [x.name, x.color])).toEqual([['g', 'red']]);
		expect(app.canUndo).toBe(true);
	});

	it('discarding a new tag that history cannot take back still clears redo and the toast', async () => {
		const app = await setup();
		const t = app.addTag({ name: '' });
		const g = app.addTag({ name: 'g', group: true });
		app.editTags(() => app.recolorTag(g.id, 'red'));
		app.editTags(() => app.recolorTag(g.id, 'green'));
		app.undo();
		app.discardNewTag(t.id);
		expect(app.tags.map((x) => x.name)).toEqual(['g']);
		expect(app.toast).toBe(null);
		expect(app.canRedo).toBe(false);
		expect(app.redo()).toBe(false);
	});

	it('a new tag recolored and filed, then left unnamed, is gone for good', async () => {
		const app = await setup();
		const g = app.addTag({ name: 'g', group: true });
		const t = app.addTag({ name: '' });
		app.editTags(() => app.recolorTag(t.id, 'red'));
		app.editTags(() => app.fileTag(t.id, g.id));
		app.undo();
		const staleUndo = app.toast?.undo;
		app.discardNewTag(t.id);
		expect(app.tags.map((x) => x.name)).toEqual(['g']);
		expect(app.toast).toBe(null);
		expect(app.canRedo).toBe(false);
		staleUndo?.();
		expect(app.redo()).toBe(false);
		expect(app.tags.map((x) => x.name)).toEqual(['g']);
		expect(app.undo()).toBe(true);
		expect(app.tags).toEqual([]);
	});

	it('placing nothing leaves the tags alone', async () => {
		const app = await setup();
		app.addTag({ name: 'a' });
		const before = app.tags;
		app.placeTags({});
		expect(app.tags).toBe(before);
	});

	it('editTags that changes nothing leaves no step and no toast', async () => {
		const app = await setup();
		const a = app.addTag({ name: 'a', x: 10, y: 10 });
		app.undo();
		app.redo();
		app.editTags(() => app.moveTagOnCanvas(a.id, 10, 10));
		app.editTags(() => {});
		expect(app.toast).toBe(null);
		expect(app.canRedo).toBe(false);
		app.undo();
		expect(app.tags).toEqual([]);
	});

	it('tag changes stamp changedAt', async () => {
		const app = await setup();
		const tag = app.addTag({ name: 'x' });
		expect(app.tags[0].changedAt).toBe(t);
		t += 10;
		app.moveTagOnCanvas(tag.id, 5, 6);
		expect(app.tags[0].changedAt).toBe(t);
		t += 10;
		app.undo();
		expect(app.tags[0].changedAt).toBe(t);
		const stored = await (app as unknown as { repo: Repo }).repo.getTag(tag.id);
		expect(stored?.changedAt).toBe(t);
	});

	it('a stamp is always after the one it replaces, even from a clock behind it', async () => {
		const app = await setup();
		const n = app.createNote();
		const tag = app.addTag({ name: 'x' });
		await app.flush();
		// seen from a device whose clock runs ahead
		await app.applyRemote(
			[{ ...app.noteSnapshot(n.id)!, archived: true, fieldTimes: { archived: t + 60_000 } }],
			[{ ...app.tagSnapshot(tag.id)!, name: 'y', changedAt: t + 60_000 }]
		);
		t += 1000;
		app.answer(n.id, 'restore');
		app.renameTag(tag.id, 'z');
		expect(app.notes[0].fieldTimes.archived).toBe(t + 59_001);
		expect(app.tags[0].changedAt).toBe(t + 59_001);
	});

	it('deleting a tag leaves a dirty key for it', async () => {
		const repo = await freshRepo();
		const app = await setup(repo);
		const tag = app.addTag({ name: 'x' });
		await app.flush();
		await repo.clearDirty(`tag:${tag.id}`, Infinity);
		app.deleteTags([tag.id]);
		await app.flush();
		expect(await repo.getTag(tag.id)).toBeUndefined();
		expect(await repo.outbox()).toContain(`tag:${tag.id}`);
	});

	it('editing content marks content, organising does not', async () => {
		const repo = await freshRepo();
		const app = await setup(repo);
		const n = app.createNote();
		await app.flush();
		expect(await repo.outbox()).toEqual([`note:${n.id}`]);
		app.editContent(n.id, { content: 'hi' });
		await app.flush();
		expect((await repo.outbox()).sort()).toEqual([`content:${n.id}`, `note:${n.id}`]);
		await repo.clearDirty(`content:${n.id}`, Infinity);
		app.answer(n.id, 'letGo');
		await app.flush();
		expect(await repo.outbox()).not.toContain(`content:${n.id}`);
		expect(app.notes[0].fieldTimes.archived).toBe(t);
	});

	it('conflict is stamped but not undone', async () => {
		const app = await setup();
		const n = app.createNote();
		(app as unknown as { patch(id: string, p: object): void }).patch(n.id, { conflict: 'v1' });
		expect(app.notes[0].fieldTimes.conflict).toBe(t);
		app.answer(n.id, 'letGo');
		app.undo();
		expect(app.notes[0].conflict).toBe('v1');
	});

	it('init falls back to memory when IndexedDB fails', async () => {
		const app = new AppState();
		await bootApp(app, () => Promise.reject(new Error('blocked')), clock);
		expect(app.toast?.text).toBe('Not saved');
		const n = app.createNote();
		app.editContent(n.id, { content: 'works' });
		await app.flush();
		expect(app.notes[0].content).toBe('works');
		expect(app.toast?.text).toBe('Not saved');
	});

	it('sync status starts off', async () => {
		const app = await setup();
		expect(app.sync.status).toBe('off');
	});

	it('applyRemote swaps in items without history, outbox or restamping', async () => {
		const repo = await freshRepo();
		const app = await setup(repo);
		const n = app.createNote();
		app.editContent(n.id, { content: 'local' });
		const tag = app.addTag({ name: 'old' });
		const gone = app.addTag({ name: 'gone' });
		await app.flush();
		for (const k of await repo.outbox()) await repo.clearDirty(k, Infinity);
		const canUndo = app.canUndo;
		t += 1000;
		const remote = { ...newNote(n.id, 5), content: 'remote', editedAt: 7, fieldTimes: { tags: 3 } };
		const added = { ...newNote('other', 5), content: 'new' };
		const kept = await app.applyRemote(
			[remote, added],
			[
				{ ...plainCopy(tag), name: 'new', changedAt: 9 },
				{ id: gone.id, deleted: true }
			]
		);
		expect(kept).toEqual([]);
		expect(app.notes.find((x) => x.id === n.id)).toEqual(remote);
		expect(app.notes.find((x) => x.id === 'other')?.content).toBe('new');
		expect(app.tags.map((x) => [x.name, x.changedAt])).toEqual([['new', 9]]);
		expect(app.canUndo).toBe(canUndo);
		expect(await repo.outbox()).toEqual([]);
		expect(await repo.getNote(n.id)).toEqual(remote);
		expect(await repo.getTag(gone.id)).toBeUndefined();
		expect((await repo.getTag(tag.id))?.name).toBe('new');
	});

	it('applyRemote with notes only keeps the same tags array', async () => {
		const app = await setup();
		app.addTag({ name: 'kept' });
		await app.flush();
		const before = app.tags;
		await app.applyRemote([{ ...newNote('other', 5), content: 'remote' }], []);
		expect(app.tags).toBe(before);
		await app.applyRemote([], []);
		expect(app.tags).toBe(before);
	});

	it('applyRemote swaps in a new tags array when tags arrive', async () => {
		const app = await setup();
		const tag = app.addTag({ name: 'old' });
		await app.flush();
		const before = app.tags;
		await app.applyRemote([], [{ ...plainCopy(tag), name: 'new', changedAt: 9 }]);
		expect(app.tags).not.toBe(before);
		expect(before.map((x) => x.name)).toEqual(['old']);
	});

	it('applyRemote leaves a note with a pending save on screen and dirty', async () => {
		const repo = await freshRepo();
		const app = await setup(repo);
		const n = app.createNote();
		app.editContent(n.id, { content: 'typing' });
		const kept = await app.applyRemote([{ ...newNote(n.id, 5), content: 'remote' }], []);
		expect(kept).toEqual([n.id]);
		expect(app.notes[0].content).toBe('typing');
		await app.flush();
		expect(await repo.outbox()).toContain(`content:${n.id}`);
		expect((await repo.getNote(n.id))?.content).toBe('typing');
	});
});

describe('conversion', () => {
	it('convert writes a conversion version', async () => {
		const repo = await freshRepo();
		const app = await setup(repo);
		const n = app.createNote();
		app.editContent(n.id, { content: '# A\nb', title: 'T' });
		app.convert(n.id, 'rich');
		await app.flush();
		expect(app.notes[0].type).toBe('rich');
		expect(JSON.parse(app.notes[0].content).type).toBe('doc');
		const [v] = await repo.versionsOf(n.id);
		expect(v).toMatchObject({ kind: 'conversion', type: 'plain', title: 'T', content: '# A\nb' });
	});

	it('a blank note converts without a version', async () => {
		const repo = await freshRepo();
		const app = await setup(repo);
		const n = app.createNote();
		app.convert(n.id, 'rich');
		await app.flush();
		expect(app.notes[0].type).toBe('rich');
		expect(await repo.versionsOf(n.id)).toEqual([]);
	});

	it('given content overrides the computed one', async () => {
		const app = await setup();
		const n = app.createNote();
		app.editContent(n.id, { content: 'x' });
		app.convert(n.id, 'rich', { content: '{"type":"doc"}' });
		expect(app.notes[0].content).toBe('{"type":"doc"}');
	});

	it('undoConversion restores exactly, and converting shows no toast', async () => {
		const app = await setup();
		const n = app.createNote();
		app.editContent(n.id, { content: 'hello\n# ', title: 'T' });
		app.convert(n.id, 'rich');
		expect(app.toast).toBe(null);
		expect(app.undoConversion(n.id)).toBe(true);
		expect(app.notes[0]).toMatchObject({ type: 'plain', title: 'T', content: 'hello\n# ' });
	});

	it('undoConversion after typing does nothing', async () => {
		const app = await setup();
		const n = app.createNote();
		app.editContent(n.id, { content: 'a' });
		app.convert(n.id, 'rich');
		const typed = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] });
		app.editContent(n.id, { content: typed });
		expect(app.undoConversion(n.id)).toBe(false);
		expect(app.notes[0]).toMatchObject({ type: 'rich', content: typed });
	});

	it('undoConversion false once edited', async () => {
		const app = await setup();
		const n = app.createNote();
		app.editContent(n.id, { content: 'a' });
		expect(app.undoConversion(n.id)).toBe(false);
		app.convert(n.id, 'rich');
		app.editContent(n.id, { title: 'renamed' });
		expect(app.undoConversion(n.id)).toBe(false);
		expect(app.notes[0].type).toBe('rich');
	});

	it("undo first takes in the open board's unsaved change", async () => {
		const app = await setup();
		const n = app.createNote();
		app.editContent(n.id, { content: 'a' });
		app.convert(n.id, 'whiteboard');
		const moved = JSON.stringify({ board: 1, seed: [] });
		const flush = () => app.editContent(n.id, { content: moved });
		setEditor({ noteId: n.id, kind: 'board', flush } as unknown as EditorHandle);
		try {
			app.undoConversion(n.id);
		} finally {
			setEditor(null);
		}
		expect(app.notes[0]).toMatchObject({ type: 'whiteboard', content: moved });
	});

	it('undoConversion restores once', async () => {
		const app = await setup();
		const n = app.createNote();
		app.editContent(n.id, { content: 'a' });
		app.convert(n.id, 'rich');
		expect(app.undoConversion(n.id)).toBe(true);
		expect(app.notes[0]).toMatchObject({ type: 'plain', content: 'a' });
		expect(app.toast).toBe(null);
		expect(app.undoConversion(n.id)).toBe(false);
	});
});

describe('several notes at once', () => {
	async function three() {
		const app = await setup();
		const ids: string[] = [];
		for (const c of ['a', 'b', 'c']) {
			const n = app.createNote();
			app.editContent(n.id, { content: c });
			ids.push(n.id);
		}
		return { app, ids };
	}
	const byId = (app: AppState, id: string) => app.notes.find((n) => n.id === id)!;

	it('answerMany archives all, one undo restores all', async () => {
		const { app, ids } = await three();
		app.answerMany(ids, 'letGo');
		expect(ids.every((id) => byId(app, id).archived)).toBe(true);
		app.undo();
		expect(ids.every((id) => !byId(app, id).archived)).toBe(true);
		expect(app.canUndo).toBe(false);
		app.answerMany(ids, 'letGo');
		app.answerMany(ids, 'restore');
		expect(ids.every((id) => !byId(app, id).archived)).toBe(true);
	});

	it('tagMany adds then removes', async () => {
		const { app, ids } = await three();
		const x = app.addTag({ name: 'x' });
		app.toggleTag(ids[0], x.id);
		app.tagMany(ids, x.id);
		expect(ids.map((id) => byId(app, id).tags)).toEqual([[x.id], [x.id], [x.id]]);
		app.tagMany(ids, x.id);
		expect(ids.map((id) => byId(app, id).tags)).toEqual([[], [], []]);
		app.undo();
		expect(ids.map((id) => byId(app, id).tags)).toEqual([[x.id], [x.id], [x.id]]);
		app.undo();
		expect(byId(app, ids[0]).tags).toEqual([x.id]);
		expect(byId(app, ids[1]).tags).toEqual([]);
	});

	it('tagMany on a parent counts only notes carrying it', async () => {
		const { app, ids } = await three();
		const a = app.addTag({ name: 'a' });
		const b = app.addTag({ name: 'b', parent: a.id });
		for (const id of ids) app.toggleTag(id, b.id);
		app.tagMany(ids, a.id);
		expect(ids.map((id) => byId(app, id).tags)).toEqual([
			[b.id, a.id],
			[b.id, a.id],
			[b.id, a.id]
		]);
	});

	it('untagMany moves all to the Stream in one step', async () => {
		const { app, ids } = await three();
		const x = app.addTag({ name: 'x' });
		app.tagMany(ids, x.id);
		app.untagMany(ids);
		expect(ids.every((id) => byId(app, id).tags.length === 0)).toBe(true);
		app.undo();
		expect(ids.every((id) => byId(app, id).tags[0] === x.id)).toBe(true);
	});

	it('reorderMany keeps relative order between neighbours', async () => {
		const { app, ids } = await three();
		const d = app.createNote();
		app.editContent(d.id, { content: 'd' });
		const e = app.createNote();
		app.editContent(e.id, { content: 'e' });
		const [a, b, c] = ids;
		const set = (id: string, o: number) => (byId(app, id).order = o);
		set(a, 50);
		set(d.id, 40);
		set(b, 30);
		set(e.id, 20);
		set(c, 10);
		// a and c go between d and b; a stays above c
		app.reorderMany([c, a], d.id, b);
		expect(byId(app, a).order).toBeCloseTo(40 - 10 / 3);
		expect(byId(app, c).order).toBeCloseTo(40 - 20 / 3);
		app.undo();
		expect([byId(app, a).order, byId(app, c).order]).toEqual([50, 10]);
		// to the top, and to the bottom
		app.reorderMany([c, a], null, d.id);
		expect([byId(app, a).order, byId(app, c).order]).toEqual([42, 41]);
		app.reorderMany([c, a], e.id, null);
		expect([byId(app, a).order, byId(app, c).order]).toEqual([19, 18]);
	});

	it('sendMany unsnoozes, archives or trashes the notes it fits, as one step and no toast', async () => {
		const app = await setup();
		const a = app.createNote();
		app.editContent(a.id, { content: 'a' });
		const b = app.createNote();
		app.editContent(b.id, { content: 'b' });
		app.snoozeUntil(a.id, t + 5 * DAY);
		app.toast = null;
		t += 1000;
		app.sendMany([a.id, b.id], 'unsnooze');
		const byIdOf = (id: string) => app.notes.find((n) => n.id === id)!;
		expect(byIdOf(a.id).triage).toBe('now');
		expect(byIdOf(a.id).triageDue).toBe(morningAfter(t));
		// b was not snoozed: left as it was
		expect(byIdOf(b.id).triage).not.toBe('now');
		expect(app.toast).toBe(null);
		app.sendMany([a.id, b.id], 'archive');
		expect([byIdOf(a.id).archived, byIdOf(b.id).archived]).toEqual([true, true]);
		app.sendMany([a.id], 'trash');
		expect(byIdOf(a.id).trashedAt).toBe(t);
		expect(app.toast).toBe(null);
		app.undo();
		expect(byIdOf(a.id).trashedAt).toBe(null);
		app.undo();
		expect([byIdOf(a.id).archived, byIdOf(b.id).archived]).toEqual([false, false]);
		app.undo();
		expect(byIdOf(a.id).triage).toBe('on');
	});

	it('sendMany pins and unpins the live notes, as one step', async () => {
		const app = await setup();
		const a = app.createNote();
		app.editContent(a.id, { content: 'a' });
		const b = app.createNote();
		app.editContent(b.id, { content: 'b' });
		const pinned = () => app.notes.map((n) => [n.id, n.pinned]).sort();
		app.sendMany([a.id, b.id], 'pin');
		expect(pinned()).toEqual(
			[
				[a.id, true],
				[b.id, true]
			].sort()
		);
		app.sendMany([a.id], 'unpin');
		expect(app.notes.find((n) => n.id === a.id)!.pinned).toBe(false);
		app.undo();
		expect(app.notes.find((n) => n.id === a.id)!.pinned).toBe(true);
	});
});

describe('Claude', () => {
	it('setForClaude marks live notes, one history step', async () => {
		const app = await setup();
		const ids = ['a', 'b', 'c'].map((text) => {
			const n = app.createNote();
			app.editContent(n.id, { content: text });
			return n.id;
		});
		app.answer(ids[2], 'letGo');
		const edited = app.notes.map((n) => n.editedAt);
		app.toast = null;
		t += 10;
		app.setForClaude(ids, true);
		const byId = (id: string) => app.notes.find((n) => n.id === id)!;
		expect(ids.map((id) => byId(id).forClaude)).toEqual([true, true, false]);
		expect(byId(ids[0]).fieldTimes.forClaude).toBe(t);
		expect(app.notes.map((n) => n.editedAt)).toEqual(edited);
		expect(app.toast).toBeNull();
		app.undo();
		expect(ids.map((id) => byId(id).forClaude)).toEqual([false, false, false]);
		expect(byId(ids[2]).archived).toBe(true);
		app.redo();
		app.setForClaude(ids[0], false);
		expect(byId(ids[0]).forClaude).toBe(false);
		expect(byId(ids[1]).forClaude).toBe(true);
	});

	it('applyClaude reply is undoable', async () => {
		const app = await setup();
		const n = app.createNote();
		app.editContent(n.id, { content: 'hello' });
		app.setForClaude(n.id, true);
		await app.flush();
		t += 10;
		const createdAt = t;
		t += 10;
		const { edited } = app.applyClaude([
			{ id: 'i1', kind: 'finish', noteId: n.id, payload: { text: 'done' }, createdAt }
		]);
		const note = () => app.notes.find((x) => x.id === n.id)!;
		expect(note().content).toBe('hello\n\nClaude: done');
		expect(note().archived).toBe(true);
		expect(note().forClaude).toBe(false);
		expect(edited).toEqual({ [n.id]: t });
		expect(note().editedAt).toBe(t);
		await app.flush();
		// organising comes back with one Undo
		expect(app.undo()).toBe(true);
		expect(note().archived).toBe(false);
		expect(note().forClaude).toBe(true);
		// the text from before is kept in History
		const kept = (await app.localVersions(n.id)).find((v) => v.content === 'hello');
		expect(kept).toBeDefined();
		await app.restoreVersion(kept!);
		expect(note().content).toBe('hello');
	});

	it('applyClaude judges each item against the note from before the batch', async () => {
		const app = await setup();
		const n = app.createNote();
		app.editContent(n.id, { content: 'x' });
		app.setForClaude(n.id, true);
		t += 10;
		const at = t;
		t += 10;
		app.applyClaude([
			{ id: 'i1', kind: 'reply', noteId: n.id, payload: { text: 'one' }, createdAt: at },
			{ id: 'i2', kind: 'finish', noteId: n.id, payload: { text: 'two' }, createdAt: at }
		]);
		const note = app.notes.find((x) => x.id === n.id)!;
		expect(note.content).toBe('x\n\nClaude: one\n\nClaude: two');
		expect(note.archived).toBe(true);
	});

	it('applyClaude: Claude’s own reply is not taken for an edit; one of Vivian’s is', async () => {
		const app = await setup();
		const n = app.createNote();
		app.editContent(n.id, { content: 'x' });
		app.setForClaude(n.id, true);
		t += 10;
		const at = t;
		t += 10;
		const { edited } = app.applyClaude([
			{ id: 'i1', kind: 'reply', noteId: n.id, payload: { text: 'one' }, createdAt: at }
		]);
		t += 10;
		app.applyClaude(
			[{ id: 'i2', kind: 'snooze', noteId: n.id, payload: { until: '2030-01-02' }, createdAt: at }],
			{ edited }
		);
		const note = () => app.notes.find((x) => x.id === n.id)!;
		expect(note().triage).toBe('on');
		expect(note().forClaude).toBe(false);
		app.setForClaude(n.id, true);
		t += 10;
		app.editContent(n.id, { content: 'mine' });
		t += 10;
		app.applyClaude([{ id: 'i3', kind: 'finish', noteId: n.id, payload: {}, createdAt: at + 1 }], {
			edited
		});
		expect(note().archived).toBe(false);
	});

	it('applyClaude lands only on marked notes, or ones unmarked here within 7 days', async () => {
		const app = await setup();
		const ids = ['never', 'recent', 'long ago'].map((text) => {
			const n = app.createNote();
			app.editContent(n.id, { content: text });
			return n.id;
		});
		t += 10;
		const queued = t;
		const reply = (noteId: string) => ({
			id: `r-${noteId}`,
			kind: 'reply' as const,
			noteId,
			payload: { text: 'hi' },
			createdAt: queued
		});
		t += 8 * DAY;
		const unmarked = { [ids[1]]: t - 6 * DAY, [ids[2]]: t - 8 * DAY };
		app.applyClaude(ids.map(reply), { unmarked });
		expect(app.notes.map((n) => n.content)).toEqual(['never', 'recent\n\nClaude: hi', 'long ago']);
	});

	it('a reply queued after the unmark is dropped; one queued before still lands', async () => {
		const app = await setup();
		const n = app.createNote();
		app.editContent(n.id, { content: 'x' });
		const unmarkedAt = t;
		const item = (id: string, createdAt: number) => ({
			id,
			kind: 'reply' as const,
			noteId: n.id,
			payload: { text: id },
			createdAt
		});
		t += 3 * 60_000;
		const unmarked = { [n.id]: unmarkedAt };
		app.applyClaude([item('after', unmarkedAt + 2 * 60_000)], { unmarked });
		expect(app.notes[0].content).toBe('x');
		// within the minute allowed for clocks that disagree
		app.applyClaude([item('before', unmarkedAt - 1000), item('skew', unmarkedAt + 30_000)], {
			unmarked
		});
		expect(app.notes[0].content).toBe('x\n\nClaude: before\n\nClaude: skew');
	});

	it("an archived marked note's late reply follows the unmark rules", async () => {
		const app = await setup();
		const n = app.createNote();
		app.editContent(n.id, { content: 'x' });
		app.setForClaude(n.id, true);
		t += 10;
		const queued = t;
		t += 10;
		app.answer(n.id, 'letGo'); // archived, still marked
		const archivedAt = t;
		const reply = (id: string, createdAt: number) => ({
			id,
			kind: 'reply' as const,
			noteId: n.id,
			payload: { text: id },
			createdAt
		});
		t += 5 * 60_000;
		app.applyClaude([reply('late', archivedAt + 2 * 60_000), reply('early', queued)]);
		expect(app.notes[0].content).toBe('x\n\nClaude: early');
		t += 8 * DAY;
		app.applyClaude([reply('old', queued)]);
		expect(app.notes[0].content).toBe('x\n\nClaude: early');
	});

	it('a never-marked, recently archived note refuses inbox items', async () => {
		const app = await setup();
		const n = app.createNote();
		app.editContent(n.id, { content: 'x' });
		t += 10;
		const queued = t;
		t += 10;
		app.answer(n.id, 'letGo');
		t += 60_000;
		app.applyClaude([
			{ id: 'r', kind: 'reply', noteId: n.id, payload: { text: 'no' }, createdAt: queued }
		]);
		expect(app.notes[0].content).toBe('x');
	});

	it('applyClaude: one bad item does not stop the rest', async () => {
		const app = await setup();
		const n = app.createNote();
		app.editContent(n.id, { content: 'x' });
		app.setForClaude(n.id, true);
		const bad = { id: 'bad', kind: 'reply', noteId: n.id, payload: null, createdAt: t };
		const { failed } = app.applyClaude([
			bad as unknown as InboxItem,
			{ id: 'ok', kind: 'reply', noteId: n.id, payload: { text: 'fine' }, createdAt: t }
		]);
		expect(failed).toEqual(['bad']);
		expect(app.notes[0].content).toBe('x\n\nClaude: fine');
	});

	it('applyClaude makes a note Claude creates, without opening it', async () => {
		const app = await setup();
		app.applyClaude([
			{ id: 'i1', kind: 'create', noteId: null, payload: { title: 'T', body: 'B' }, createdAt: t }
		]);
		expect(app.notes).toHaveLength(1);
		expect(app.notes[0]).toMatchObject({ title: 'T', content: 'B', forClaude: false });
		expect(app.ui.currentId).toBeNull();
		expect(app.canUndo).toBe(false);
	});
});
