import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../state/app.svelte';
import { memoryRepo } from '../db/memory';
import { defaultSync, type Repo } from '../db/idb';
import { open, openBytes, sealBytes } from './crypto';
import { onImageArrived } from '../images/store';
import { createEngine, type Engine, type EngineDeps } from './engine';
import { fakeServer, type FakeServer } from './fakeServer';
import { httpTransport, Offline, Refused, Rejected, type Transport } from './client';
import { setEditor, type EditorHandle } from '../ui/editorHandle';
import { DAY } from '../model/lifecycle';
import { seedContent } from '../model/board';
import { fromPlain } from '../model/rich';

const TOKEN = 'token';
let key: CryptoKey;
let server: FakeServer;
let t = 1_000_000;
const clock = () => t;

interface Device {
	app: AppState;
	repo: Repo;
	engine: Engine;
	transport: Transport;
}

async function device(
	transport?: Transport,
	now: () => number = clock,
	extra: Partial<EngineDeps> = {}
): Promise<Device> {
	const repo = memoryRepo();
	await repo.putSync({ ...defaultSync(), token: TOKEN, key, state: 'on' });
	const app = new AppState();
	await app.init(repo, now);
	transport ??= server.connect(TOKEN);
	const engine = createEngine({ repo, transport, key, token: TOKEN, app, now, ...extra });
	return { app, repo, engine, transport };
}

/** Saves what is typed, then runs each device in turn. */
async function sync(...ds: Device[]) {
	for (const d of ds) {
		await d.app.flush();
		// outbox times and the push start are Date.now(): keep them apart
		await new Promise((r) => setTimeout(r, 2));
		await d.engine.run();
	}
}

const noteOf = (d: Device, id: string) => d.app.notes.find((n) => n.id === id);

/** A transport that can be switched to throw, counting calls. */
function flaky(inner: Transport) {
	const ctl = { fail: null as Error | null, calls: 0 };
	const wrap =
		<A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
		async (...a: A): Promise<R> => {
			ctl.calls++;
			if (ctl.fail) throw ctl.fail;
			return f(...a);
		};
	const transport: Transport = {
		...inner,
		claim: wrap(inner.claim),
		pull: wrap(inner.pull),
		push: wrap(inner.push),
		putVersions: wrap(inner.putVersions),
		versions: wrap(inner.versions),
		dismiss: wrap(inner.dismiss),
		putImage: wrap(inner.putImage),
		getImage: wrap(inner.getImage)
	};
	return { transport, ctl };
}

beforeAll(async () => {
	key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
		'encrypt',
		'decrypt'
	]);
});

