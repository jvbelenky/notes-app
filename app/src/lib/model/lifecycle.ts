import { imagesOf, parseDoc, textOf } from './rich';
import type { Note, Place } from './types';

export const DAY = 24 * 3600_000;
export const IDLE_MS = 3 * 3600_000;
export const TRASH_DAYS = 30;
export const SNOOZE_LADDER_DAYS = [3, 7, 14, 30, 60, 120, 182];
export const LADDER_LABELS = [
	'3 days',
	'1 week',
	'2 weeks',
	'1 month',
	'2 months',
	'4 months',
	'6 months'
];

const TOP = SNOOZE_LADDER_DAYS.length - 1;
const rung = (n: Note) => Math.min(n.snoozeStep, TOP);

export function placeOf(n: Note): Place {
	if (n.deleted) return 'gone';
	if (n.trashedAt !== null) return 'trashed';
	return n.archived ? 'archived' : 'live';
}

export function isBlank(n: Pick<Note, 'type' | 'title' | 'content'>): boolean {
	if (n.title.trim() !== '' || textOf(n).trim() !== '') return false;
	return n.type !== 'rich' || imagesOf(parseDoc(n.content)).length === 0;
}

export function dueAt(n: Note): number {
	if (n.triage === 'new') return n.editedAt + IDLE_MS;
	if (n.triage === 'on') return n.triageDue;
	return Infinity;
}

export function isDue(n: Note, now: number): boolean {
	return placeOf(n) === 'live' && !isBlank(n) && n.triage !== 'now' && dueAt(n) <= now;
}

export function stackOrder(notes: Note[], now: number, skipped: Map<string, number>): Note[] {
	const due = notes.filter((n) => isDue(n, now));
	const fresh = due.filter((n) => !skipped.has(n.id)).sort((a, b) => dueAt(a) - dueAt(b));
	const passed = due
		.filter((n) => skipped.has(n.id))
		.sort((a, b) => skipped.get(a.id)! - skipped.get(b.id)!);
	return [...fresh, ...passed];
}

export function ladderLabel(n: Note): string {
	return LADDER_LABELS[rung(n)];
}

export function answerNow(n: Note): Partial<Note> {
	return { triage: 'now' };
}

export function answerSnooze(n: Note, now: number): Partial<Note> {
	return {
		triage: 'on',
		triageDue: now + SNOOZE_LADDER_DAYS[rung(n)] * DAY,
		snoozeStep: Math.min(n.snoozeStep + 1, TOP)
	};
}

export function snoozeUntil(n: Note, at: number): Partial<Note> {
	return { triage: 'on', triageDue: at };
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
