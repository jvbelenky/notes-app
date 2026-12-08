import { newestFirst, type Repo } from '../db/idb';
import type { Note, Version } from '../model/types';
import type { AppState, Before } from '../state/app.svelte';
import type { Transport } from './client';
import { open } from './crypto';

const PAUSE = 60_000;
const GAP = 5 * 60_000;
const DAY = 86_400_000;
const KEEP_DAYS = 30;
const KEEP_NEWEST = 50;

export interface Snapshotter {
	/** Resolves once every snapshot started has been written (or failed). */
	settled(): Promise<void>;
	stop(): void;
}

type Content = Pick<Note, 'type' | 'title' | 'content'>;

const sameContent = (a: Content, b: Content) =>
	a.type === b.type && a.title === b.title && a.content === b.content;

/** Ids the retention rule lets go: older than 30 days, past the newest 50, not an open conflict. */
export function toPrune(vs: Version[], now: number): string[] {
	const newest = new Set(
		[...vs]
			.sort(newestFirst)
			.slice(0, KEEP_NEWEST)
			.map((v) => v.id)
	);
	return vs
		.filter(
			(v) =>
				v.createdAt < now - KEEP_DAYS * DAY &&
				!newest.has(v.id) &&
				!(v.kind === 'conflict' && !v.dismissed)
		)
		.map((v) => v.id);
}

/** One list, newest first; a version both sides hold is the local copy. */
export function mergeVersions(local: Version[], server: Version[]): Version[] {
	const ids = new Set(local.map((v) => v.id));
	return [...local, ...server.filter((v) => !ids.has(v.id))].sort(newestFirst);
}

/** A note's versions on the server, opened; ones that do not open are left out. */
export async function fetchVersions(
	transport: Transport,
	key: CryptoKey,
	noteId: string
): Promise<Version[]> {
	const rows = await transport.versions(noteId);
	const out: Version[] = [];
	for (const row of rows) {
		try {
			const v = await open<Version>(key, 'version', row.id, row.blob);
			if (v.noteId !== noteId) continue;
			out.push({
				id: row.id,
				noteId,
				createdAt: v.createdAt,
				kind: v.kind,
				type: v.type,
				title: v.title,
				content: v.content,
				dismissed: row.dismissed
			});
		} catch {
			// sealed with another key, or not for this id
		}
	}
	return out.sort(newestFirst);
}

/**
 * Keeps a note's previous content as an `auto` version once a run of typing ends: after a
 * minute's pause, or on leaving the note or hiding the page. It keeps the content from before
 * the run, at most one every 5 minutes per note, and nothing that is unchanged or blank.
 */
export function createSnapshotter(
	app: AppState,
	repo: Repo,
	now: () => number = Date.now
): Snapshotter {
	/** Notes being typed in: their content before the run, and the pause timer. */
	const runs = new Map<string, { before: Before; timer: ReturnType<typeof setTimeout> }>();
	const lastAt = new Map<string, number>();
	const writes = new Set<Promise<void>>();

	function end(id: string) {
		const run = runs.get(id);
		if (!run) return;
		clearTimeout(run.timer);
		runs.delete(id);
		const p = keep(id, run.before).catch((e) => console.error('history not saved', e));
		writes.add(p);
		void p.finally(() => writes.delete(p));
	}

	async function keep(id: string, before: Before) {
		if (before.title.trim() === '' && before.content.trim() === '') return;
		const n = app.noteSnapshot(id);
		if (!n || n.deleted || sameContent(n, before)) return;
		const at = now();
		if (at - (lastAt.get(id) ?? -Infinity) < GAP) return;
		const held = await repo.versionsOf(id);
		if (held.some((v) => sameContent(v, before))) return;
		lastAt.set(id, at);
		const v: Version = {
			id: crypto.randomUUID(),
			noteId: id,
			createdAt: before.editedAt,
			kind: 'auto',
			type: before.type,
			title: before.title,
			content: before.content,
			dismissed: false
		};
		await repo.putVersion(v);
		for (const gone of toPrune([v, ...held], at)) await repo.deleteVersion(gone);
	}

	const offEdit = app.addEditListener((id, before) => {
		const run = runs.get(id);
		clearTimeout(run?.timer);
		runs.set(id, { before: run?.before ?? before, timer: setTimeout(() => end(id), PAUSE) });
	});
	const offUi = app.addUiListener((k) => {
		if (k !== 'currentId') return;
		for (const id of [...runs.keys()]) if (id !== app.ui.currentId) end(id);
	});
	const endAll = () => {
		for (const id of [...runs.keys()]) end(id);
	};
	const onVisibility = () => {
		if (document.visibilityState === 'hidden') endAll();
	};
	if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
	if (typeof window !== 'undefined') window.addEventListener('pagehide', endAll);

	return {
		async settled() {
			while (writes.size > 0) await Promise.all(writes);
		},
		stop() {
			offEdit();
			offUi();
			for (const run of runs.values()) clearTimeout(run.timer);
			runs.clear();
			if (typeof document !== 'undefined')
				document.removeEventListener('visibilitychange', onVisibility);
			if (typeof window !== 'undefined') window.removeEventListener('pagehide', endAll);
		}
	};
}
