import type { MetaField, Note, Tag } from '../model/types';

/** The organising fields undo restores: every MetaField plus the delete tombstone. */
export const META_KEYS = [
	'tags',
	'order',
	'archived',
	'pinned',
	'forClaude',
	'trashedAt',
	'triage',
	'triageDue',
	'snoozeStep',
	'deleted'
] as const satisfies readonly (MetaField | 'deleted')[];

export type NoteMeta = Pick<Note, (typeof META_KEYS)[number]>;

export interface Snapshot {
	tags: Tag[];
	notes: Record<string, NoteMeta>;
}

export function snapshot(notes: Note[], tags: Tag[]): Snapshot {
	const metas: Record<string, NoteMeta> = {};
	for (const n of notes) {
		const m = {} as Record<string, unknown>;
		for (const k of META_KEYS) m[k] = k === 'tags' ? [...n.tags] : n[k];
		metas[n.id] = m as unknown as NoteMeta;
	}
	return { tags: tags.map((t) => ({ ...t })), notes: metas };
}

export function createHistory(limit = 200) {
	const past: Snapshot[] = [];
	let future: Snapshot[] = [];
	let version = 0;
	return {
		/** Call with the state from before an organising change. */
		record(before: Snapshot) {
			past.push(before);
			if (past.length > limit) past.shift();
			future = [];
			version++;
		},
		/** Returns the snapshot to apply, or null; `current` becomes redoable. */
		undo(current: Snapshot): Snapshot | null {
			const s = past.pop();
			if (s) {
				future.push(current);
				version++;
			}
			return s ?? null;
		},
		redo(current: Snapshot): Snapshot | null {
			const s = future.pop();
			if (s) {
				past.push(current);
				version++;
			}
			return s ?? null;
		},
		/** Forgets the latest recorded change, as if it never happened; returns the state before it. */
		dropLast(): Snapshot | null {
			const s = past.pop();
			if (s) version++;
			return s ?? null;
		},
		/**
		 * Forgets every change after the first `depth`, and anything redoable;
		 * returns the state from before the earliest one forgotten.
		 */
		dropTo(depth: number): Snapshot | null {
			if (past.length <= depth) return null;
			const s = past[Math.max(0, depth)];
			past.length = Math.max(0, depth);
			future = [];
			version++;
			return s;
		},
		/** Forgets a note's organising state in every step, so undo and redo leave it alone. */
		forget(id: string) {
			for (const s of [...past, ...future]) delete s.notes[id];
		},
		/** Forgets anything redoable. */
		clearRedo() {
			if (future.length === 0) return;
			future = [];
			version++;
		},
		/** How many changes there are to undo. */
		get depth() {
			return past.length;
		},
		/** Bumps on every record, undo and redo. */
		get version() {
			return version;
		},
		get canUndo() {
			return past.length > 0;
		},
		get canRedo() {
			return future.length > 0;
		}
	};
}

export type History = ReturnType<typeof createHistory>;
