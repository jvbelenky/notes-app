import type { AppState } from '../state/app.svelte';
import type { Note } from '../model/types';
import { listNotes, byEdited } from '../model/search';
import { at9, placeOf } from '../model/lifecycle';
import { imageBytes } from '../images/store';

export const isPhone = () => matchMedia('(max-width: 700px)').matches;

/** Notes shown in the list for the current view, newest edit first. */
export function visibleNotes(app: AppState): Note[] {
	const place =
		app.ui.view === 'archive' ? 'archived' : app.ui.view === 'trash' ? 'trashed' : 'live';
	return listNotes(app.notes, { place }).sort(byEdited);
}

export function openNote(app: AppState, id: string): void {
	app.setUi('currentId', id);
	app.setUi('screen', isPhone() ? 'note' : 'list');
}

/** Whether the open note is what the person is looking at (the phone's list screen hides it). */
export function noteOnScreen(screen: string, phone: boolean): boolean {
	return screen === 'note' || (screen === 'list' && !phone);
}

export function focusEditor(): void {
	requestAnimationFrame(() =>
		document.querySelector<HTMLTextAreaElement>('[data-editor]')?.focus()
	);
}

/** Ctrl+N: closes menus, leaves triage or the tag editor, and opens a (reused) blank note. */
export function newNote(app: AppState): void {
	window.dispatchEvent(new Event('notes:closepops'));
	app.setUi('view', 'notes');
	const n = app.createNote();
	openNote(app, n.id);
	focusEditor();
}

/** Runs a change on the open note; if it leaves the current list, moves on to the neighbour. */
export function leaveCurrent(app: AppState, id: string, change: () => void): void {
	const before = visibleNotes(app);
	const i = before.findIndex((n) => n.id === id);
	change();
	if (app.ui.currentId !== id) return;
	const after = visibleNotes(app);
	if (after.some((n) => n.id === id)) return;
	const next = before
		.slice(i + 1)
		.concat(before.slice(0, i).reverse())
		.find((n) => after.some((a) => a.id === n.id));
	app.setUi('currentId', next?.id ?? null);
	if (!next && isPhone() && app.ui.screen === 'note') app.setUi('screen', 'list');
}

/** Ctrl+E: archive a live note, restore an archived one, bring a trashed one back. */
export function toggleArchive(app: AppState, id: string): void {
	const n = app.notes.find((x) => x.id === id);
	if (!n) return;
	const place = placeOf(n);
	const a = place === 'live' ? 'letGo' : place === 'archived' ? 'restore' : 'untrash';
	leaveCurrent(app, id, () => app.answer(id, a));
}

export const stepOn = (app: AppState, id: string): void =>
	leaveCurrent(app, id, () => app.nextStep(id));

/** A picked snooze date at 9:00 local, or null when that time has passed. */
export function snoozeAt(day: string, now: number): number | null {
	const [y, m, d] = day.split('-').map(Number);
	if (!y) return null;
	const at = new Date(y, m - 1, d, 9).getTime();
	return at > now ? at : null;
}

export type SnoozeKey = 'tomorrow' | 'weekend' | 'week' | 'month';

export function presetAt(key: SnoozeKey, now: number): number {
	const d = new Date(now);
	const [y, m, day] = [d.getFullYear(), d.getMonth(), d.getDate()];
	if (key === 'tomorrow') return at9(new Date(y, m, day + 1));
	if (key === 'weekend') return at9(new Date(y, m, day + (6 - d.getDay() || 7)));
	if (key === 'week') return at9(new Date(y, m, day + ((8 - d.getDay()) % 7 || 7)));
	const lastDay = new Date(y, m + 2, 0).getDate();
	return at9(new Date(y, m + 1, Math.min(day, lastDay)));
}

export function snoozePresets(now: number): { key: SnoozeKey; label: string; at: number }[] {
	const p = (key: SnoozeKey, label: string) => ({ key, label, at: presetAt(key, now) });
	return [
		p('tomorrow', 'Tomorrow'),
		p('weekend', 'This weekend'),
		p('week', 'Next week'),
		p('month', 'In a month')
	];
}

/** A short date for a snooze row: "Sat 19 Dec". */
export function shortDay(at: number): string {
	const d = new Date(at);
	const w = d.toLocaleDateString('en-US', { weekday: 'short' });
	const m = d.toLocaleDateString('en-US', { month: 'short' });
	return `${w} ${d.getDate()} ${m}`;
}

/** The Trash countdown: "gone in 1 day", "gone in 12 days". */
export function goneText(days: number): string {
	return `gone in ${days} ${days === 1 ? 'day' : 'days'}`;
}

export function counts(text: string): string {
	const w = text.split(/\s+/).filter(Boolean).length;
	const c = text.length;
	return `${w} word${w === 1 ? '' : 's'} · ${c} character${c === 1 ? '' : 's'}`;
}

/** Opens a note's History beside it, with `versionId` selected if given. */
export function openHistory(noteId: string, versionId: string | null = null): void {
	window.dispatchEvent(new CustomEvent('notes:history', { detail: { noteId, versionId } }));
}

/**
 * Reads the text of the images on this device (others are skipped), each image's text apart
 * by a blank line, and hands it to `use`; the toast says how it went meanwhile and after.
 */
export async function readImages(
	app: AppState,
	ids: string[],
	use: (text: string) => void | Promise<void>
): Promise<void> {
	// up however long reading takes (the first read in a browser downloads the OCR files)
	app.toast = { text: 'Reading…', stay: true };
	// as the state holds it (a proxy), to tell it from a newer toast
	const reading = app.toast;
	const done = (text: string | null) => {
		// a newer toast (another action) stays
		if (app.toast === reading || app.toast === null) app.toast = text === null ? null : { text };
	};
	const texts: string[] = [];
	try {
		const { ocrImage } = await import('../ocr');
		for (const id of ids) {
			const bytes = await imageBytes(id);
			const text = bytes && (await ocrImage(bytes));
			if (text) texts.push(text);
		}
	} catch {
		return done('Could not read');
	}
	if (!texts.length) return done('No text found');
	done(null);
	await use(texts.join('\n\n'));
}

/** Puts `text` on the clipboard, saying how it went. */
export async function copyText(app: AppState, text: string): Promise<void> {
	try {
		await navigator.clipboard.writeText(text);
		app.toast = { text: 'Copied' };
	} catch {
		app.toast = { text: 'Could not copy' };
	}
}

/**
 * Puts a PNG on the clipboard, saying how it went. A promise goes in as the item's value (Safari
 * needs the write made inside the tap); where that is refused, the blob is awaited and written.
 */
export async function copyImage(app: AppState, blob: Blob | Promise<Blob>): Promise<void> {
	const write = (b: Blob | Promise<Blob>) =>
		navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]);
	try {
		try {
			await write(blob);
		} catch (e) {
			if (!(blob instanceof Promise)) throw e;
			await write(await blob);
		}
		app.toast = { text: 'Copied' };
	} catch {
		app.toast = { text: 'Could not copy' };
	}
}

/**
 * Shares `blob` as a file and resolves once the share settles: false when this device can't
 * share files, true when shared or when the sheet was dismissed. Any other failure rejects.
 */
export async function shareFile(blob: Blob, name: string): Promise<boolean> {
	const file = new File([blob], name, { type: blob.type });
	if (typeof navigator.share !== 'function' || !navigator.canShare?.({ files: [file] }))
		return false;
	try {
		await navigator.share({ files: [file] });
	} catch (e) {
		if (!(e instanceof DOMException && e.name === 'AbortError')) throw e;
	}
	return true;
}
