import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../state/app.svelte';
import { openRepo } from '../db/idb';
import { connectTabs, syncLeader } from './tabs';

/** Same-name channels hear each other, like tabs of one origin (not themselves). */
class FakeChannel {
	static all = new Set<FakeChannel>();
	onmessage: ((e: { data: unknown }) => void) | null = null;
	constructor(public name: string) {
		FakeChannel.all.add(this);
	}
	postMessage(data: unknown) {
		for (const c of FakeChannel.all) {
			if (c !== this && c.name === this.name) queueMicrotask(() => c.onmessage?.({ data }));
		}
	}
	close() {
		FakeChannel.all.delete(this);
	}
}

let db = 0;
const settle = () => new Promise((r) => setTimeout(r, 30));

async function twoTabs() {
	const name = `tabs-test-${++db}`;
	const repoA = await openRepo(name);
	const repoB = await openRepo(name);
	const a = new AppState();
	const b = new AppState();
	await a.init(repoA);
	await b.init(repoB);
	const offA = connectTabs(a, repoA);
	const offB = connectTabs(b, repoB);
	return { a, b, repoA, repoB, off: () => (offA(), offB()) };
}

beforeEach(() => vi.stubGlobal('BroadcastChannel', FakeChannel));
afterEach(() => {
	vi.unstubAllGlobals();
	FakeChannel.all.clear();
});

describe('connectTabs', () => {
	it('a note or tag written in one tab shows in the other', async () => {
		const { a, b, off } = await twoTabs();
		const n = a.createNote();
		a.editContent(n.id, { content: 'hello' });
		const tag = a.addTag({ name: 'work' });
		await a.flush();
		await settle();
		expect(b.notes.find((x) => x.id === n.id)?.content).toBe('hello');
		expect(b.tags.map((t) => t.name)).toEqual(['work']);
		a.deleteTags([tag.id]);
		await a.flush();
		await settle();
		expect(b.tags).toEqual([]);
		off();
	});

	it('does not echo what it applied from a message', async () => {
		const { a, b, off } = await twoTabs();
		const sent: string[] = [];
		const spy = new FakeChannel('notes');
		spy.onmessage = (e) => sent.push((e.data as { key: string }).key);
		a.createNote();
		await a.flush();
		await settle();
		expect(b.notes).toHaveLength(1);
		expect(sent).toHaveLength(1); // only A's own write, no echo from B
		off();
	});

	it('a tab message keeps typing and takes newer metadata', async () => {
		const { a, b, repoB, off } = await twoTabs();
		const n = a.createNote();
		await a.flush();
		await settle();
		b.editContent(n.id, { content: 'typing in B' }); // pending save in B
		a.answer(n.id, 'letGo'); // archives in A
		await a.flush();
		await settle();
		const inB = b.notes.find((x) => x.id === n.id)!;
		expect(inB.content).toBe('typing in B');
		expect(inB.archived).toBe(true);
		await b.flush();
		const stored = await repoB.getNote(n.id);
		expect(stored?.archived).toBe(true);
		expect(stored?.content).toBe('typing in B');
		off();
	});

	it('a message in flight does not undo what this tab changed meanwhile', async () => {
		const { a, b, repoB, off } = await twoTabs();
		const n = a.createNote();
		await a.flush();
		await settle();
		// A writes; while B's reload is under way, B organises the same note
		const getNote = repoB.getNote.bind(repoB);
		let organised = false;
		repoB.getNote = async (id) => {
			const old = await getNote(id);
			if (!organised) {
				organised = true;
				b.answer(n.id, 'letGo');
			}
			return old;
		};
		a.editContent(n.id, { content: 'from A' });
		await a.flush();
		await settle();
		await b.flush();
		await settle();
		expect(b.notes.find((x) => x.id === n.id)?.archived).toBe(true);
		expect((await repoB.getNote(n.id))?.archived).toBe(true);
		off();
	});

	it('keeps its own newer metadata over an older message', async () => {
		const { a, b, off } = await twoTabs();
		const n = a.createNote();
		await a.flush();
		await settle();
		a.answer(n.id, 'letGo');
		await a.flush();
		await settle();
		b.editContent(n.id, { content: 'x' });
		b.answer(n.id, 'restore');
		await b.flush();
		await settle();
		expect(a.notes.find((x) => x.id === n.id)?.archived).toBe(false);
		off();
	});

	it('is a no-op without BroadcastChannel', async () => {
		vi.stubGlobal('BroadcastChannel', undefined);
		const repo = await openRepo(`tabs-test-${++db}`);
		const app = new AppState();
		await app.init(repo);
		expect(() => connectTabs(app, repo)()).not.toThrow();
	});
});

describe('syncLeader', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('runs at once without navigator.locks', () => {
		vi.stubGlobal('navigator', {});
		const run = vi.fn();
		syncLeader(run);
		expect(run).toHaveBeenCalledOnce();
	});

	it('runs once it holds the lock and keeps holding it', async () => {
		let granted: (() => Promise<unknown>) | undefined;
		const request = vi.fn((_name: string, cb: () => Promise<unknown>) => {
			granted = cb;
			return Promise.resolve();
		});
		vi.stubGlobal('navigator', { locks: { request } });
		const run = vi.fn();
		syncLeader(run);
		expect(request.mock.calls[0][0]).toBe('notes-sync');
		expect(run).not.toHaveBeenCalled();
		let released = false;
		void granted!().then(() => (released = true));
		await settle();
		expect(run).toHaveBeenCalledOnce();
		expect(released).toBe(false);
	});
});
