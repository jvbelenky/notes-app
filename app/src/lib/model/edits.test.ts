import { describe, expect, it } from 'vitest';
import { contentEdit, newNote, orderBetween } from './edits';
import { placeOf } from './lifecycle';

describe('edits', () => {
	it('contentEdit sets editedAt and resets snoozeStep, stamping it, nothing else extra', () => {
		const n = { ...newNote('a', 1), fieldTimes: { tags: 3 } };
		expect(contentEdit(n, { content: 'hi' }, 99)).toEqual({
			content: 'hi',
			editedAt: 99,
			snoozeStep: 0,
			fieldTimes: { tags: 3, snoozeStep: 99 }
		});
		expect(contentEdit(n, { title: 'T', type: 'rich' }, 5)).toEqual({
			title: 'T',
			type: 'rich',
			editedAt: 5,
			snoozeStep: 0,
			fieldTimes: { tags: 3, snoozeStep: 5 }
		});
		expect(n.fieldTimes).toEqual({ tags: 3 });
	});

	it('newNote is a blank plain live note ordered by now', () => {
		const n = newNote('a', 42);
		expect(n).toMatchObject({
			id: 'a',
			type: 'plain',
			triage: 'new',
			order: 42,
			editedAt: 42,
			createdAt: 42,
			content: '',
			title: '',
			tags: [],
			deleted: false
		});
		expect(placeOf(n)).toBe('live');
	});

	it('orderBetween', () => {
		expect(orderBetween(10, 20)).toBe(15);
		expect(orderBetween(null, 20)).toBeGreaterThan(20);
		expect(orderBetween(10, null)).toBeLessThan(10);
		expect(orderBetween(null, null)).toBe(0);
	});
});
