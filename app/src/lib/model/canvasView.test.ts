import { describe, expect, it } from 'vitest';
import {
	drawn,
	dropTarget,
	MAX_SCALE,
	RIM_STEP,
	settledPlaces,
	shareOf,
	zoomFrame
} from './canvasView';
import { LEAF_R, placeChildren, radii, unplacedPlaces } from './membranes';
import { fileTag } from './tree';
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

const TAGS = [
	tag('m', { x: 100, y: 50 }),
	tag('a', { parent: 'm', px: -0.4, py: 0 }),
	tag('b', { parent: 'm', px: 0.4, py: 0, order: 1 }),
	tag('leaf', { x: 600, y: 50, order: 1 })
];

describe('drawn', () => {
	it('draws top-level tags from their corner, children inside, outer first', () => {
		const sizes = radii(TAGS);
		const R = sizes.get('m')!;
		const ns = drawn(TAGS, null, null, sizes);
		expect(ns.map((n) => n.id)).toEqual(['m', 'a', 'b', 'leaf']);
		const m = ns[0];
		expect(m).toMatchObject({ cx: 100 + R, cy: 50 + R, r: R, mem: true, top: 'm', parent: null });
		const a = ns[1];
		expect(a.top).toBe('m');
		expect(a.parent).toBe('m');
		expect(a.r).toBe(LEAF_R);
		expect(a.mem).toBe(false);
		expect(Math.hypot(a.cx - m.cx, a.cy - m.cy)).toBeLessThan(R - LEAF_R);
		expect(ns[3]).toMatchObject({ cx: 634, cy: 84, r: LEAF_R, placed: true });
	});

	it('an unplaced top-level tag is drawn but not placed', () => {
		const ns = drawn([tag('x')], null, null, radii([tag('x')]));
		expect(ns[0].placed).toBe(false);
	});

	it('zoomed, the children of the level are the top, scaled around the frame', () => {
		const sizes = radii(TAGS);
		const R = sizes.get('m')!;
		const frame = { cx: 400, cy: 300, scale: 2 };
		const ns = drawn(TAGS, 'm', frame, sizes);
		expect(ns.map((n) => n.id)).toEqual(['a', 'b']);
		expect(ns[0]).toMatchObject({ top: 'a', r: LEAF_R * 2, cy: 300 });
		expect(ns[0].cx).toBeCloseTo(400 - 0.4 * R * 2);
	});

	it('a loop still draws, cut at one tag', () => {
		const loop = [tag('p', { parent: 'q', changedAt: 1 }), tag('q', { parent: 'p', changedAt: 2 })];
		const ns = drawn(loop, null, null, radii(loop));
		expect(ns.map((n) => n.id)).toEqual(['p', 'q']);
		expect(ns[0].mem).toBe(true);
	});
});

describe('zoomFrame', () => {
	it('fits the membrane in the view with a margin, centred', () => {
		const sizes = radii(TAGS);
		const R = sizes.get('m')!;
		const f = zoomFrame(TAGS, 'm', 800, 600, sizes);
		expect(f.cx).toBe(400);
		expect(f.cy).toBe(300);
		expect(R * f.scale).toBeLessThan(300);
		expect(R * f.scale).toBeGreaterThan(200);
	});

	it('never blows a small membrane up past MAX_SCALE', () => {
		const one = [tag('m'), tag('a', { parent: 'm' })];
		expect(zoomFrame(one, 'm', 3000, 3000, radii(one)).scale).toBe(MAX_SCALE);
	});
});

