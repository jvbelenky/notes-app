import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../state/app.svelte';
import { defaultSync, openRepo } from '../db/idb';
import { memoryRepo } from '../db/memory';
import { connectTabs, syncLeader } from './tabs';
import { createEngine } from './engine';
import { fakeServer } from './fakeServer';
import { open } from './crypto';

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

	it("organising a note before hearing of another tab's edit keeps that edit", async () => {
		const name = `tabs-test-${++db}`;
		const repoA = await openRepo(name);
		const repoB = await openRepo(name);
		const a = new AppState();
		const b = new AppState();
		await a.init(repoA);
		const n = a.createNote();
		a.editContent(n.id, { content: 'base' });
		await a.flush();
		await b.init(repoB);
		// no channel yet: B has not heard of A's edit when it archives
		await new Promise((r) => setTimeout(r, 2));
		a.editContent(n.id, { content: 'from A' });
		await a.flush();
		b.answer(n.id, 'letGo');
		await b.flush();
		expect(await repoB.getNote(n.id)).toMatchObject({ content: 'from A', archived: true });
		expect(b.notes.find((x) => x.id === n.id)?.content).toBe('from A');
		expect(await repoB.versionsOf(n.id)).toEqual([]);
	});

	it('is a no-op without BroadcastChannel', async () => {
		vi.stubGlobal('BroadcastChannel', undefined);
		const repo = await openRepo(`tabs-test-${++db}`);
		const app = new AppState();
		await app.init(repo);
		expect(() => connectTabs(app, repo)()).not.toThrow();
	});
});

describe('tabs with sync', () => {
	it("typing in a tab that does not sync keeps the other device's edit as a conflict", async () => {
		let t = 1_000_000;
		const clock = () => t;
		const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
			'encrypt',
			'decrypt'
		]);
		const server = fakeServer();
		await server.connect('tok').claim('tok');
		const meta = { ...defaultSync(), token: 'tok', key, state: 'on' as const };
		const pause = () => new Promise((r) => setTimeout(r, 2));

		// this browser: tabs A (runs the engine) and B, on one IndexedDB
		const name = `tabs-test-${++db}`;
		const repoA = await openRepo(name);
		const repoB = await openRepo(name);
		await repoA.putSync(meta);
		const a = new AppState();
		const b = new AppState();
		await a.init(repoA, clock);
		await b.init(repoB, clock);
		const off = [connectTabs(a, repoA), connectTabs(b, repoB)];
		const engineA = createEngine({
			repo: repoA,
			transport: server.connect('tok'),
			key,
			token: 'tok',
			app: a,
			now: clock
		});
		// a phone
		const phoneRepo = memoryRepo();
		await phoneRepo.putSync(meta);
		const phone = new AppState();
		await phone.init(phoneRepo, clock);
		const enginePhone = createEngine({
			repo: phoneRepo,
			transport: server.connect('tok'),
			key,
			token: 'tok',
			app: phone,
			now: clock
		});

		const n = a.createNote();
		a.editContent(n.id, { content: 'base' });
		await a.flush();
		await pause();
		await engineA.run();
		await enginePhone.run();
		await settle();
		expect(b.notes.find((x) => x.id === n.id)?.content).toBe('base');

		t += 1000;
		phone.editContent(n.id, { content: 'from phone' });
		await phone.flush();
		await pause();
		await enginePhone.run();

		t += 1000;
		b.editContent(n.id, { content: 'base + desk' }); // pending save in B
		await pause();
		await engineA.run(); // pulls the phone's edit and writes it
		await settle();
		await b.flush();
		await settle();
		await pause();
		await engineA.run();
		await enginePhone.run();
		await settle();

		// the desk's typing is on top everywhere; the phone's text survives as a conflict
		const vs = server.versionsOf(n.id);
		expect(vs).toHaveLength(1);
		expect(vs[0].kind).toBe('conflict');
		expect((await open<{ content: string }>(key, 'version', vs[0].id, vs[0].blob)).content).toBe(
			'from phone'
		);
		for (const app of [a, b, phone]) {
			const x = app.notes.find((y) => y.id === n.id)!;
			expect(x.content).toBe('base + desk');
			expect(x.conflict).toBe(vs[0].id);
		}
		off.forEach((f) => f());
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
		const request = vi.fn((_name: string, _opts: unknown, cb: () => Promise<unknown>) => {
			granted = cb;
			return new Promise(() => {});
		});
		const run = vi.fn();
		syncLeader(run, () => {}, { locks: { request } as unknown as LockManager, doc: shown() });
		expect(request.mock.calls[0][0]).toBe('notes-sync');
		expect(run).not.toHaveBeenCalled();
		let released = false;
		void granted!().then(() => (released = true));
		await settle();
		expect(run).toHaveBeenCalledOnce();
		expect(released).toBe(false);
	});

	it('a shown tab takes the job from the tab holding it, which then follows', async () => {
		const locks = fakeLocks();
		const a = { run: vi.fn(), lost: vi.fn() };
		syncLeader(a.run, a.lost, { locks, doc: shown() });
		await settle();
		expect(a.run).toHaveBeenCalledOnce();
		const b = { run: vi.fn(), lost: vi.fn() };
		syncLeader(b.run, b.lost, { locks, doc: shown() });
		await settle();
		expect(b.run).toHaveBeenCalledOnce();
		expect(a.lost).toHaveBeenCalledOnce();
		expect(b.lost).not.toHaveBeenCalled();
	});

	it('a hidden tab waits, takes the job when shown, and the old one queues again', async () => {
		const locks = fakeLocks();
		const a = { run: vi.fn(), lost: vi.fn() };
		syncLeader(a.run, a.lost, { locks, doc: shown() });
		const docB = hidden();
		const b = { run: vi.fn(), lost: vi.fn() };
		syncLeader(b.run, b.lost, { locks, doc: docB });
		await settle();
		expect(b.run).not.toHaveBeenCalled();
		docB.show();
		await settle();
		expect(b.run).toHaveBeenCalledOnce();
		expect(a.lost).toHaveBeenCalledOnce();
		// the tab that took it closes: the old one leads again, once
		locks.dropHolder();
		await settle();
		expect(a.run).toHaveBeenCalledTimes(2);
		expect(b.run).toHaveBeenCalledOnce();
	});

	it('being shown while leading changes nothing', async () => {
		const locks = fakeLocks();
		const doc = hidden();
		const a = { run: vi.fn(), lost: vi.fn() };
		syncLeader(a.run, a.lost, { locks, doc });
		await settle();
		doc.show();
		await settle();
		expect(a.run).toHaveBeenCalledOnce();
		expect(a.lost).not.toHaveBeenCalled();
	});
});

