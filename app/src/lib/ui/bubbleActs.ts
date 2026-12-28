// The drop targets along the bottom of the tag bubbles, for notes carried in from the list.
// Each is one entry: adding a target (Pin, say) is adding a line to ACTS.
import { placeOf, snoozedUntil } from '../model/lifecycle';
import type { Note } from '../model/types';
import { ICON } from './icons';

export type ActKey = 'unsnooze' | 'archive' | 'trash';

export type Act = {
	key: ActKey;
	label: string;
	icon: string;
	/** Whether the target shows for these notes. */
	shows(notes: Note[], now: number): boolean;
};

export const ACTS: readonly Act[] = [
	{
		key: 'unsnooze',
		label: 'Unsnooze',
		icon: ICON.unsnooze,
		shows: (ns, now) => ns.some((n) => snoozedUntil(n, now) !== null)
	},
	{
		key: 'archive',
		label: 'Archive',
		icon: ICON.archive,
		shows: (ns) => ns.some((n) => placeOf(n) === 'live')
	},
	{
		key: 'trash',
		label: 'Trash',
		icon: ICON.trash,
		shows: (ns) => ns.some((n) => placeOf(n) === 'live' || placeOf(n) === 'archived')
	}
];

export const actsFor = (notes: Note[], now: number): Act[] =>
	ACTS.filter((a) => a.shows(notes, now));
