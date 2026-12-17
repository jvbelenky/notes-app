import { placeOf } from './lifecycle';
import type { Note } from './types';

export type RowActionId = 'archive' | 'keep' | 'trash' | 'back' | 'deleteForGood' | 'untrash';

export interface RowAction {
	id: RowActionId;
	label: string;
	icon: string;
	color: 'red' | 'orange' | 'purple';
}

const A = {
	archive: { id: 'archive', label: 'Archive', icon: 'archive', color: 'red' },
	keep: { id: 'keep', label: 'Keep', icon: 'check', color: 'orange' },
	trash: { id: 'trash', label: 'Trash', icon: 'trash', color: 'red' },
	back: { id: 'back', label: 'Back', icon: 'restore', color: 'orange' },
	deleteForGood: {
		id: 'deleteForGood',
		label: 'Delete',
		icon: 'x',
		color: 'red'
	},
	untrash: {
		id: 'untrash',
		label: 'Archive',
		icon: 'archive',
		color: 'purple'
	}
} satisfies Record<RowActionId, RowAction>;

export function rowSwipeActions(n: Note): {
	left: RowAction;
	right: RowAction;
} {
	const place = placeOf(n);
	if (place === 'archived') return { left: A.trash, right: A.back };
	if (place === 'trashed') return { left: A.deleteForGood, right: A.untrash };
	return { left: A.archive, right: A.keep };
}
