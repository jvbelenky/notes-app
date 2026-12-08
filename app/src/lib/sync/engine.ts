import type { Repo } from '../db/idb';
import type { Note, SyncMeta, Tag, Version } from '../model/types';
import { isBlank } from '../model/lifecycle';
import type { AppState, RemovedTag } from '../state/app.svelte';
import { Offline, Refused, type PushItem, type Row, type Transport } from './client';
import { open, seal } from './crypto';
import { mergeNote, mergeTag } from './merge';

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'refused';

export interface Engine {
	/** Pushes dirty items and unpushed versions, then pulls until the server has no more. */
	run(): Promise<void>;
	readonly status: SyncStatus | 'off';
	/** Runs now, then on focus, when shown, after poke and every minute; resolves after the first run. */
	start(): Promise<void>;
	stop(): void;
	/** Call after a local write: runs 2 s after the last one. */
	poke(): void;
}

export interface EngineDeps {
	repo: Repo;
	transport: Transport;
	key: CryptoKey;
	app: AppState;
	now?: () => number;
}

const MAX_TRIES = 3;
const POKE_DELAY = 2_000;
const PERIOD = 60_000;
const RETRY_FIRST = 5_000;
const RETRY_MAX = 300_000;

/** An item to push: a note, a tag, or null for a tag deleted here. */
type Pending =
	{ kind: 'note'; id: string; value: Note } | { kind: 'tag'; id: string; value: Tag | null };

type Progress = Pick<SyncMeta, 'cursor' | 'revs' | 'agreed'>;

const keyOf = (kind: string, id: string) => `${kind}:${id}`;
const newId = () => crypto.randomUUID();

