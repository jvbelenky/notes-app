import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDB } from 'idb';
import { defaultSync, openRepo, type Repo } from './idb';
import { memoryRepo } from './memory';
import type { Note, Tag, Version } from '../model/types';

let n = 0;
const uniqueName = () => `notes-test-${++n}`;

const note: Note = {
	id: 'n1',
	type: 'plain',
	content: 'hello',
	title: 'T',
	createdAt: 1,
	editedAt: 2,
	tags: ['t1'],
	order: 0,
	archived: false,
	pinned: false,
	forClaude: false,
	trashedAt: null,
	triage: 'new',
	triageDue: 0,
	snoozeStep: 0,
	deleted: false,
	conflict: null,
	fieldTimes: { tags: 3 }
};
const tag: Tag = {
	id: 't1',
	name: 'work',
	color: '#f00',
	parent: null,
	group: false,
	order: 0,
	x: null,
	y: null,
	changedAt: 0
};

afterEach(() => vi.restoreAllMocks());

describe('idb repo', () => {
	it('round-trips a note and a tag, and deletes a tag', async () => {
		const repo = await openRepo(uniqueName());
		await repo.putNote(note);
		await repo.putTag(tag);
		const all = await repo.loadAll();
		expect(all.notes).toEqual([note]);
		expect(all.tags).toEqual([tag]);
		await repo.deleteTag('t1');
		expect((await repo.loadAll()).tags).toEqual([]);
	});

	it('persists ui settings across reopen', async () => {
		const name = uniqueName();
		const a = await openRepo(name);
		await a.putUi('railWidth', 300);
		const b = await openRepo(name);
		expect((await b.loadAll()).ui).toEqual({ railWidth: 300 });
	});

	it('failed write keeps state and reports', async () => {
		const repo = await openRepo(uniqueName());
		await repo.putNote(note);
		const spy = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => {
			throw new Error('disk full');
		});
		await expect(repo.putNote({ ...note, content: 'changed' })).rejects.toThrow(/^Not saved$/);
		spy.mockRestore();
		expect((await repo.loadAll()).notes[0].content).toBe('hello');
	});

	it('steps aside for a newer version opened in another tab', async () => {
		const name = uniqueName();
		await openRepo(name);
		const reload = vi.fn();
		vi.stubGlobal('location', { reload });
		const newer = await Promise.race([
			openDB(name, 4),
			new Promise<null>((r) => setTimeout(() => r(null), 500))
		]);
		vi.unstubAllGlobals();
		expect(newer).not.toBeNull();
		expect(reload).toHaveBeenCalledOnce();
		newer?.close();
	});

	it('fails rather than waits while an older tab keeps the old version open', async () => {
		const name = uniqueName();
		const old = await openDB(name, 1, {
			upgrade(d) {
				d.createObjectStore('notes', { keyPath: 'id' });
				d.createObjectStore('tags', { keyPath: 'id' });
				d.createObjectStore('ui');
			}
		});
		const opened = await Promise.race([
			openRepo(name).then(
				() => 'opened',
				() => 'failed'
			),
			new Promise<string>((r) => setTimeout(() => r('hung'), 500))
		]);
		expect(opened).toBe('failed');
		old.close();
	});

	it('v1 data survives the upgrade and is all dirty', async () => {
		const name = uniqueName();
		const old = await openDB(name, 1, {
			upgrade(d) {
				d.createObjectStore('notes', { keyPath: 'id' });
				d.createObjectStore('tags', { keyPath: 'id' });
				d.createObjectStore('ui');
			}
		});
		const { conflict: _c, pinned: _p, ...v1note } = note;
		const { changedAt: _a, ...v1tag } = tag;
		await old.put('notes', v1note);
		await old.put('tags', v1tag);
		old.close();
		const repo = await openRepo(name);
		const all = await repo.loadAll();
		expect(all.notes).toEqual([note]);
		expect(all.tags).toEqual([tag]);
		expect((await repo.outbox()).sort()).toEqual(['note:n1', 'tag:t1']);
		expect(await repo.getNote('n1')).toEqual(note);
		expect(await repo.getTag('t1')).toEqual(tag);
	});

	it('the images not uploaded are found without reading the others', async () => {
		const repo = await openRepo(uniqueName());
		const img = (id: string, uploaded: boolean) => ({
			id,
			hash: `h${id}`,
			bytes: new ArrayBuffer(4),
			uploaded
		});
		await repo.putImage(img('a', true));
		await repo.putImage(img('b', false));
		const all = vi.spyOn(IDBObjectStore.prototype, 'getAll');
		const one = vi.spyOn(IDBObjectStore.prototype, 'get');
		expect((await repo.unuploadedImages()).map((i) => i.id)).toEqual(['b']);
		expect(await repo.hasImage('a')).toBe(true);
		expect(await repo.hasImage('z')).toBe(false);
		expect(all).not.toHaveBeenCalled();
		expect(one).not.toHaveBeenCalled();
	});
});

