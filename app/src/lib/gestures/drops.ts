// The drop rules for dragging in the list, shared by the mouse (HTML drag and drop)
// and a finger (long-press). Notes: reorder within a blob, file into a project or Stream,
// drop on Archive, or carry into the tag bubbles (with a finger, by way of the Tag zone). Projects: reorder among siblings, or file
// a project into any other (never into itself or what it holds). A selected note carries
// every selected note with it; an unselected one goes alone.
import { app } from '../state/app.svelte';
import { canFile, childrenOf, parentOf } from '../model/tree';
import { placeOf } from '../model/lifecycle';
import type { Note } from '../model/types';
import { isPhone, toggleArchive } from '../ui/noteActions';
import { noteSelection } from '../ui/selection.svelte';

/** Where the Tag zone sits: over the list on desktop, or (null) at the top of the screen. */
export type ZonePlace = { left: number; width: number } | null;

export interface ListDragHost {
	rename(id: string): void;
	renameTag(id: string): void;
	/** Shows the Tag zone (`false` hides it). */
	zone(place: ZonePlace | false): void;
}

export type Dragged = { kind: 'note' | 'proj'; id: string; el: HTMLElement };
export type ChipPhase = 'move' | 'drop' | 'cancel';

/** How the tag bubbles open, beyond the note and the mode. */
export type TagSpaceOpts = {
	/** Every note carried in (a picked group); the note alone when absent. */
	ids?: string[];
	/** Shows the drop targets along the bottom (Unsnooze, Archive, Trash). */
	acts?: boolean;
	/** Where the bubbles sit on screen; the whole screen when absent. */
	area?: { left: number; top: number; width: number; height: number };
	/** Draws the chip under the pointer (the mouse brings its own drag image). */
	chip?: boolean;
};
export type TagSpaceOpen = { noteId: string; mode: 'drag' | 'tap' } & TagSpaceOpts;

/** Asks the app to open the tag bubbles for a note. */
export function openTagSpace(noteId: string, mode: 'drag' | 'tap', opts: TagSpaceOpts = {}): void {
	const detail: TagSpaceOpen = { noteId, mode, ...opts };
	window.dispatchEvent(new CustomEvent('notes:tagspace', { detail }));
}
/** How long the chip rests on a bubble with tags inside before the bubbles zoom into it. */
export const HOLD_ZOOM = 500;

/** Drives the chip in the open tag bubbles. */
export function chip(x: number, y: number, phase: ChipPhase): void {
	window.dispatchEvent(new CustomEvent('notes:chip', { detail: { x, y, phase } }));
}

export function vibrate(ms: number): void {
	try {
		navigator.vibrate?.(ms);
	} catch {
		/* not allowed here */
	}
}

/** A note that can go to the tag bubbles: anything but the Trash. */
export function taggable(id: string): boolean {
	const n = app.notes.find((x) => x.id === id);
	return !!n && placeOf(n) !== 'trashed';
}

/** A selected note dragged while others are selected too: it carries them all. */
const inGroup = (id: string) => noteSelection.has(id) && noteSelection.ids.size > 1;

/** The notes a drag of `id` carries: the picked group it belongs to, or it alone. */
export const carried = (id: string): string[] =>
	inGroup(id) ? [...noteSelection.ids].filter(taggable) : [id];

const EDGE = 40;
const DROPS = ['drop-before', 'drop-after', 'drop-into', 'drop-target'];

export type Drops = ReturnType<typeof createDrops>;

