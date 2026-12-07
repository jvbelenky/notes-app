import { describe, expect, it } from 'vitest';
import { counts, goneText, inText, noteOnScreen, snoozeAt, snoozePresets } from './noteActions';

describe('snoozePresets', () => {
	it('tomorrow, next Monday and next month at 9:00 local', () => {
		const wed = new Date(2026, 11, 9, 15, 30).getTime();
		const [t, w, m] = snoozePresets(wed).map((p) => new Date(p.at));
		expect([t.getMonth(), t.getDate(), t.getHours(), t.getMinutes()]).toEqual([11, 10, 9, 0]);
		expect([w.getDay(), w.getDate(), w.getHours()]).toEqual([1, 14, 9]);
		expect([m.getFullYear(), m.getMonth(), m.getDate(), m.getHours()]).toEqual([2027, 0, 9, 9]);
	});
	it('next week from a Monday is seven days on; month clamps to month end', () => {
		const mon = new Date(2026, 11, 7, 10).getTime();
		expect(new Date(snoozePresets(mon)[1].at).getDate()).toBe(14);
		const jan31 = new Date(2026, 0, 31, 10).getTime();
		const m = new Date(snoozePresets(jan31)[2].at);
		expect([m.getMonth(), m.getDate()]).toEqual([1, 28]);
	});
});

describe('inText and counts', () => {
	it('words the wait', () => {
		expect(inText(3 * 3600_000)).toBe('in 3 hours');
		expect(inText(3 * 86400_000)).toBe('in 3 days');
		expect(inText(14 * 86400_000)).toBe('in 2 weeks');
		expect(inText(120 * 86400_000)).toBe('in 4 months');
	});
	it('counts words and characters', () => {
		expect(counts('hello brave new world')).toBe('4 words · 21 characters');
		expect(counts('a')).toBe('1 word · 1 character');
		expect(counts('')).toBe('0 words · 0 characters');
	});
});

describe('snoozeAt', () => {
	const now = new Date(2026, 11, 9, 15).getTime();
	it('takes a day at 9:00 local', () => {
		const at = new Date(snoozeAt('2026-12-10', now)!);
		expect([at.getDate(), at.getHours()]).toEqual([10, 9]);
	});
	it('refuses a time that has passed, and an empty value', () => {
		expect(snoozeAt('2026-12-09', now)).toBeNull();
		expect(snoozeAt('2026-12-01', now)).toBeNull();
		expect(snoozeAt('', now)).toBeNull();
	});
});

describe('noteOnScreen', () => {
	it('the note is visible on the note screen, and on desktop beside the list', () => {
		expect(noteOnScreen('note', true)).toBe(true);
		expect(noteOnScreen('list', false)).toBe(true);
		expect(noteOnScreen('list', true)).toBe(false);
		expect(noteOnScreen('triage', false)).toBe(false);
		expect(noteOnScreen('tags', true)).toBe(false);
	});
});

describe('goneText', () => {
	it('is singular on the last day', () => {
		expect(goneText(1)).toBe('gone in 1 day');
		expect(goneText(30)).toBe('gone in 30 days');
	});
});
