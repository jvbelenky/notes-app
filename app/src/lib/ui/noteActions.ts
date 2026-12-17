import type { AppState } from '../state/app.svelte';
import type { Note } from '../model/types';
import { listNotes, byEdited } from '../model/search';
import { placeOf } from '../model/lifecycle';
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

function at9(d: Date): number {
	d.setHours(9, 0, 0, 0);
	return d.getTime();
}

export function snoozePresets(now: number): { label: string; at: number }[] {
	const d = new Date(now);
	const tomorrow = at9(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1));
	const toMonday = (8 - d.getDay()) % 7 || 7;
	const week = at9(new Date(d.getFullYear(), d.getMonth(), d.getDate() + toMonday));
	const lastDay = new Date(d.getFullYear(), d.getMonth() + 2, 0).getDate();
	const month = at9(new Date(d.getFullYear(), d.getMonth() + 1, Math.min(d.getDate(), lastDay)));
	return [
		{ label: 'Tomorrow', at: tomorrow },
		{ label: 'Next week', at: week },
		{ label: 'In a month', at: month }
	];
}

/** "in 5 hours", "in 3 days", "in 2 weeks", "in 4 months" */
export function inText(ms: number): string {
	const h = Math.max(1, Math.round(ms / 3600_000));
	if (h < 24) return `in ${h} hour${h === 1 ? '' : 's'}`;
	const d = Math.round(h / 24);
	const unit = (n: number, w: string) => `in ${n} ${w}${n === 1 ? '' : 's'}`;
	if (d < 14) return unit(d, 'day');
	if (d < 60) return unit(Math.round(d / 7), 'week');
	return unit(Math.round(d / 30), 'month');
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
