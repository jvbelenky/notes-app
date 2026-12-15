import { describe, expect, test } from 'vitest';
import {
	LEAF_R,
	PAD,
	membraneAt,
	placeChildren,
	radiusOf,
	spotInside,
	unplacedPlaces
} from './membranes';
import type { Tag } from './types';

const T = (id: string, parent: string | null, extra: Partial<Tag> = {}): Tag => ({
	id,
	name: id,
	color: 'blue',
	parent,
	group: false,
	order: 0,
	x: null,
	y: null,
	changedAt: 1,
	...extra
});

const kids = (n: number, parent = 'm', extra: (i: number) => Partial<Tag> = () => ({})) =>
	Array.from({ length: n }, (_, i) => T(`c${i}`, parent, { order: i, ...extra(i) }));

/** Absolute circles of a membrane's children at the membrane's radius. */
function circles(tags: Tag[], id: string) {
	const R = radiusOf(tags, id);
	const pos = placeChildren(tags, id);
	return [...pos].map(([cid, p]) => ({
		id: cid,
		x: p.px * R,
		y: p.py * R,
		r: radiusOf(tags, cid)
	}));
}

describe('radiusOf', () => {
	test('a leaf is LEAF_R', () => {
		expect(radiusOf([T('a', null)], 'a')).toBe(LEAF_R);
	});

	test('a membrane encloses all its children inside the rim', () => {
		const tags = [
			T('m', null),
			T('a', 'm', { px: 0.5, py: 0 }),
			T('b', 'm', { px: -0.5, py: 0.2 }),
			T('c', 'm', { px: 0, py: -0.6 })
		];
		const R = radiusOf(tags, 'm');
		for (const [, p] of placeChildren(tags, 'm'))
			expect(Math.hypot(p.px, p.py) * R + LEAF_R + PAD).toBeLessThanOrEqual(R + 1e-9);
		expect(R).toBeGreaterThanOrEqual(1.6 * LEAF_R);
	});

	test('never below 1.6 x the largest child', () => {
		const tags = [T('m', null), T('a', 'm', { px: 0, py: 0 })];
		expect(radiusOf(tags, 'm')).toBeGreaterThanOrEqual(1.6 * LEAF_R);
	});

	test('nests: a membrane inside a membrane is bigger than its child', () => {
		const tags = [T('o', null), T('m', 'o', { px: 0, py: 0 }), T('a', 'm'), T('b', 'm')];
		expect(radiusOf(tags, 'o')).toBeGreaterThanOrEqual(1.6 * radiusOf(tags, 'm'));
	});

	test('bad stored positions (|p| >= 1) do not explode or divide by zero', () => {
		const tags = [T('m', null), T('a', 'm', { px: 5, py: 5 }), T('b', 'm', { px: 1, py: 0 })];
		const R = radiusOf(tags, 'm');
		expect(Number.isFinite(R)).toBe(true);
		expect(R).toBeLessThan(1000);
	});

	test('a parent loop terminates', () => {
		const tags = [T('a', 'b', { changedAt: 1 }), T('b', 'a', { changedAt: 2 })];
		expect(Number.isFinite(radiusOf(tags, 'a'))).toBe(true);
		expect(Number.isFinite(radiusOf(tags, 'b'))).toBe(true);
	});
});

describe('placeChildren', () => {
	test('keeps stored positions', () => {
		const tags = [T('m', null), T('a', 'm', { px: 0.1, py: -0.05 })];
		expect(placeChildren(tags, 'm').get('a')).toEqual({ px: 0.1, py: -0.05 });
	});

	test('8 unplaced children do not overlap and sit inside the rim', () => {
		const tags = [T('m', null), ...kids(8)];
		const R = radiusOf(tags, 'm');
		const cs = circles(tags, 'm');
		expect(cs).toHaveLength(8);
		for (const c of cs) expect(Math.hypot(c.x, c.y) + c.r).toBeLessThanOrEqual(R + 1e-6);
		for (let i = 0; i < cs.length; i++)
			for (let j = i + 1; j < cs.length; j++)
				expect(Math.hypot(cs[i].x - cs[j].x, cs[i].y - cs[j].y)).toBeGreaterThanOrEqual(
					cs[i].r + cs[j].r
				);
	});

	test('a child missing px/py (old build) is not stacked on a placed sibling', () => {
		const tags = [
			T('m', null),
			T('a', 'm', { px: -0.4, py: 0, order: 0 }),
			T('b', 'm', { order: 1, px: undefined, py: null })
		];
		const pos = placeChildren(tags, 'm');
		const R = radiusOf(tags, 'm');
		const a = pos.get('a')!;
		const b = pos.get('b')!;
		expect(Math.hypot((a.px - b.px) * R, (a.py - b.py) * R)).toBeGreaterThanOrEqual(2 * LEAF_R);
	});

	test('many children still terminate with distinct spots', () => {
		const tags = [T('m', null), ...kids(60)];
		const pos = [...placeChildren(tags, 'm').values()];
		expect(pos).toHaveLength(60);
		expect(new Set(pos.map((p) => `${p.px.toFixed(4)},${p.py.toFixed(4)}`)).size).toBe(60);
	});

	test('is deterministic regardless of array order', () => {
		const a = [T('m', null), ...kids(5)];
		const b = [...a].reverse();
		expect([...placeChildren(a, 'm')]).toEqual([...placeChildren(b, 'm')]);
	});
});

