import { describe, expect, it } from 'vitest';
import { bubbleZone, hitBubble, planBubbleDrop } from './bubbleHit';
import type { Tag } from '../model/types';

const rect = (l: number, t: number, w: number, h: number) =>
	({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h }) as DOMRect;

const rects = [
	{ id: 'group', r: rect(0, 0, 300, 200) },
	{ id: 'sub', r: rect(100, 100, 80, 40) }
];

describe('hitBubble', () => {
	it('a point inside a subproject returns the subproject', () => {
		expect(hitBubble(rects, 120, 120)).toBe('sub');
	});
	it("a point in the group's own area returns the group", () => {
		expect(hitBubble(rects, 20, 20)).toBe('group');
	});
	it('9px outside still hits, 11px outside does not', () => {
		const one = [{ id: 'a', r: rect(100, 100, 80, 40) }];
		expect(hitBubble(one, 91, 120)).toBe('a');
		expect(hitBubble(one, 89, 120)).toBeNull();
		expect(hitBubble(one, 120, 149)).toBe('a');
		expect(hitBubble(one, 120, 151)).toBeNull();
	});
});

const tg = (id: string, parent: string | null, order: number) =>
	({
		id,
		name: id,
		color: 'blue',
		parent,
		group: false,
		order,
		x: null,
		y: null,
		changedAt: 0
	}) as Tag;
/** a, b, c at the top; b holds k. */
const TAGS = [tg('a', null, 0), tg('b', null, 1), tg('c', null, 2), tg('k', 'b', 0)];

describe('bubbleZone', () => {
	it('sides go beside, the middle goes inside; a membrane has thinner sides', () => {
		expect([0.1, 0.5, 0.9].map((f) => bubbleZone(f, false))).toEqual(['before', 'into', 'after']);
		expect(bubbleZone(0.2, false)).toBe('before');
		expect(bubbleZone(0.2, true)).toBe('into');
	});
});

describe('planBubbleDrop', () => {
	it('beside a sibling places it between its neighbours there', () => {
		expect(planBubbleDrop(TAGS, 'c', 'a', 'before')).toEqual({
			parent: null,
			between: { above: null, below: 'a' }
		});
		expect(planBubbleDrop(TAGS, 'a', 'b', 'after')).toEqual({
			parent: null,
			between: { above: 'b', below: 'c' }
		});
	});
	it('a drop where it already sits changes nothing', () => {
		expect(planBubbleDrop(TAGS, 'b', 'a', 'after')).toBeNull();
		expect(planBubbleDrop(TAGS, 'b', 'c', 'before')).toBeNull();
		expect(planBubbleDrop(TAGS, 'k', 'b', 'into')).toBeNull();
		expect(planBubbleDrop(TAGS, 'a', null, 'into')).toBeNull();
	});
	it('inside another files it there; open space takes it to the top', () => {
		expect(planBubbleDrop(TAGS, 'a', 'c', 'into')).toEqual({ parent: 'c' });
		expect(planBubbleDrop(TAGS, 'k', null, 'into')).toEqual({ parent: null });
	});
	it('beside a tag at another level moves it to that level', () => {
		expect(planBubbleDrop(TAGS, 'a', 'k', 'after')).toEqual({
			parent: 'b',
			between: { above: 'k', below: null }
		});
	});
	it('never into itself or what it holds', () => {
		expect(planBubbleDrop(TAGS, 'b', 'k', 'into')).toBeNull();
		expect(planBubbleDrop(TAGS, 'b', 'k', 'before')).toBeNull();
		expect(planBubbleDrop(TAGS, 'b', 'b', 'into')).toBeNull();
	});
});
