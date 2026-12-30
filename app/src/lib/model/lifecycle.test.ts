import { describe, expect, it } from 'vitest';
import {
	DAY,
	LATER_MS,
	answerKeep,
	answerSnooze,
	backLabel,
	convertNow,
	morningAfter,
	pinFirst,
	snoozedUntil,
	splitLater,
	splitSnoozed,
	ladderAt,
	ladderName,
	dueAt,
	expiredTrash,
	goneInDays,
	isBlank,
	isDue,
	nextStep,
	restore,
	stackOrder
} from './lifecycle';
import type { Note } from './types';

const now = Date.UTC(2026, 11, 7);
const H = 3600_000;

function mk(over: Partial<Note> = {}): Note {
	return {
		id: 'n1',
		type: 'plain',
		content: 'hello',
		title: '',
		createdAt: now,
		editedAt: now,
		tags: [],
		order: 0,
		archived: false,
		pinned: false,
		forClaude: false,
		trashedAt: null,
		triage: 'new',
		triageDue: 0,
		snoozeStep: 0,
		deleted: false,
		conflict: null,
		fieldTimes: {},
		...over
	};
}

describe('due rules', () => {
	it('new note is due 3 hours after its last edit', () => {
		const n = mk({ triage: 'new', editedAt: now });
		expect(dueAt(n)).toBe(now + 3 * H);
		expect(isDue(n, now + 3 * H - 60_000)).toBe(false);
		expect(isDue(n, now + 3 * H)).toBe(true);
	});

	it('a rich note is blank only with no text and no images', () => {
		const rich = (...content: object[]) =>
			mk({ type: 'rich', content: JSON.stringify({ type: 'doc', content }) });
		const para = { type: 'paragraph' };
		const image = { type: 'image', attrs: { src: 'img:a' } };
		expect(isBlank(rich(para))).toBe(true);
		expect(isBlank(rich({ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }))).toBe(
			false
		);
		expect(isBlank(rich({ type: 'paragraph', content: [image] }))).toBe(false);
	});

	it('empty board is blank, a board with a card is not', () => {
		expect(isBlank(mk({ type: 'whiteboard', content: '' }))).toBe(true);
		expect(isBlank(mk({ type: 'whiteboard', content: '{"board":1,"seed":[]}' }))).toBe(true);
		const card = { kind: 'image', src: 'img:a', x: 0, y: 0, w: 1, h: 1 };
		expect(
			isBlank(mk({ type: 'whiteboard', content: JSON.stringify({ board: 1, seed: [card] }) }))
		).toBe(false);
	});

	it('blank notes are never due', () => {
		expect(isDue(mk({ content: '', title: '', editedAt: now - 10 * DAY }), now)).toBe(false);
	});

	it('archived and trashed notes are never due', () => {
		const old = now - 10 * DAY;
		expect(isDue(mk({ archived: true, editedAt: old }), now)).toBe(false);
		expect(isDue(mk({ trashedAt: old, editedAt: old }), now)).toBe(false);
	});
});

const thu = new Date(2026, 11, 17, 15).getTime();
const at = (d: number, h = 9, mo = 11, y = 2026) => new Date(y, mo, d, h).getTime();

describe('keep and snooze', () => {
	it('answerKeep puts the note in Now until the next morning and resets the ladder', () => {
		expect(answerKeep(mk({ snoozeStep: 3 }), thu)).toEqual({
			triage: 'now',
			triageDue: at(18),
			snoozeStep: 0
		});
		expect(morningAfter(thu)).toBe(at(18));
	});
	it('kept note is due at the next morning, not before', () => {
		const n = mk({ ...answerKeep(mk(), thu), editedAt: thu });
		expect(isDue(n, at(18, 8) + 59 * 60_000)).toBe(false);
		expect(isDue(n, at(18))).toBe(true);
	});
	it('answerSnooze sets triage and triageDue and climbs the ladder a step', () => {
		expect(answerSnooze(mk(), at(20))).toEqual({ triage: 'on', triageDue: at(20), snoozeStep: 1 });
		expect(answerSnooze(mk({ snoozeStep: 4 }), at(20)).snoozeStep).toBe(5);
	});
});

