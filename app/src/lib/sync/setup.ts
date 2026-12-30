import { defaultSync, type Repo } from '../db/idb';
import type { Version } from '../model/types';
import { addWipe, hashToken } from '../claude/cleanup';
import type { AppState, SyncStatus, VersionServer } from '../state/app.svelte';
import { httpTransport, Offline, Refused, Rejected, type Transport } from './client';
import { deriveKeys } from './crypto';
import { imageArrived } from '../images/store';
import { createEngine, type Engine } from './engine';
import { syncLeader } from './tabs';
import { fetchVersions } from './versions';

export type ConnectResult = 'on' | 'refused' | 'offline';

/** How long turning sync off waits for a run in flight (in this tab or the leader) to end. */
export const STOP_WAIT = 10_000;

/** How long a leader that stopped for a follower's sync-off starts no engine, at most. */
export const HOLD_WAIT = 15_000;

/** Whether `p` settled within `ms` (true) or the time ran out first (false). */
const bounded = (p: Promise<unknown>, ms: number) =>
	new Promise<boolean>((resolve) => {
		const timer = setTimeout(() => resolve(false), ms);
		void p.finally(() => {
			clearTimeout(timer);
			resolve(true);
		});
	});

/** Asked of the server while sync is off: there is no server to ask. */
export class SyncOff extends Error {
	constructor() {
		super('Sync is off');
		this.name = 'SyncOff';
	}
}

export interface SyncSetup extends VersionServer {
	/** Claims the server with the passphrase's token, stores the keys and starts syncing. */
	connect(passphrase: string): Promise<ConnectResult>;
	/** Stops syncing and forgets the keys and everything learned from the server; notes stay. */
	disconnect(): Promise<void>;
	/** Saves pending typing and runs once now, in whichever tab syncs. */
	syncNow(): Promise<void>;
	/** Whether sync is stored as on (a refused one too, until Disconnect). */
	isOn(): Promise<boolean>;
	/**
	 * A one-time code for Claude's sign-in page. Throws SyncOff while sync is off, and the
	 * server's Offline or Refused when it does not answer.
	 */
	pairClaude(): Promise<string>;
	/** Signs Claude out; throws as pairClaude does. */
	disconnectClaude(): Promise<void>;
	close(): void;
}

export interface SetupDeps {
	transport?: (token: string) => Transport;
	/** Calls `run` once this tab is the one that syncs, and `lost` if another tab takes that over. */
	lead?: (run: () => void, lost: () => void) => void;
}

/**
 * Messages on `BroadcastChannel('notes')`, beside the tabs' `{ key }`:
 * `{ poke: true }` a follower was focused or wrote; `{ sync: 'changed' }` SyncMeta changed;
 * `{ status }` the leader's status; `{ ask: true }` a tab wants it; `{ run, ran }` syncNow;
 * `{ image }` the leader stored an image fetched from the server;
 * `{ hold }` a follower is turning sync off, `{ held }` the leader stopped for it, `{ unhold }`
 * that follower is done.
 */
type Message = {
	poke?: unknown;
	sync?: unknown;
	status?: unknown;
	ask?: unknown;
	run?: unknown;
	ran?: unknown;
	image?: unknown;
	hold?: unknown;
	held?: unknown;
	unhold?: unknown;
};

const STATUSES: SyncStatus[] = ['off', 'idle', 'syncing', 'offline', 'refused'];

/**
 * Sync for one tab. Every tab can connect and disconnect; only the tab holding the lock runs
 * the engine, and the others forward their focus and writes to it and show its status.
 */