export function createDrops(list: HTMLElement, host: ListDragHost) {
	let drag: Dragged | null = null;

	const clear = () =>
		document.querySelectorAll('.' + DROPS.join(', .')).forEach((x) => x.classList.remove(...DROPS));

	const zonePlace = (): ZonePlace => {
		if (isPhone()) return null;
		const r = (list.closest('[data-rail]') ?? list).getBoundingClientRect();
		return { left: r.left + r.width / 2, width: r.width - 16 };
	};

	const blobHead = (el: Element | null) =>
		el?.querySelector<HTMLElement>(':scope > [data-tag], :scope > [data-stream]') ?? null;
	const half = (el: Element, y: number) => {
		const r = el.getBoundingClientRect();
		return y < r.top + r.height / 2 ? 'drop-before' : 'drop-after';
	};
	const tagOf = (id: string | undefined) => app.tags.find((t) => t.id === id);

	function markNote(d: Dragged, target: Element, y: number): boolean {
		const it = target.closest<HTMLElement>('.item[data-id]');
		if (it) {
			if (it === d.el || it.dataset.now !== undefined) return false;
			const blob = it.parentElement;
			if (blob === d.el.parentElement && blobHead(blob)) {
				// a group moves around the rows it leaves behind, never next to one of its own
				if (inGroup(d.id) && noteSelection.has(it.dataset.id!)) return false;
				it.classList.add(half(it, y));
				return true;
			}
			const head = blobHead(blob);
			if (!head) return false;
			head.classList.add('drop-into');
			return true;
		}
		const pr = target.closest<HTMLElement>('[data-tag], [data-stream]');
		if (!pr || !list.contains(pr)) return false;
		pr.classList.add('drop-into');
		return true;
	}

	function markProject(d: Dragged, target: Element, y: number): boolean {
		const pr = target.closest<HTMLElement>('[data-tag]');
		if (!pr || pr === d.el || !list.contains(pr)) return false;
		const t = tagOf(d.id);
		const u = tagOf(pr.dataset.tag);
		if (!t || !u) return false;
		// the middle half files it into the blob; the top and bottom quarters reorder among siblings
		const r = pr.getBoundingClientRect();
		const f = (y - r.top) / r.height;
		if (f > 0.25 && f < 0.75) {
			if (!canFile(app.tags, t.id, u.id)) return false;
			// already there: filing it again would only lose its place
			if (parentOf(app.tags, t.id) === u.id) return false;
			pr.classList.add('drop-into');
			return true;
		}
		if (parentOf(app.tags, u.id) !== parentOf(app.tags, t.id)) return false;
		pr.classList.add(f <= 0.25 ? 'drop-before' : 'drop-after');
		return true;
	}

	/** Marks what `target` would do with the dragged thing; true if it takes the drop. */
	function mark(target: EventTarget | null, y: number): boolean {
		clear();
		if (!drag || !(target instanceof Element)) return false;
		const tab = target.closest('[data-archive-tab]');
		if (tab) {
			// a group's Archive is the select bar's, which covers the tab
			if (drag.kind !== 'note' || inGroup(drag.id)) return false;
			tab.classList.add('drop-target');
			return true;
		}
		if (app.ui.view !== 'notes') return false;
		return drag.kind === 'note' ? markNote(drag, target, y) : markProject(drag, target, y);
	}

	const expand = (id: string) => {
		if (!app.ui.expanded.includes(id)) app.setUi('expanded', [...app.ui.expanded, id]);
	};

	function dropNote(id: string, tgt: HTMLElement, mode: string) {
		const n = app.notes.find((x) => x.id === id);
		if (!n) return;
		if (!inGroup(id)) return dropOne(n, tgt, mode);
		const ids = [...noteSelection.ids];
		if (mode === 'drop-into') {
			const tid = tgt.dataset.tag;
			if (!tid) return app.untagMany(ids);
			// a drop only adds: tagMany takes the tag off when every note already carries it
			if (!ids.every((x) => app.notes.find((m) => m.id === x)?.tags.includes(tid)))
				app.tagMany(ids, tid);
			return expand(tid);
		}
		// reordering moves the selected rows in this blob; the rest stay where they are
		const rows = [
			...tgt.parentElement!.querySelectorAll<HTMLElement>(':scope > .item[data-id]')
		].map((x) => x.dataset.id!);
		const moved = rows.filter((x) => noteSelection.has(x));
		const sibs = rows.filter((x) => !noteSelection.has(x));
		const i = sibs.indexOf(tgt.dataset.id!) + (mode === 'drop-before' ? 0 : 1);
		app.reorderMany(moved, sibs[i - 1] ?? null, sibs[i] ?? null);
	}

	function dropOne(n: Note, tgt: HTMLElement, mode: string) {
		const id = n.id;
		if (mode === 'drop-target') return toggleArchive(app, id);
		if (mode === 'drop-into') {
			const tid = tgt.dataset.tag;
			if (!tid) {
				if (n.tags.length) app.setTags(id, []);
				return;
			}
			if (!n.tags.includes(tid)) app.setTags(id, [...n.tags, tid]);
			return expand(tid);
		}
		const sibs = [...tgt.parentElement!.querySelectorAll<HTMLElement>(':scope > .item[data-id]')]
			.map((x) => x.dataset.id!)
			.filter((x) => x !== id);
		const i = sibs.indexOf(tgt.dataset.id!) + (mode === 'drop-before' ? 0 : 1);
		app.reorder(id, sibs[i - 1] ?? null, sibs[i] ?? null);
	}

	function dropProject(id: string, tgt: HTMLElement, mode: string) {
		const u = tagOf(tgt.dataset.tag);
		if (!u) return;
		if (mode === 'drop-into') {
			app.fileProject(id, u.id);
			return expand(u.id);
		}
		const sibs = childrenOf(app.tags, parentOf(app.tags, u.id))
			.map((t) => t.id)
			.filter((x) => x !== id);
		const i = sibs.indexOf(u.id) + (mode === 'drop-before' ? 0 : 1);
		app.reorderTag(id, sibs[i - 1] ?? null, sibs[i] ?? null);
	}

	return {
		get drag(): Dragged | null {
			return drag;
		},
		begin(d: Dragged): void {
			drag = d;
		},
		/** A dragged note brings the Tag zone, unless it is in the Trash or carries a group. */
		showZone(): void {
			if (drag?.kind === 'note' && taggable(drag.id) && !inGroup(drag.id)) host.zone(zonePlace());
		},
		mark,
		clear,
		/** Does whatever the marked target says with the dragged thing. */
		perform(): void {
			if (!drag) return;
			const tgt = document.querySelector<HTMLElement>('.' + DROPS.join(', .'));
			const mode = DROPS.find((c) => tgt?.classList.contains(c));
			clear();
			if (!tgt || !mode) return;
			if (drag.kind === 'note') dropNote(drag.id, tgt, mode);
			else dropProject(drag.id, tgt, mode);
		},
		end(): void {
			drag?.el.classList.remove('dragging');
			drag = null;
			clear();
			host.zone(false);
		},
		/** How fast to scroll the list with the pointer at `y`: negative up, 0 away from the edges. */
		edgeSpeed(y: number): number {
			const r = list.getBoundingClientRect();
			const bar = document.querySelector('[data-tabbar]')?.getBoundingClientRect();
			const bottom = bar && bar.top > r.top ? Math.min(r.bottom, bar.top) : r.bottom;
			if (y < r.top + EDGE) return -(r.top + EDGE - y) / 3;
			if (y > bottom - EDGE) return (y - (bottom - EDGE)) / 3;
			return 0;
		}
	};
}