describe('snooze ladder', () => {
	it('climbs tomorrow, 3 days, 1 week, 2 weeks, 1 month, 2 months, then 3 months', () => {
		expect([0, 1, 2, 3].map((s) => ladderAt(s, thu))).toEqual([at(18), at(20), at(24), at(31)]);
		expect(ladderAt(4, thu)).toBe(at(17, 9, 0, 2027));
		expect(ladderAt(5, thu)).toBe(at(17, 9, 1, 2027));
		expect(ladderAt(6, thu)).toBe(at(17, 9, 2, 2027));
		expect(ladderAt(7, thu)).toBe(at(17, 9, 2, 2027));
		expect(ladderAt(40, thu)).toBe(at(17, 9, 2, 2027));
	});
	it('a month from the 31st lands on the last day of a shorter month', () => {
		const jan31 = new Date(2027, 0, 31, 15).getTime();
		expect(ladderAt(4, jan31)).toBe(at(28, 9, 1, 2027));
	});
	it('names each step', () => {
		expect([0, 1, 2, 3, 4, 5, 6, 9].map(ladderName)).toEqual([
			'tomorrow',
			'3 days',
			'1 week',
			'2 weeks',
			'1 month',
			'2 months',
			'3 months',
			'3 months'
		]);
	});
	it('reads a missing or odd step as the first', () => {
		expect(ladderAt(-2, thu)).toBe(at(18));
		expect(ladderName(NaN)).toBe('tomorrow');
	});
});

describe('snoozedUntil', () => {
	it('is the return time for a live snooze, else null', () => {
		expect(snoozedUntil(mk({ triage: 'on', triageDue: at(20) }), thu)).toBe(at(20));
		expect(snoozedUntil(mk({ triage: 'on', triageDue: thu - 1 }), thu)).toBeNull();
		expect(snoozedUntil(mk({ triage: 'now', triageDue: at(18) }), thu)).toBeNull();
		expect(snoozedUntil(mk({ triage: 'new', triageDue: at(20) }), thu)).toBeNull();
		expect(snoozedUntil(mk({ triage: 'on', triageDue: at(20), archived: true }), thu)).toBeNull();
	});
});

describe('backLabel', () => {
	it('words the return day', () => {
		expect(backLabel(at(17, 20), thu)).toBe('today');
		expect(backLabel(at(18), thu)).toBe('tomorrow');
		expect(backLabel(at(22), thu)).toBe('Tue');
		expect(backLabel(at(24), thu)).toBe('Dec 24');
		expect(backLabel(at(3, 9, 0, 2027), thu)).toBe('Jan 3, 2027');
	});
});

describe('splitLater', () => {
	it('moves snoozes beyond a week into later, soonest first', () => {
		const sn = (id: string, ms: number) => mk({ id, triage: 'on', triageDue: thu + ms });
		const edge = sn('edge', LATER_MS);
		const over = sn('over', LATER_MS + 1);
		const far = sn('far', 30 * DAY);
		const soon = sn('soon', DAY);
		const { main, later } = splitLater([far, soon, over, edge], thu);
		expect(main.map((n) => n.id)).toEqual(['soon', 'edge']);
		expect(later.map((n) => n.id)).toEqual(['over', 'far']);
	});
});

describe('splitSnoozed', () => {
	it('moves every snooze out of the main list, soonest return first', () => {
		const sn = (id: string, ms: number) => mk({ id, triage: 'on', triageDue: thu + ms });
		const far = sn('far', 30 * DAY);
		const soon = sn('soon', DAY);
		const past = sn('past', -1);
		const kept = mk({ id: 'kept', triage: 'now', triageDue: thu + DAY });
		const fresh = mk({ id: 'fresh' });
		const { main, snoozed } = splitSnoozed([far, fresh, soon, past, kept], thu);
		expect(main.map((n) => n.id)).toEqual(['fresh', 'past', 'kept']);
		expect(snoozed.map((n) => n.id)).toEqual(['soon', 'far']);
	});
});