type Doc = { visibilityState: string; addEventListener(t: string, f: () => void): void };

function fakeDoc(state: string) {
	const fns: (() => void)[] = [];
	return {
		visibilityState: state,
		addEventListener: (_t: string, f: () => void) => void fns.push(f),
		show() {
			this.visibilityState = 'visible';
			for (const f of fns) f();
		}
	};
}
const shown = (): Doc & { show(): void } => fakeDoc('visible');
const hidden = (): Doc & { show(): void } => fakeDoc('hidden');

/** One lock with a queue, `steal` and `signal`, as navigator.locks behaves for one name. */
function fakeLocks(): LockManager & { dropHolder(): void } {
	type Waiter = {
		cb: () => Promise<unknown>;
		resolve: (v: unknown) => void;
		reject: (e: unknown) => void;
	};
	let holder: { end: (e?: unknown) => void } | null = null;
	let stealing = false;
	const queue: Waiter[] = [];
	const abort = () => new DOMException('', 'AbortError');
	function start(w: Waiter) {
		let done = false;
		holder = {
			end(e) {
				if (done) return;
				done = true;
				holder = null;
				if (e) w.reject(e);
				grant();
			}
		};
		void Promise.resolve(w.cb()).then(() => holder?.end());
	}
	function grant() {
		if (!holder && !stealing && queue.length) start(queue.shift()!);
	}
	const request = (
		_name: string,
		opts: { steal?: boolean; signal?: AbortSignal },
		cb: () => Promise<unknown>
	) =>
		new Promise((resolve, reject) => {
			const w: Waiter = { cb, resolve, reject };
			opts.signal?.addEventListener('abort', () => {
				const i = queue.indexOf(w);
				if (i >= 0) {
					queue.splice(i, 1);
					reject(abort());
				}
			});
			if (opts.steal) {
				stealing = true;
				holder?.end(abort());
				stealing = false;
				start(w);
			} else {
				queue.push(w);
				queueMicrotask(grant);
			}
		});
	return {
		request,
		query: async () => ({}),
		dropHolder: () => holder?.end()
	} as unknown as LockManager & { dropHolder(): void };
}
