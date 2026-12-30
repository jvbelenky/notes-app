import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../state/app.svelte';
import { memoryRepo } from '../db/memory';
import { newNote } from '../model/edits';
import { defaultSync, type Repo } from '../db/idb';
import { httpTransport, Offline, type Transport } from './client';
import { hashToken } from '../claude/cleanup';
import { fakeServer, type FakeServer } from './fakeServer';
import { startSync, STOP_WAIT, SyncOff, type SyncSetup } from './setup';
import { onImageArrived } from '../images/store';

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

const PASS = 'correct horse';
const settle = () => new Promise((r) => setTimeout(r, 30));
let server: FakeServer;

interface Tab {
	app: AppState;
	repo: Repo;
	sync: SyncSetup;
	/** Makes this tab the one that syncs. */
	lead: () => void;
}

async function tab(
	opts: { repo?: Repo; leader?: boolean; transport?: (t: string) => Transport } = {}
): Promise<Tab> {
	const repo = opts.repo ?? memoryRepo();
	const app = new AppState();
	await app.init(repo);
	let take = () => {};
	const sync = startSync(app, repo, 'http://sync.test', {
		transport: opts.transport ?? ((t) => server.connect(t)),
		lead: (run) => {
			take = run;
			if (opts.leader !== false) run();
		}
	});
	return { app, repo, sync, lead: () => take() };
}

const offline: Transport = new Proxy({} as Transport, {
	get: () => () => Promise.reject(new Offline())
});

beforeEach(() => {
	server = fakeServer();
	vi.stubGlobal('BroadcastChannel', FakeChannel);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	FakeChannel.all.clear();
});

describe('connect', () => {
	it('stores the keys, pushes every note and tag, and stays on', async () => {
		const a = await tab();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'before sync' });
		const t = a.app.addTag({ name: 'work' });
		await a.app.flush();

		expect(await a.sync.connect(PASS)).toBe('on');
		await a.sync.syncNow();
		const m = await a.repo.getSync();
		expect(m.state).toBe('on');
		expect(m.token).toEqual(expect.any(String));
		expect(m.key?.extractable).toBe(false);
		expect(a.app.sync.status).toBe('idle');
		expect(server.items.has(`note:${n.id}`)).toBe(true);
		expect(server.items.has(`tag:${t.id}`)).toBe(true);
		a.sync.close();
	});

	it('a refused passphrase stores nothing and keeps local data', async () => {
		const first = await tab();
		expect(await first.sync.connect(PASS)).toBe('on');
		first.sync.close();

		const b = await tab();
		const n = b.app.createNote();
		b.app.editContent(n.id, { content: 'mine' });
		await b.app.flush();
		expect(await b.sync.connect('another')).toBe('refused');
		expect(b.app.sync.status).toBe('refused');
		expect((await b.repo.getSync()).state).toBe('off');
		expect((await b.repo.getSync()).token).toBe(null);
		expect(server.items.has(`note:${n.id}`)).toBe(false);
		expect((await b.repo.getNote(n.id))?.content).toBe('mine');
		b.sync.close();
	});

	it('an unreachable server stores nothing', async () => {
		const a = await tab({ transport: () => offline });
		expect(await a.sync.connect(PASS)).toBe('offline');
		expect(a.app.sync.status).toBe('off');
		expect((await a.repo.getSync()).state).toBe('off');
		a.sync.close();
	});
});

describe('after connecting', () => {
	it('starts on load without asking', async () => {
		const a = await tab();
		await a.sync.connect(PASS);
		a.sync.close();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'written while closed' });
		await a.app.flush();

		const again = await tab({ repo: a.repo });
		await settle();
		expect(again.app.sync.status).toBe('idle');
		expect(server.items.has(`note:${n.id}`)).toBe(true);
		again.sync.close();
	});

	it('a local write runs sync 2 s later; a remote one does not', async () => {
		const a = await tab();
		await a.sync.connect(PASS);
		let calls = 0;
		const b = await tab({
			transport: (t) => {
				const inner = server.connect(t);
				return new Proxy(inner, {
					get:
						(o, k: keyof Transport) =>
						(...args: unknown[]) => (calls++, (o[k] as (...a: unknown[]) => unknown)(...args))
				});
			}
		});
		await b.sync.connect(PASS);
		vi.useFakeTimers();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'from a' });
		await vi.advanceTimersByTimeAsync(300 + 2_100);
		vi.useRealTimers();
		await vi.waitFor(() => expect(server.items.has(`note:${n.id}`)).toBe(true));
		vi.useFakeTimers();

		await b.sync.syncNow();
		expect(b.app.notes.find((x) => x.id === n.id)?.content).toBe('from a');
		const before = calls;
		await vi.advanceTimersByTimeAsync(2_100);
		expect(calls).toBe(before);
		a.sync.close();
		b.sync.close();
	});

	it('disconnect stops syncing and forgets the server; notes stay', async () => {
		const a = await tab();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'kept' });
		await a.sync.connect(PASS);
		await a.sync.disconnect();
		const m = await a.repo.getSync();
		expect(m).toMatchObject({ state: 'off', token: null, key: null, cursor: 0, revs: {} });
		expect(a.app.sync.status).toBe('off');
		expect(a.app.notes.map((x) => x.content)).toEqual(['kept']);

		const after = a.app.createNote();
		a.app.editContent(after.id, { content: 'not sent' });
		await a.sync.syncNow();
		await settle();
		expect(server.items.has(`note:${after.id}`)).toBe(false);
		a.sync.close();
	});
});

