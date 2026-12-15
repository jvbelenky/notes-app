import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../state/app.svelte';
import { memoryRepo } from '../db/memory';
import { defaultSync, type Repo } from '../db/idb';
import type { Version } from '../model/types';
import { createEngine } from './engine';
import { fakeServer } from './fakeServer';
import { seal } from './crypto';
import { createSnapshotter, fetchVersions, mergeVersions, toPrune } from './versions';

const SEC = 1_000;
const MIN = 60_000;
const DAY = 86_400_000;

let repo: Repo;
let app: AppState;
let snap: ReturnType<typeof createSnapshotter>;

const contents = async (id: string) => (await repo.versionsOf(id)).map((v) => [v.kind, v.content]);

/** Lets timers run, then waits for the snapshots they started. */
async function wait(ms: number) {
	await vi.advanceTimersByTimeAsync(ms);
	await snap.settled();
}

const version = (over: Partial<Version> = {}): Version => ({
	id: crypto.randomUUID(),
	noteId: 'n',
	createdAt: 0,
	kind: 'auto',
	type: 'plain',
	title: '',
	content: 'x',
	dismissed: false,
	...over
});

describe('snapshots', () => {
	beforeEach(async () => {
		vi.useFakeTimers({ now: 1_000_000_000 });
		repo = memoryRepo();
		app = new AppState();
		await app.init(repo);
		snap = createSnapshotter(app, repo);
	});
	afterEach(() => {
		snap.stop();
		vi.useRealTimers();
	});

	it('a pause saves the text from before the pause', async () => {
		const n = app.createNote();
		app.editContent(n.id, { content: 'first draft' });
		await wait(61 * SEC);
		// it was blank before: never-typed notes get none
		expect(await contents(n.id)).toEqual([]);
		app.editContent(n.id, { content: 'first draft, more' });
		await wait(30 * SEC);
		app.editContent(n.id, { content: 'first draft, more still' });
		await wait(59 * SEC);
		expect(await contents(n.id)).toEqual([]);
		await wait(1 * SEC);
		expect(await contents(n.id)).toEqual([['auto', 'first draft']]);
	});

	it('a blank rich note is not saved either', async () => {
		const n = app.createNote();
		const blank = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] });
		app.editContent(n.id, { type: 'rich', content: blank });
		await wait(61 * SEC);
		app.editContent(n.id, { content: 'x' });
		await wait(61 * SEC);
		expect(await contents(n.id)).toEqual([]);
	});

	it('at most one per 5 minutes', async () => {
		const n = app.createNote();
		app.editContent(n.id, { content: 'a' });
		await wait(61 * SEC);
		app.editContent(n.id, { content: 'b' });
		await wait(61 * SEC);
		app.editContent(n.id, { content: 'c' });
		await wait(61 * SEC);
		expect(await contents(n.id)).toEqual([['auto', 'a']]);
		await wait(5 * MIN);
		app.editContent(n.id, { content: 'd' });
		await wait(61 * SEC);
		expect(await contents(n.id)).toEqual([
			['auto', 'c'],
			['auto', 'a']
		]);
	});

	it('leaving the note saves', async () => {
		const a = app.createNote();
		app.editContent(a.id, { content: 'kept' });
		await wait(61 * SEC);
		const b = app.createNote();
		app.editContent(b.id, { content: 'other' });
		app.setUi('currentId', a.id);
		app.editContent(a.id, { content: 'kept, then more' });
		app.setUi('currentId', b.id);
		await snap.settled();
		expect(await contents(a.id)).toEqual([['auto', 'kept']]);
	});

	it('hiding the page saves', async () => {
		const listeners = new Map<string, () => void>();
		vi.stubGlobal('document', {
			visibilityState: 'visible',
			addEventListener: (k: string, f: () => void) => listeners.set(k, f),
			removeEventListener: (k: string) => listeners.delete(k)
		});
		snap.stop();
		snap = createSnapshotter(app, repo);
		const n = app.createNote();
		app.editContent(n.id, { content: 'kept' });
		await wait(61 * SEC);
		app.editContent(n.id, { content: 'kept, then more' });
		(document as { visibilityState: string }).visibilityState = 'hidden';
		listeners.get('visibilitychange')!();
		await snap.settled();
		expect(await contents(n.id)).toEqual([['auto', 'kept']]);
		vi.unstubAllGlobals();
	});

	it('unchanged content saves nothing', async () => {
		const n = app.createNote();
		app.editContent(n.id, { content: 'same' });
		await wait(61 * SEC);
		app.editContent(n.id, { content: 'same!' });
		app.editContent(n.id, { content: 'same' });
		await wait(61 * SEC);
		const other = app.createNote();
		app.editContent(other.id, { content: 'x' });
		await snap.settled();
		expect(await contents(n.id)).toEqual([]);
	});

	it('a restore keeps what was there even on a long-untouched note full of history', async () => {
		const n = app.createNote();
		app.editContent(n.id, { content: 'from long ago' });
		await app.flush();
		vi.setSystemTime(Date.now() + 40 * DAY);
		for (let i = 0; i < 50; i++)
			await repo.putVersion(
				version({ id: `old${i}`, noteId: n.id, createdAt: Date.now() - 35 * DAY + i })
			);
		await app.restoreVersion(version({ noteId: n.id, content: 'restored' }));
		app.editContent(n.id, { content: 'restored, typed' });
		await wait(61 * SEC);
		app.editContent(n.id, { content: 'restored, typed more' });
		await wait(61 * SEC);
		const held = await repo.versionsOf(n.id);
		expect(held.map((v) => v.content)).toContain('from long ago');
		expect(held.map((v) => v.content)).toContain('restored, typed');
	});

	it('restore is an edit and Undo brings back what was there', async () => {
		const n = app.createNote();
		app.editContent(n.id, { content: 'v1' });
		await wait(61 * SEC);
		app.editContent(n.id, { content: 'v2', title: 'Two' });
		await wait(61 * SEC);
		await app.flush();
		const [v1] = await repo.versionsOf(n.id);
		expect(v1.content).toBe('v1');
		for (const k of await repo.outbox()) await repo.clearDirty(k, Date.now());
		const before = app.notes[0].editedAt;
		await wait(1 * SEC);

		await app.restoreVersion(v1);
		expect(app.notes[0]).toMatchObject({ content: 'v1', title: '' });
		expect(app.notes[0].editedAt).toBeGreaterThan(before);
		expect(app.toast?.text).toBe('Restored');
		await app.flush();
		expect(await repo.outbox()).toContain(`content:${n.id}`);
		// what was there is kept first
		expect((await repo.versionsOf(n.id)).map((v) => [v.title, v.content])).toEqual([
			['Two', 'v2'],
			['', 'v1']
		]);

		const undo = app.toast!.undo!;
		undo();
		expect(app.notes[0]).toMatchObject({ content: 'v2', title: 'Two' });
		// the restore's own run does not save what was just kept again
		await wait(61 * SEC);
		expect(await repo.versionsOf(n.id)).toHaveLength(2);
	});
});

