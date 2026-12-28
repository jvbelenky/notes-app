import { imagesOf, parseDoc } from './rich';
import { parseBoard } from './board';
import { textOf } from './text';
import type { Note, Place } from './types';

export const DAY = 24 * 3600_000;
export const IDLE_MS = 3 * 3600_000;
export const TRASH_DAYS = 30;
export const LATER_MS = 7 * DAY;

/** 09:00 local on the day of `d` (mutates and returns its time). */
export function at9(d: Date): number {
	d.setHours(9, 0, 0, 0);
	return d.getTime();
}

/** 09:00 local on the calendar day after `now`. */
export function morningAfter(now: number): number {
	const d = new Date(now);
	return at9(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1));
}

export function placeOf(n: Note): Place {
	if (n.deleted) return 'gone';
	if (n.trashedAt !== null) return 'trashed';
	return n.archived ? 'archived' : 'live';
}

export function isBlank(n: Pick<Note, 'type' | 'title' | 'content'>): boolean {
	if (n.title.trim() !== '' || textOf(n).trim() !== '') return false;
	if (n.type === 'whiteboard') {
		const b = parseBoard(n.content);
		return b.form !== 'bad' && b.items.length === 0;
	}
	return n.type !== 'rich' || imagesOf(parseDoc(n.content)).length === 0;
}

export function dueAt(n: Note): number {
	if (n.triage === 'new') return n.editedAt + IDLE_MS;
	if (n.triage === 'on' || n.triage === 'now') return n.triageDue;
	return Infinity;
}

export function isDue(n: Note, now: number): boolean {
	return placeOf(n) === 'live' && !isBlank(n) && dueAt(n) <= now;
}

export function stackOrder(notes: Note[], now: number, skipped: Map<string, number>): Note[] {
	const due = notes.filter((n) => isDue(n, now));
	const fresh = due.filter((n) => !skipped.has(n.id)).sort((a, b) => dueAt(a) - dueAt(b));
	const passed = due
		.filter((n) => skipped.has(n.id))
		.sort((a, b) => skipped.get(a.id)! - skipped.get(b.id)!);
	return [...fresh, ...passed];
}

export function answerKeep(n: Note, now: number): Partial<Note> {
	return { triage: 'now', triageDue: morningAfter(now), snoozeStep: 0 };
}

/** Snoozes until `at`, chosen or the ladder's; either way the ladder climbs a step. */
export function answerSnooze(n: Note, at: number): Partial<Note> {
	return { triage: 'on', triageDue: at, snoozeStep: rung(n.snoozeStep) + 1 };
}

/** The default snooze lengths, one step further each snooze in a row: days, or months. */
const LADDER: { days?: number; months?: number; name: string }[] = [
	{ days: 1, name: 'tomorrow' },
	{ days: 3, name: '3 days' },
	{ days: 7, name: '1 week' },
	{ days: 14, name: '2 weeks' },
	{ months: 1, name: '1 month' },
	{ months: 2, name: '2 months' },
	{ months: 3, name: '3 months' }
];

const rung = (step: number) =>
	Number.isFinite(step) && step > 0 ? Math.min(Math.floor(step), LADDER.length - 1) : 0;

/** When a snooze at ladder `step` returns: 09:00 local, that many days or months on. */
export function ladderAt(step: number, now: number): number {
	const { days = 0, months = 0 } = LADDER[rung(step)];
	const d = new Date(now);
	const [y, m, day] = [d.getFullYear(), d.getMonth(), d.getDate()];
	if (!months) return at9(new Date(y, m, day + days));
	const lastDay = new Date(y, m + months + 1, 0).getDate();
	return at9(new Date(y, m + months, Math.min(day, lastDay)));
}

/** The ladder's length at `step`, lower-cased: "tomorrow", "3 days", "1 week". */
export function ladderName(step: number): string {
	return LADDER[rung(step)].name;
}

