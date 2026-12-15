import type { Repo } from '../db/idb';
import type { AppState } from '../state/app.svelte';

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
		// mid-typing: the typing stays, and its save keeps this note's text if it differs
		if (kept.includes(id)) app.takeNewerMeta(note);
	}
}

interface LeaderEnv {
	locks: LockManager | undefined;
	doc:
		| { visibilityState: string; addEventListener(type: 'visibilitychange', f: () => void): void }
		| undefined;
}

const here = (): LeaderEnv => ({
	locks: typeof navigator === 'undefined' ? undefined : navigator.locks,
	doc: typeof document === 'undefined' ? undefined : document
});

/**
 * Runs the sync engine in one tab only: the one holding the lock. A tab that is shown takes
 * the lock from whichever holds it, since that one may be asleep in the background (Android
 * freezes tabs) and would otherwise hold sync up for good; `lost` runs in the tab it was taken
 * from, which then waits its turn again.
 */
export function syncLeader(run: () => void, lost: () => void = () => {}, env = here()): void {
	const { locks, doc } = env;
	if (!locks) return run();
	let held = false;
	let waiting: AbortController | null = null;
	const shown = () => !doc || doc.visibilityState === 'visible';

	function take(steal: boolean) {
		waiting?.abort();
		const ask = new AbortController();
		waiting = steal ? null : ask;
		const opts: LockOptions = steal ? { steal: true } : { signal: ask.signal };
		locks!
			.request('notes-sync', opts, () => {
				if (waiting === ask) waiting = null;
				held = true;
				try {
					run();
				} catch (e) {
					console.error(e);
				}
				return new Promise<never>(() => {});
			})
			.catch(() => {
				// aborted while waiting, or taken by a tab that was shown
				if (!held || ask.signal.aborted) return;
				held = false;
				lost();
				take(false);
			});
	}

	take(shown());
	doc?.addEventListener('visibilitychange', () => {
		if (shown() && !held) take(true);
	});
}