describe('spotInside', () => {
	test('avoids an occupied spot', () => {
		const tags = [T('m', null), T('a', 'm', { px: -0.4, py: 0 }), T('b', 'm', { px: 0.4, py: 0 })];
		const s = spotInside(tags, 'm', { px: 0, py: 0 }, LEAF_R);
		expect(Math.hypot(s.px, s.py)).toBeLessThanOrEqual(0.9 + 1e-9);
		const withNew = [...tags, T('n', 'm', { px: s.px, py: s.py })];
		const cs = circles(withNew, 'm');
		const n = cs.find((c) => c.id === 'n')!;
		for (const c of cs.filter((c) => c.id !== 'n'))
			expect(Math.hypot(n.x - c.x, n.y - c.y)).toBeGreaterThanOrEqual(n.r + c.r);
	});

	test('a spot is found near the request, clear of siblings', () => {
		const tags = [T('m', null), T('a', 'm', { px: -0.4, py: 0 })];
		const s = spotInside(tags, 'm', { px: 0.4, py: 0 }, LEAF_R);
		const R = radiusOf([...tags, T('n', 'm', { px: s.px, py: s.py })], 'm');
		expect(Math.hypot((s.px - 0.4) * R, s.py * R)).toBeLessThanOrEqual(2 * LEAF_R);
	});

	test('an empty membrane takes the requested spot, pulled inside the rim', () => {
		const tags = [T('m', null)];
		const s = spotInside(tags, 'm', { px: 3, py: 0 }, LEAF_R);
		expect(s.px).toBeGreaterThan(0);
		expect(Math.hypot(s.px, s.py)).toBeLessThan(1);
	});
});

describe('membraneAt', () => {
	const tags = [
		T('o', null),
		T('m', 'o', { px: 0, py: 0 }),
		T('a', 'm', { px: 0, py: 0 }),
		T('b', 'm', { px: 0.5, py: 0 }),
		T('z', 'o', { px: 0.8, py: 0 })
	];
	const centers = new Map([
		['o', { x: 500, y: 500 }],
		['m', { x: 500, y: 500 }],
		['a', { x: 500, y: 500 }]
	]);

	test('returns the innermost membrane containing the point', () => {
		expect(membraneAt(tags, null, { x: 500, y: 500 }, centers)).toBe('m');
		const rm = radiusOf(tags, 'm');
		const ro = radiusOf(tags, 'o');
		expect(ro).toBeGreaterThan(rm);
		expect(membraneAt(tags, null, { x: 500 + (rm + ro) / 2, y: 500 }, centers)).toBe('o');
	});

	test('falls back to the level outside everything', () => {
		expect(membraneAt(tags, null, { x: 5000, y: 0 }, centers)).toBeNull();
		expect(membraneAt(tags, 'q', { x: 5000, y: 0 }, centers)).toBe('q');
	});

	test('scale multiplies radii', () => {
		const rm = radiusOf(tags, 'm');
		expect(membraneAt(tags, null, { x: 500 + rm * 0.6, y: 500 }, centers, 0.5)).toBe('o');
	});
});

