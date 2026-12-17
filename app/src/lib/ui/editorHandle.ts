import type { Cleanup } from '../model/cleanups';

/** What the rest of the app can ask of whichever note editor is open. */
export interface EditorHandle {
	noteId: string;
	kind: 'plain' | 'rich';
	focus(): void;
	selectionText(): string;
	/** Scrolls heading `index` (in headingsOf order) into view; plain notes have none. */
	scrollToHeading(index: number): void;
	/** Runs a cleanup on the selection, or the whole note when nothing is selected, as one undo step. */
	transform(c: Pick<Cleanup, 'fn' | 'lines' | 'strip'>): void;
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