describe('disconnect during a run', () => {
	async function gated() {
		let gate: Promise<void> | null = null;
		let release = () => {};
		const transport = (t: string): Transport => {
			const inner = server.connect(t);
			return {
				...inner,
				pull: async (since) => {
					const page = await inner.pull(since);
					if (gate) await gate;
					return page;
				}
			};
		};
		const hold = () => (gate = new Promise<void>((r) => (release = r)));
		return { transport, hold, release: () => release() };
	}

	it('in the leader: nothing of the old connection is written back', async () => {
		const g = await gated();
		const a = await tab({ transport: g.transport });
		await a.sync.connect(PASS);
		await a.sync.syncNow();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'pending' });
		g.hold();
		const run = a.sync.syncNow();
		await settle();
		// waits for the run in flight to end before it clears anything
		const off = a.sync.disconnect();
		await settle();
		g.release();
		await off;
		await run;
		await settle();
		expect(await a.repo.getSync()).toEqual(defaultSync());
		a.sync.close();
	});

	it('from a follower: nothing of the old connection is written back', async () => {
		const g = await gated();
		const repo = memoryRepo();
		const leader = await tab({ repo, transport: g.transport });
		const follower = await tab({ repo, leader: false });
		await leader.sync.connect(PASS);
		await leader.sync.syncNow();
		const n = leader.app.createNote();
		leader.app.editContent(n.id, { content: 'pending' });
		g.hold();
		const run = leader.sync.syncNow();
		await settle();
		// the leader's run ends before the follower clears anything
		const off = follower.sync.disconnect();
		await settle();
		g.release();
		await off;
		await run;
		await settle();
		expect(await repo.getSync()).toEqual(defaultSync());
		expect(leader.app.sync.status).toBe('off');
		leader.sync.close();
		follower.sync.close();
	});
});