describe('sized by contents (R6)', () => {
	const bound = (n: number) => 1.25 * Math.sqrt(n * (LEAF_R + PAD) ** 2);
	test.each([2, 8, 16, 30])('R for %i unplaced leaves is within 1.3x of the area bound', (n) => {
		const tags = [T('m', null), ...kids(n)];
		expect(radiusOf(tags, 'm')).toBeLessThanOrEqual(1.3 * Math.max(bound(n), 1.6 * LEAF_R));
	});

	test('dropping next to a lone centred child keeps R modest and the spot near the drop', () => {
		const tags = [T('m', null), T('a', 'm', { px: 0, py: 0 })];
		const R0 = radiusOf(tags, 'm');
		const grown = [...tags, T('n', 'm')];
		const R1 = radiusOf(grown, 'm');
		expect(R1).toBeLessThanOrEqual(2.5 * R0);
		const s = spotInside(tags, 'm', { px: 45 / R1, py: 0 }, LEAF_R);
		const R2 = radiusOf([...tags, T('n', 'm', { px: s.px, py: s.py })], 'm');
		expect(Math.hypot(s.px * R2 - 45, s.py * R2)).toBeLessThanOrEqual(2 * LEAF_R + PAD);
	});

	test('no two children overlap for n = 1..30 unplaced', () => {
		for (let n = 1; n <= 30; n++) {
			const cs = circles([T('m', null), ...kids(n)], 'm');
			const R = radiusOf([T('m', null), ...kids(n)], 'm');
			for (const c of cs) expect(Math.hypot(c.x, c.y) + c.r).toBeLessThanOrEqual(R + 1e-6);
			for (let i = 0; i < cs.length; i++)
				for (let j = i + 1; j < cs.length; j++)
					expect(Math.hypot(cs[i].x - cs[j].x, cs[i].y - cs[j].y)).toBeGreaterThanOrEqual(
						cs[i].r + cs[j].r
					);
		}
	});

	test('positions never change R', () => {
		const a = [T('m', null), ...kids(4)];
		const b = [T('m', null), ...kids(4, 'm', () => ({ px: 0.9, py: 0 }))];
		expect(radiusOf(a, 'm')).toBe(radiusOf(b, 'm'));
	});

	test('perf: radii() and membraneAt with a precomputed map on 420 tags', async () => {
		const { radii } = await import('./membranes');
		const tags: Tag[] = [];
		for (let i = 0; i < 20; i++) {
			tags.push(T(`t${i}`, null, { order: i }));
			for (let j = 0; j < 20; j++) tags.push(T(`t${i}_${j}`, `t${i}`, { order: j }));
		}
		let t0 = performance.now();
		const rs = radii(tags);
		const tRadii = performance.now() - t0;
		const centers = new Map(tags.map((t, i) => [t.id, { x: i, y: i }]));
		t0 = performance.now();
		membraneAt(tags, null, { x: 5, y: 5 }, centers, 1, rs);
		const tAt = performance.now() - t0;
		console.log(`perf radii=${tRadii.toFixed(1)}ms membraneAt=${tAt.toFixed(1)}ms`);
		expect(tRadii).toBeLessThan(200);
		expect(tAt).toBeLessThan(50);
	});
});