beforeEach(async () => {
	t = 1_000_000;
	server = fakeServer({ pageSize: 2 });
	await server.connect(TOKEN).claim(TOKEN);
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('sync engine', () => {
	it('a note typed on A shows on B after both run', async () => {
		const a = await device();
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'hello' });
		await sync(a, b);
		expect(noteOf(b, n.id)?.content).toBe('hello');
		expect(await a.repo.outbox()).toEqual([]);
		expect(await b.repo.outbox()).toEqual([]);
		expect(a.app.sync.status).toBe('idle');
		expect(b.app.sync.status).toBe('idle');
		const row = server.items.get(`note:${n.id}`)!;
		expect(await open(key, 'note', n.id, row.blob!)).toMatchObject({
			content: 'hello',
			deleted: false
		});
	});

	it('a tag made on A shows on B after both run', async () => {
		const a = await device();
		const b = await device();
		const tag = a.app.addTag({ name: 'work' });
		await sync(a, b);
		expect(b.app.tags.map((x) => [x.id, x.name])).toEqual([[tag.id, 'work']]);
		expect(await b.repo.getTag(tag.id)).toMatchObject({ name: 'work' });
	});

	it('a retag on A shows on B after both run', async () => {
		const a = await device();
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'x' });
		const tag = a.app.addTag({ name: 'work' });
		await sync(a, b);
		t += 1000;
		a.app.toggleTag(n.id, tag.id);
		await sync(a, b);
		expect(noteOf(b, n.id)?.tags).toEqual([tag.id]);
	});

	it('a pin on A shows on B, and an unpin on B goes back to A', async () => {
		const a = await device();
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'x' });
		await sync(a, b);
		t += 1000;
		a.app.setPinned(n.id, true);
		await sync(a, b);
		expect(noteOf(b, n.id)?.pinned).toBe(true);
		expect(noteOf(b, n.id)?.editedAt).toBe(noteOf(a, n.id)?.editedAt);
		t += 1000;
		b.app.setPinned(n.id, false);
		await sync(b, a);
		expect(noteOf(a, n.id)?.pinned).toBe(false);
	});

	it('a pin on A and typing on B both land, with no conflict', async () => {
		const a = await device();
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'x' });
		await sync(a, b);
		t += 1000;
		a.app.setPinned(n.id, true);
		b.app.editContent(n.id, { content: 'typed on b' });
		await sync(a, b, a);
		for (const d of [a, b])
			expect(noteOf(d, n.id)).toMatchObject({
				pinned: true,
				content: 'typed on b',
				conflict: null
			});
	});

	it('an archive on A shows on B after both run', async () => {
		const a = await device();
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'x' });
		await sync(a, b);
		t += 1000;
		a.app.answer(n.id, 'letGo');
		await sync(a, b);
		expect(noteOf(b, n.id)?.archived).toBe(true);
	});

	it('a delete-for-good on A shows on B after both run', async () => {
		const a = await device();
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'x' });
		await sync(a, b);
		t += 1000;
		a.app.answer(n.id, 'deleteForGood');
		await sync(a, b);
		expect(noteOf(b, n.id)?.deleted).toBe(true);
		expect((await b.repo.getNote(n.id))?.deleted).toBe(true);
		expect(server.items.get(`note:${n.id}`)).toMatchObject({ deleted: true });
	});

	it('a tag deleted on A goes from B', async () => {
		const a = await device();
		const b = await device();
		const tag = a.app.addTag({ name: 'work' });
		await sync(a, b);
		t += 1000;
		a.app.deleteTags([tag.id]);
		await sync(a, b);
		expect(b.app.tags).toEqual([]);
		expect(await b.repo.getTag(tag.id)).toBeUndefined();
		expect(server.items.get(`tag:${tag.id}`)).toMatchObject({ deleted: true });
	});

	it('concurrent content edits leave one conflict version on the server', async () => {
		const a = await device();
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'base' });
		await sync(a, b);
		t += 1000;
		a.app.editContent(n.id, { content: 'from A' });
		t += 1000;
		b.app.editContent(n.id, { content: 'from B' });
		await sync(a, b, a);
		const vs = server.versionsOf(n.id);
		expect(vs).toHaveLength(1);
		expect(vs[0].kind).toBe('conflict');
		const lost = await open<{ content: string }>(key, 'version', vs[0].id, vs[0].blob);
		expect(lost.content).toBe('from A');
		for (const d of [a, b]) {
			expect(noteOf(d, n.id)?.content).toBe('from B');
			expect(noteOf(d, n.id)?.conflict).toBe(vs[0].id);
		}
		expect(await b.repo.unpushedVersions()).toEqual([]);
		expect(await a.repo.outbox()).toEqual([]);
		expect(await b.repo.outbox()).toEqual([]);
	});

	it('blank new notes are not pushed', async () => {
		const a = await device();
		a.app.createNote();
		await sync(a);
		expect(server.items.size).toBe(0);
		expect(a.app.sync.status).toBe('idle');
	});

	it('a pull does not touch undo', async () => {
		const a = await device();
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'x' });
		const tag = a.app.addTag({ name: 'work' });
		await sync(a);
		expect(b.app.canUndo).toBe(false);
		await sync(b);
		expect(noteOf(b, n.id)).toBeDefined();
		expect(b.app.canUndo).toBe(false);
		b.app.answer(n.id, 'letGo');
		t += 1000;
		a.app.toggleTag(n.id, tag.id);
		await sync(a, b);
		expect(noteOf(b, n.id)?.tags).toEqual([tag.id]);
		expect(b.app.canUndo).toBe(true);
		b.app.undo();
		expect(noteOf(b, n.id)?.archived).toBe(false);
		expect(b.app.canUndo).toBe(false);
	});

	it('remote content for the open note keeps local unsaved typing', async () => {
		const a = await device();
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'base' });
		await sync(a, b);
		t += 1000;
		a.app.editContent(n.id, { content: 'from A' });
		await sync(a);
		t += 1000;
		b.app.editContent(n.id, { content: 'typing on B' });
		await new Promise((r) => setTimeout(r, 2));
		await b.engine.run(); // no flush: the save is still pending
		expect(noteOf(b, n.id)?.content).toBe('typing on B');
		await b.app.flush();
		expect(await b.repo.outbox()).toContain(`content:${n.id}`);
		await sync(b, a);
		// both edits survive: the newer on the note, the other as a conflict version
		for (const d of [a, b]) expect(noteOf(d, n.id)?.content).toBe('typing on B');
		const vs = server.versionsOf(n.id);
		expect(vs).toHaveLength(1);
		expect((await open<{ content: string }>(key, 'version', vs[0].id, vs[0].blob)).content).toBe(
			'from A'
		);
	});

	it("an open board's change still in its save wait is kept, the remote as a conflict", async () => {
		const a = await device();
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'base' });
		await sync(a, b);
		t += 1000;
		a.app.editContent(n.id, { content: 'from A' });
		await sync(a);
		t += 1000;
		// B's board has a move it has not written yet
		let unsaved = true;
		const flush = () => {
			if (unsaved) b.app.editContent(n.id, { content: 'moved on B' });
			unsaved = false;
		};
		setEditor({ noteId: n.id, kind: 'board', flush } as unknown as EditorHandle);
		try {
			await b.engine.run();
		} finally {
			setEditor(null);
		}
		expect(noteOf(b, n.id)?.content).toBe('moved on B');
		await sync(b, a);
		expect(noteOf(a, n.id)?.content).toBe('moved on B');
		const vs = server.versionsOf(n.id);
		expect(vs).toHaveLength(1);
		expect((await open<{ content: string }>(key, 'version', vs[0].id, vs[0].blob)).content).toBe(
			'from A'
		);
	});

	it('offline then online', async () => {
		const { transport, ctl } = flaky(server.connect(TOKEN));
		const a = await device(transport);
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'x' });
		ctl.fail = new Offline();
		await sync(a);
		expect(a.app.sync.status).toBe('offline');
		expect(await a.repo.outbox()).toEqual([`content:${n.id}`, `note:${n.id}`]);
		ctl.fail = null;
		await sync(a);
		expect(a.app.sync.status).toBe('idle');
		expect(await a.repo.outbox()).toEqual([]);
		expect(server.items.has(`note:${n.id}`)).toBe(true);
	});

	it('refused token stops sync and keeps local data', async () => {
		const { transport, ctl } = flaky(server.connect('wrong'));
		const a = await device(transport);
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'kept' });
		await a.app.flush();
		await new Promise((r) => setTimeout(r, 2));
		vi.useFakeTimers();
		await a.engine.start();
		expect(a.app.sync.status).toBe('refused');
		const calls = ctl.calls;
		a.engine.poke();
		await vi.advanceTimersByTimeAsync(10 * 60_000);
		expect(ctl.calls).toBe(calls);
		expect(a.app.notes.map((x) => x.content)).toEqual(['kept']);
		expect((await a.repo.getNote(n.id))?.content).toBe('kept');
		expect(await a.repo.outbox()).toContain(`note:${n.id}`);
		a.engine.stop();
	});

	it('once stopped, a run in flight leaves the status alone and none follows', async () => {
		let release = () => {};
		const gate = new Promise<void>((r) => (release = r));
		const inner = server.connect(TOKEN);
		const { transport, ctl } = flaky({
			...inner,
			pull: async (since) => {
				await gate;
				return inner.pull(since);
			}
		});
		const a = await device(transport);
		const started = a.engine.start();
		await new Promise((r) => setTimeout(r, 5));
		a.engine.poke();
		void a.engine.run();
		a.engine.stop();
		a.app.sync.status = 'off';
		const calls = ctl.calls;
		release();
		await started;
		expect(a.app.sync.status).toBe('off');
		expect(ctl.calls).toBe(calls);
	});

	it('runs every minute while the page is hidden too', async () => {
		vi.stubGlobal('document', {
			visibilityState: 'hidden',
			addEventListener() {},
			removeEventListener() {}
		});
		const { transport, ctl } = flaky(server.connect(TOKEN));
		const a = await device(transport);
		vi.useFakeTimers();
		await a.engine.start();
		const first = ctl.calls;
		await vi.advanceTimersByTimeAsync(60_000);
		expect(ctl.calls).toBeGreaterThan(first);
		a.engine.stop();
		vi.unstubAllGlobals();
	});

	it('after a failure retries at 5 s, doubling', async () => {
		const { transport, ctl } = flaky(server.connect(TOKEN));
		const a = await device(transport);
		ctl.fail = new Offline();
		vi.useFakeTimers();
		await a.engine.start();
		const first = ctl.calls;
		await vi.advanceTimersByTimeAsync(4_900);
		expect(ctl.calls).toBe(first);
		await vi.advanceTimersByTimeAsync(200);
		expect(ctl.calls).toBe(first + 1);
		await vi.advanceTimersByTimeAsync(9_800);
		expect(ctl.calls).toBe(first + 1);
		ctl.fail = null;
		await vi.advanceTimersByTimeAsync(200);
		expect(a.app.sync.status).toBe('idle');
		a.engine.stop();
	});

	it('poke runs 2 s after the last local write', async () => {
		const { transport, ctl } = flaky(server.connect(TOKEN));
		const a = await device(transport);
		vi.useFakeTimers();
		await a.engine.start();
		const first = ctl.calls;
		a.engine.poke();
		await vi.advanceTimersByTimeAsync(1_500);
		a.engine.poke();
		await vi.advanceTimersByTimeAsync(1_500);
		expect(ctl.calls).toBe(first);
		await vi.advanceTimersByTimeAsync(600);
		expect(ctl.calls).toBeGreaterThan(first);
		a.engine.stop();
	});

	it('a push that fails after committing some items is retried whole', async () => {
		const a = await device();
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'x' });
		const tag = a.app.addTag({ name: 'work' });
		server.failPushAfter = 1;
		await sync(a);
		expect(a.app.sync.status).toBe('offline');
		await sync(a, b);
		expect(a.app.sync.status).toBe('idle');
		expect(await a.repo.outbox()).toEqual([]);
		expect(noteOf(a, n.id)?.conflict).toBe(null);
		expect(server.versionsOf(n.id)).toEqual([]);
		expect(noteOf(b, n.id)?.content).toBe('x');
		expect(b.app.tags.map((x) => x.id)).toEqual([tag.id]);
	});

	it('typing saved while a push is in flight is not lost to a refused push', async () => {
		const gate = { open: () => {}, reached: () => {} };
		const reached = new Promise<void>((r) => (gate.reached = r));
		const inner = server.connect(TOKEN);
		let slow = false;
		const transport: Transport = {
			...inner,
			async push(items) {
				if (slow) {
					slow = false;
					gate.reached();
					await new Promise<void>((r) => (gate.open = r));
				}
				return inner.push(items);
			}
		};
		const a = await device(transport);
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'base' });
		const tag = a.app.addTag({ name: 'work' });
		await sync(a, b);
		t += 1000;
		b.app.editContent(n.id, { content: 'from B' });
		await sync(b);
		t += 1000;
		a.app.toggleTag(n.id, tag.id); // dirty for metadata only
		await a.app.flush();
		await new Promise((r) => setTimeout(r, 2));
		slow = true;
		const running = a.engine.run();
		await reached;
		t += 1000;
		a.app.editContent(n.id, { content: 'typed on A' });
		await a.app.flush(); // the save lands while the push is in flight
		gate.open();
		await running;
		await sync(a, b);
		for (const d of [a, b]) expect(noteOf(d, n.id)?.content).toBe('typed on A');
		const vs = server.versionsOf(n.id);
		expect(vs).toHaveLength(1);
		expect((await open<{ content: string }>(key, 'version', vs[0].id, vs[0].blob)).content).toBe(
			'from B'
		);
		expect(noteOf(b, n.id)?.tags).toEqual([tag.id]);
	});

	it('a push whose answer was lost, then more typing, is not a conflict with itself', async () => {
		const a = await device();
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'base' });
		await sync(a, b);
		t += 1000;
		a.app.editContent(n.id, { content: 'first' });
		server.failPushAfter = 1; // commits, then answers 500
		await sync(a);
		expect(a.app.sync.status).toBe('offline');
		t += 1000;
		a.app.editContent(n.id, { content: 'second' });
		await sync(a, b);
		expect(a.app.sync.status).toBe('idle');
		expect(server.versionsOf(n.id)).toEqual([]);
		expect(noteOf(a, n.id)?.conflict).toBe(null);
		expect(noteOf(b, n.id)?.content).toBe('second');
		expect(await a.repo.outbox()).toEqual([]);
	});

	it('pushes stamp notes with editedAt, tags with changedAt, tag deletes with now', async () => {
		const a = await device();
		const n = a.app.createNote();
		t += 500;
		a.app.editContent(n.id, { content: 'x' });
		const tag = a.app.addTag({ name: 'work' });
		const made = t;
		t += 1000;
		await sync(a);
		expect(server.items.get(`note:${n.id}`)?.stamp).toBe(noteOf(a, n.id)!.editedAt);
		expect(server.items.get(`tag:${tag.id}`)?.stamp).toBe(made);
		t += 1000;
		a.app.deleteTags([tag.id]);
		t += 1000;
		await sync(a);
		expect(server.items.get(`tag:${tag.id}`)?.stamp).toBe(t);
	});

	it('tombstones are sealed', async () => {
		const a = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'x' });
		await sync(a);
		a.app.answer(n.id, 'deleteForGood');
		await sync(a);
		const row = server.items.get(`note:${n.id}`)!;
		expect(row.deleted).toBe(true);
		expect(await open(key, 'note', n.id, row.blob!)).toEqual({ deleted: true });
	});

	it('an unsealed tombstone does not delete the local note', async () => {
		const a = await device();
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'keep me' });
		const tag = a.app.addTag({ name: 'work' });
		await sync(a, b);
		// a server forging deletes: no blob, or a blob that is not a sealed delete
		const nk = `note:${n.id}`;
		const tk = `tag:${tag.id}`;
		const live = server.items.get(nk)!.blob;
		server.items.set(nk, { ...server.items.get(nk)!, rev: 9, seq: 100, deleted: true, blob: null });
		server.items.set(tk, { ...server.items.get(tk)!, rev: 9, seq: 101, deleted: true, blob: live });
		t += 1000;
		const other = a.app.createNote();
		a.app.editContent(other.id, { content: 'later' });
		await sync(a);
		server.items.get(`note:${other.id}`)!.seq = 102;
		await sync(b);
		expect(b.app.sync.status).toBe('idle');
		expect(noteOf(b, n.id)).toMatchObject({ content: 'keep me', deleted: false });
		expect((await b.repo.getNote(n.id))?.deleted).toBe(false);
		expect(b.app.tags.map((x) => x.id)).toEqual([tag.id]);
		// the bad rows do not stall sync
		expect(noteOf(b, other.id)?.content).toBe('later');
	});

	it('an organising change made after seeing another wins, whatever the clocks', async () => {
		const a = await device(undefined, () => t + 60_000); // A's clock runs a minute ahead
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'x' });
		const tag = a.app.addTag({ name: 'work' });
		await sync(a, b);
		a.app.answer(n.id, 'letGo');
		a.app.renameTag(tag.id, 'job');
		await sync(a, b);
		expect(noteOf(b, n.id)?.archived).toBe(true);
		t += 1000;
		b.app.answer(n.id, 'restore');
		b.app.renameTag(tag.id, 'chores');
		await sync(b, a);
		for (const d of [a, b]) {
			expect(noteOf(d, n.id)?.archived).toBe(false);
			expect(d.app.tags.map((x) => x.name)).toEqual(['chores']);
		}
	});

	it('a merge whose local side won a field is pushed, so devices agree', async () => {
		const a = await device();
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'x' });
		await sync(a, b);
		t += 1000;
		a.app.answer(n.id, 'letGo');
		await a.app.flush();
		// A's archive stays here, clean, as data from before the stamps were fixed could
		for (const k of await a.repo.outbox()) await a.repo.clearDirty(k, Infinity);
		// B pushes an older unarchive
		const stale = { ...b.app.noteSnapshot(n.id)!, archived: false };
		stale.fieldTimes = { ...stale.fieldTimes, archived: t - 500 };
		await b.app.applyRemote([stale], []);
		await b.repo.markDirty(`note:${n.id}`);
		await sync(b, a, b);
		expect(noteOf(a, n.id)?.archived).toBe(true);
		expect(noteOf(b, n.id)?.archived).toBe(true);
	});

	it('the other side of a conflict is stored with the note, not after it', async () => {
		const a = await device();
		const b = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'base' });
		await sync(a, b);
		t += 1000;
		a.app.editContent(n.id, { content: 'from A' });
		t += 1000;
		b.app.editContent(n.id, { content: 'from B' });
		await sync(b);
		// A dies after storing the merged note: a separate version write never happens
		a.repo.putVersion = () => Promise.reject(new Error('gone'));
		await sync(a);
		const kept = await a.repo.versionsOf(n.id);
		expect(kept.map((v) => [v.kind, v.content])).toEqual([['conflict', 'from A']]);
		expect(noteOf(a, n.id)?.conflict).toBe(kept[0].id);
	});

	it('pushes at most 20 items a request', async () => {
		const sizes: number[] = [];
		const inner = server.connect(TOKEN);
		const a = await device({
			...inner,
			push: (items) => (sizes.push(items.length), inner.push(items))
		});
		const ids: string[] = [];
		for (let i = 0; i < 45; i++) {
			const n = a.app.createNote();
			a.app.editContent(n.id, { content: `note ${i}` });
			ids.push(n.id);
		}
		await sync(a);
		expect(a.app.sync.status).toBe('idle');
		expect(Math.max(...sizes)).toBeLessThanOrEqual(20);
		for (const id of ids) expect(server.items.has(`note:${id}`)).toBe(true);
		expect(await a.repo.outbox()).toEqual([]);
	});

	it('a note too large for the server stays here and does not stop the rest', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		server.maxBlob = 10_000;
		const sent: string[] = [];
		const inner = server.connect(TOKEN);
		const a = await device({
			...inner,
			push: (items) => (sent.push(...items.map((x) => x.id)), inner.push(items))
		});
		const big = a.app.createNote();
		a.app.editContent(big.id, { content: 'secret '.repeat(5_000) });
		const small = a.app.createNote();
		a.app.editContent(small.id, { content: 'small' });
		await sync(a);
		expect(a.app.sync.status).toBe('idle');
		expect(server.items.has(`note:${small.id}`)).toBe(true);
		expect(server.items.has(`note:${big.id}`)).toBe(false);
		expect(await a.repo.outbox()).toContain(`note:${big.id}`);
		expect(noteOf(a, big.id)?.content).toContain('secret');
		expect(warn).toHaveBeenCalled();
		expect(warn.mock.calls.flat().join(' ')).not.toContain('secret');
		// not sent again until it changes
		sent.length = 0;
		await sync(a);
		expect(sent).not.toContain(big.id);
		expect(a.app.sync.status).toBe('idle');
		warn.mockRestore();
	});

	it('a push started after a clock step back still keeps edits made during it', async () => {
		const gate = { open: () => {}, reached: () => {} };
		const reached = new Promise<void>((r) => (gate.reached = r));
		const inner = server.connect(TOKEN);
		let slow = false;
		const a = await device({
			...inner,
			async push(items) {
				if (slow) {
					slow = false;
					gate.reached();
					await new Promise<void>((r) => (gate.open = r));
				}
				return inner.push(items);
			}
		});
		const n = a.app.createNote();
		const real = Date.now();
		const now = vi.spyOn(Date, 'now').mockReturnValue(real + 5_000);
		a.app.editContent(n.id, { content: 'first' });
		await a.app.flush();
		slow = true;
		const running = a.engine.run();
		await reached;
		now.mockReturnValue(real); // the wall clock steps back during the push
		t += 1000;
		a.app.answer(n.id, 'letGo');
		await a.app.flush();
		gate.open();
		await running;
		expect(await a.repo.outbox()).toContain(`note:${n.id}`);
		now.mockRestore();
		await sync(a);
		const row = server.items.get(`note:${n.id}`)!;
		expect((await open<{ archived: boolean }>(key, 'note', n.id, row.blob!)).archived).toBe(true);
	});

	it('one run at a time: a run asked for during a run follows it', async () => {
		const a = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'x' });
		await a.app.flush();
		await new Promise((r) => setTimeout(r, 2));
		const first = a.engine.run();
		const second = a.engine.run();
		await Promise.all([first, second]);
		expect(server.items.get(`note:${n.id}`)?.rev).toBe(1);
		expect(a.app.sync.status).toBe('idle');
	});

	it('text another tab saved while the syncing tab merged is kept', async () => {
		const a = await device();
		const phone = await device();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'base' });
		await sync(a, phone);
		// a second tab on A's device, sharing its storage
		const tab = new AppState();
		await tab.init(a.repo, clock);
		t += 1_000;
		phone.app.editContent(n.id, { content: 'phone' });
		await sync(phone);
		t += 1_000;
		// saved by the other tab after A last read the note: A has not heard of it yet
		tab.editContent(n.id, { content: 'tab' });
		await tab.flush();
		await sync(a);
		const stored = (await a.repo.getNote(n.id))!;
		const texts = [stored.content, ...(await a.repo.versionsOf(n.id)).map((v) => v.content)];
		expect(texts).toContain('tab');
		expect(texts).toContain('phone');
		expect(noteOf(a, n.id)?.content).toBe(stored.content);
		expect(noteOf(a, n.id)?.conflict).toBe(stored.conflict);
		// and both devices settle on the same note
		await sync(a, phone, a);
		expect(noteOf(phone, n.id)?.content).toBe(noteOf(a, n.id)?.content);
	});

	it('history goes up in requests a worker can take; one too large stays here', async () => {
		const inner = server.connect(TOKEN);
		const sent: { n: number; bytes: number }[] = [];
		const transport: Transport = {
			...inner,
			putVersions: (vs) => {
				sent.push({ n: vs.length, bytes: vs.reduce((s, v) => s + v.blob.length, 0) });
				return inner.putVersions(vs);
			}
		};
		const a = await device(transport);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const v = (i: number, content = 'x') => ({
			id: `v${i}`,
			noteId: `n${i}`,
			createdAt: i,
			kind: 'auto' as const,
			type: 'plain' as const,
			title: '',
			content,
			dismissed: false
		});
		for (let i = 0; i < 45; i++) await a.repo.putVersion(v(i));
		await a.repo.putVersion(v(45, 'x'.repeat(1_500_000)));
		await sync(a);
		expect(a.app.sync.status).toBe('idle');
		expect(sent.every((s) => s.n <= 20 && s.bytes <= 4_000_000)).toBe(true);
		expect(sent.reduce((s, x) => s + x.n, 0)).toBe(45);
		expect(server.versionsOf('n0')).toHaveLength(1);
		expect(server.versionsOf('n45')).toEqual([]);
		expect(await a.repo.unpushedVersions()).toEqual([]);
		expect(await a.repo.versionsOf('n45')).toHaveLength(1);
		expect(warn).toHaveBeenCalled();
	});
});

