import { openDB, type IDBPTransaction } from 'idb';
import type { Note, SyncMeta, Tag, Version } from '../model/types';
import { overStored } from '../sync/merge';

export interface NoteWriteOpts extends WriteOpts {
	/** The content changed too: also marks `content:<id>`, in the same transaction. */
	content?: boolean;
	/** Stored with the note, in the same transaction (a conflict's other side). */
	version?: Version;
	/**
	 * Written over whatever is stored now (see overStored): `base` is the editedAt of the stored
	 * copy this one grew from, `edited` whether its content changed since.
	 */
	over?: { base: number; edited: boolean; now: number };
}

export interface WriteOpts {
	/** A change that came from the server: not marked for pushing. */
	remote?: boolean;
}

export interface Repo {
	loadAll(): Promise<{
		notes: Note[];
		tags: Tag[];
		ui: Record<string, unknown>;
	}>;
	getNote(id: string): Promise<Note | undefined>;
	getTag(id: string): Promise<Tag | undefined>;
	/** Resolves with the note as stored (see NoteWriteOpts.over). */
	putNote(n: Note, opts?: NoteWriteOpts): Promise<Note>;
	putTag(t: Tag, opts?: WriteOpts): Promise<void>;
	deleteTag(id: string, opts?: WriteOpts): Promise<void>;
	putUi(key: string, value: unknown): Promise<void>;
	/** Keys `note:<id>`, `tag:<id>`, `content:<id>` changed locally since their last push. */
	outbox(): Promise<string[]>;
	markDirty(key: string): Promise<void>;
	/** Removes the key unless it was marked again after `ifUnchangedSince`. */
	clearDirty(key: string, ifUnchangedSince: number): Promise<void>;
	/**
	 * A time later than every outbox mark made before it and earlier than every one after,
	 * whatever the wall clock does (marks use the same clock).
	 */
	stamp(): Promise<number>;
	getSync(): Promise<SyncMeta>;
	putSync(m: SyncMeta): Promise<void>;
	/**
	 * Saves a run's progress, in one step, only while sync is on with `token`; returns whether
	 * it did. A run that outlives a Disconnect so cannot write anything back.
	 */
	saveProgress(p: SyncProgress, token: string): Promise<boolean>;
	putVersion(v: Version): Promise<void>;
	/** Newest first. */
	versionsOf(noteId: string): Promise<Version[]>;
	unpushedVersions(): Promise<Version[]>;
	markVersionPushed(id: string): Promise<void>;
	deleteVersion(id: string): Promise<void>;
}

/** What one sync run learns. */
export type SyncProgress = Pick<SyncMeta, 'cursor' | 'revs' | 'agreed' | 'sent'>;

/** What the repo stores for a version: the app never sees `pushed`. */
export type StoredVersion = Version & { pushed: boolean };

export const defaultSync = (): SyncMeta => ({
	cursor: 0,
	revs: {},
	agreed: {},
	sent: {},
	token: null,
	key: null,
	state: 'off'
});

/** `m` with a run's progress, copied in. */
export const withProgress = (m: SyncMeta, p: SyncProgress): SyncMeta =>
	copySync({ ...m, cursor: p.cursor, revs: p.revs, agreed: p.agreed, sent: p.sent });

/** A copy that shares nothing but the CryptoKey with the original. */
export const copySync = (m: SyncMeta): SyncMeta => ({
	...m,
	revs: { ...m.revs },
	agreed: { ...m.agreed },
	sent: Object.fromEntries(Object.entries(m.sent).map(([k, v]) => [k, [...v]]))
});

/** Fills in what data from before sync lacks. */
export const normNote = (n: Note): Note => ({ ...n, conflict: n.conflict ?? null });
export const normTag = (t: Tag): Tag => ({ ...t, changedAt: t.changedAt ?? 0 });

export const publicVersion = ({ pushed: _pushed, ...v }: StoredVersion): Version => v;
export const newestFirst = (a: Version, b: Version): number => b.createdAt - a.createdAt;

async function guard<T>(write: () => Promise<T>): Promise<T> {
	try {
		return await write();
	} catch (cause) {
		throw new Error('Not saved', { cause });
	}
}

/** The next outbox time: never behind the last one, so a clock stepping back cannot reorder. */
export const nextTick = (last: number) => Math.max(Date.now(), last + 1);

const CLOCK = 'clock';

type Tx = IDBPTransaction<any, any, 'readwrite'>;

/** Takes the next outbox time inside `tx` (which covers 'sync' and 'outbox'). */
async function tick(tx: Tx): Promise<number> {
	const sync = tx.objectStore('sync');
	let last = (await sync.get(CLOCK)) as number | undefined;
	// from before the clock was kept: the outbox holds the latest marks
	if (last === undefined)
		last = Math.max(0, ...((await tx.objectStore('outbox').getAll()) as number[]));
	const at = nextTick(last);
	await sync.put(at, CLOCK);
	return at;
}

