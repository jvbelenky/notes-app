import { describe, expect, it } from 'vitest';
import {
	DAY,
	answerSnooze,
	dueAt,
	expiredTrash,
	goneInDays,
	isBlank,
	isDue,
	ladderLabel,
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

	it('blank notes are never due', () => {
		expect(isDue(mk({ content: '', title: '', editedAt: now - 10 * DAY }), now)).toBe(false);
	});

	it('now notes are never due', () => {
		expect(isDue(mk({ triage: 'now', editedAt: now - 10 * DAY }), now)).toBe(false);
	});

	it('archived and trashed notes are never due', () => {
		const old = now - 10 * DAY;
		expect(isDue(mk({ archived: true, editedAt: old }), now)).toBe(false);
		expect(isDue(mk({ trashedAt: old, editedAt: old }), now)).toBe(false);
	});
});

describe('snooze ladder', () => {
	it('climbs the ladder and caps at 6 months', () => {
		const offsets = [3, 7, 14, 30, 60, 120, 182, 182];
		const steps = [1, 2, 3, 4, 5, 6, 6, 6];
		offsets.forEach((days, step) => {
			const patch = answerSnooze(mk({ snoozeStep: Math.min(step, 6) }), now);
			expect(patch.triage).toBe('on');
			expect(patch.triageDue).toBe(now + days * DAY);
			expect(patch.snoozeStep).toBe(steps[step]);
		});
	});

	it('labels the next snooze', () => {
		expect(ladderLabel(mk({ snoozeStep: 0 }))).toBe('3 days');
		expect(ladderLabel(mk({ snoozeStep: 6 }))).toBe('6 months');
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