describe('image sync', () => {
	const bytesOf = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 13 + n) % 256);

	/** Stores an image on `d` as a paste would, and a rich note on `d` that shows it. */
	async function withImage(d: Device, bytes = bytesOf(100)) {
		const id = crypto.randomUUID();
		await d.repo.putImage({ id, hash: `h${id}`, bytes: bytes.slice().buffer, uploaded: false });
		const n = d.app.createNote();
		const doc = { type: 'doc', content: [{ type: 'image', attrs: { src: `img:${id}` } }] };
		d.app.editContent(n.id, { type: 'rich', content: JSON.stringify(doc) });
		return { id, note: n, bytes };
	}

	it('uploads before pushing and marks uploaded', async () => {
		const inner = server.connect(TOKEN);
		const calls: string[] = [];
		const transport: Transport = {
			...inner,
			putImage: (id, body) => (calls.push('putImage'), inner.putImage(id, body)),
			push: (items) => (calls.push('push'), inner.push(items))
		};
		const a = await device(transport);
		const { id, bytes } = await withImage(a);
		await sync(a);
		expect(calls.slice(0, 2)).toEqual(['putImage', 'push']);
		expect(await a.repo.unuploadedImages()).toEqual([]);
		expect((await a.repo.getImage(id))?.uploaded).toBe(true);
		const sealed = server.images.get(id)!;
		expect(new Uint8Array(await openBytes(key, 'image', id, sealed.slice().buffer))).toEqual(bytes);
		// uploaded once: the next run sends nothing
		await sync(a);
		expect(calls.filter((c) => c === 'putImage')).toHaveLength(1);
	});

	it('upload failure retries next run', async () => {
		const inner = server.connect(TOKEN);
		let failures = 1;
		const transport: Transport = {
			...inner,
			async putImage(id, body) {
				if (failures-- > 0) throw new Offline('Offline');
				return inner.putImage(id, body);
			}
		};
		const a = await device(transport);
		const { id, note } = await withImage(a);
		await sync(a);
		expect((await a.repo.unuploadedImages()).map((i) => i.id)).toEqual([id]);
		// the push went ahead all the same
		expect(server.items.has(`note:${note.id}`)).toBe(true);
		expect(a.app.sync.status).toBe('idle');
		await sync(a);
		expect(await a.repo.unuploadedImages()).toEqual([]);
		expect(server.images.has(id)).toBe(true);
	});

	it('pull fetches missing images', async () => {
		const a = await device();
		const b = await device();
		const { id, bytes } = await withImage(a);
		await sync(a);
		const arrived: string[] = [];
		const off = onImageArrived((x) => arrived.push(x));
		await sync(b);
		off();
		const got = await b.repo.getImage(id);
		expect(new Uint8Array(got!.bytes)).toEqual(bytes);
		expect(got!.uploaded).toBe(true);
		expect(arrived).toEqual([id]);
		expect(await b.repo.unuploadedImages()).toEqual([]);
	});

	it('pull fetches images a board references', async () => {
		const a = await device();
		const b = await device();
		const id = crypto.randomUUID();
		const bytes = bytesOf(100);
		await a.repo.putImage({ id, hash: `h${id}`, bytes: bytes.slice().buffer, uploaded: false });
		const n = a.app.createNote();
		const seed = [{ kind: 'image', src: `img:${id}`, x: 0, y: 0, w: 320, h: 240 }];
		a.app.editContent(n.id, { type: 'whiteboard', content: JSON.stringify({ board: 1, seed }) });
		await sync(a);
		await sync(b);
		expect(new Uint8Array((await b.repo.getImage(id))!.bytes)).toEqual(bytes);
	});

	it('an image not on the server yet is fetched on a later run', async () => {
		const failing = flaky(server.connect(TOKEN));
		const a = await device(failing.transport);
		const b = await device();
		const { id, bytes } = await withImage(a);
		// A's upload fails but its push goes in: B sees the note before the image
		const realPut = failing.transport.putImage;
		failing.transport.putImage = async () => {
			throw new Offline('Offline');
		};
		await sync(a, b);
		expect(await b.repo.getImage(id)).toBeUndefined();
		failing.transport.putImage = realPut;
		// B waits a while before asking again
		t += 30_000;
		await sync(a, b);
		expect(new Uint8Array((await b.repo.getImage(id))!.bytes)).toEqual(bytes);
	});

	/** `d` with a fresh engine on the same repo and app, as after a reload or a leader handover. */
	function restart(d: Device, transport = d.transport) {
		d.engine.stop();
		d.engine = createEngine({ repo: d.repo, transport, key, token: TOKEN, app: d.app, now: clock });
	}

	/** A's upload fails while its push goes in: B sees the note before the server has the image. */
	async function noteBeforeImage(a: Device) {
		const real = a.transport.putImage;
		a.transport.putImage = async () => {
			throw new Offline('Offline');
		};
		return () => (a.transport.putImage = real);
	}

	it('image arrives after engine restart', async () => {
		const a = await device({ ...server.connect(TOKEN) });
		const b = await device();
		const { id, bytes } = await withImage(a);
		const heal = await noteBeforeImage(a);
		await sync(a, b);
		expect(await b.repo.getImage(id)).toBeUndefined();
		restart(b);
		heal();
		await sync(a, b);
		expect(new Uint8Array((await b.repo.getImage(id))!.bytes)).toEqual(bytes);
	});

	it('run that fails after pull still fetches next run', async () => {
		const a = await device();
		const inner = server.connect(TOKEN);
		let failures = 1;
		const b = await device({
			...inner,
			async putVersions(vs) {
				if (failures-- > 0) throw new Offline('Offline');
				return inner.putVersions(vs);
			}
		});
		await b.repo.putVersion({
			id: 'v1',
			noteId: 'nv',
			createdAt: 1,
			kind: 'auto',
			type: 'plain',
			title: '',
			content: 'x',
			dismissed: false
		});
		const { id, bytes, note } = await withImage(a);
		await sync(a, b);
		// the pull landed, then the run failed
		expect(noteOf(b, note.id)?.type).toBe('rich');
		expect(b.app.sync.status).toBe('offline');
		expect(await b.repo.getImage(id)).toBeUndefined();
		await sync(b);
		expect(b.app.sync.status).toBe('idle');
		expect(new Uint8Array((await b.repo.getImage(id))!.bytes)).toEqual(bytes);
	});

	it('an engine stopped mid-fetch leaves the rest to the next one', async () => {
		const a = await device();
		const one = await withImage(a);
		const two = await withImage(a, bytesOf(60));
		await sync(a);
		const inner = server.connect(TOKEN);
		const b = await device({
			...inner,
			async getImage(id) {
				b.engine.stop();
				return inner.getImage(id);
			}
		});
		await sync(b);
		const here = async () =>
			[await b.repo.getImage(one.id), await b.repo.getImage(two.id)].filter(Boolean).length;
		expect(await here()).toBeLessThan(2);
		restart(b, inner);
		await sync(b);
		expect(await here()).toBe(2);
	});

	it('an image the server will not take stays here and is not sent again', async () => {
		const inner = server.connect(TOKEN);
		let puts = 0;
		const a = await device({
			...inner,
			putImage: (id, body) => (puts++, inner.putImage(id, body))
		});
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { id, note } = await withImage(a, new Uint8Array(12 * 1024 * 1024));
		await sync(a);
		expect(a.app.sync.status).toBe('idle');
		expect(server.images.has(id)).toBe(false);
		expect(server.items.has(`note:${note.id}`)).toBe(true);
		expect((await a.repo.getImage(id))?.bytes.byteLength).toBe(12 * 1024 * 1024);
		expect(warn).toHaveBeenCalled();
		restart(a);
		await sync(a);
		expect(puts).toBe(1);
	});

	it('a run reads no image bytes it does not send', async () => {
		const a = await device();
		await withImage(a);
		await sync(a);
		const reads = vi.spyOn(a.repo, 'getImage');
		restart(a);
		await sync(a);
		await sync(a);
		expect(reads).not.toHaveBeenCalled();
	});

	it('an image still missing is asked for less and less often', async () => {
		const inner = server.connect(TOKEN);
		const a = await device(inner);
		let gets = 0;
		const b = await device({ ...inner, getImage: (id) => (gets++, inner.getImage(id)) });
		const { id, bytes } = await withImage(a);
		const heal = await noteBeforeImage(a);
		await sync(a, b);
		expect(gets).toBe(1);
		await sync(b);
		expect(gets).toBe(1);
		heal();
		await sync(a);
		t += 60 * 60_000;
		await sync(b);
		expect(gets).toBe(2);
		expect(new Uint8Array((await b.repo.getImage(id))!.bytes)).toEqual(bytes);
	});

	it('an image of a note since trashed is no longer asked for', async () => {
		const inner = server.connect(TOKEN);
		const a = await device(inner);
		let gets = 0;
		const b = await device({ ...inner, getImage: (id) => (gets++, inner.getImage(id)) });
		const { note } = await withImage(a);
		await noteBeforeImage(a);
		await sync(a, b);
		expect(gets).toBe(1);
		b.app.answer(note.id, 'trash');
		t += 60 * 60_000;
		await sync(b);
		expect(gets).toBe(1);
	});

	it('an image id the server cannot take is never asked for', async () => {
		const inner = server.connect(TOKEN);
		const a = await device(inner);
		let gets = 0;
		const b = await device({ ...inner, getImage: (id) => (gets++, inner.getImage(id)) });
		const n = a.app.createNote();
		const doc = { type: 'doc', content: [{ type: 'image', attrs: { src: 'img:not-an-id' } }] };
		a.app.editContent(n.id, { type: 'rich', content: JSON.stringify(doc) });
		await sync(a, b);
		expect(noteOf(b, n.id)?.type).toBe('rich');
		expect(gets).toBe(0);
	});

	it('an image the server turns away is not asked for again', async () => {
		const inner = server.connect(TOKEN);
		const a = await device(inner);
		let gets = 0;
		const b = await device({
			...inner,
			getImage: async () => {
				gets++;
				throw new Rejected(400);
			}
		});
		await withImage(a);
		await sync(a, b);
		expect(gets).toBe(1);
		t += 60 * 60_000;
		await sync(b);
		expect(gets).toBe(1);
	});

	it('undecryptable image is skipped', async () => {
		const a = await device();
		const b = await device();
		const bad = await withImage(a);
		const good = await withImage(a, bytesOf(50));
		await sync(a);
		// sealed for another id: it does not open as this one
		server.images.set(bad.id, await sealBytes(key, 'image', good.id, bytesOf(10).buffer));
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await sync(b);
		expect(b.app.sync.status).toBe('idle');
		expect(await b.repo.getImage(bad.id)).toBeUndefined();
		expect(new Uint8Array((await b.repo.getImage(good.id))!.bytes)).toEqual(good.bytes);
		expect(warn).toHaveBeenCalled();
	});
});

