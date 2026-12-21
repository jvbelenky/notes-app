import { isBlank, placeOf } from './lifecycle';
import { textOf } from './text';
import { ancestors } from './tree';
import type { Note, Tag } from './types';

export const byEdited = (a: Note, b: Note): number => b.editedAt - a.editedAt;
export const byOrder = (a: Note, b: Note): number => b.order - a.order;

export function snippet(n: Note): string {
	return textOf(n).slice(0, 2000).replace(/^#+ /gm, '').replace(/\s+/g, ' ').trim().slice(0, 140);
}

export function listNotes(
	notes: Note[],
	opts: { place: 'live' | 'archived' | 'trashed'; tagIds?: string[] }
): Note[] {
	return notes.filter(
		(n) =>
			placeOf(n) === opts.place &&
			!isBlank(n) &&
			(!opts.tagIds?.length || opts.tagIds.some((id) => n.tags.includes(id)))
	);
}

export function search(notes: Note[], tags: Tag[], q: string): { live: Note[]; archived: Note[] } {
	const needle = q.trim().toLowerCase();
	if (!needle) return { live: [], archived: [] };
	// a note belongs to every tag above its own, so it answers to their names too
	const names = new Map(
		tags.map((t) => [t.id, [t, ...ancestors(tags, t.id)].map((a) => a.name.toLowerCase())])
	);
	const hit = (n: Note) =>
		n.title.toLowerCase().includes(needle) ||
		textOf(n).toLowerCase().includes(needle) ||
		n.tags.some((id) => names.get(id)?.some((name) => name.includes(needle)));
	const matches = (place: 'live' | 'archived') =>
		listNotes(notes, { place }).filter(hit).sort(byEdited);
	return { live: matches('live'), archived: matches('archived') };
}