describe('dropTarget', () => {
	const sizes = radii(TAGS);
	const ns = drawn(TAGS, null, null, sizes);
	const at = (id: string) => ns.find((n) => n.id === id)!;

	it('the membrane under the point, else the level', () => {
		const m = at('m');
		expect(dropTarget(TAGS, null, { x: m.cx, y: m.cy + m.r - 5 }, ns, ['leaf'], 1, sizes)).toBe(
			'm'
		);
		expect(dropTarget(TAGS, null, { x: 5, y: 900 }, ns, ['leaf'], 1, sizes)).toBeNull();
	});

	it('a leaf under the point takes it in', () => {
		const a = at('a');
		expect(dropTarget(TAGS, null, { x: a.cx, y: a.cy }, ns, ['leaf'], 1, sizes)).toBe('a');
		const l = at('leaf');
		expect(dropTarget(TAGS, null, { x: l.cx, y: l.cy }, ns, ['a'], 1, sizes)).toBe('leaf');
	});

	it('what is dragged, and all inside it, is never a target', () => {
		const m = at('m');
		expect(dropTarget(TAGS, null, { x: m.cx, y: m.cy + m.r - 5 }, ns, ['m'], 1, sizes)).toBeNull();
		const a = at('a');
		expect(dropTarget(TAGS, null, { x: a.cx, y: a.cy }, ns, ['m'], 1, sizes)).toBeNull();
	});
});

describe('dropTarget outside the zoomed membrane', () => {
	const DEEP = [
		tag('top', { x: 0, y: 0 }),
		tag('mid', { parent: 'top' }),
		tag('low', { parent: 'mid' }),
		tag('k', { parent: 'low' })
	];
	const sizes = radii(DEEP);
	const frame = { cx: 400, cy: 300, scale: 1 };
	const ns = drawn(DEEP, 'low', frame, sizes);
	const R = sizes.get('low')!;
	const zoom = { cx: 400, cy: 300, r: R, outer: ['mid', 'top'] };
	const below = (d: number) => ({ x: 400, y: 300 + d });

	it('inside the circle, the level as before', () => {
		expect(dropTarget(DEEP, 'low', below(R - 2), ns, ['k'], 1, sizes, zoom)).toBe('low');
	});

	it('in a rim band, the ancestor whose rim it is', () => {
		expect(dropTarget(DEEP, 'low', below(R + RIM_STEP / 2), ns, ['k'], 1, sizes, zoom)).toBe('mid');
		expect(dropTarget(DEEP, 'low', below(R + RIM_STEP * 1.5), ns, ['k'], 1, sizes, zoom)).toBe(
			'top'
		);
	});

	it('beyond every rim, the top level', () => {
		expect(dropTarget(DEEP, 'low', below(R + 200), ns, ['k'], 1, sizes, zoom)).toBeNull();
	});
});

describe('shareOf', () => {
	it('is the point relative to a circle, as a share of its radius', () => {
		expect(shareOf({ x: 150, y: 100 }, { cx: 100, cy: 100, r: 100 })).toEqual({ px: 0.5, py: 0 });
	});
});

describe('settledPlaces', () => {
	const LOOSE = [
		tag('m', { x: 0, y: 0 }),
		tag('a', { parent: 'm' }),
		tag('b', { parent: 'm', order: 1 }),
		tag('c', { order: 1 })
	];

	it('a spot for the tag near the wish, with the places of siblings that had none', () => {
		const filed = fileTag(LOOSE, 'c', 'm');
		const places = settledPlaces(filed, 'c', 'm', { px: 0.9, py: 0 });
		expect([...places.keys()].sort()).toEqual(['a', 'b', 'c']);
		const kept = filed.map((t) => ({ ...t, ...places.get(t.id) }));
		expect(unplacedPlaces(kept, 'm').size).toBe(0);
		const at = placeChildren(kept, 'm');
		for (const id of ['a', 'b', 'c']) {
			expect(at.get(id)!.px).toBeCloseTo(places.get(id)!.px, 9);
			expect(at.get(id)!.py).toBeCloseTo(places.get(id)!.py, 9);
		}
	});

	it('a tag already inside is found a spot among the others as if new', () => {
		const places = settledPlaces(LOOSE, 'a', 'm', { px: -0.5, py: 0 });
		expect([...places.keys()].sort()).toEqual(['a', 'b']);
		expect(places.get('a')!.px).toBeLessThan(0);
	});
});