export async function openRepo(name = 'notes'): Promise<Repo> {
	let blockedBy: (() => void) | undefined;
	const blocked = new Promise<never>((_, reject) => {
		blockedBy = () => reject(new Error('blocked by an older tab'));
	});
	const opening = openDB(name, 2, {
		// an older tab holds the old version open: run from memory rather than wait for it
		blocked: () => blockedBy?.(),
		// a newer tab needs this one gone: close and come back as the new version
		blocking() {
			db.close();
			if (typeof location !== 'undefined') location.reload();
		},
		async upgrade(d, oldVersion, _new, tx) {
			if (oldVersion < 1) {
				d.createObjectStore('notes', { keyPath: 'id' });
				d.createObjectStore('tags', { keyPath: 'id' });
				d.createObjectStore('ui');
			}
			d.createObjectStore('outbox');
			d.createObjectStore('sync');
			d.createObjectStore('versions', { keyPath: 'id' }).createIndex('noteId', 'noteId');
			if (oldVersion >= 1) {
				// everything that exists locally has never been pushed
				const at = Date.now();
				const outbox = tx.objectStore('outbox');
				const notes = await tx.objectStore('notes').getAllKeys();
				const tags = await tx.objectStore('tags').getAllKeys();
				for (const id of notes) await outbox.put(at, `note:${String(id)}`);
				for (const id of tags) await outbox.put(at, `tag:${String(id)}`);
			}
		}
	});
	let db: Awaited<typeof opening>;
	try {
		db = await Promise.race([opening, blocked]);
	} catch (e) {
		// opens once the old tab goes; this page runs from memory by then, so let it go again
		void opening.then((late) => late.close()).catch(() => {});
		throw e;
	}
	return {
		async loadAll() {
			const tx = db.transaction(['notes', 'tags', 'ui']);
			const [notes, tags, keys, values] = await Promise.all([
				tx.objectStore('notes').getAll(),
				tx.objectStore('tags').getAll(),
				tx.objectStore('ui').getAllKeys(),
				tx.objectStore('ui').getAll()
			]);
			const ui: Record<string, unknown> = {};
			keys.forEach((k, i) => (ui[String(k)] = values[i]));
			return { notes: notes.map(normNote), tags: tags.map(normTag), ui };
		},
		async getNote(id) {
			const n = await db.get('notes', id);
			return n && normNote(n);
		},
		async getTag(id) {
			const t = await db.get('tags', id);
			return t && normTag(t);
		},
		putNote: (n, opts) =>
			guard(async () => {
				const tx = db.transaction(['notes', 'outbox', 'sync', 'versions'], 'readwrite');
				const notes = tx.objectStore('notes');
				let note = n;
				let version = opts?.version;
				if (opts?.over) {
					const stored = await notes.get(n.id);
					const { base, edited, now } = opts.over;
					const r = overStored(n, stored && normNote(stored), base, edited, now);
					note = r.note;
					version = r.loser ?? version;
				}
				await notes.put(structuredClone(note));
				if (version)
					await tx.objectStore('versions').put({ ...structuredClone(version), pushed: false });
				if (!opts?.remote) {
					const at = await tick(tx);
					await tx.objectStore('outbox').put(at, `note:${n.id}`);
					if (opts?.content) await tx.objectStore('outbox').put(at, `content:${n.id}`);
				}
				await tx.done;
				return note;
			}),
		putTag: (t, opts) =>
			guard(async () => {
				const tx = db.transaction(['tags', 'outbox', 'sync'], 'readwrite');
				await tx.objectStore('tags').put(structuredClone(t));
				if (!opts?.remote) await tx.objectStore('outbox').put(await tick(tx), `tag:${t.id}`);
				await tx.done;
			}),
		deleteTag: (id, opts) =>
			guard(async () => {
				const tx = db.transaction(['tags', 'outbox', 'sync'], 'readwrite');
				await tx.objectStore('tags').delete(id);
				if (!opts?.remote) await tx.objectStore('outbox').put(await tick(tx), `tag:${id}`);
				await tx.done;
			}),
		putUi: (key, value) =>
			guard(async () => void (await db.put('ui', structuredClone(value), key))),
		outbox: async () => (await db.getAllKeys('outbox')).map(String),
		markDirty: (key) =>
			guard(async () => {
				const tx = db.transaction(['outbox', 'sync'], 'readwrite');
				await tx.objectStore('outbox').put(await tick(tx), key);
				await tx.done;
			}),
		stamp: () =>
			guard(async () => {
				const tx = db.transaction(['outbox', 'sync'], 'readwrite');
				const at = await tick(tx);
				await tx.done;
				return at;
			}),
		async clearDirty(key, ifUnchangedSince) {
			const tx = db.transaction('outbox', 'readwrite');
			const at = await tx.store.get(key);
			if (at !== undefined && at <= ifUnchangedSince) await tx.store.delete(key);
			await tx.done;
		},
		async getSync() {
			return copySync({ ...defaultSync(), ...(await db.get('sync', 'meta')) });
		},
		putSync: (m) => guard(async () => void (await db.put('sync', copySync(m), 'meta'))),
		async saveProgress(p, token) {
			let saved = false;
			await guard(async () => {
				const tx = db.transaction('sync', 'readwrite');
				const m = { ...defaultSync(), ...(await tx.store.get('meta')) } as SyncMeta;
				if (m.state === 'on' && m.token === token) {
					await tx.store.put(withProgress(m, p), 'meta');
					saved = true;
				}
				await tx.done;
			});
			return saved;
		},
		putVersion: (v) =>
			guard(async () => void (await db.put('versions', { ...structuredClone(v), pushed: false }))),
		async versionsOf(noteId) {
			const all: StoredVersion[] = await db.getAllFromIndex('versions', 'noteId', noteId);
			return all.map(publicVersion).sort(newestFirst);
		},
		async unpushedVersions() {
			const all: StoredVersion[] = await db.getAll('versions');
			return all.filter((v) => !v.pushed).map(publicVersion);
		},
		markVersionPushed: (id) =>
			guard(async () => {
				const tx = db.transaction('versions', 'readwrite');
				const v = await tx.store.get(id);
				if (v) await tx.store.put({ ...v, pushed: true });
				await tx.done;
			}),
		deleteVersion: (id) => guard(() => db.delete('versions', id))
	};
}