export function createEngine({ repo, transport, key, app, now = Date.now }: EngineDeps): Engine {
	// ── one run ───────────────────────────────────────────────────

	async function save(p: Progress) {
		const m = await repo.getSync();
		await repo.putSync({ ...m, cursor: p.cursor, revs: p.revs, agreed: p.agreed });
	}

	/** Clears an item's outbox keys unless they were marked after `since`. */
	async function clear(kind: 'note' | 'tag', id: string, since: number) {
		await repo.clearDirty(keyOf(kind, id), since);
		if (kind === 'note') await repo.clearDirty(keyOf('content', id), since);
	}

	async function toPush(p: Pending, m: Progress): Promise<PushItem> {
		const deleted = p.kind === 'note' ? p.value.deleted : p.value === null;
		const blob = deleted
			? null
			: await seal(key, p.kind, p.id, p.kind === 'note' ? { ...p.value, deleted: false } : p.value);
		const baseRev = m.revs[keyOf(p.kind, p.id)] ?? 0;
		return { kind: p.kind, id: p.id, baseRev, stamp: now(), deleted, blob };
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
		const k = keyOf(p.kind, p.id);
		if (p.kind === 'note') {
			const local = app.noteSnapshot(p.id) ?? p.value;
			const remote = row.deleted ? null : await open<Note>(key, 'note', p.id, row.blob!);
			const { note, loser } = mergeNote(local, remote, {
				localContentDirty: contentDirty.has(p.id),
				agreedEditedAt: m.agreed[p.id] ?? null,
				now: now(),
				newId
			});
			if ((await app.applyRemote([note], [])).includes(p.id)) return 'keep';
			if (loser) await repo.putVersion(loser);
			m.revs[k] = row.rev;
			// deletes are final: nothing more can be pushed
			return row.deleted ? 'done' : { kind: 'note', id: p.id, value: note };
		}
		m.revs[k] = row.rev;
		if (row.deleted) {
			await app.applyRemote([], [{ id: p.id, deleted: true }]);
			return 'done';
		}
		const local = app.tagSnapshot(p.id) ?? null;
		// deleted here: the delete wins, pushed over the row we now know
		if (!local) return { kind: 'tag', id: p.id, value: null };
		const remote = await open<Tag>(key, 'tag', p.id, row.blob!);
		const merged = mergeTag(local, remote, row.stamp)!;
		await app.applyRemote([], [merged]);
		return { kind: 'tag', id: p.id, value: merged };
	}

	async function push(m: Progress): Promise<void> {
		const startedAt = Date.now();
		const keys = await repo.outbox();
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
			if (!n || (unsent && isBlank(n))) await clear('note', id, startedAt - 1);
			else pending.push({ kind: 'note', id, value: n });
		}
		for (const id of tagIds)
			pending.push({ kind: 'tag', id, value: (await repo.getTag(id)) ?? null });

		for (let tries = 0; pending.length && tries < MAX_TRIES; tries++) {
			const results = await transport.push(await Promise.all(pending.map((p) => toPush(p, m))));
			const again: Pending[] = [];
			const done: Pending[] = [];
			for (const [i, p] of pending.entries()) {
				const r = results[i];
				if (r.ok) {
					m.revs[keyOf(p.kind, p.id)] = r.rev;
					if (p.kind === 'note') m.agreed[p.id] = p.value.editedAt;
					done.push(p);
					continue;
				}
				const next = await resolve(p, r.row, m, contentDirty);
				if (next === 'done') done.push(p);
				else if (next !== 'keep') again.push(next);
			}
			await save(m);
			for (const p of done) await clear(p.kind, p.id, startedAt - 1);
			pending = again;
		}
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
		await transport.putVersions(sealed);
		for (const v of vs) await repo.markVersionPushed(v.id);
	}

	/** Pulls every page; true if it merged into an item still waiting to be pushed. */
	async function pull(m: Progress): Promise<boolean> {
		let mergedDirty = false;
		for (;;) {
			const page = await transport.pull(m.cursor);
			const fresh = page.items.filter((r) => r.rev > (m.revs[keyOf(r.kind, r.id)] ?? 0));
			const opened = await Promise.all(
				fresh.map(async (row) => ({
					row,
					value: row.deleted ? null : await open<Note | Tag>(key, row.kind, row.id, row.blob!)
				}))
			);
			const dirty = new Set(await repo.outbox());

			// Merge against what is on screen now and hand it over with no await in between,
			// so no local change can slip into the gap.
			const notes: Note[] = [];
			const tags: (Tag | RemovedTag)[] = [];
			const losers = new Map<string, Version>();
			const gone: { kind: 'note' | 'tag'; id: string }[] = [];
			for (const { row, value } of opened) {
				const k = keyOf(row.kind, row.id);
				if (row.kind === 'note') {
					const local = app.noteSnapshot(row.id) ?? null;
					if (!local && !value) continue;
					const { note, loser } = mergeNote(local, value as Note | null, {
						localContentDirty: dirty.has(keyOf('content', row.id)),
						agreedEditedAt: m.agreed[row.id] ?? null,
						now: now(),
						newId
					});
					notes.push(note);
					if (loser) losers.set(row.id, loser);
				} else if (row.deleted) {
					if (app.tagSnapshot(row.id)) tags.push({ id: row.id, deleted: true });
				} else {
					const local = app.tagSnapshot(row.id) ?? null;
					// deleted here and not pushed yet: the delete wins, pushed over this row
					if (!local && dirty.has(k)) continue;
					tags.push(mergeTag(local, value as Tag, row.stamp)!);
				}
				if (row.deleted) gone.push({ kind: row.kind, id: row.id });
				else if (dirty.has(k)) mergedDirty = true;
			}
			const kept = new Set(await app.applyRemote(notes, tags));

			for (const { row, value } of opened) {
				// left alone: its rev stays old, so its push is refused and merges then
				if (row.kind === 'note' && kept.has(row.id)) continue;
				m.revs[keyOf(row.kind, row.id)] = row.rev;
				if (row.kind === 'note' && value) m.agreed[row.id] = (value as Note).editedAt;
			}
			for (const [id, v] of losers) if (!kept.has(id)) await repo.putVersion(v);
			m.cursor = page.cursor;
			await save(m);
			for (const g of gone) await clear(g.kind, g.id, Date.now());
			if (!page.more) return mergedDirty;
		}
	}

	async function once(): Promise<void> {
		app.sync.status = 'syncing';
		try {
			const { cursor, revs, agreed } = await repo.getSync();
			const m: Progress = { cursor, revs, agreed };
			await push(m);
			if (await pull(m)) await push(m);
			await pushVersions();
			app.sync.status = 'idle';
		} catch (e) {
			if (e instanceof Refused) app.sync.status = 'refused';
			else {
				if (!(e instanceof Offline)) console.error('sync failed', e);
				app.sync.status = 'offline';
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
		if (status === 'refused') return stop();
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
		if (typeof window !== 'undefined') window.addEventListener('focus', trigger);
		if (typeof document !== 'undefined')
			document.addEventListener('visibilitychange', onVisibility);
		periodTimer = setInterval(() => {
			if (visible()) trigger();
		}, PERIOD);
		return run();
	}

	function stop() {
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
