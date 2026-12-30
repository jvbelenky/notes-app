import type { Note } from '../model/types';

/** How long after a note is unmarked on a device what Claude queued for it still lands there. */
export const UNMARKED_FOR = 7 * 86_400_000;
/** Clock skew allowed between the server stamping an item and the device stamping an unmark. */
export const UNMARK_SKEW = 60_000;

/**
 * When the note stopped being For Claude and live, by the stamps of the change that did it
 * (unmarking, archiving, trashing: on whichever device it was); null when it still is, or no
 * stamp says.
 */
export function unmarkedAt(n: Note | undefined): number | null {
	if (!n) return null;
	const ft = n.fieldTimes;
	const at: (number | undefined)[] = [];
	if (!n.forClaude) at.push(ft.forClaude);
	if (n.archived) at.push(ft.archived);
	if (n.trashedAt !== null) at.push(ft.trashedAt ?? n.trashedAt);
	const known = at.filter((x): x is number => typeof x === 'number');
	return known.length ? Math.min(...known) : null;
}
