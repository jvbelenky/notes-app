import { describe, expect, it } from 'vitest';
import {
	counts,
	goneText,
	inText,
	noteOnScreen,
	presetAt,
	shortDay,
	snoozeAt,
	snoozePresets
} from './noteActions';

describe('snoozePresets', () => {
	it('tomorrow, this weekend, next week and a month at 9:00 local', () => {
		const thu = new Date(2026, 11, 17, 15, 30).getTime();
		const ps = snoozePresets(thu);
		expect(ps.map((p) => p.key)).toEqual(['tomorrow', 'weekend', 'week', 'month']);
		const [t, s, w, m] = ps.map((p) => new Date(p.at));
		expect([t.getMonth(), t.getDate(), t.getHours(), t.getMinutes()]).toEqual([11, 18, 9, 0]);
		expect([s.getDay(), s.getDate(), s.getHours()]).toEqual([6, 19, 9]);
		expect([w.getDay(), w.getDate(), w.getHours()]).toEqual([1, 21, 9]);
		expect([m.getFullYear(), m.getMonth(), m.getDate()]).toEqual([2027, 0, 17]);
		expect(presetAt('weekend', thu)).toBe(ps[1].at);
	});
	it('on a Saturday the weekend is the next one', () => {
		const sat = new Date(2026, 11, 19, 10).getTime();
		expect(new Date(presetAt('weekend', sat)).getDate()).toBe(26);
	});
	it('next week from a Monday is seven days on; month clamps to month end', () => {
		const mon = new Date(2026, 11, 7, 10).getTime();
		expect(new Date(presetAt('week', mon)).getDate()).toBe(14);
		const jan31 = new Date(2026, 0, 31, 10).getTime();
		const m = new Date(presetAt('month', jan31));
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

describe('shortDay', () => {
	it('weekday, day, month', () => {
		expect(shortDay(new Date(2026, 11, 19, 9).getTime())).toBe('Sat 19 Dec');
		expect(shortDay(new Date(2027, 0, 4, 9).getTime())).toBe('Mon 4 Jan');
	});
});