describe('httpTransport', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("calls Claude's routes", async () => {
		const fetch = vi.fn(
			async () => new Response(JSON.stringify({ items: [], copies: ['n2'], code: 'ABCD2345' }))
		);
		vi.stubGlobal('fetch', fetch);
		const tr = httpTransport('https://sync.example', 'tok');
		const copy = { kind: 'plain' as const, title: 't', body: 'b', tags: [], images: [] };
		await tr.putClaudeNote('n1', copy);
		await tr.deleteClaudeNote('n1');
		await tr.putClaudeImage('n1', '1.jpg', new Uint8Array([1]), 'image/jpeg');
		expect(await tr.claimInbox('dev')).toEqual({ items: [], copies: ['n2'] });
		await tr.ackInbox(['i1']);
		expect(await tr.pairClaude()).toBe('ABCD2345');
		await tr.disconnectClaude();
		const sent = fetch.mock.calls.map((c) => {
			const [url, init] = c as unknown as [string, RequestInit];
			const h = init.headers as Record<string, string>;
			return [
				init.method,
				url.replace('https://sync.example', ''),
				h['Content-Type'] ?? null,
				init.body
			];
		});
		expect(sent).toEqual([
			['PUT', '/v1/claude/notes/n1', 'application/json', JSON.stringify(copy)],
			['DELETE', '/v1/claude/notes/n1', null, undefined],
			['PUT', '/v1/claude/images/n1/1.jpg', 'image/jpeg', new Uint8Array([1])],
			['POST', '/v1/claude/inbox/claim', 'application/json', '{"device":"dev"}'],
			['POST', '/v1/claude/inbox/ack', 'application/json', '{"ids":["i1"]}'],
			['POST', '/v1/claude/pair', null, undefined],
			['POST', '/v1/claude/disconnect', null, undefined]
		]);
	});

	it('sends the bearer token and maps failures', async () => {
		const fetch = vi.fn(
			async () => new Response(JSON.stringify({ items: [], cursor: 3, more: false }))
		);
		vi.stubGlobal('fetch', fetch);
		const tr = httpTransport('https://sync.example/', 'tok');
		expect(await tr.pull(3)).toEqual({ items: [], cursor: 3, more: false });
		expect(fetch).toHaveBeenCalledWith('https://sync.example/v1/pull?since=3', {
			method: 'GET',
			headers: { Authorization: 'Bearer tok' },
			body: undefined
		});
		fetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
		await expect(tr.pull(0)).rejects.toBeInstanceOf(Refused);
		fetch.mockResolvedValueOnce(new Response(null, { status: 500 }));
		await expect(tr.push([])).rejects.toBeInstanceOf(Offline);
		fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await expect(tr.putVersions([])).rejects.toBeInstanceOf(Offline);
		fetch.mockResolvedValueOnce(new Response(null, { status: 413 }));
		await expect(tr.putImage('i', new Uint8Array(1))).rejects.toBeInstanceOf(Rejected);
		fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
		const busy = tr.putImage('i', new Uint8Array(1));
		await expect(busy).rejects.toBeInstanceOf(Offline);
		await expect(busy).rejects.not.toBeInstanceOf(Rejected);
		fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
		expect(await tr.getImage('i')).toBe(null);
	});
});