describe('two tabs', () => {
	async function pair() {
		const repo = memoryRepo();
		const leader = await tab({ repo });
		const follower = await tab({ repo, leader: false });
		return { leader, follower };
	}

	it("connecting in a follower starts the leader's engine and both show its status", async () => {
		const { leader, follower } = await pair();
		expect(await follower.sync.connect(PASS)).toBe('on');
		await settle();
		expect(leader.app.sync.status).toBe('idle');
		expect(follower.app.sync.status).toBe('idle');

		const n = follower.app.createNote();
		follower.app.editContent(n.id, { content: 'typed in the follower' });
		await follower.sync.syncNow();
		expect(server.items.has(`note:${n.id}`)).toBe(true);

		await follower.sync.disconnect();
		await settle();
		expect(leader.app.sync.status).toBe('off');
		expect(follower.app.sync.status).toBe('off');
		leader.sync.close();
		follower.sync.close();
	});

	it('a follower disconnecting clears a refusal the leader shows', async () => {
		const repo = memoryRepo();
		let refuse = false;
		const leader = await tab({
			repo,
			transport: (t) => (refuse ? server.connect('someone else') : server.connect(t))
		});
		const follower = await tab({ repo, leader: false });
		await leader.sync.connect(PASS);
		await leader.sync.syncNow();
		refuse = true;
		await follower.sync.connect(PASS);
		await settle();
		expect(leader.app.sync.status).toBe('refused');
		expect(follower.app.sync.status).toBe('refused');
		await follower.sync.disconnect();
		await settle();
		expect(leader.app.sync.status).toBe('off');
		expect(follower.app.sync.status).toBe('off');
		leader.sync.close();
		follower.sync.close();
	});

	it('a tab opened later learns the status from the leader', async () => {
		const repo = memoryRepo();
		const leader = await tab({ repo });
		await leader.sync.connect(PASS);
		const late = await tab({ repo, leader: false });
		await settle();
		expect(late.app.sync.status).toBe('idle');
		leader.sync.close();
		late.sync.close();
	});

	it("a follower's focus pokes the leader", async () => {
		const { leader, follower } = await pair();
		await leader.sync.connect(PASS);
		await settle();
		// stored behind the app's back: no write listener fires in the leader
		const n = { ...newNote('quiet', Date.now()), content: 'quiet' };
		await leader.repo.putNote(n);
		vi.useFakeTimers();
		vi.stubGlobal('window', new EventTarget());
		follower.sync.close();
		const again = await tab({ repo: leader.repo, leader: false });
		window.dispatchEvent(new Event('focus'));
		await vi.advanceTimersByTimeAsync(1_900);
		expect(server.items.has(`note:${n.id}`)).toBe(false);
		await vi.advanceTimersByTimeAsync(200);
		vi.useRealTimers();
		await vi.waitFor(() => expect(server.items.has(`note:${n.id}`)).toBe(true));
		leader.sync.close();
		again.sync.close();
	});

	it('an image the leader fetches is announced to the other tabs once', async () => {
		// another device uploads an image and a note that shows it
		const other = await tab();
		await other.sync.connect(PASS);
		const id = crypto.randomUUID();
		await other.repo.putImage({
			id,
			hash: 'h',
			bytes: new Uint8Array([1, 2, 3]).buffer,
			uploaded: false
		});
		const n = other.app.createNote();
		const doc = { type: 'doc', content: [{ type: 'image', attrs: { src: `img:${id}` } }] };
		other.app.editContent(n.id, { type: 'rich', content: JSON.stringify(doc) });
		await other.sync.syncNow();
		other.sync.close();
		expect(server.images.has(id)).toBe(true);

		const { leader, follower } = await pair();
		const posted: unknown[] = [];
		const post = FakeChannel.prototype.postMessage;
		vi.spyOn(FakeChannel.prototype, 'postMessage').mockImplementation(function (
			this: FakeChannel,
			data: unknown
		) {
			posted.push(data);
			post.call(this, data);
		});
		// one module serves both tabs here: the leader's engine calls once, the follower once more
		const heard: string[] = [];
		const off = onImageArrived((x) => heard.push(x));
		await leader.sync.connect(PASS);
		await leader.sync.syncNow();
		await settle();
		off();
		expect(heard).toEqual([id, id]);
		expect(posted.filter((m) => (m as { image?: unknown }).image !== undefined)).toEqual([
			{ image: id }
		]);
		leader.sync.close();
		follower.sync.close();
	});
});

describe('versions', () => {
	it('come from the server only while connected, in any tab; failures say nothing', async () => {
		const a = await tab();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'one' });
		await a.repo.putVersion({
			id: 'v1',
			noteId: n.id,
			createdAt: 1,
			kind: 'conflict',
			type: 'plain',
			title: '',
			content: 'theirs',
			dismissed: false
		});
		expect(await a.sync.versions(n.id)).toEqual([]);
		await a.sync.connect(PASS);
		await a.sync.syncNow();

		const b = await tab({ repo: memoryRepo(), leader: false });
		expect(await b.sync.versions(n.id)).toEqual([]);
		await b.sync.connect(PASS);
		expect((await b.sync.versions(n.id)).map((v) => v.content)).toEqual(['theirs']);
		await b.sync.dismiss('v1');
		expect(server.versionsOf(n.id)[0].dismissed).toBe(true);

		const c = await tab({ repo: b.repo, leader: false, transport: () => offline });
		expect(await c.sync.versions(n.id)).toEqual([]);
		await c.sync.dismiss('v1');
		for (const t of [a, b, c]) t.sync.close();
	});
});

describe('claude', () => {
	it('pairs and disconnects while sync is on; says so while it is off', async () => {
		const a = await tab();
		await expect(a.sync.pairClaude()).rejects.toBeInstanceOf(SyncOff);
		await expect(a.sync.disconnectClaude()).rejects.toBeInstanceOf(SyncOff);
		expect(await a.sync.connect(PASS)).toBe('on');
		const code = await a.sync.pairClaude();
		expect(code).toBe(server.claude.code);
		await a.sync.disconnectClaude();
		expect(server.claude.disconnects).toBe(1);
		a.sync.close();
	});
});

