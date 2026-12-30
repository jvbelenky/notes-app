import type { Note, NoteType } from './types';

export function contentEdit(
	n: Note,
	change: { content?: string; title?: string; type?: NoteType },
	now: number
): Partial<Note> {
	return {
		...change,
		editedAt: now,
		snoozeStep: 0,
		// after the stamp it replaces, so a lagging clock cannot lose it
		fieldTimes: { ...n.fieldTimes, snoozeStep: Math.max(now, (n.fieldTimes.snoozeStep ?? 0) + 1) }
	};
}

export function newNote(id: string, now: number): Note {
	return {
		id,
		type: 'plain',
		content: '',
		title: '',
		createdAt: now,
		editedAt: now,
		tags: [],
		order: now,
		archived: false,
		pinned: false,
		forClaude: false,
		trashedAt: null,
		triage: 'new',
		triageDue: 0,
		snoozeStep: 0,
		deleted: false,
		conflict: null,
		fieldTimes: {}
	};
}

/** Projects lists sort by order DESC: `above` has the larger order, `below` the smaller. */
export function orderBetween(above: number | null, below: number | null): number {
	if (above !== null && below !== null) return (above + below) / 2;
	if (above !== null) return above - 1;
	if (below !== null) return below + 1;
	return 0;
}