describe.each<[string, () => Promise<Repo>]>([
	['idb', () => openRepo(uniqueName())],
	['memory', async () => memoryRepo()]
])('repo contract: %s', (_name, open) => {
	it('writes mark the outbox', async () => {
		const repo = await open();
		await repo.putNote(note);
		await repo.putTag(tag);
		expect((await repo.outbox()).sort()).toEqual(['note:n1', 'tag:t1']);
		await repo.deleteTag('t1');
		expect(await repo.outbox()).toContain('tag:t1');
	});

	it('remote writes do not', async () => {
		const repo = await open();
		await repo.putNote(note, { remote: true });
		await repo.putTag(tag, { remote: true });
		await repo.deleteTag('t1', { remote: true });
		expect(await repo.outbox()).toEqual([]);
		expect((await repo.getNote('n1'))?.content).toBe('hello');
		expect(await repo.getTag('t1')).toBeUndefined();
	});

	it('clearDirty keeps a key written after the given time', async () => {
		const repo = await open();
		vi.spyOn(Date, 'now').mockReturnValue(1000);
		await repo.markDirty('note:n1');
		await repo.clearDirty('note:n1', 999);
		expect(await repo.outbox()).toEqual(['note:n1']);
		await repo.clearDirty('note:n1', 1001);
		expect(await repo.outbox()).toEqual([]);
	});

	it('a key marked again is not cleared by its old mark, whatever the clock does', async () => {
		const repo = await open();
		const now = vi.spyOn(Date, 'now').mockReturnValue(5000);
		await repo.markDirty('note:a');
		await repo.markDirty('note:b');
		await repo.putTag(tag);
		const marks = await repo.outboxMarks();
		now.mockReturnValue(1000); // the wall clock steps back
		await repo.markDirty('note:a');
		now.mockReturnValue(5000); // or two writes land in one millisecond
		await repo.putTag(tag);
		for (const [k, m] of marks) await repo.clearMark(k, m);
		expect((await repo.outbox()).sort()).toEqual(['note:a', 'tag:t1']);
		now.mockRestore();
	});

	it('a version given with a note is stored with it', async () => {
		const repo = await open();
		const v: Version = {
			id: 'v1',
			noteId: 'n1',
			createdAt: 1,
			kind: 'conflict',
			type: 'plain',
			title: '',
			content: 'other',
			dismissed: false
		};
		await repo.putNote(note, { remote: true, version: v });
		expect(await repo.versionsOf('n1')).toEqual([v]);
		expect(await repo.unpushedVersions()).toEqual([v]);
	});

	it('a write over other stored text keeps that text as a conflict', async () => {
		const repo = await open();
		await repo.putNote({ ...note, content: 'theirs', editedAt: 5 });
		const stored = await repo.putNote(
			{ ...note, content: 'mine', editedAt: 9 },
			{ content: true, over: { base: 2, edited: true, now: 100 } }
		);
		expect(stored.content).toBe('mine');
		const [v] = await repo.versionsOf('n1');
		expect(v).toMatchObject({ kind: 'conflict', content: 'theirs' });
		expect(stored.conflict).toBe(v.id);
		expect(await repo.getNote('n1')).toEqual(stored);
	});

	it('a remote write over other stored text keeps it, and marks the note to push', async () => {
		const repo = await open();
		await repo.putNote({ ...note, content: 'tab', editedAt: 5 });
		await repo.clearDirty('note:n1', Infinity);
		await repo.clearDirty('content:n1', Infinity);
		const stored = await repo.putNote(
			{ ...note, content: 'server', editedAt: 9 },
			{ remote: true, over: { base: 2, edited: true, now: 100 } }
		);
		expect(stored.content).toBe('server');
		expect((await repo.versionsOf('n1'))[0]).toMatchObject({ kind: 'conflict', content: 'tab' });
		expect(await repo.outbox()).toEqual(['note:n1']);
	});

	it('a remote write over what it read stays unmarked', async () => {
		const repo = await open();
		await repo.putNote({ ...note, editedAt: 2 }, { remote: true });
		await repo.putNote(
			{ ...note, content: 'server', editedAt: 9 },
			{ remote: true, over: { base: 2, edited: true, now: 100 } }
		);
		expect(await repo.outbox()).toEqual([]);
	});

	it('sync meta defaults, and round-trips a CryptoKey', async () => {
		const repo = await open();
		expect(await repo.getSync()).toEqual({
			cursor: 0,
			revs: {},
			agreed: {},
			sent: {},
			claude: { sent: {}, device: null, applied: {}, edited: {}, unmarked: {} },
			claudeLeft: [],
			claudeHold: false,
			token: null,
			key: null,
			state: 'off'
		});
		const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
			'encrypt',
			'decrypt'
		]);
		await repo.putSync({
			cursor: 5,
			revs: { a: 1 },
			agreed: { a: 2 },
			sent: { a: [3] },
			claude: { sent: { a: 'k' }, device: 'd', applied: { i: 1 }, edited: { a: 2 }, unmarked: {} },
			claudeLeft: [],
			claudeHold: false,
			token: 'tok',
			key,
			state: 'on'
		});
		const got = await repo.getSync();
		expect(got.cursor).toBe(5);
		expect(got.claude).toEqual({
			sent: { a: 'k' },
			device: 'd',
			applied: { i: 1 },
			edited: { a: 2 },
			unmarked: {}
		});
		expect(got.key).toBeInstanceOf(CryptoKey);
		expect(got.key?.algorithm).toEqual({ name: 'AES-GCM', length: 256 });
	});

	it('versions by note, newest first', async () => {
		const repo = await open();
		const v = (id: string, noteId: string, createdAt: number): Version => ({
			id,
			noteId,
			createdAt,
			kind: 'auto',
			type: 'plain',
			title: '',
			content: id,
			dismissed: false
		});
		await repo.putVersion(v('a', 'n1', 1));
		await repo.putVersion(v('b', 'n1', 3));
		await repo.putVersion(v('c', 'n2', 2));
		await repo.putVersion(v('d', 'n1', 2));
		expect((await repo.versionsOf('n1')).map((x) => x.id)).toEqual(['b', 'd', 'a']);
		expect(Object.keys((await repo.versionsOf('n1'))[0]).sort()).toEqual(
			Object.keys(v('x', 'n', 0)).sort()
		);
		expect((await repo.unpushedVersions()).map((x) => x.id).sort()).toEqual(['a', 'b', 'c', 'd']);
		await repo.markVersionPushed('b');
		expect((await repo.unpushedVersions()).map((x) => x.id).sort()).toEqual(['a', 'c', 'd']);
		await repo.deleteVersion('a');
		expect((await repo.versionsOf('n1')).map((x) => x.id)).toEqual(['b', 'd']);
	});

	it('a content write marks note and content together', async () => {
		const repo = await open();
		await repo.putNote(note, { content: true });
		expect((await repo.outbox()).sort()).toEqual(['content:n1', 'note:n1']);
	});

	it('sync meta is copied on read and write', async () => {
		const repo = await open();
		const m = await repo.getSync();
		m.revs.x = 1;
		expect((await repo.getSync()).revs).toEqual({});
		const mine = { ...(await repo.getSync()), revs: { a: 1 }, agreed: { a: 2 } };
		await repo.putSync(mine);
		mine.revs.a = 99;
		const got = await repo.getSync();
		got.agreed.a = 99;
		expect((await repo.getSync()).revs).toEqual({ a: 1 });
		expect((await repo.getSync()).agreed).toEqual({ a: 2 });
	});

	it('progress is saved only while sync is on with the same token', async () => {
		const repo = await open();
		const progress = {
			cursor: 7,
			revs: { 'note:a': 3 },
			agreed: { a: 4 },
			sent: { a: [5] },
			claude: { sent: { a: 'k' }, device: 'd', applied: {}, edited: {}, unmarked: {} },
			claudeLeft: [{ tokenHash: 'h', ids: ['x'], signOut: true }]
		};
		// off: nothing to save into
		expect(await repo.saveProgress(progress, 'tok')).toBe(false);
		expect(await repo.getSync()).toEqual(defaultSync());
		await repo.putSync({ ...defaultSync(), token: 'tok', state: 'on' });
		expect(await repo.saveProgress(progress, 'other')).toBe(false);
		expect((await repo.getSync()).cursor).toBe(0);
		expect(await repo.saveProgress(progress, 'tok')).toBe(true);
		progress.revs['note:a'] = 99;
		progress.claude.sent.a = 'changed';
		expect(await repo.getSync()).toEqual({
			...defaultSync(),
			token: 'tok',
			state: 'on',
			cursor: 7,
			revs: { 'note:a': 3 },
			agreed: { a: 4 },
			sent: { a: [5] },
			claude: { sent: { a: 'k' }, device: 'd', applied: {}, edited: {}, unmarked: {} },
			claudeLeft: [{ tokenHash: 'h', ids: ['x'], signOut: true }]
		});
	});

	it('images: uploaded ones leave the unuploaded list; hasImage', async () => {
		const repo = await open();
		const img = { id: 'i1', hash: 'h', bytes: new ArrayBuffer(2), uploaded: false };
		await repo.putImage(img);
		expect(await repo.unuploadedImages()).toEqual([img]);
		expect(await repo.getImage('i1')).toEqual(img);
		await repo.markImageUploaded('i1');
		expect(await repo.unuploadedImages()).toEqual([]);
		expect(await repo.getImage('i1')).toEqual({ ...img, uploaded: true });
		expect(await repo.hasImage('i1')).toBe(true);
		expect(await repo.hasImage('i2')).toBe(false);
	});

	it('lists come back in key order', async () => {
		const repo = await open();
		await repo.putNote({ ...note, id: 'b' });
		await repo.putNote({ ...note, id: 'a' });
		expect((await repo.loadAll()).notes.map((n) => n.id)).toEqual(['a', 'b']);
		expect(await repo.outbox()).toEqual(['note:a', 'note:b']);
	});
});
