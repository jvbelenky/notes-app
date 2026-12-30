import type { Cleanup } from '../model/cleanups';
import type { FindOptions } from '../model/find';

/** What the rest of the app can ask of whichever note editor is open. */
export interface EditorHandle {
	noteId: string;
	kind: 'plain' | 'rich' | 'board';
	focus(): void;
	selectionText(): string;
	/** Scrolls heading `index` (in headingsOf order) into view; plain notes have none. */
	scrollToHeading(index: number): void;
	/** Runs a cleanup on the selection, or the whole note when nothing is selected, as one undo step. */
	transform(c: Pick<Cleanup, 'id' | 'fn'>): void;
	/**
	 * Highlights every match and selects the first at or after the caret (only marks it current
	 * when `select` is false); false when none.
	 * `onCount` hears how many matches there are whenever that may have changed, until endFind.
	 */
	find(q: string, o: FindOptions, onCount?: (n: number) => void, select?: boolean): boolean;
	/** Selects the next (1) or previous (-1) match, wrapping around. */
	findStep(dir: 1 | -1): void;
	/** Replaces the selected match and selects the next one. */
	replaceOne(r: string): void;
	/** Replaces every match, as one undo step. */
	replaceAll(r: string): void;
	endFind(): void;
	/** Puts `text` after the block of image `imageId`, a paragraph a line; plain notes have none. */
	insertBelowImage(imageId: string, text: string): void;
	/** A board's whole page as a PNG, long side at most `maxSide`; null when empty. Boards only. */
	exportPng?(maxSide?: number): Promise<Blob | null>;
	/** Writes what is not yet saved to the note now. Boards only. */
	flush?(): void;
	/** Whether the last Escape was the board's (something was selected or being edited). */
	escapes?(): boolean;
}

let current: EditorHandle | null = null;

/** The most recently mounted editor wins; an editor unmounting clears only its own handle. */
export function setEditor(h: EditorHandle | null): void {
	current = h;
}

export function getEditor(): EditorHandle | null {
	return current;
}

const carets = new Map<string, number>();

/** Where the caret goes (end of that top-level block) when this note's editor next mounts. */
export function setPendingCaret(noteId: string, block: number): void {
	carets.set(noteId, block);
}

export function takePendingCaret(noteId: string): number | null {
	const b = carets.get(noteId);
	carets.delete(noteId);
	return b ?? null;
}

const focused = new Map<string, ReturnType<typeof setTimeout>>();
// the board mounts right after the conversion that asked; one that never did leaves no flag
const PENDING_MS = 2000;

/**
 * This note's board takes the keyboard when it mounts, right after this (the person just made
 * it a board).
 */
export function setPendingFocus(noteId: string): void {
	clearTimeout(focused.get(noteId));
	focused.set(
		noteId,
		setTimeout(() => focused.delete(noteId), PENDING_MS)
	);
}

export function takePendingFocus(noteId: string): boolean {
	const t = focused.get(noteId);
	if (t === undefined) return false;
	clearTimeout(t);
	return focused.delete(noteId);
}
