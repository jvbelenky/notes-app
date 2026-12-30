import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../state/app.svelte';
import { memoryRepo } from '../db/memory';
import { newNote } from '../model/edits';
import { defaultSync, type Repo } from '../db/idb';
import { Offline, type Transport } from './client';
import { fakeServer, type FakeServer } from './fakeServer';
import { startSync, SyncOff, type SyncSetup } from './setup';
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
	it('turning sync off deletes copies and disconnects Claude', async () => {
		const a = await tab();
		expect(await a.sync.connect(PASS)).toBe('on');
		const m = await a.repo.getSync();
		server.connect(m.token!).putClaudeNote('n1', {
			kind: 'plain',
			title: '',
			body: 'b',
			tags: [],
			images: []
		});
		await a.repo.putSync({ ...m, claude: { ...m.claude, sent: { n1: 'k' } } });
		await a.sync.disconnect();
		expect(server.claudeNotes.size).toBe(0);
		expect(server.claude.disconnects).toBe(1);
		expect(await a.repo.getSync()).toEqual(defaultSync());
		a.sync.close();
	});

	it('what an unreachable server missed is sent at the next Connect with the passphrase', async () => {
		let down = false;
		const a = await tab({
			transport: (t) => {
				const inner = server.connect(t);
				return {
					...inner,
					deleteClaudeNote: (id) =>
						down ? Promise.reject(new Offline()) : inner.deleteClaudeNote(id),
					disconnectClaude: () => (down ? Promise.reject(new Offline()) : inner.disconnectClaude())
				};
			}
		});
		expect(await a.sync.connect(PASS)).toBe('on');
		const m = await a.repo.getSync();
		const copy = { kind: 'plain' as const, title: '', body: 'b', tags: [], images: [] };
		await server.connect(m.token!).putClaudeNote('n1', copy);
		await a.repo.putSync({ ...m, claude: { ...m.claude, sent: { n1: 'k' } } });
		down = true;
		await a.sync.disconnect();
		const off = await a.repo.getSync();
		expect(off).toMatchObject({ state: 'off', token: null, key: null });
		expect(off.claudeLeft).toMatchObject([{ ids: ['n1'], signOut: true }]);
		expect(JSON.stringify(off.claudeLeft)).not.toContain(m.token!);
		expect(server.claudeNotes.has('n1')).toBe(true);
		down = false;
		expect(await a.sync.connect(PASS)).toBe('on');
		expect(server.claudeNotes.has('n1')).toBe(false);
		expect(server.claude.disconnects).toBe(1);
		expect((await a.repo.getSync()).claudeLeft).toEqual([]);
		a.sync.close();
	});
});

describe('turning sync off, held', () => {
	const copy = { kind: 'plain' as const, title: '', body: 'b', tags: [], images: [] };

	it('two unreachable sync-offs keep both cleanups', async () => {
		const servers = [server, fakeServer()];
		const tokens: string[] = [];
		let down = false;
		const a = await tab({
			transport: (t) => {
				if (!tokens.includes(t)) tokens.push(t);
				const inner = servers[tokens.indexOf(t)].connect(t);
				const fail = () => Promise.reject(new Offline());
				return {
					...inner,
					deleteClaudeNote: (id) => (down ? fail() : inner.deleteClaudeNote(id)),
					disconnectClaude: () => (down ? fail() : inner.disconnectClaude())
				};
			}
		});
		/** Connects, leaves copy `id` on the server, and turns sync off while it is unreachable. */
		async function offWith(pass: string, id: string, s: FakeServer, reachable = true) {
			down = !reachable;
			expect(await a.sync.connect(pass)).toBe('on');
			const m = await a.repo.getSync();
			await s.connect(m.token!).putClaudeNote(id, copy);
			await a.repo.putSync({ ...m, claude: { ...m.claude, sent: { [id]: 'k' } } });
			down = true;
			await a.sync.disconnect();
		}
		await offWith(PASS, 'n1', servers[0]);
		await offWith('other pass', 'n2', servers[1]);
		// the same server again, still unreachable: joined with what it still owes
		await offWith('other pass', 'n3', servers[1], false);
		const left = (await a.repo.getSync()).claudeLeft;
		expect(left.map((l) => [...l.ids].sort())).toEqual([['n1'], ['n2', 'n3']]);
		down = false;
		expect(await a.sync.connect(PASS)).toBe('on');
		expect(servers[0].claudeNotes.size).toBe(0);
		expect(servers[1].claudeNotes.size).toBe(2);
		expect((await a.repo.getSync()).claudeLeft.map((l) => l.ids)).toEqual([['n2', 'n3']]);
		await a.sync.disconnect();
		expect(await a.sync.connect('other pass')).toBe('on');
		expect(servers[1].claudeNotes.size).toBe(0);
		expect(servers[1].claude.disconnects).toBe(1);
		expect((await a.repo.getSync()).claudeLeft).toEqual([]);
		a.sync.close();
	});

	it('sync-off waits for a running upload before cleaning up', async () => {
		let release = () => {};
		const gate = new Promise<void>((r) => (release = r));
		let puts = 0;
		const a = await tab({
			transport: (t) => {
				const inner = server.connect(t);
				return {
					...inner,
					// already on its way when sync is turned off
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
		let done = false;
		const off = a.sync.disconnect().then(() => (done = true));
		await settle();
		expect(done).toBe(false);
		release();
		await off;
		await run;
		await settle();
		expect(server.claudeNotes.size).toBe(0);
		expect(await a.repo.getSync()).toEqual(defaultSync());
		a.sync.close();
	});
});