describe('pinFirst', () => {
	it('lifts live pinned notes out, keeping the order given among each part', () => {
		const n = (id: string, pinned = false, over: Partial<Note> = {}) => mk({ id, pinned, ...over });
		const list = [n('a'), n('p1', true), n('b'), n('p2', true), n('c')];
		const { pinned, rest } = pinFirst(list);
		expect(pinned.map((x) => x.id)).toEqual(['p1', 'p2']);
		expect(rest.map((x) => x.id)).toEqual(['a', 'b', 'c']);
	});

	it('a snoozed pinned note stays pinned, even a long snooze', () => {
		const far = mk({ id: 'far', pinned: true, triage: 'on', triageDue: now + 30 * DAY });
		const { pinned, rest } = pinFirst([mk({ id: 'a' }), far]);
		expect(pinned.map((x) => x.id)).toEqual(['far']);
		expect(splitLater(rest, now).later).toEqual([]);
	});

	it('pins count only on live notes', () => {
		const { pinned } = pinFirst([
			mk({ id: 'arch', pinned: true, archived: true }),
			mk({ id: 'trash', pinned: true, trashedAt: now })
		]);
		expect(pinned).toEqual([]);
	});
});

describe('convertNow', () => {
	it('leaves converted and kept notes alone', () => {
		const old = mk({ triage: 'now', triageDue: 0, fieldTimes: { triage: 5 } });
		expect(convertNow(old, thu)).toEqual({
			triageDue: at(18),
			fieldTimes: { triage: 5, triageDue: 5 }
		});
		expect(old.fieldTimes).toEqual({ triage: 5 });
		const done = { ...old, ...convertNow(old, thu) };
		expect(convertNow(done, thu)).toBeNull();
		const kept = mk({
			...answerKeep(mk(), thu),
			fieldTimes: { triage: 7, triageDue: 7 }
		});
		expect(convertNow(kept, thu)).toBeNull();
		expect(convertNow(mk({ triage: 'on', fieldTimes: { triage: 5 } }), thu)).toBeNull();
	});
});

describe('restore', () => {
	it('puts the note straight into the stack', () => {
		expect(restore(mk({ archived: true, snoozeStep: 4 }), now)).toEqual({
			archived: false,
			triage: 'on',
			triageDue: now,
			snoozeStep: 0
		});
	});
});

describe('trash', () => {
	it('counts down to deletion', () => {
		const n = mk({ trashedAt: now });
		expect(goneInDays(n, now)).toBe(30);
		expect(goneInDays(n, now + 12 * DAY)).toBe(18);
		expect(goneInDays(n, now + 29.9 * DAY)).toBe(1);
	});

	it('expires only after 30 days', () => {
		const n = mk({ trashedAt: now });
		expect(expiredTrash([n], now + 30 * DAY)).toEqual([]);
		expect(expiredTrash([n], now + 30 * DAY + 1)).toEqual(['n1']);
	});

	it('nextStep walks live, archived, trashed, deleted', () => {
		let n = mk();
		n = { ...n, ...nextStep(n, now) };
		expect(n.archived).toBe(true);
		n = { ...n, ...nextStep(n, now) };
		expect(n.trashedAt).toBe(now);
		n = { ...n, ...nextStep(n, now) };
		expect(n.deleted).toBe(true);
	});
});

describe('stackOrder', () => {
	it('puts skipped notes last and otherwise oldest due first', () => {
		const old = now - 10 * DAY;
		const a = mk({ id: 'a', editedAt: old + 3 * DAY });
		const b = mk({ id: 'b', editedAt: old + 1 * DAY });
		const c = mk({ id: 'c', editedAt: old });
		const d = mk({ id: 'd', editedAt: old + 2 * DAY });
		const skipped = new Map([
			['c', 2],
			['b', 1]
		]);
		expect(stackOrder([a, b, c, d], now, skipped).map((n) => n.id)).toEqual(['d', 'a', 'b', 'c']);
	});
});
