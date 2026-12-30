// The drop targets along the bottom of the tag bubbles, for notes carried in from the list.
// Each is one entry: adding a target (Pin, say) is adding a line to ACTS.
import { placeOf, snoozedUntil } from '../model/lifecycle';
import type { Note } from '../model/types';
import { ICON } from './icons';

export type ActKey = 'unsnooze' | 'pin' | 'unpin' | 'claude' | 'unclaude' | 'archive' | 'trash';

export type Act = {
	key: ActKey;
	label: string;
	icon: string;
	/** Whether the target shows for these notes. */
	shows(notes: Note[], now: number): boolean;
};

const live = (ns: Note[]) => ns.filter((n) => placeOf(n) === 'live');

export const ACTS: readonly Act[] = [
	{
		key: 'unsnooze',
		label: 'Unsnooze',
		icon: ICON.unsnooze,
		shows: (ns, now) => ns.some((n) => snoozedUntil(n, now) !== null)
	},
	{
		key: 'pin',
		label: 'Pin',
		icon: ICON.pin,
		shows: (ns) => live(ns).some((n) => !n.pinned)
	},
	{
		key: 'unpin',
		label: 'Unpin',
		icon: ICON.pin,
		shows: (ns) => live(ns).length > 0 && live(ns).every((n) => n.pinned)
	},
	{
		key: 'claude',
		label: 'For Claude',
		icon: ICON.claude,
		shows: (ns) => live(ns).some((n) => !n.forClaude)
	},
	{
		key: 'unclaude',
		label: 'Not for Claude',
		icon: ICON.claude,
		shows: (ns) => live(ns).length > 0 && live(ns).every((n) => n.forClaude)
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