describe('claude', () => {
	// items are stamped by the same clock as the notes
	beforeEach(() => {
		server.now = clock;
	});
	const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
	/** Every image measures small, so it goes as it is. */
	const imageIO = { measure: async () => ({ width: 10, height: 10 }), encode: async () => null };
	const claudeDevice = (transport?: Transport) => device(transport, clock, { imageIO });

	/** A plain note with `content`, marked for Claude. */
	function marked(d: Device, content = 'hello') {
		const n = d.app.createNote();
		d.app.editContent(n.id, { content });
		d.app.setForClaude(n.id, true);
		return n.id;
	}

	/** Counts each Claude call. */
	function counting(inner: Transport) {
		const calls: string[] = [];
		const transport: Transport = {
			...inner,
			putClaudeNote: (id, c) => (calls.push(`put ${id}`), inner.putClaudeNote(id, c)),
			deleteClaudeNote: (id) => (calls.push(`delete ${id}`), inner.deleteClaudeNote(id)),
			putClaudeImage: (id, name, b, type) => (
				calls.push(`image ${id}/${name}`),
				inner.putClaudeImage(id, name, b, type)
			)
		};
		return { transport, calls };
	}

	it("uploads a marked note's copy once until it changes", async () => {
		const { transport, calls } = counting(server.connect(TOKEN));
		const a = await claudeDevice(transport);
		const id = marked(a);
		const other = a.app.createNote();
		a.app.editContent(other.id, { content: 'not for claude' });
		await sync(a);
		expect(server.claudeNotes.get(id)).toEqual({
			kind: 'plain',
			title: 'hello',
			body: 'hello',
			tags: [],
			images: []
		});
		expect(server.claudeNotes.has(other.id)).toBe(false);
		await sync(a);
		expect(calls).toEqual([`put ${id}`]);
		a.app.editContent(id, { content: 'hello again' });
		await sync(a);
		expect(calls).toEqual([`put ${id}`, `put ${id}`]);
		expect(server.claudeNotes.get(id)?.body).toBe('hello again');
		expect(a.app.sync.status).toBe('idle');
	});

	it('unmarking deletes the copy', async () => {
		const a = await claudeDevice();
		const id = marked(a);
		const other = marked(a, 'archived later');
		await sync(a);
		expect(server.claudeNotes.size).toBe(2);
		a.app.setForClaude(id, false);
		a.app.answer(other, 'letGo');
		await sync(a);
		expect(server.claudeNotes.size).toBe(0);
		// a note marked again goes up again
		a.app.setForClaude(id, true);
		await sync(a);
		expect(server.claudeNotes.has(id)).toBe(true);
	});

	it('missing image bytes skip, retried next run', async () => {
		const a = await claudeDevice();
		const [one, two] = [crypto.randomUUID(), crypto.randomUUID()];
		const bytes = Uint8Array.from([...PNG, 1, 2, 3]);
		await a.repo.putImage({ id: one, hash: 'h1', bytes: bytes.slice().buffer, uploaded: true });
		const n = a.app.createNote();
		const img = (id: string) => ({ type: 'image', attrs: { src: `img:${id}` } });
		const doc = { type: 'doc', content: [img(one), img(two)] };
		a.app.editContent(n.id, { type: 'rich', content: JSON.stringify(doc) });
		a.app.setForClaude(n.id, true);
		await sync(a);
		expect(server.claudeNotes.get(n.id)).toMatchObject({
			kind: 'rich',
			body: expect.stringContaining('[image 2]'),
			images: ['1.png']
		});
		expect(server.claudeImages.get(`${n.id}/1.png`)).toEqual({ bytes, type: 'image/png' });
		await a.repo.putImage({ id: two, hash: 'h2', bytes: bytes.slice().buffer, uploaded: true });
		// not arrived through sync: sent again only after an hour
		await sync(a);
		expect(server.claudeNotes.get(n.id)?.images).toEqual(['1.png']);
		t += 60 * 60_000;
		await sync(a);
		expect(server.claudeNotes.get(n.id)?.images).toEqual(['1.png', '2.png']);
		// unmarked: its images go with it
		a.app.setForClaude(n.id, false);
		await sync(a);
		expect(server.claudeImages.size).toBe(0);
	});

	it('a copy short of an image goes up again once the image arrives, not every run', async () => {
		const { transport, calls } = counting(server.connect(TOKEN));
		const a = await claudeDevice(transport);
		const b = await claudeDevice();
		const two = crypto.randomUUID();
		const bytes = Uint8Array.from([...PNG, 4, 5]);
		const n = a.app.createNote();
		const doc = { type: 'doc', content: [{ type: 'image', attrs: { src: `img:${two}` } }] };
		a.app.editContent(n.id, { type: 'rich', content: JSON.stringify(doc) });
		a.app.setForClaude(n.id, true);
		await sync(a, a, a);
		expect(calls.filter((c) => c.startsWith('put'))).toEqual([`put ${n.id}`]);
		expect(server.claudeNotes.get(n.id)?.images).toEqual([]);
		// another device has it and sends it up; a fetches it on its next try
		await b.repo.putImage({ id: two, hash: 'h2', bytes: bytes.slice().buffer, uploaded: false });
		await sync(b);
		expect(server.images.has(two)).toBe(true);
		t += 60_000;
		await sync(a);
		expect(await a.repo.hasImage(two)).toBe(true);
		await sync(a);
		expect(server.claudeNotes.get(n.id)?.images).toEqual(['1.png']);
		await sync(a);
		expect(calls.filter((c) => c.startsWith('put'))).toHaveLength(2);
	});

	it('after another device turns sync off, this one uploads its marked notes again', async () => {
		const { transport, calls } = counting(server.connect(TOKEN));
		const a = await claudeDevice(transport);
		const b = await claudeDevice();
		const id = marked(a);
		await sync(a, b);
		expect(server.claudeNotes.has(id)).toBe(true);
		// b's sync-off wipes Claude's side for everyone
		await b.transport.wipeClaude();
		expect(server.claudeNotes.size).toBe(0);
		await sync(a);
		expect(server.claudeNotes.get(id)?.body).toBe('hello');
		await sync(a);
		expect(calls.filter((c) => c === `put ${id}`)).toHaveLength(2);
	});

	it('a copy of a note unmarked elsewhere is taken down by any device', async () => {
		const a = await claudeDevice();
		const b = await claudeDevice();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'hello' });
		await sync(a, b);
		a.app.setForClaude(n.id, true);
		await sync(a);
		expect(server.claudeNotes.has(n.id)).toBe(true);
		// b never sent it; it archives the note while a is away
		b.app.answer(n.id, 'letGo');
		// a note b has never heard of (just made elsewhere) keeps its copy
		const copy = { kind: 'plain' as const, title: '', body: 'new', tags: [], images: [] };
		await b.transport.putClaudeNote('elsewhere', copy);
		await sync(b);
		expect(noteOf(b, n.id)?.forClaude).toBe(true);
		expect(server.claudeNotes.has(n.id)).toBe(false);
		expect(server.claudeNotes.has('elsewhere')).toBe(true);
	});

	it("a board's copy goes up with its picture, or its text alone", async () => {
		const picture = new Blob([Uint8Array.from([...PNG, 7])], { type: 'image/png' });
		let pic: Blob | null = null;
		const a = await device(undefined, clock, { imageIO, boardPicture: async () => pic });
		const n = a.app.createNote();
		a.app.convert(n.id, 'whiteboard');
		a.app.setForClaude(n.id, true);
		await sync(a);
		expect(server.claudeNotes.get(n.id)).toMatchObject({ kind: 'board', images: [] });
		pic = picture;
		a.app.editContent(n.id, { title: 'board' });
		await sync(a);
		expect(server.claudeNotes.get(n.id)?.images).toEqual(['board.png']);
		expect(server.claudeImages.get(`${n.id}/board.png`)?.type).toBe('image/png');
	});

	it("a board whose picture can't be made keeps its copy for the next run", async () => {
		const picture = new Blob([Uint8Array.from([...PNG, 7])], { type: 'image/png' });
		let fail = false;
		const a = await device(undefined, clock, {
			imageIO,
			boardPicture: async () => {
				if (fail) throw new Error('render failed');
				return picture;
			}
		});
		const n = a.app.createNote();
		a.app.convert(n.id, 'whiteboard');
		a.app.setForClaude(n.id, true);
		await sync(a);
		expect(server.claudeNotes.get(n.id)?.images).toEqual(['board.png']);
		fail = true;
		a.app.editContent(n.id, { title: 'renamed' });
		await sync(a);
		// not put up without its picture
		expect(server.claudeNotes.get(n.id)).toMatchObject({ title: '', images: ['board.png'] });
		expect(a.app.sync.status).toBe('idle');
		fail = false;
		await sync(a);
		expect(server.claudeNotes.get(n.id)).toMatchObject({ title: 'renamed', images: ['board.png'] });
	});

	it("a board's copy goes up again when its shapes move", async () => {
		const picture = new Blob([Uint8Array.from([...PNG, 7])], { type: 'image/png' });
		let pictures = 0;
		const a = await device(undefined, clock, {
			imageIO,
			boardPicture: async () => {
				pictures++;
				return picture;
			}
		});
		const n = a.app.createNote();
		const at = (x: number) =>
			seedContent([{ kind: 'text', doc: fromPlain('same text'), x, y: 0, w: 200 }]);
		a.app.editContent(n.id, { type: 'whiteboard', content: at(0) });
		a.app.setForClaude(n.id, true);
		await sync(a);
		expect(pictures).toBe(1);
		await sync(a);
		expect(pictures).toBe(1);
		a.app.editContent(n.id, { content: at(300) });
		await sync(a);
		expect(pictures).toBe(2);
	});

	it('a refused copy does not stop sync', async () => {
		const { transport, calls } = counting(server.connect(TOKEN));
		const a = await claudeDevice(transport);
		const big = marked(a, 'x'.repeat(100_001));
		const fine = marked(a, 'fine');
		await sync(a);
		expect(a.app.sync.status).toBe('idle');
		expect(server.claudeNotes.has(big)).toBe(false);
		expect(server.claudeNotes.has(fine)).toBe(true);
		expect(server.items.has(`note:${big}`)).toBe(true);
		await sync(a);
		// not sent again until it changes
		expect(calls.filter((c) => c === `put ${big}`)).toHaveLength(1);
		a.app.editContent(big, { content: 'smaller now' });
		await sync(a);
		expect(server.claudeNotes.get(big)?.body).toBe('smaller now');
	});

	it('a Claude call that fails leaves the run idle and is tried again', async () => {
		const inner = server.connect(TOKEN);
		let down = true;
		const transport: Transport = {
			...inner,
			putClaudeNote: (id, c) => (down ? Promise.reject(new Offline()) : inner.putClaudeNote(id, c)),
			claimInbox: (d) => (down ? Promise.reject(new Offline()) : inner.claimInbox(d))
		};
		const a = await claudeDevice(transport);
		const id = marked(a);
		await sync(a);
		expect(a.app.sync.status).toBe('idle');
		expect(server.items.has(`note:${id}`)).toBe(true);
		down = false;
		await sync(a);
		expect(server.claudeNotes.has(id)).toBe(true);
	});

	it('applies each inbox id once', async () => {
		const a = await claudeDevice();
		const id = marked(a);
		await sync(a);
		const item = { id: 'i1', kind: 'reply' as const, noteId: id, payload: { text: 'hi' } };
		server.enqueue(item);
		await sync(a);
		expect(noteOf(a, id)?.content).toBe('hello\n\nClaude: hi');
		// claimed again (a lease ran out mid-apply): not applied twice
		server.enqueue(item);
		await sync(a);
		expect(noteOf(a, id)?.content).toBe('hello\n\nClaude: hi');
		expect(server.inbox).toEqual([]);
		// the reply syncs like any edit, and Claude's copy shows it
		expect(server.claudeNotes.get(id)?.body).toBe('hello\n\nClaude: hi');
		const b = await claudeDevice();
		await sync(b);
		expect(noteOf(b, id)?.content).toBe('hello\n\nClaude: hi');
	});

	it('acks after applying', async () => {
		const inner = server.connect(TOKEN);
		const seen: unknown[] = [];
		let a: Device;
		const transport: Transport = {
			...inner,
			ackInbox: async (ids) => {
				seen.push(noteOf(a, id)?.content, server.claudeNotes.has(id));
				await inner.ackInbox(ids);
			}
		};
		a = await claudeDevice(transport);
		const id = marked(a);
		await sync(a);
		server.enqueue({ kind: 'finish', noteId: id, payload: { text: 'done' } });
		await sync(a);
		// finished: unmarked, so its copy went before the ack (never seen waiting again)
		expect(seen).toEqual(['hello\n\nClaude: done', false]);
		expect(server.inbox).toEqual([]);
		expect(noteOf(a, id)?.archived).toBe(true);
	});

	it('a copy uploaded but not recorded is still deleted on unmark', async () => {
		const inner = server.connect(TOKEN);
		let lose = true;
		const transport: Transport = {
			...inner,
			// lands, but the answer is lost
			putClaudeNote: async (id, c) => {
				await inner.putClaudeNote(id, c);
				if (lose) throw new Offline();
			}
		};
		const a = await claudeDevice(transport);
		const id = marked(a);
		await sync(a);
		expect(server.claudeNotes.has(id)).toBe(true);
		lose = false;
		a.app.answer(id, 'trash');
		await sync(a);
		expect(server.claudeNotes.has(id)).toBe(false);
	});

	it('items for never-marked notes are dropped', async () => {
		const a = await claudeDevice();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'private' });
		await sync(a);
		server.enqueue({ kind: 'reply', noteId: n.id, payload: { text: 'hi' } });
		server.enqueue({ kind: 'create', noteId: null, payload: { title: 'new', body: 'b' } });
		await sync(a);
		expect(noteOf(a, n.id)?.content).toBe('private');
		expect(a.app.notes.some((x) => x.title === 'new')).toBe(true);
		expect(server.inbox).toEqual([]);
	});

	it('a recently unmarked note still gets its reply', async () => {
		const a = await claudeDevice();
		const id = marked(a);
		await sync(a);
		// queued while marked, claimed after Vivian unmarked it
		server.enqueue({ kind: 'reply', noteId: id, payload: { text: 'late' } });
		a.app.setForClaude(id, false);
		await sync(a);
		expect(server.claudeNotes.has(id)).toBe(false);
		expect(noteOf(a, id)?.content).toBe('hello\n\nClaude: late');
		// a week later, no longer
		t += 8 * DAY;
		server.enqueue({ kind: 'reply', noteId: id, payload: { text: 'too late' } });
		await sync(a);
		expect(noteOf(a, id)?.content).toBe('hello\n\nClaude: late');
	});

	it('a reply queued after the unmark is dropped', async () => {
		const a = await claudeDevice();
		const id = marked(a);
		await sync(a);
		t += 10;
		a.app.setForClaude(id, false);
		await sync(a);
		// unmarked here; Claude still held the copy and replied two minutes later
		t += 2 * 60_000;
		server.enqueue({ kind: 'reply', noteId: id, payload: { text: 'late' } });
		await sync(a);
		expect(noteOf(a, id)?.content).toBe('hello');
		expect(server.inbox).toEqual([]);
	});

	it('a reply queued before the unmark still lands', async () => {
		const a = await claudeDevice();
		const id = marked(a);
		await sync(a);
		server.enqueue({ kind: 'reply', noteId: id, payload: { text: 'early' } });
		t += 5 * 60_000;
		// unmarked well after Claude queued it, and synced before this device claims it
		a.app.setForClaude(id, false);
		await sync(a);
		expect(noteOf(a, id)?.content).toBe('hello\n\nClaude: early');
	});

	it('a crash after applying does not apply twice', async () => {
		const inner = server.connect(TOKEN);
		const transport: Transport = {
			...inner,
			ackInbox: () => Promise.reject(new Offline())
		};
		const a = await claudeDevice(transport);
		const id = marked(a);
		await sync(a);
		server.enqueue({ kind: 'reply', noteId: id, payload: { text: 'once' } });
		await sync(a);
		expect(noteOf(a, id)?.content).toBe('hello\n\nClaude: once');
		// the page reloads before the ack: a new engine, a new app, the same storage
		const app = new AppState();
		await app.init(a.repo, clock);
		const engine = createEngine({
			repo: a.repo,
			transport: inner,
			key,
			token: TOKEN,
			app,
			now: clock,
			imageIO
		});
		await engine.run();
		expect(app.notes.find((n) => n.id === id)?.content).toBe('hello\n\nClaude: once');
		expect(server.inbox).toEqual([]);
	});

	it('one bad item does not block the rest', async () => {
		const a = await claudeDevice();
		const id = marked(a);
		await sync(a);
		server.enqueue({ kind: 'reply', noteId: id, payload: null as unknown as { text: string } });
		server.enqueue({ kind: 'reply', noteId: id, payload: { text: 'fine' } });
		await sync(a);
		expect(noteOf(a, id)?.content).toBe('hello\n\nClaude: fine');
		expect(server.inbox).toEqual([]);
	});

	it('one device applies an item; another gets none of it', async () => {
		const a = await claudeDevice();
		const id = marked(a);
		await sync(a);
		const b = await claudeDevice();
		await sync(b);
		server.enqueue({ kind: 'reply', noteId: id, payload: { text: 'once' } });
		// applied by whichever claims it first; it reaches the other as an edit
		await sync(a, b, a, b);
		expect(noteOf(a, id)?.content).toBe('hello\n\nClaude: once');
		expect(noteOf(b, id)?.content).toBe('hello\n\nClaude: once');
	});
});
