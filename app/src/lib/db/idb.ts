import { openDB } from 'idb';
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
	/** Each outbox key with its mark (see newMark). */
	outboxMarks(): Promise<Map<string, number>>;
	/** Removes the key if it still holds `mark`: not if it was marked again since. */
	clearMark(key: string, mark: number): Promise<void>;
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
	putImage(img: StoredImage): Promise<void>;
	getImage(id: string): Promise<StoredImage | undefined>;
	/** Whether the image is here, without reading its bytes. */
	hasImage(id: string): Promise<boolean>;
	imageByHash(hash: string): Promise<StoredImage | undefined>;
	/** Reads only the images not uploaded. */
	unuploadedImages(): Promise<StoredImage[]>;
	markImageUploaded(id: string): Promise<void>;
}

/**
 * An image on this device. `hash` is the SHA-256 of the bytes as first added, so the same image
 * added again is found; one fetched from the server has none ('', so it is not matched to a later
 * paste of the same picture), and is `uploaded` already.
 */
export type StoredImage = { id: string; hash: string; bytes: ArrayBuffer; uploaded: boolean };

/** As IndexedDB holds it: `pending` (indexed) only while not uploaded. */
type ImageRow = StoredImage & { pending?: 1 };
const toRow = (img: StoredImage): ImageRow => (img.uploaded ? img : { ...img, pending: 1 });
const fromRow = ({ pending: _p, ...img }: ImageRow): StoredImage => img;

/** What one sync run learns. */
export type SyncProgress = Pick<
	SyncMeta,
	'cursor' | 'revs' | 'agreed' | 'sent' | 'claude' | 'claudeLeft'
>;

/** What the repo stores for a version: the app never sees `pushed`. */
export type StoredVersion = Version & { pushed: boolean };

