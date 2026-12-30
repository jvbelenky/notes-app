import type { Repo, SyncProgress } from '../db/idb';
import type { Note, Tag, Version } from '../model/types';
import { DAY, isBlank, placeOf } from '../model/lifecycle';
import { claudeCopy, copyKey, type ClaudeCopy } from '../claude/copy';
import { claudeImage } from '../claude/images';
import { UNMARKED_FOR, unmarkedAt } from '../claude/unmarked';
import type { ImageIO } from '../images/prepare';
import type { AppState, RemovedTag } from '../state/app.svelte';
import {
	Offline,
	Refused,
	Rejected,
	type Claimed,
	type PushItem,
	type Row,
	type Transport
} from './client';
import { open, openBytes, seal, sealBytes } from './crypto';
import { noteImages } from '../model/text';
import { imageArrived } from '../images/store';
import { mergeNote, mergeTag, sameSynced } from './merge';
import { getEditor } from '../ui/editorHandle';

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'refused';

export interface Engine {
	/**
	 * Uploads new images, pushes dirty items and unpushed versions, pulls until the server has no
	 * more, then fetches the images the pulled notes show that are not here.
	 */
	run(): Promise<void>;
	readonly status: SyncStatus | 'off';
	/**
	 * Runs now, then on focus, when shown, after poke and every minute (shown or not: only one
	 * tab runs it); resolves after the first run.
	 */
	start(): Promise<void>;
	/**
	 * Stops the cadence; no further run starts, and one in flight no longer sets the status nor
	 * sends anything more. Resolves once that run has ended.
	 */
	stop(): Promise<void>;
	/** Call after a local write: runs 2 s after the last one. */
	poke(): void;
}

export interface EngineDeps {
	repo: Repo;
	transport: Transport;
	key: CryptoKey;
	/** The token `transport` sends: progress is saved only while it is the stored one. */
	token: string;
	app: AppState;
	now?: () => number;
	/** Told each status the engine sets. */
	onStatus?: (status: SyncStatus) => void;
	/** Told each image fetched and stored, after this tab's listeners heard of it. */
	onImage?: (id: string) => void;
	/**
	 * A picture of a board for Claude's copy, or null when there is none to give (then none goes).
	 * Throws when one can't be made: then the copy is left as it is, and tried again next run.
	 */
	boardPicture?: (n: Note) => Promise<Blob | null>;
	/** How Claude's copies of images are measured and re-encoded; the browser's by default. */
	imageIO?: ImageIO;
}

const MAX_TRIES = 3;
const POKE_DELAY = 2_000;
const PERIOD = 60_000;
const RETRY_FIRST = 5_000;
const RETRY_MAX = 300_000;

/** An item to push: a note, a tag, or null for a tag deleted here. */
type Pending =
	{ kind: 'note'; id: string; value: Note } | { kind: 'tag'; id: string; value: Tag | null };

type Progress = SyncProgress;

const MAX_SENT = 10;
/** Items per push request, and their blobs' total length: a request must fit a worker's limits. */
const CHUNK_ITEMS = 20;
const CHUNK_BYTES = 4_000_000;
/** A blob the server can store in one row (its MAX_BLOB). */
const MAX_BLOB = 1_900_000;
/** Splits `blobs`' indexes into runs of at most CHUNK_ITEMS, CHUNK_BYTES long in all. */
function chunks(blobs: string[]): [number, number][] {
	const out: [number, number][] = [];
	for (let i = 0; i < blobs.length;) {
		let j = i + 1;
		let bytes = blobs[i].length;
		while (j < blobs.length && j - i < CHUNK_ITEMS && bytes + blobs[j].length <= CHUNK_BYTES)
			bytes += blobs[j++].length;
		out.push([i, j]);
		i = j;
	}
	return out;
}
/** What a delete seals, so the server cannot forge one. */
const TOMBSTONE = { deleted: true } as const;

/** The run was stopped or sync disconnected under it: it ends without a word. */
class Stopped extends Error {}

const keyOf = (kind: string, id: string) => `${kind}:${id}`;

/** Same fields, same values, whatever their order. */
function sameTag(a: Tag, b: Tag): boolean {
	const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Tag>;
	return [...keys].every((k) => JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null));
}
const newId = () => crypto.randomUUID();
/** The only image ids the server takes. */
const IMAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How long an image the server does not have waits before it is asked for again, at first and at most. */
const IMAGE_WAIT_FIRST = 30_000;
const IMAGE_WAIT_MAX = 60 * 60_000;
/** Marks a `sent` key the server turned away: not on the server, and not sent again. */
const TURNED_AWAY = '!';
/** How long a copy short of an image waits before it is sent again with no new image. */
const SHORT_WAIT = 60 * 60_000;

