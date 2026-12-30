import { defaultSync, type Repo } from '../db/idb';
import type { Version } from '../model/types';
import { sendLeft } from '../claude/cleanup';
import type { AppState, SyncStatus, VersionServer } from '../state/app.svelte';
import { httpTransport, Offline, Refused, type Transport } from './client';
import { deriveKeys } from './crypto';
import { imageArrived } from '../images/store';
import { createEngine, type Engine } from './engine';
import { syncLeader } from './tabs';
import { fetchVersions } from './versions';

export type ConnectResult = 'on' | 'refused' | 'offline';

/** How long a follower turning sync off waits for the leader to stop its run. */
const HOLD_WAIT = 10_000;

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
 * `{ image }` the leader stored an image fetched from the server.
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

	function setStatus(status: SyncStatus) {
		app.sync.status = status;
		if (leader) post({ status });
	}

	/** Leader only: starts or stops the engine to match what is stored; `restart` drops it first. */
	let refreshing = Promise.resolve();
	function refresh(restart = false): Promise<void> {
		refreshing = refreshing.then(async () => {
			if (!leader || closed) return;
			if (restart) void stopEngine();
			const m = await repo.getSync();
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
					onImage: (id) => post({ image: id })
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

	/** Stops the engine; resolves once a run it had in flight has ended. */
	function stopEngine(): Promise<void> {
		const stopped = engine?.stop() ?? Promise.resolve();
		engine = null;
		offWrites?.();
		offWrites = null;
		return stopped;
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
		// what turning sync off could not take down from this server goes first
		const claudeLeft = await sendLeft(old.claudeLeft, token, transport(token));
		await repo.putSync({ ...base, claudeLeft, claudeHold: false, token, key, state: 'on' });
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

	/** A follower asks the leader to stop its engine; resolves once it has, or after a wait. */
	async function holdLeader(): Promise<void> {
		if (!channel) return;
		const id = crypto.randomUUID();
		await new Promise<void>((resolve) => {
			const timer = setTimeout(resolve, HOLD_WAIT);
			waiting.set(id, () => {
				clearTimeout(timer);
				resolve();
			});
			post({ hold: id });
		});
		waiting.delete(id);
	}

	async function disconnect(): Promise<void> {
		// stored first: no tab's engine sends anything more for Claude from here on
		const before = await repo.getSync();
		if (before.state !== 'off') await repo.putSync({ ...before, claudeHold: true });
		// a run in flight ends before the copies it may be sending are read
		if (leader) await stopEngine();
		else await holdLeader();
		const old = await repo.getSync();
		// Claude's copies and sign-in go with sync; what the server does not take now is kept
		// (without the token) for the next Connect with this passphrase
		const claudeLeft = old.token
			? await sendLeft(old.claudeLeft, old.token, transport(old.token), {
					ids: Object.keys(old.claude.sent),
					signOut: true
				})
			: old.claudeLeft;
		await repo.putSync({ ...defaultSync(), claudeLeft });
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