describe('restore', () => {
	it('Undo after typing over the restore leaves the typing', async () => {
		const repo = memoryRepo();
		const app = new AppState();
		await app.init(repo);
		const n = app.createNote();
		app.editContent(n.id, { content: 'now' });
		await app.restoreVersion({ ...version({ noteId: n.id }), content: 'then' });
		app.editContent(n.id, { content: 'then, typed on' });
		app.toast!.undo!();
		expect(app.notes[0].content).toBe('then, typed on');
		expect(app.toast).toBe(null);
		await app.flush();
	});
});

describe('versions', () => {
	it('keeps 30 days, the newest 50 and open conflicts', () => {
		const now = 100 * DAY;
		const old = Array.from({ length: 52 }, (_, i) =>
			version({ id: `old${i}`, createdAt: now - 40 * DAY - i })
		);
		const recent = version({ id: 'recent', createdAt: now - 29 * DAY });
		const open = version({ id: 'open', kind: 'conflict', createdAt: 1 });
		const closed = version({ id: 'closed', kind: 'conflict', createdAt: 1, dismissed: true });
		const pruned = toPrune([...old, recent, open, closed], now);
		// recent + 49 old are the newest 50
		expect(pruned.sort()).toEqual(['closed', 'old49', 'old50', 'old51']);
	});

	it('merges local and server by id, local first, newest first', () => {
		const a = version({ id: 'a', createdAt: 3, content: 'local a' });
		const b = version({ id: 'b', createdAt: 1 });
		const a2 = version({ id: 'a', createdAt: 3, content: 'server a', dismissed: true });
		const c = version({ id: 'c', createdAt: 2 });
		expect(mergeVersions([a, b], [a2, c]).map((v) => [v.id, v.content])).toEqual([
			['a', 'local a'],
			['c', 'x'],
			['b', 'x']
		]);
	});
});

describe('versions on the server', () => {
	let key: CryptoKey;
	beforeAll(async () => {
		key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
			'encrypt',
			'decrypt'
		]);
	});

	it('open with the key; ones that do not open are skipped', async () => {
		const server = fakeServer();
		const t = server.connect('token');
		await t.claim('token');
		const good = version({ id: 'good', content: 'from the server' });
		const blob = async (v: Version, id = v.id) => ({
			id: v.id,
			noteId: v.noteId,
			createdAt: v.createdAt,
			kind: v.kind,
			blob: await seal(key, 'version', id, v)
		});
		await t.putVersions([await blob(good), await blob(version({ id: 'bad' }), 'other')]);
		await t.dismiss('good');
		expect(await fetchVersions(t, key, 'n')).toEqual([{ ...good, dismissed: true }]);
	});

	it('dismissing a conflict clears it, marks it and tells the server', async () => {
		const server = fakeServer();
		const transport = server.connect('token');
		await transport.claim('token');
		const repo = memoryRepo();
		await repo.putSync({ ...defaultSync(), token: 'token', key, state: 'on' });
		const app = new AppState();
		await app.init(repo);
		const n = app.createNote();
		app.editContent(n.id, { content: 'mine' });
		const c = version({ id: 'c1', noteId: n.id, kind: 'conflict', content: 'theirs' });
		await repo.putVersion(c);
		app.notes[0].conflict = 'c1';
		const engine = createEngine({ repo, transport, key, token: 'token', app });
		await app.flush();
		await engine.run();
		expect(server.versionsOf(n.id)[0].dismissed).toBe(false);

		// told directly when it can be; otherwise on the next run
		const told: string[] = [];
		app.versionServer = { versions: async () => [], dismiss: async (id) => void told.push(id) };
		await app.dismissConflict(n.id);
		expect(app.notes[0].conflict).toBe(null);
		expect(app.notes[0].fieldTimes.conflict).toBeGreaterThan(0);
		expect(told).toEqual(['c1']);
		expect((await repo.versionsOf(n.id))[0].dismissed).toBe(true);
		await app.flush();
		await engine.run();
		expect(server.versionsOf(n.id)[0].dismissed).toBe(true);
		engine.stop();
	});
});