describe('turning sync off', () => {
	const copy = { kind: 'plain' as const, title: '', body: 'b', tags: [], images: [] };

	it("sync-off wipes Claude's side", async () => {
		const a = await tab();
		expect(await a.sync.connect(PASS)).toBe('on');
		const m = await a.repo.getSync();
		const t = server.connect(m.token!);
		await t.putClaudeNote('n1', copy);
		await t.putClaudeImage('n1', '1.png', new Uint8Array([1]), 'image/png');
		server.enqueue({ kind: 'create', noteId: null, payload: { title: 'x' } });
		await a.sync.disconnect();
		expect(server.claudeNotes.size).toBe(0);
		expect(server.claudeImages.size).toBe(0);
		expect(server.inbox).toEqual([]);
		expect(server.claude.wipes).toBe(1);
		expect(await a.repo.getSync()).toEqual(defaultSync());
		a.sync.close();
	});

	it('unreachable sync-off keeps a pending wipe that Connect sends first', async () => {
		const servers = [server, fakeServer()];
		const tokens: string[] = [];
		let down = false;
		const calls: string[] = [];
		const a = await tab({
			transport: (t) => {
				if (!tokens.includes(t)) tokens.push(t);
				const inner = servers[tokens.indexOf(t)].connect(t);
				return {
					...inner,
					pull: (since) => (calls.push('pull'), inner.pull(since)),
					wipeClaude: () => {
						calls.push('wipe');
						return down ? Promise.reject(new Offline()) : inner.wipeClaude();
					}
				};
			}
		});
		/** Connects, leaves a copy, and turns sync off while Claude's side is unreachable. */
		async function offUnreachable(pass: string, i: number) {
			down = false;
			expect(await a.sync.connect(pass)).toBe('on');
			await a.sync.syncNow();
			await servers[i].connect(tokens[i]).putClaudeNote('n1', copy);
			down = true;
			await a.sync.disconnect();
		}
		await offUnreachable(PASS, 0);
		await offUnreachable('other pass', 1);
		const off = await a.repo.getSync();
		expect(off).toMatchObject({ state: 'off', token: null, key: null });
		expect(off.claudeWipes).toHaveLength(2);
		expect(JSON.stringify(off.claudeWipes)).not.toContain(tokens[0]);
		expect(servers.map((s) => s.claudeNotes.size)).toEqual([1, 1]);
		// unreachable at Connect too: not connected, the record stays
		expect(await a.sync.connect(PASS)).toBe('offline');
		expect((await a.repo.getSync()).claudeWipes).toHaveLength(2);
		down = false;
		calls.length = 0;
		expect(await a.sync.connect(PASS)).toBe('on');
		await a.sync.syncNow();
		expect(calls.slice(0, 2)).toEqual(['wipe', 'pull']);
		expect(servers.map((s) => s.claudeNotes.size)).toEqual([0, 1]);
		expect((await a.repo.getSync()).claudeWipes).toHaveLength(1);
		await a.sync.disconnect();
		expect(await a.sync.connect('other pass')).toBe('on');
		expect(servers[1].claudeNotes.size).toBe(0);
		expect((await a.repo.getSync()).claudeWipes).toEqual([]);
		a.sync.close();
	});

	/** A tab whose Claude uploads are let through by `gate` (never, if it never resolves). */
	async function uploading(gate: Promise<void>, repo = memoryRepo()) {
		let puts = 0;
		const counts = { pulls: 0 };
		const a = await tab({
			repo,
			transport: (t) => {
				const inner = server.connect(t);
				return {
					...inner,
					pull: (since) => (counts.pulls++, inner.pull(since)),
					putClaudeNote: async (id, c) => {
						puts++;
						await gate;
						await inner.putClaudeNote(id, c);
					}
				};
			}
		});
		expect(await a.sync.connect(PASS)).toBe('on');
		await a.sync.syncNow();
		const n = a.app.createNote();
		a.app.editContent(n.id, { content: 'for claude' });
		a.app.setForClaude(n.id, true);
		const run = a.sync.syncNow();
		await vi.waitFor(() => expect(puts).toBe(1));
		return { a, run, counts };
	}

	it('sync-off waits for a running upload before wiping', async () => {
		let release = () => {};
		const { a, run } = await uploading(new Promise<void>((r) => (release = r)));
		let done = false;
		const off = a.sync.disconnect().then(() => (done = true));
		await settle();
		expect(done).toBe(false);
		release();
		await off;
		await run;
		expect(server.claudeNotes.size).toBe(0);
		expect(await a.repo.getSync()).toEqual(defaultSync());
		a.sync.close();
	});

	it('sync-off finishes within the bound when a run hangs', async () => {
		const { a } = await uploading(new Promise<void>(() => {}));
		vi.useFakeTimers();
		let done = false;
		const off = a.sync.disconnect().then(() => (done = true));
		await vi.advanceTimersByTimeAsync(STOP_WAIT - 100);
		expect(done).toBe(false);
		await vi.advanceTimersByTimeAsync(200);
		vi.useRealTimers();
		await off;
		expect(server.claude.wipes).toBe(1);
		expect((await a.repo.getSync()).state).toBe('off');
		a.sync.close();
	});

	it('a follower turning sync off waits for the leader to stop, within the bound', async () => {
		const repo = memoryRepo();
		const { a: leader } = await uploading(new Promise<void>(() => {}), repo);
		const follower = await tab({ repo, leader: false });
		vi.useFakeTimers();
		let done = false;
		const off = follower.sync.disconnect().then(() => (done = true));
		await vi.advanceTimersByTimeAsync(STOP_WAIT - 100);
		expect(done).toBe(false);
		await vi.advanceTimersByTimeAsync(200);
		vi.useRealTimers();
		await off;
		expect(server.claude.wipes).toBe(1);
		expect((await repo.getSync()).state).toBe('off');
		leader.sync.close();
		follower.sync.close();
	});
	it('a stop that times out leaves a pending wipe even after a successful wipe', async () => {
		const { a } = await uploading(new Promise<void>(() => {}));
		const token = (await a.repo.getSync()).token!;
		vi.useFakeTimers();
		const off = a.sync.disconnect();
		await vi.advanceTimersByTimeAsync(STOP_WAIT + 100);
		vi.useRealTimers();
		await off;
		expect(server.claude.wipes).toBe(1);
		expect((await a.repo.getSync()).claudeWipes).toEqual([{ tokenHash: await hashToken(token) }]);
		expect(await a.sync.connect(PASS)).toBe('on');
		expect(server.claude.wipes).toBe(2);
		expect((await a.repo.getSync()).claudeWipes).toEqual([]);
		a.sync.close();
	});

	it("a server without the wipe route doesn't block Connect", async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response(null, { status: 404 }))
		);
		const a = await tab({
			transport: (t) => ({
				...server.connect(t),
				wipeClaude: () => httpTransport('http://sync.test', t).wipeClaude()
			})
		});
		expect(await a.sync.connect(PASS)).toBe('on');
		const token = (await a.repo.getSync()).token!;
		await a.sync.disconnect();
		expect((await a.repo.getSync()).claudeWipes).toEqual([]);
		// a pending wipe left for it (a sync-off that timed out): Connect goes through
		await a.repo.putSync({
			...defaultSync(),
			claudeWipes: [{ tokenHash: await hashToken(token) }]
		});
		expect(await a.sync.connect(PASS)).toBe('on');
		expect((await a.repo.getSync()).claudeWipes).toEqual([]);
		a.sync.close();
	});

	it('no engine starts while sync is being turned off', async () => {
		const other = new FakeChannel('notes');
		// in the leader: a lead change and a SyncMeta change while it waits for its run
		let release = () => {};
		const { a, counts } = await uploading(new Promise<void>((r) => (release = r)));
		const pulls = counts.pulls;
		const off = a.sync.disconnect();
		await settle();
		other.postMessage({ sync: 'changed' });
		a.lead();
		await settle();
		expect(counts.pulls).toBe(pulls);
		release();
		await off;
		await settle();
		expect(counts.pulls).toBe(pulls);
		expect(server.claudeNotes.size).toBe(0);
		a.sync.close();

		// in a leader answering a follower's hold
		server = fakeServer();
		const repo = memoryRepo();
		let release2 = () => {};
		const leader = await uploading(new Promise<void>((r) => (release2 = r)), repo);
		const follower = await tab({ repo, leader: false });
		const before = leader.counts.pulls;
		const off2 = follower.sync.disconnect();
		await settle();
		other.postMessage({ sync: 'changed' });
		await settle();
		expect(leader.counts.pulls).toBe(before);
		release2();
		await off2;
		await settle();
		expect(leader.counts.pulls).toBe(before);
		expect(server.claudeNotes.size).toBe(0);
		expect(leader.a.app.sync.status).toBe('off');
		leader.a.sync.close();
		follower.sync.close();
		other.close();
	});
});