export function startSync(
	app: AppState,
	repo: Repo,
	url: string,
	{ transport = (token) => httpTransport(url, token), lead = syncLeader }: SetupDeps = {}
): SyncSetup {
	const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('notes');
	const post = (m: Message) => channel?.postMessage(m);
	let leader = false;
	let closed = false;
	let engine: Engine | null = null;
	let offWrites: (() => void) | null = null;
	const waiting = new Map<string, () => void>();
	// in memory only, never stored: sync is being turned off here (`turningOff`) or in a follower
	// this leader stopped for (`holds`, each until it is done or HOLD_WAIT passes); no engine
	// starts meanwhile, so nothing goes up after the wipe
	let turningOff = false;
	const holds = new Map<string, ReturnType<typeof setTimeout>>();
	const blocked = () => turningOff || holds.size > 0;
	function unhold(id: string) {
		const timer = holds.get(id);
		if (timer === undefined) return;
		clearTimeout(timer);
		holds.delete(id);
		void refresh(true);
	}

	function setStatus(status: SyncStatus) {
		app.sync.status = status;
		if (leader) post({ status });
	}

	/** Leader only: starts or stops the engine to match what is stored; `restart` drops it first. */
	let refreshing = Promise.resolve();
	function refresh(restart = false): Promise<void> {
		refreshing = refreshing.then(async () => {
			if (!leader || closed || blocked()) return;
			if (restart) void stopEngine();
			const m = await repo.getSync();
			if (blocked()) return;
			const on = m.state === 'on' && !!m.token && !!m.key;
			if (engine && !on) void stopEngine();
			if (on && !engine) {
				const e = createEngine({
					repo,
					transport: transport(m.token!),
					key: m.key!,
					token: m.token!,
					app,
					onStatus: (s) => post({ status: s }),
					onImage: (id) => post({ image: id }),
					// loaded only once a board is marked for Claude
					boardPicture: (n) => import('../claude/boardPicture').then((m) => m.boardPicture(n))
				});
				engine = e;
				offWrites = app.addWriteListener((_key, local) => {
					if (local) e.poke();
				});
				// not awaited: a slow server must not hold up a disconnect queued behind it
				void e.start();
			}
			// a refused Connect in this tab stays shown until something changes
			if (!on && (restart || app.sync.status !== 'refused')) setStatus('off');
		});
		return refreshing;
	}

	/** Every engine stopped and the run each had in flight: ended once all have. */
	let stopping: Promise<void> = Promise.resolve();
	/** Stops the engine; resolves once every run stopped so far has ended. */
	function stopEngine(): Promise<void> {
		if (engine) {
			const ended = engine.stop().catch(() => {});
			stopping = Promise.all([stopping, ended]).then(() => {});
		}
		engine = null;
		offWrites?.();
		offWrites = null;
		return stopping;
	}

	const forward = () => {
		if (!leader) post({ poke: true });
	};
	const onVisibility = () => {
		if (document.visibilityState === 'visible') forward();
	};
	// a follower's own writes reach the leader as `{ key }` from connectTabs, which cannot tell
	// local from remote; followers never apply remote ones, so their local writes poke here
	const offFollowerWrites = app.addWriteListener((_key, local) => {
		if (local) forward();
	});

	if (channel) {
		channel.onmessage = (e: MessageEvent) => {
			const m = e.data as Message | null;
			if (!m || typeof m !== 'object') return;
			if (leader) {
				if (typeof m.unhold === 'string') unhold(m.unhold);
				if (m.poke === true) engine?.poke();
				if (m.sync === 'changed') void refresh(true);
				if (m.ask === true) post({ status: engine ? app.sync.status : 'off' });
				if (typeof m.run === 'string') {
					const id = m.run;
					void refreshing.then(() => engine?.run()).then(() => post({ ran: id }));
				}
				// a follower is turning sync off: nothing more goes up from here
				if (typeof m.hold === 'string') {
					const id = m.hold;
					const timer = holds.get(id) ?? setTimeout(() => unhold(id), HOLD_WAIT);
					holds.set(id, timer);
					void stopEngine().then(() => post({ held: id }));
				}
			} else {
				if (typeof m.status === 'string' && STATUSES.includes(m.status as SyncStatus))
					app.sync.status = m.status as SyncStatus;
				if (typeof m.ran === 'string') waiting.get(m.ran)?.();
				if (typeof m.held === 'string') waiting.get(m.held)?.();
				// heard here only: a follower never posts it on
				if (typeof m.image === 'string') imageArrived(m.image);
			}
		};
	}
	if (typeof window !== 'undefined') window.addEventListener('focus', forward);
	if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);

	// until the leader answers, show what is stored
	void repo.getSync().then((m) => {
		if (!leader && app.sync.status === 'off' && m.state === 'on') app.sync.status = 'idle';
	});
	post({ ask: true });

	lead(
		() => {
			if (closed) return;
			leader = true;
			void refresh();
		},
		() => {
			// a tab that was shown syncs now; its status arrives on the channel
			leader = false;
			stopEngine();
		}
	);

	async function connect(passphrase: string): Promise<ConnectResult> {
		const { token, key } = await deriveKeys(passphrase);
		try {
			await transport(token).claim(token);
		} catch (e) {
			if (e instanceof Refused) {
				app.sync.status = 'refused';
				return 'refused';
			}
			if (e instanceof Offline) return 'offline';
			throw e;
		}
		const old = await repo.getSync();
		// a new server (or none before): what was learned from the old one means nothing here
		const base = old.token === token ? old : defaultSync();
		// a server whose Claude side sync-off could not wipe is wiped before anything syncs
		let claudeWipes = old.claudeWipes;
		const hash = await hashToken(token);
		if (claudeWipes.some((w) => w.tokenHash === hash)) {
			try {
				await transport(token).wipeClaude();
				claudeWipes = claudeWipes.filter((w) => w.tokenHash !== hash);
			} catch (e) {
				// tried again at the next Connect; nothing syncs until it goes through
				if (e instanceof Rejected) claudeWipes = claudeWipes.filter((w) => w.tokenHash !== hash);
				else if (e instanceof Offline) return 'offline';
				else throw e;
			}
		}
		await repo.putSync({ ...base, claudeWipes, token, key, state: 'on' });
		for (const n of app.notes) {
			// deleted before any sync: there is nothing on the server to delete
			if (n.deleted && base.revs[`note:${n.id}`] === undefined) continue;
			await repo.markDirty(`note:${n.id}`);
		}
		for (const t of app.tags) await repo.markDirty(`tag:${t.id}`);
		app.sync.status = 'syncing';
		if (leader) await refresh(true);
		else post({ sync: 'changed' });
		return 'on';
	}

	/** A follower asks the leader to stop its engine; resolves once its run has ended. */
	function holdLeader(id: string): Promise<void> {
		if (!channel) return Promise.resolve();
		return new Promise<void>((resolve) => {
			waiting.set(id, resolve);
			post({ hold: id });
		}).finally(() => waiting.delete(id));
	}

	async function disconnect(): Promise<void> {
		turningOff = true;
		const hold = crypto.randomUUID();
		try {
			// a run in flight (here or in the leader) ends first, so nothing it sends lands after
			// the wipe; a run that hangs is not waited for past the bound
			const stopped = await bounded(leader ? stopEngine() : holdLeader(hold), STOP_WAIT);
			const old = await repo.getSync();
			// Claude's side goes with sync: every copy, image, queued item and sign-in. A server that
			// does not answer is wiped at the next Connect to it (by the token's hash, not the token),
			// and so is one whose run did not stop in time: what it still sends may land after this
			let claudeWipes = old.claudeWipes;
			if (old.token) {
				const hash = await hashToken(old.token);
				try {
					await transport(old.token).wipeClaude();
					if (!stopped) claudeWipes = addWipe(claudeWipes, hash);
				} catch (e) {
					if (e instanceof Offline && !(e instanceof Rejected))
						claudeWipes = addWipe(claudeWipes, hash);
				}
			}
			await repo.putSync({ ...defaultSync(), claudeWipes });
		} finally {
			turningOff = false;
			// to whichever tab stopped for it (an id no one holds is ignored)
			post({ unhold: hold });
		}
		app.sync.status = 'off';
		if (leader) await refresh(true);
		else post({ sync: 'changed' });
	}

	async function syncNow(): Promise<void> {
		await app.flush();
		if (leader || !channel) {
			await refreshing;
			await engine?.run();
			return;
		}
		const id = crypto.randomUUID();
		await new Promise<void>((resolve) => {
			waiting.set(id, resolve);
			post({ run: id });
		});
		waiting.delete(id);
	}

	/** Runs `f` with the stored token's transport while connected; any tab may. Never throws. */
	async function withServer<T>(f: (t: Transport, key: CryptoKey) => Promise<T>, none: T) {
		try {
			const m = await repo.getSync();
			if (closed || m.state !== 'on' || !m.token || !m.key) return none;
			return await f(transport(m.token), m.key);
		} catch {
			return none;
		}
	}

	const versions = (noteId: string): Promise<Version[]> =>
		withServer((t, key) => fetchVersions(t, key, noteId), []);
	const dismiss = (id: string): Promise<void> => withServer((t) => t.dismiss(id), undefined);

	function close() {
		closed = true;
		for (const timer of holds.values()) clearTimeout(timer);
		holds.clear();
		stopEngine();
		offFollowerWrites();
		channel?.close();
		if (typeof window !== 'undefined') window.removeEventListener('focus', forward);
		if (typeof document !== 'undefined')
			document.removeEventListener('visibilitychange', onVisibility);
	}

	const isOn = async () => (await repo.getSync()).state === 'on';

	/** Runs `f` with the stored token's transport, in any tab; SyncOff unless sync is on. */
	async function claudeServer<T>(f: (t: Transport) => Promise<T>): Promise<T> {
		const m = await repo.getSync();
		if (closed || m.state !== 'on' || !m.token) throw new SyncOff();
		return f(transport(m.token));
	}
	const pairClaude = () => claudeServer((t) => t.pairClaude());
	const disconnectClaude = () => claudeServer((t) => t.disconnectClaude());

	return {
		connect,
		disconnect,
		syncNow,
		isOn,
		close,
		versions,
		dismiss,
		pairClaude,
		disconnectClaude
	};
}