export const defaultSync = (): SyncMeta => ({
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

/** `m` with a run's progress, copied in. */
export const withProgress = (m: SyncMeta, p: SyncProgress): SyncMeta =>
	copySync({
		...m,
		cursor: p.cursor,
		revs: p.revs,
		agreed: p.agreed,
		sent: p.sent,
		claude: p.claude,
		claudeLeft: p.claudeLeft
	});

/** A copy that shares nothing but the CryptoKey with the original. */
export const copySync = (m: SyncMeta): SyncMeta => ({
	...m,
	revs: { ...m.revs },
	agreed: { ...m.agreed },
	sent: Object.fromEntries(Object.entries(m.sent).map(([k, v]) => [k, [...v]])),
	claude: {
		sent: { ...m.claude?.sent },
		device: m.claude?.device ?? null,
		applied: { ...m.claude?.applied },
		edited: { ...m.claude?.edited },
		unmarked: { ...m.claude?.unmarked }
	},
	claudeLeft: (Array.isArray(m.claudeLeft) ? m.claudeLeft : []).map((l) => ({
		...l,
		ids: [...l.ids]
	})),
	claudeHold: m.claudeHold ?? false
});

/** Fills in what older data lacks: a conflict (from before sync), a pin (from before pins). */
export const normNote = (n: Note): Note => ({
	...n,
	conflict: n.conflict ?? null,
	pinned: n.pinned ?? false,
	forClaude: n.forClaude ?? false
});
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

/**
 * An outbox mark: unique to the write that made it (a clock that steps back, or two writes in
 * one millisecond, cannot make two alike), so a key marked again can be told from one that was
 * not. Ordering by them is only good to the millisecond.
 */
export const newMark = () => Date.now() + Math.random() * 0.999;

export async function openRepo(name = 'notes'): Promise<Repo> {
	let blockedBy: (() => void) | undefined;
	const blocked = new Promise<never>((_, reject) => {
		blockedBy = () => reject(new Error('blocked by an older tab'));
	});
	const opening = openDB(name, 3, {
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
			if (oldVersion < 2) {
				d.createObjectStore('outbox');
				d.createObjectStore('sync');
				d.createObjectStore('versions', { keyPath: 'id' }).createIndex('noteId', 'noteId');
			}
			if (oldVersion < 3) {
				const images = d.createObjectStore('images', { keyPath: 'id' });
				images.createIndex('hash', 'hash');
				images.createIndex('pending', 'pending');
			}
			if (oldVersion === 1) {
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
				const tx = db.transaction(['notes', 'outbox', 'versions'], 'readwrite');
				const notes = tx.objectStore('notes');
				const versions = tx.objectStore('versions');
				// Every write is asked for at once, before anything is awaited, so a page closed
				// right after still stores it. What another tab stored is read first and, if it
				// must be kept, written over the plain write in this same transaction.
				const read = opts?.over ? notes.get(n.id) : null;
				void notes.put(structuredClone(n));
				if (opts?.version) void versions.put({ ...structuredClone(opts.version), pushed: false });
				if (!opts?.remote) {
					const at = newMark();
					void tx.objectStore('outbox').put(at, `note:${n.id}`);
					if (opts?.content) void tx.objectStore('outbox').put(at, `content:${n.id}`);
				}
				let note = n;
				if (read && opts?.over) {
					const stored = await read;
					const { base, edited, now } = opts.over;
					const r = overStored(n, stored && normNote(stored), base, edited, now);
					if (r.note !== n) {
						note = r.note;
						void notes.put(structuredClone(note));
						// no longer what the server sent: it must go up
						if (opts.remote) void tx.objectStore('outbox').put(newMark(), `note:${n.id}`);
					}
					if (r.loser) void versions.put({ ...structuredClone(r.loser), pushed: false });
				}
				await tx.done;
				return note;
			}),
		putTag: (t, opts) =>
			guard(async () => {
				const tx = db.transaction(['tags', 'outbox'], 'readwrite');
				void tx.objectStore('tags').put(structuredClone(t));
				if (!opts?.remote) void tx.objectStore('outbox').put(newMark(), `tag:${t.id}`);
				await tx.done;
			}),
		deleteTag: (id, opts) =>
			guard(async () => {
				const tx = db.transaction(['tags', 'outbox'], 'readwrite');
				void tx.objectStore('tags').delete(id);
				if (!opts?.remote) void tx.objectStore('outbox').put(newMark(), `tag:${id}`);
				await tx.done;
			}),
		putUi: (key, value) =>
			guard(async () => void (await db.put('ui', structuredClone(value), key))),
		outbox: async () => (await db.getAllKeys('outbox')).map(String),
		async outboxMarks() {
			const tx = db.transaction('outbox');
			const [keys, marks] = await Promise.all([tx.store.getAllKeys(), tx.store.getAll()]);
			return new Map(keys.map((k, i) => [String(k), marks[i] as number]));
		},
		markDirty: (key) => guard(async () => void (await db.put('outbox', newMark(), key))),
		async clearDirty(key, ifUnchangedSince) {
			const tx = db.transaction('outbox', 'readwrite');
			const at = await tx.store.get(key);
			if (at !== undefined && at <= ifUnchangedSince) await tx.store.delete(key);
			await tx.done;
		},
		async clearMark(key, mark) {
			const tx = db.transaction('outbox', 'readwrite');
			if ((await tx.store.get(key)) === mark) await tx.store.delete(key);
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
		deleteVersion: (id) => guard(() => db.delete('versions', id)),
		putImage: (img) => guard(async () => void (await db.put('images', toRow(img)))),
		async getImage(id) {
			const row: ImageRow | undefined = await db.get('images', id);
			return row && fromRow(row);
		},
		hasImage: async (id) => (await db.getKey('images', id)) !== undefined,
		async imageByHash(hash) {
			const row: ImageRow | undefined = await db.getFromIndex('images', 'hash', hash);
			return row && fromRow(row);
		},
		async unuploadedImages() {
			const rows: ImageRow[] = await db.getAllFromIndex('images', 'pending', 1);
			return rows.map(fromRow);
		},
		markImageUploaded: (id) =>
			guard(async () => {
				const tx = db.transaction('images', 'readwrite');
				const row: ImageRow | undefined = await tx.store.get(id);
				if (row) await tx.store.put({ ...fromRow(row), uploaded: true });
				await tx.done;
			})
	};
}