/** The editedAt both sides hold: a push whose answer was lost may be what the server has. */
function agreedFor(m: Progress, id: string, remote: Note | null): number | null {
	if (remote && m.sent[id]?.includes(remote.editedAt)) return remote.editedAt;
	return m.agreed[id] ?? null;
}

/** Bookkeeping once a server row of a note is merged in. */
function settleNote(m: Progress, row: Row, remote: Note | null) {
	m.revs[keyOf('note', row.id)] = row.rev;
	if (remote) m.agreed[row.id] = remote.editedAt;
	delete m.sent[row.id];
}

export function createEngine({
	repo,
	transport,
	key,
	token,
	app,
	now = Date.now,
	onStatus,
	onImage,
	boardPicture = async () => null,
	imageIO
}: EngineDeps): Engine {
	/** Stopped from outside: nothing more is sent, and a run in flight no longer shows. */
	let halted = false;
	/** Items the server cannot take, as they were then: left here until they change. */
	const tooLarge = new Set<string>();
	/** Images a pulled note shows that the server did not have (yet): asked for again each run. */
	const wantedImages = new Set<string>();
	/**
	 * Whether the next run looks through every note for images not here: the first run does (a
	 * reload or another tab may have left some behind), and so does the one after a run that
	 * failed (the notes it pulled are not pulled again).
	 */
	let scanImages = true;
	/** The notes marked For Claude at the last run: one unmarked since is noted as such. */
	let markedBefore = new Set<string>();
	/**
	 * Copies that went up short of an image, by note id: sent again only once one of `missing`
	 * arrives here, or after `SHORT_WAIT`.
	 */
	const shortCopies = new Map<string, { key: string; at: number; missing: Set<string> }>();
	/** Each note's images, as of its editedAt: a scan reads a doc only when it changed. */
	const imagesSeen = new Map<string, { at: number; ids: string[] }>();
	/** Wanted images the server did not have: when each is asked for again, and the wait after. */
	const retries = new Map<string, { at: number; wait: number }>();
	const sizeKey = (p: Pending) =>
		`${keyOf(p.kind, p.id)}@${p.kind === 'note' ? p.value.editedAt : (p.value?.changedAt ?? 0)}`;

	function setStatus(status: SyncStatus) {
		if (halted) return;
		app.sync.status = status;
		onStatus?.(status);
	}

	// ── one run ───────────────────────────────────────────────────

	/** Saves progress unless sync was stopped or disconnected meanwhile; then the run ends. */
	async function save(p: Progress) {
		if (halted || !(await repo.saveProgress(p, token))) throw new Stopped();
	}

	/** Clears an item's outbox keys unless they were marked again since `marks` was read. */
	async function clear(kind: 'note' | 'tag', id: string, marks: Map<string, number>) {
		const keys = kind === 'note' ? [keyOf('note', id), keyOf('content', id)] : [keyOf(kind, id)];
		for (const k of keys) {
			const mark = marks.get(k);
			if (mark !== undefined) await repo.clearMark(k, mark);
		}
	}

	/**
	 * A row's sealed payload: null for a sealed delete, undefined when it does not open or
	 * disagrees with the row (a server cannot make a device delete or change anything).
	 */
	async function unseal(row: Row): Promise<Note | Tag | null | undefined> {
		let v: unknown;
		try {
			if (row.blob === null) throw new Error('no blob');
			v = await open(key, row.kind, row.id, row.blob);
		} catch {
			console.warn(`sync: skipped a ${row.kind} that does not open`);
			return undefined;
		}
		const dead =
			typeof v === 'object' && v !== null && (v as { deleted?: unknown }).deleted === true;
		if (dead !== row.deleted) {
			console.warn(`sync: skipped a ${row.kind} that does not match its row`);
			return undefined;
		}
		return dead ? null : (v as Note | Tag);
	}

	/** Content is dirty if marked, or if it moved on from what both sides agreed (decided now). */
	const contentDirtyOf = (local: Note, marked: boolean, agreed: number | null) =>
		marked || local.editedAt !== agreed;

	async function toPush(p: Pending, m: Progress): Promise<PushItem> {
		const live =
			p.kind === 'note' ? (p.value.deleted ? null : { ...p.value, deleted: false }) : p.value;
		const blob = await seal(key, p.kind, p.id, live ?? TOMBSTONE);
		const stamp = p.kind === 'note' ? p.value.editedAt : p.value ? p.value.changedAt : now();
		const baseRev = m.revs[keyOf(p.kind, p.id)] ?? 0;
		return { kind: p.kind, id: p.id, baseRev, stamp, deleted: live === null, blob };
	}

	/**
	 * Merges a refused push with the server's row. Returns what to push again, 'done' when the
	 * item now matches the server, or 'keep' to leave it dirty for a later run.
	 */
	async function resolve(
		p: Pending,
		row: Row,
		m: Progress,
		contentDirty: Set<string>
	): Promise<Pending | 'done' | 'keep'> {
		const remote = await unseal(row);
		if (remote === undefined) return 'keep';
		if (p.kind === 'note') {
			// read after the round trip, with no await before applyRemote: typing saved meanwhile counts
			const local = app.noteSnapshot(p.id) ?? p.value;
			const r = remote as Note | null;
			const agreed = agreedFor(m, p.id, r);
			const { note, loser } = mergeNote(local, r, {
				localContentDirty: contentDirtyOf(local, contentDirty.has(p.id), agreed),
				agreedEditedAt: agreed,
				now: now(),
				newId
			});
			const losers = new Map(loser ? [[p.id, loser]] : []);
			if ((await app.applyRemote([note], [], { losers })).includes(p.id)) return 'keep';
			settleNote(m, row, r);
			// deletes are final: nothing more can be pushed
			return r ? { kind: 'note', id: p.id, value: note } : 'done';
		}
		m.revs[keyOf('tag', p.id)] = row.rev;
		if (remote === null) {
			await app.applyRemote([], [{ id: p.id, deleted: true }]);
			return 'done';
		}
		const local = app.tagSnapshot(p.id) ?? null;
		// deleted here: the delete wins, pushed over the row we now know
		if (!local) return { kind: 'tag', id: p.id, value: null };
		const merged = mergeTag(local, remote as Tag, row.stamp)!;
		await app.applyRemote([], [merged]);
		return { kind: 'tag', id: p.id, value: merged };
	}

	async function push(m: Progress): Promise<void> {
		// each key's mark as read now: one marked again later is not cleared, whatever the clock
		const marks = await repo.outboxMarks();
		const keys = [...marks.keys()];
		const noteIds = new Set<string>();
		const tagIds = new Set<string>();
		const contentDirty = new Set<string>();
		for (const k of keys) {
			const i = k.indexOf(':');
			const [kind, id] = [k.slice(0, i), k.slice(i + 1)];
			if (kind === 'tag') tagIds.add(id);
			else noteIds.add(id);
			if (kind === 'content') contentDirty.add(id);
		}
		let pending: Pending[] = [];
		for (const id of noteIds) {
			const n = await repo.getNote(id);
			const unsent = m.revs[keyOf('note', id)] === undefined;
			if (!n || (unsent && isBlank(n))) await clear('note', id, marks);
			else pending.push({ kind: 'note', id, value: n });
		}
		for (const id of tagIds)
			pending.push({ kind: 'tag', id, value: (await repo.getTag(id)) ?? null });
		pending = pending.filter((p) => !tooLarge.has(sizeKey(p)));

		for (let tries = 0; pending.length && tries < MAX_TRIES; tries++) {
			const again: Pending[] = [];
			const items = await Promise.all(pending.map((p) => toPush(p, m)));
			for (const [i, j] of chunks(items.map((x) => x.blob)))
				again.push(
					...(await pushChunk(pending.slice(i, j), items.slice(i, j), m, contentDirty, marks))
				);
			pending = again;
		}
	}

	/** Pushes one request's worth; returns what to push again. */
	async function pushChunk(
		pending: Pending[],
		items: PushItem[],
		m: Progress,
		contentDirty: Set<string>,
		marks: Map<string, number>
	): Promise<Pending[]> {
		// remembered before sending: if the answer is lost, the server may hold these
		for (const p of pending) {
			if (p.kind !== 'note' || p.value.deleted) continue;
			const sent = (m.sent[p.id] ??= []);
			if (!sent.includes(p.value.editedAt)) sent.push(p.value.editedAt);
			if (sent.length > MAX_SENT) sent.shift();
		}
		await save(m);
		const results = await transport.push(items);
		const again: Pending[] = [];
		const done: Pending[] = [];
		for (const [i, p] of pending.entries()) {
			const r = results[i];
			if (!r.ok && 'error' in r) {
				// stays here, marked, and is not sent again until it changes
				console.warn(`sync: a ${p.kind} is too large for the server; kept on this device`);
				tooLarge.add(sizeKey(p));
				continue;
			}
			if (r.ok) {
				m.revs[keyOf(p.kind, p.id)] = r.rev;
				if (p.kind === 'note') {
					m.agreed[p.id] = p.value.editedAt;
					delete m.sent[p.id];
				}
				done.push(p);
				continue;
			}
			const next = await resolve(p, r.row, m, contentDirty);
			if (next === 'done') done.push(p);
			else if (next !== 'keep') again.push(next);
		}
		await save(m);
		for (const p of done) await clear(p.kind, p.id, marks);
		return again;
	}

	async function pushVersions(): Promise<void> {
		const vs = await repo.unpushedVersions();
		if (vs.length === 0) return;
		const sealed = await Promise.all(
			vs.map(async (v: Version) => ({
				id: v.id,
				noteId: v.noteId,
				createdAt: v.createdAt,
				kind: v.kind,
				blob: await seal(key, 'version', v.id, v)
			}))
		);
		const fits = vs.filter((_, i) => sealed[i].blob.length <= MAX_BLOB);
		const fitSealed = sealed.filter((x) => x.blob.length <= MAX_BLOB);
		// too large: it stays here, marked so it is not sealed again every run
		for (const v of vs)
			if (!fits.includes(v)) {
				console.warn('sync: a version is too large for the server; kept on this device');
				await repo.markVersionPushed(v.id);
			}
		// each request's worth is marked once it lands, so a cut connection resends only the rest
		for (const [i, j] of chunks(fitSealed.map((x) => x.blob))) {
			await transport.putVersions(fitSealed.slice(i, j));
			for (const v of fits.slice(i, j)) {
				// a dismissal is written as a change to the version, so it comes back here until sent
				if (v.kind === 'conflict' && v.dismissed) await transport.dismiss(v.id);
				await repo.markVersionPushed(v.id);
			}
		}
	}

	/** Uploads each image not on the server yet; one that fails is left for the next run. */
	async function uploadImages(): Promise<void> {
		for (const img of await repo.unuploadedImages()) {
			if (halted) return;
			try {
				await transport.putImage(img.id, await sealBytes(key, 'image', img.id, img.bytes));
				await repo.markImageUploaded(img.id);
			} catch (e) {
				if (e instanceof Rejected) {
					// stays here, marked so it is not sealed and sent again every run
					console.warn('sync: an image the server will not take; kept on this device');
					await repo.markImageUploaded(img.id);
				} else if (!(e instanceof Offline || e instanceof Refused))
					console.warn('sync: an image did not upload', e);
			}
		}
	}

	/** The images a live or archived rich note or board shows. */
	function imagesShown(n: Note | undefined): string[] {
		if (!n) return [];
		if (n.deleted || n.trashedAt !== null || n.type === 'plain') {
			imagesSeen.delete(n.id);
			return [];
		}
		const seen = imagesSeen.get(n.id);
		if (seen?.at === n.editedAt) return seen.ids;
		const ids = noteImages(n).filter((id) => IMAGE_ID.test(id));
		imagesSeen.set(n.id, { at: n.editedAt, ids });
		return ids;
	}

	/**
	 * Fetches the images `noteIds` show that are not here (every note's, when `all`), and those
	 * wanted before.
	 */
	async function fetchImages(noteIds: Set<string>, all: boolean): Promise<void> {
		// a note pulled again may come with its images: those are asked for at once
		for (const id of noteIds)
			for (const img of imagesShown(app.noteSnapshot(id))) {
				wantedImages.add(img);
				retries.delete(img);
			}
		if (all) {
			const here = new Set(app.notes.map((n) => n.id));
			for (const id of imagesSeen.keys()) if (!here.has(id)) imagesSeen.delete(id);
			for (const n of app.notes) for (const img of imagesShown(n)) wantedImages.add(img);
		}
		if (wantedImages.size) {
			// only images some note still shows
			const shown = new Set(app.notes.flatMap(imagesShown));
			for (const id of wantedImages)
				if (!shown.has(id)) {
					wantedImages.delete(id);
					retries.delete(id);
				}
		}
		for (const id of [...wantedImages]) {
			if (halted) return;
			const retry = retries.get(id);
			if (retry && now() < retry.at) continue;
			try {
				if (await repo.hasImage(id)) {
					wantedImages.delete(id);
					retries.delete(id);
					continue;
				}
				const sealed = await transport.getImage(id);
				if (!sealed) {
					// not uploaded yet: asked for again later, each time a while later still
					const wait = retry ? Math.min(retry.wait * 2, IMAGE_WAIT_MAX) : IMAGE_WAIT_FIRST;
					retries.set(id, { at: now() + wait, wait });
					continue;
				}
				wantedImages.delete(id);
				retries.delete(id);
				let bytes: ArrayBuffer;
				try {
					bytes = await openBytes(key, 'image', id, sealed);
				} catch {
					console.warn('sync: skipped an image that does not open');
					continue;
				}
				await repo.putImage({ id, hash: '', bytes, uploaded: true });
				imageArrived(id);
				onImage?.(id);
				for (const [noteId, s] of shortCopies) if (s.missing.has(id)) shortCopies.delete(noteId);
			} catch (e) {
				// the server will never give it
				if (e instanceof Rejected) wantedImages.delete(id);
				else if (!(e instanceof Offline || e instanceof Refused))
					console.warn('sync: an image did not arrive', e);
			}
		}
	}

	// ── Claude ────────────────────────────────────────────────────

	/**
	 * A Claude call that failed is tried again next run; it never fails the run (the next pull
	 * finds out if the server is gone). A refused token, or a stop, still ends the run.
	 */
	function claudeFailed(e: unknown, what: string) {
		if (e instanceof Refused || e instanceof Stopped) throw e;
		if (!(e instanceof Offline)) console.warn(`sync: ${what} did not reach Claude`, e);
	}

	/** Ends the run before something goes up for Claude once the engine is stopped. */
	function mayUpload(): void {
		if (halted) throw new Stopped();
	}

	/** Puts up one image for Claude; false if it should be tried again next run. */
	async function claudeUpload(noteId: string, name: string, img: ArrayBuffer, png = false) {
		let made: Awaited<ReturnType<typeof claudeImage>>;
		try {
			made = await claudeImage(img, imageIO, png ? 'image/png' : undefined);
		} catch {
			// not a picture this device can make: never sent
			console.warn('sync: an image Claude cannot be sent');
			return { name: null, again: false };
		}
		const full = png ? name : `${name}.${made.type === 'image/png' ? 'png' : 'jpg'}`;
		mayUpload();
		try {
			await transport.putClaudeImage(noteId, full, new Uint8Array(made.bytes), made.type);
			return { name: full, again: false };
		} catch (e) {
			if (e instanceof Rejected) return { name: null, again: false };
			throw e;
		}
	}

	/**
	 * Uploads a copy's images; their names in body order, and whether one is still to come.
	 * Null when a board's picture can't be made now: its copy is not to go up without it.
	 */
	async function claudeImages(n: Note, copy: ClaudeCopy) {
		const names: string[] = [];
		const missing: string[] = [];
		for (const [i, id] of copy.imageIds.entries()) {
			const stored = await repo.getImage(id);
			// not on this device yet: the copy goes without it, and again once it is
			if (!stored) {
				missing.push(id);
				continue;
			}
			const up = await claudeUpload(n.id, String(i + 1), stored.bytes);
			if (up.name) names.push(up.name);
		}
		if (copy.kind === 'board') {
			let pic: Blob | null;
			try {
				pic = await boardPicture(n);
			} catch (e) {
				console.warn("sync: a board's picture for Claude could not be made", e);
				return null;
			}
			if (pic) {
				const up = await claudeUpload(n.id, 'board.png', await pic.arrayBuffer(), true);
				if (up.name) names.push(up.name);
			}
		}
		return { names, missing };
	}

	/** The notes marked For Claude and live, as they are now. */
	function markedNow(): Map<string, Note> {
		const marked = new Map<string, Note>();
		for (const n of app.notes)
			if (n.forClaude && placeOf(n) === 'live') marked.set(n.id, app.noteSnapshot(n.id)!);
		return marked;
	}

	/** Notes when each note marked last run, or sent, was unmarked: what Claude queued before still lands. */
	async function claudeUnmarks(m: Progress): Promise<void> {
		const marked = markedNow();
		let changed = false;
		for (const id of new Set([...markedBefore, ...Object.keys(m.claude.sent)])) {
			if (marked.has(id)) continue;
			// when Vivian unmarked it (here or elsewhere), else when this device first saw it so
			const at = unmarkedAt(app.noteSnapshot(id)) ?? m.claude.unmarked[id] ?? now();
			if (m.claude.unmarked[id] !== at) {
				m.claude.unmarked[id] = at;
				changed = true;
			}
		}
		markedBefore = new Set(marked.keys());
		if (changed) await save(m);
	}

	/** Takes down a copy; false if it should be tried again next run. */
	async function claudeRemove(id: string): Promise<boolean> {
		try {
			await transport.deleteClaudeNote(id);
		} catch (e) {
			if (!(e instanceof Rejected)) {
				claudeFailed(e, 'removing a copy');
				return false;
			}
		}
		return true;
	}

	/**
	 * Brings Claude's readable copies up to date: each marked live note whose copy changed goes
	 * up, and the copy of each note no longer marked and live comes down. `copies` are the notes
	 * with a copy up on the server (null when not known): a copy this device sent that is gone
	 * (another device turned sync off) goes up again, and one another device left up for a note
	 * this device holds as not marked comes down.
	 */
	async function claudeCopies(m: Progress, copies: Set<string> | null): Promise<void> {
		const sent = m.claude.sent;
		const marked = markedNow();
		if (copies) {
			let changed = false;
			for (const id of Object.keys(sent))
				if (marked.has(id) && !copies.has(id) && !sent[id].startsWith(TURNED_AWAY)) {
					// still recorded, so a copy left half sent is still taken down
					sent[id] = '';
					shortCopies.delete(id);
					changed = true;
				}
			if (changed) await save(m);
		}
		for (const id of Object.keys(sent)) {
			if (marked.has(id) || halted) continue;
			if (!(await claudeRemove(id))) continue;
			delete sent[id];
			shortCopies.delete(id);
			await save(m);
		}
		// a note this device has never heard of (just made elsewhere) keeps its copy
		if (copies)
			for (const id of copies) {
				if (halted) return;
				if (marked.has(id) || sent[id] !== undefined || !app.noteSnapshot(id)) continue;
				await claudeRemove(id);
			}
		for (const [id, n] of marked) {
			if (halted) return;
			let copy: ClaudeCopy;
			try {
				copy = claudeCopy(n, app.tags);
			} catch (e) {
				console.warn('sync: a note Claude cannot be sent', e);
				continue;
			}
			const key = copyKey(copy);
			if (sent[id] === key || sent[id] === TURNED_AWAY + key) continue;
			// short of an image: sent again once one arrives here, or after a while
			const short = shortCopies.get(id);
			if (
				short?.key === key &&
				now() - short.at < SHORT_WAIT &&
				sent[id] !== undefined &&
				(!copies || copies.has(id))
			)
				continue;
			// recorded before anything goes up, so a copy left half sent is still taken down
			if (sent[id] === undefined) {
				sent[id] = '';
				await save(m);
			}
			delete m.claude.unmarked[id];
			try {
				const images = await claudeImages(n, copy);
				// the copy already up keeps its picture until a new one can be made
				if (!images) continue;
				const { names, missing } = images;
				const { kind, title, body, tags } = copy;
				mayUpload();
				await transport.putClaudeNote(id, { kind, title, body, tags, images: names });
				// on the server either way, so unmarking takes it down
				sent[id] = missing.length ? '' : key;
				if (missing.length) shortCopies.set(id, { key, at: now(), missing: new Set(missing) });
				else shortCopies.delete(id);
			} catch (e) {
				// the server will not take it: not sent again until it changes
				if (e instanceof Rejected) {
					console.warn('sync: a copy the server will not take for Claude');
					sent[id] = TURNED_AWAY + key;
				} else {
					claudeFailed(e, 'a copy');
					continue;
				}
			}
			await save(m);
		}
	}

	/**
	 * Claims what Claude did and applies it as edits made here; what was claimed, or null if the
	 * claim did not get through. An item applied here already (its lease ran out before the ack)
	 * is not applied again.
	 */
	async function claudeInbox(m: Progress): Promise<Claimed | null> {
		const c = m.claude;
		if (!c.device) {
			c.device = newId();
			await save(m);
		}
		let claimed: Claimed;
		try {
			claimed = await transport.claimInbox(c.device);
		} catch (e) {
			claudeFailed(e, 'the inbox');
			return null;
		}
		const { items } = claimed;
		const at = now();
		let changed = false;
		for (const [id, when] of Object.entries(c.applied))
			if (at - when > DAY) {
				delete c.applied[id];
				changed = true;
			}
		for (const [id, when] of Object.entries(c.unmarked))
			// kept while its copy is still up: Claude may still act on it
			if (at - when > UNMARKED_FOR && c.sent[id] === undefined) {
				delete c.unmarked[id];
				changed = true;
			}
		const fresh = items.filter((i) => c.applied[i.id] === undefined);
		if (fresh.length > 0) {
			if (halted) throw new Stopped();
			// recorded as applied before it is: if the page goes mid-way, an item is lost, never
			// applied twice
			for (const i of fresh) c.applied[i.id] = at;
			await save(m);
			try {
				const { edited, failed } = app.applyClaude(fresh, {
					edited: c.edited,
					unmarked: c.unmarked
				});
				Object.assign(c.edited, edited);
				if (failed.length) console.warn(`sync: ${failed.length} of Claude's changes did not apply`);
			} catch (e) {
				console.error('sync: what Claude did could not be applied', e);
			}
			await app.flush();
		}
		for (const id of Object.keys(c.edited)) {
			const n = app.noteSnapshot(id);
			if (!n?.forClaude || placeOf(n) !== 'live') {
				delete c.edited[id];
				c.unmarked[id] = unmarkedAt(n) ?? c.unmarked[id] ?? at;
				changed = true;
			}
		}
		if (changed) await save(m);
		return claimed;
	}

	/** Acknowledges what was claimed, once applied and the copies are up to date. */
	async function claudeAck(claimed: Claimed | null): Promise<void> {
		if (!claimed?.items.length || halted) return;
		try {
			await transport.ackInbox(claimed.items.map((i) => i.id));
		} catch (e) {
			claudeFailed(e, 'an acknowledgement');
		}
	}

	/**
	 * Claude's part of a run: unmarks noted, then claim and apply, then the copies (so a note
	 * Claude finished has its copy down before its items go), then the ack.
	 */
	async function claudeSteps(m: Progress): Promise<void> {
		await claudeUnmarks(m);
		const claimed = await claudeInbox(m);
		await claudeCopies(m, claimed?.copies ? new Set(claimed.copies) : null);
		await claudeAck(claimed);
	}

	/**
	 * Pulls every page; true if it merged into an item still waiting to be pushed. Adds the id of
	 * every note it merged to `touched`.
	 */
	async function pull(m: Progress, touched: Set<string>): Promise<boolean> {
		let mergedDirty = false;
		for (;;) {
			const page = await transport.pull(m.cursor);
			const fresh = page.items.filter((r) => r.rev > (m.revs[keyOf(r.kind, r.id)] ?? 0));
			// a row that does not open is skipped: local stays, its rev is not taken
			const opened = (
				await Promise.all(fresh.map(async (row) => ({ row, value: await unseal(row) })))
			).filter((o): o is { row: Row; value: Note | Tag | null } => o.value !== undefined);
			// an open board's change still in its save wait is local typing too: in the note first
			getEditor()?.flush?.();
			const dirty = new Set(await repo.outbox());

			// Merge against what is on screen now and hand it over with no await in between,
			// so no local change can slip into the gap.
			const notes: Note[] = [];
			const tags: (Tag | RemovedTag)[] = [];
			const losers = new Map<string, Version>();
			// merged here into something other than the server's row: stored marked, to push
			const mark = new Set<string>();
			const gone: { kind: 'note' | 'tag'; id: string }[] = [];
			for (const { row, value } of opened) {
				const k = keyOf(row.kind, row.id);
				if (row.kind === 'note') {
					const local = app.noteSnapshot(row.id) ?? null;
					const remote = value as Note | null;
					if (!local && !remote) continue;
					const agreed = agreedFor(m, row.id, remote);
					const { note, loser } = mergeNote(local, remote, {
						localContentDirty:
							!!local && contentDirtyOf(local, dirty.has(keyOf('content', row.id)), agreed),
						agreedEditedAt: agreed,
						now: now(),
						newId
					});
					notes.push(note);
					touched.add(row.id);
					if (loser) losers.set(row.id, loser);
					if (remote && !sameSynced(note, remote)) mark.add(k);
				} else if (value === null) {
					if (app.tagSnapshot(row.id)) tags.push({ id: row.id, deleted: true });
				} else {
					const local = app.tagSnapshot(row.id) ?? null;
					// deleted here and not pushed yet: the delete wins, pushed over this row
					if (!local && dirty.has(k)) continue;
					const merged = mergeTag(local, value as Tag, row.stamp)!;
					tags.push(merged);
					if (!sameTag(merged, value as Tag)) mark.add(k);
				}
				if (mark.has(k)) mergedDirty = true;
				if (value === null) gone.push({ kind: row.kind, id: row.id });
				else if (dirty.has(k)) mergedDirty = true;
			}
			const kept = new Set(await app.applyRemote(notes, tags, { losers, mark }));

			for (const { row, value } of opened) {
				// left alone: its rev stays old, so its push is refused and merges then
				if (row.kind === 'note' && kept.has(row.id)) continue;
				if (row.kind === 'note') settleNote(m, row, value as Note | null);
				else m.revs[keyOf(row.kind, row.id)] = row.rev;
			}
			m.cursor = page.cursor;
			await save(m);
			// deletes are final: nothing marked for them is left to push
			for (const g of gone) {
				await repo.clearDirty(keyOf(g.kind, g.id), Infinity);
				if (g.kind === 'note') await repo.clearDirty(keyOf('content', g.id), Infinity);
			}
			if (!page.more) return mergedDirty;
		}
	}

	async function once(): Promise<void> {
		if (halted) return;
		setStatus('syncing');
		try {
			const { cursor, revs, agreed, sent, claude } = await repo.getSync();
			const m: Progress = { cursor, revs, agreed, sent, claude };
			const scan = scanImages;
			// set again unless this run gets through
			scanImages = true;
			// an image goes up before the note that shows it, so a device that pulls it finds it
			await uploadImages();
			// what an open board has not written yet goes up with this push
			getEditor()?.flush?.();
			await push(m);
			const touched = new Set<string>();
			if (await pull(m, touched)) await push(m);
			await pushVersions();
			// only once a pull got through: Claude sees, and changes, what this device is up to date with
			await claudeSteps(m);
			await fetchImages(touched, scan);
			if (!halted) scanImages = false;
			setStatus('idle');
		} catch (e) {
			if (e instanceof Stopped) return;
			if (e instanceof Refused) setStatus('refused');
			else {
				if (!(e instanceof Offline)) console.error('sync failed', e);
				setStatus('offline');
			}
		}
	}

	// ── one at a time ─────────────────────────────────────────────

	let current: Promise<void> | null = null;
	let again = false;

	function run(): Promise<void> {
		if (current) {
			again = true;
			return current;
		}
		current = (async () => {
			do {
				again = false;
				await once();
			} while (again && app.sync.status === 'idle');
			afterRun();
		})().finally(() => (current = null));
		return current;
	}

	// ── cadence ───────────────────────────────────────────────────

	let started = false;
	let failures = 0;
	let pokeTimer: ReturnType<typeof setTimeout> | undefined;
	let retryTimer: ReturnType<typeof setTimeout> | undefined;
	let periodTimer: ReturnType<typeof setInterval> | undefined;

	const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';
	const trigger = () => {
		if (started) void run();
	};
	const onVisibility = () => {
		if (visible()) trigger();
	};

	function afterRun() {
		clearTimeout(retryTimer);
		retryTimer = undefined;
		const status = app.sync.status;
		if (status === 'refused') return halt();
		if (status !== 'offline') {
			failures = 0;
			return;
		}
		if (!started) return;
		const delay = Math.min(RETRY_FIRST * 2 ** failures, RETRY_MAX);
		failures++;
		retryTimer = setTimeout(trigger, delay);
	}

	function start(): Promise<void> {
		if (started) return current ?? Promise.resolve();
		started = true;
		halted = false;
		if (typeof window !== 'undefined') window.addEventListener('focus', trigger);
		if (typeof document !== 'undefined')
			document.addEventListener('visibilitychange', onVisibility);
		periodTimer = setInterval(trigger, PERIOD);
		return run();
	}

	function stop(): Promise<void> {
		halted = true;
		halt();
		return current ?? Promise.resolve();
	}

	function halt() {
		started = false;
		if (typeof window !== 'undefined') window.removeEventListener('focus', trigger);
		if (typeof document !== 'undefined')
			document.removeEventListener('visibilitychange', onVisibility);
		clearInterval(periodTimer);
		clearTimeout(pokeTimer);
		clearTimeout(retryTimer);
		periodTimer = pokeTimer = retryTimer = undefined;
	}

	function poke() {
		if (!started) return;
		clearTimeout(pokeTimer);
		pokeTimer = setTimeout(trigger, POKE_DELAY);
	}

	return {
		run,
		get status() {
			return app.sync.status;
		},
		start,
		stop,
		poke
	};
}
