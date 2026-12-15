import { describe, expect, it } from 'vitest';
import { PALETTE, cssColor, nextColor } from './tags';
import type { Tag } from './types';

const tag = (id: string, over: Partial<Tag> = {}): Tag => ({
	id,
	name: id,
	color: 'blue',
	parent: null,
	group: false,
	order: 0,
	x: null,
	y: null,
	changedAt: 0,
	...over
});

describe('tags', () => {
	it('nextColor skips used slots and gray', () => {
		expect(nextColor([])).toBe('blue');
		expect(nextColor([tag('a', { color: 'blue' }), tag('b', { color: 'purple' })])).toBe('cyan');
		expect(nextColor([tag('a', { color: 'gray' })])).toBe('blue');
		const all = PALETTE.slice(0, 8).map((c, i) => tag('t' + i, { color: c }));
		expect(nextColor(all)).toBe(PALETTE[0]);
		expect(nextColor([...all, tag('x', { color: 'gray' })])).toBe(PALETTE[1]);
	});

	it('cssColor', () => {
		expect(cssColor('blue')).toBe('var(--t-blue)');
		expect(cssColor('#ff00aa')).toBe('#ff00aa');
	});
});
