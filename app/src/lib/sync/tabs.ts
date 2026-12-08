import type { Repo } from '../db/idb';
import type { AppState } from '../state/app.svelte';
import type { Note } from '../model/types';
import { META_FIELDS } from './merge';

/**
 * Keeps tabs of one browser in step: tells the others after each write lands, and reloads
 * what they tell this tab about. Returns a function that disconnects.
 */
export function connectTabs(app: AppState, repo: Repo): () => void {
	if (typeof BroadcastChannel === 'undefined') return () => {};
	const channel = new BroadcastChannel('notes');
	const off = app.addWriteListener((key) => channel.postMessage({ key }));
	let queue = Promise.resolve();
	channel.onmessage = (e: MessageEvent) => {
		const key = (e.data as { key?: unknown } | null)?.key;
		if (typeof key !== 'string') return;
		queue = queue.then(() => reload(app, repo, key)).catch(() => {});
	};
	return () => {
		off();
		channel.close();
	};
}

async function reload(app: AppState, repo: Repo, key: string): Promise<void> {
	const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
	// Read only when none of this tab's own writes is in flight or began during the read, so
	// stored data is never older than what this tab holds.
	const read = async <T>(get: () => Promise<T>): Promise<T> => {
		for (;;) {
			await app.settled();
			const seq = app.writeSeq;
			const got = await get();
			if (seq === app.writeSeq) return got;
		}
	};
	if (kind === 'tag') {
		const tag = await read(() => repo.getTag(id));
		await app.applyRemote([], [tag ?? { id, deleted: true }], { quiet: true });
	} else if (kind === 'note') {
		const note = await read(() => repo.getNote(id));
		if (!note) return;
		const kept = await app.applyRemote([note], [], { quiet: true });
		if (kept.includes(id)) takeNewerMeta(app, note);
	}
}

/** For a note mid-typing: its content stays; each metadata field takes the newer side. */
function takeNewerMeta(app: AppState, remote: Note): void {
	const n = app.notes.find((x) => x.id === remote.id);
	if (!n) return;
	for (const f of META_FIELDS) {
		if ((remote.fieldTimes[f] ?? 0) > (n.fieldTimes[f] ?? 0)) {
			(n as unknown as Record<string, unknown>)[f] = structuredClone(remote[f]);
			n.fieldTimes[f] = remote.fieldTimes[f];
		}
	}
	if (remote.deleted) n.deleted = true;
}

/** Runs the sync engine in one tab only: the one that holds the lock, for the page's life. */
export function syncLeader(run: () => void): void {
	const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
	if (!locks) return run();
	void locks.request('notes-sync', () => {
		try {
			run();
		} catch (e) {
			console.error(e);
		}
		return new Promise<never>(() => {});
	});
}