describe('nothing overlaps (R7, R8)', () => {
	/** Store the siblings' unplacedPlaces and the spot; the drawn layout must be the stored one and clear. */
	const check = (tags: Tag[], s: { px: number; py: number }) => {
		const frozen = unplacedPlaces(tags, 'm');
		const tags2 = [
			...tags.map((t) => (frozen.has(t.id) ? { ...t, ...frozen.get(t.id)! } : t)),
			T('new', 'm', { px: s.px, py: s.py, order: 99 })
		];
		const R = radiusOf(tags2, 'm');
		const pos = placeChildren(tags2, 'm');
		const n = pos.get('new')!;
		expect(n.px).toBeCloseTo(s.px, 9);
		expect(n.py).toBeCloseTo(s.py, 9);
		for (const [id, p] of pos) {
			if (id === 'new') continue;
			const d = Math.hypot((p.px - n.px) * R, (p.py - n.py) * R);
			expect(d).toBeGreaterThanOrEqual(radiusOf(tags2, id) + LEAF_R + PAD - 1e-6);
		}
		return R;
	};

	test('P6: one unplaced child, drops near the rim: fast, and the spot is kept', () => {
		for (const at of [
			{ px: 0.9, py: 0 },
			{ px: 0.63, py: -0.65 }
		]) {
			const tags = [T('m', null), T('c0', 'm')];
			const t0 = performance.now();
			const s = spotInside(tags, 'm', at, LEAF_R);
			expect(performance.now() - t0).toBeLessThan(100);
			check(tags, s);
		}
	});

	test('a centred lone child plus a new leaf: R at most 4.1 x LEAF_R, stored layout is clear', () => {
		const tags = [T('m', null), T('a', 'm', { px: 0, py: 0 })];
		const R = check(tags, spotInside(tags, 'm', { px: 0.5, py: 0 }, LEAF_R));
		expect(R).toBeLessThanOrEqual(4.1 * LEAF_R);
	});

	test('property: n = 0..20 existing children (mixed and all unplaced), near-rim drops', () => {
		const drops = [
			{ px: 0, py: 0 },
			{ px: 0.7, py: 0.1 },
			{ px: -2, py: 3 },
			{ px: 0.9, py: 0 },
			{ px: 0.63, py: -0.65 },
			{ px: -0.6, py: -0.7 }
		];
		for (const mixed of [true, false]) {
			for (let n = 0; n <= 20; n++) {
				const tags = [
					T('m', null),
					...kids(n, 'm', (i) =>
						mixed && i % 3 === 0 ? { px: ((i % 7) - 3) / 8, py: ((i % 5) - 2) / 8 } : {}
					)
				];
				for (const at of drops) {
					const t0 = performance.now();
					const s = spotInside(tags, 'm', at, LEAF_R);
					expect(performance.now() - t0).toBeLessThan(1000);
					check(tags, s);
				}
			}
		}
	});

	const drop = (tags: Tag[]) => {
		const t0 = performance.now();
		const s = spotInside(tags, 'm', { px: 0.9, py: 0 }, LEAF_R);
		return { s, ms: performance.now() - t0 };
	};

	test('budget: 30 unplaced leaves, a drop takes < 200ms (budget 100)', () => {
		const tags = [T('m', null), ...kids(30)];
		drop(tags);
		const { s, ms } = drop([...tags]);
		expect(ms).toBeLessThan(200);
		check(tags, s);
	});

	test('budget: 30 children, every third a membrane of 8, a drop takes < 500ms (budget 250)', () => {
		const tags = [T('m', null)];
		for (let i = 0; i < 30; i++) {
			tags.push(T(`c${i}`, 'm', { order: i }));
			if (i % 3 === 0)
				for (let j = 0; j < 8; j++) tags.push(T(`c${i}_${j}`, `c${i}`, { order: j }));
		}
		drop(tags);
		const { s, ms } = drop([...tags]);
		expect(ms).toBeLessThan(500);
		check(tags, s);
	});

	test('two stored children 0.001 apart: R stays within 3 x the bound, drops are quick and clear', () => {
		const tags = [
			T('m', null),
			...kids(30, 'm', (i) => (i < 2 ? { px: 0.3 + i * 0.001, py: 0.1 } : {}))
		];
		const bound = 1.25 * Math.sqrt(30 * (LEAF_R + PAD) ** 2);
		expect(radiusOf(tags, 'm')).toBeLessThanOrEqual(3 * bound);
		spotInside(tags, 'm', { px: 0.9, py: 0 }, LEAF_R);
		const { s, ms } = drop([...tags]);
		expect(ms).toBeLessThan(200);
		const frozen = unplacedPlaces(tags, 'm');
		const tags2 = [
			...tags.map((t) => (frozen.has(t.id) ? { ...t, ...frozen.get(t.id)! } : t)),
			T('new', 'm', { px: s.px, py: s.py, order: 99 })
		];
		const R = radiusOf(tags2, 'm');
		expect(R).toBeLessThanOrEqual(3 * bound);
		const n = placeChildren(tags2, 'm').get('new')!;
		expect(n.px).toBeCloseTo(s.px, 9);
		for (const [id, p] of placeChildren(tags2, 'm'))
			if (id !== 'new' && id !== 'c0' && id !== 'c1')
				expect(Math.hypot((p.px - n.px) * R, (p.py - n.py) * R)).toBeGreaterThanOrEqual(
					LEAF_R * 2 + PAD - 1e-6
				);
	});

	test('unplaced children never overlap, with PAD, for n = 1..30', () => {
		for (let n = 2; n <= 30; n++) {
			const tags = [T('m', null), ...kids(n)];
			const R = radiusOf(tags, 'm');
			const cs = circles(tags, 'm');
			for (const c of cs) expect(Math.hypot(c.x, c.y) + c.r + PAD).toBeLessThanOrEqual(R + 1e-6);
			for (let i = 0; i < cs.length; i++)
				for (let j = i + 1; j < cs.length; j++)
					expect(Math.hypot(cs[i].x - cs[j].x, cs[i].y - cs[j].y)).toBeGreaterThanOrEqual(
						cs[i].r + cs[j].r + PAD - 1e-6
					);
		}
	});
});