/** When a live snooze returns, or null if the note isn't snoozed. */
export function snoozedUntil(n: Note, now: number): number | null {
	return placeOf(n) === 'live' && n.triage === 'on' && n.triageDue > now ? n.triageDue : null;
}

/** "today", "tomorrow", "Fri" within a week, else "Mar 1" (with year if not this year). */
export function backLabel(at: number, now: number): string {
	const a = new Date(at);
	const b = new Date(now);
	const days = Math.round(
		(new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime() -
			new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime()) /
			DAY
	);
	if (days <= 0) return 'today';
	if (days === 1) return 'tomorrow';
	if (days <= 6) return a.toLocaleDateString('en-US', { weekday: 'short' });
	const opts: Intl.DateTimeFormatOptions =
		a.getFullYear() === b.getFullYear()
			? { month: 'short', day: 'numeric' }
			: { month: 'short', day: 'numeric', year: 'numeric' };
	return a.toLocaleDateString('en-US', opts);
}

/** Snoozes returning more than a week out go to Later, soonest first. */
export function splitLater(notes: Note[], now: number): { main: Note[]; later: Note[] } {
	const isLater = (n: Note) => {
		const t = snoozedUntil(n, now);
		return t !== null && t - now > LATER_MS;
	};
	return {
		main: notes.filter((n) => !isLater(n)),
		later: notes.filter(isLater).sort((a, b) => a.triageDue - b.triageDue)
	};
}

/** Every live snooze, out of the main list and soonest return first (the "Tuck away" setting). */
export function splitSnoozed(notes: Note[], now: number): { main: Note[]; snoozed: Note[] } {
	const isSnoozed = (n: Note) => snoozedUntil(n, now) !== null;
	return {
		main: notes.filter((n) => !isSnoozed(n)),
		snoozed: notes.filter(isSnoozed).sort((a, b) => a.triageDue - b.triageDue)
	};
}

/** Recent's pinned live notes, apart from the rest; each part keeps the order given. */
export function pinFirst(notes: Note[]): { pinned: Note[]; rest: Note[] } {
	const isPinned = (n: Note) => !!n.pinned && placeOf(n) === 'live';
	return { pinned: notes.filter(isPinned), rest: notes.filter((n) => !isPinned(n)) };
}

/**
 * One-time: old "Now" answers never set triageDue; give them a next-morning return. Stamped at
 * the old answer, not now, so a newer change from another device still wins the merge.
 */
export function convertNow(n: Note, now: number): Partial<Note> | null {
	if (n.triage !== 'now') return null;
	if ((n.fieldTimes.triageDue ?? 0) >= (n.fieldTimes.triage ?? 0)) return null;
	return {
		triageDue: morningAfter(now),
		fieldTimes: { ...n.fieldTimes, triageDue: n.fieldTimes.triage }
	};
}

export function answerLetGo(n: Note): Partial<Note> {
	return { archived: true };
}

export function restore(n: Note, now: number): Partial<Note> {
	return { archived: false, triage: 'on', triageDue: now, snoozeStep: 0 };
}

export function toTrash(n: Note, now: number): Partial<Note> {
	return { trashedAt: now };
}

export function untrash(n: Note): Partial<Note> {
	return { trashedAt: null };
}

export function deleteForGood(n: Note): Partial<Note> {
	return { deleted: true };
}

export function goneInDays(n: Note, now: number): number {
	const age = (now - (n.trashedAt ?? now)) / DAY;
	return Math.max(1, Math.ceil(TRASH_DAYS - age));
}

export function expiredTrash(notes: Note[], now: number): string[] {
	return notes
		.filter((n) => placeOf(n) === 'trashed' && now - n.trashedAt! > TRASH_DAYS * DAY)
		.map((n) => n.id);
}

export function nextStep(n: Note, now: number): Partial<Note> {
	const place = placeOf(n);
	if (place === 'live') return answerLetGo(n);
	if (place === 'archived') return toTrash(n, now);
	return deleteForGood(n);
}
