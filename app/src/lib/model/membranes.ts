import type { Point } from './canvasLayout';
import { ancestors, childrenOf } from './tree';
import type { Tag } from './types';

/** A leaf bubble's radius at scale 1. */
export const LEAF_R = 34;
/** Room kept between a child and its membrane's rim. */
export const PAD = 14;

const MAX_P = 0.9;
const GAP = PAD / 2;

interface Item {
	id: string;
	r: number;
	px: number;
	py: number;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A stored position, pulled in to |p| <= MAX_P; null when missing. */
function stored(t: Tag): { px: number; py: number } | null {
	if (!finite(t.px) || !finite(t.py)) return null;
	const m = Math.hypot(t.px, t.py);
	return m > MAX_P ? { px: (t.px / m) * MAX_P, py: (t.py / m) * MAX_P } : { px: t.px, py: t.py };
}

/** The radius that holds these children: inside the rim with PAD, and roomy around the biggest. */
function enclosing(items: Item[]): number {
	if (items.length === 0) return LEAF_R;
	let R = 1.6 * Math.max(...items.map((i) => i.r));
	for (const i of items)
		R = Math.max(R, (i.r + PAD) / (1 - Math.min(Math.hypot(i.px, i.py), MAX_P)));
	return R;
}

/** Gap between a candidate and its siblings at the radius the whole set implies; negative = overlap. */
function clearance(placed: Item[], cand: Item): number {
	const R = enclosing([...placed, cand]);
	let least = Infinity;
	for (const i of placed) {
		const d = Math.hypot(i.px - cand.px, i.py - cand.py) * R - i.r - cand.r;
		least = Math.min(least, d);
	}
	return least;
}

const byOrderThenId = (a: Tag, b: Tag): number => a.order - b.order || (a.id < b.id ? -1 : 1);

/** Candidate relative spots: the centre, then rings out to MAX_P. */
const CANDIDATES: { px: number; py: number }[] = (() => {
	const out = [{ px: 0, py: 0 }];
	for (let k = 0; k < 9; k++) {
		const ring = 0.2 + (k * (MAX_P - 0.2)) / 8;
		const n = Math.max(6, Math.round(ring * 36));
		for (let i = 0; i < n; i++) {
			const a = (2 * Math.PI * (i + (k % 2) / 2)) / n;
			out.push({ px: ring * Math.cos(a), py: ring * Math.sin(a) });
		}
	}
	return out;
})();

/** Lays out the children of `id`; always returns items in a fixed order. */
function layout(tags: Tag[], id: string): Item[] {
	const kids = childrenOf(tags, id).sort(byOrderThenId);
	const item = (t: Tag, p: { px: number; py: number }): Item => ({
		id: t.id,
		r: radiusOf(tags, t.id),
		...p
	});
	const have = new Map<string, Item>();
	for (const t of kids) {
		const p = stored(t);
		if (p) have.set(t.id, item(t, p));
	}
	const placed = [...have.values()];
	for (const t of kids) {
		if (have.has(t.id)) continue;
		const base = item(t, { px: 0, py: 0 });
		let best = CANDIDATES[0];
		let bestFree = -Infinity;
		let bestR = Infinity;
		for (const c of CANDIDATES) {
			const cand = { ...base, ...c };
			const free = placed.length === 0 ? 0 : clearance(placed, cand);
			const R = enclosing([...placed, cand]);
			// First fit that is clear, tightest radius wins; else the roomiest spot.
			const better =
				free >= GAP ? bestFree < GAP || R < bestR - 1e-9 : bestFree < GAP && free > bestFree + 1e-9;
			if (better) {
				best = c;
				bestFree = free;
				bestR = R;
			}
		}
		const done = { ...base, ...best };
		have.set(t.id, done);
		placed.push(done);
	}
	return kids.map((t) => have.get(t.id)!);
}

/** Leaf: LEAF_R. Membrane: encloses its children at their positions (see `enclosing`). */
export function radiusOf(tags: Tag[], id: string): number {
	return enclosing(layout(tags, id));
}

/** Every child's place inside `id`, kept where stored and found for those without. */
export function placeChildren(tags: Tag[], id: string): Map<string, { px: number; py: number }> {
	return new Map(layout(tags, id).map((i) => [i.id, { px: i.px, py: i.py }]));
}

/** The free spot nearest `at` for a new child of radius `r`, within |p| <= MAX_P. */
export function spotInside(
	tags: Tag[],
	id: string,
	at: { px: number; py: number },
	r: number
): { px: number; py: number } {
	const placed = layout(tags, id);
	const m = Math.hypot(at.px, at.py);
	const want =
		!finite(m) || !finite(at.px) || !finite(at.py)
			? { px: 0, py: 0 }
			: m > MAX_P
				? { px: (at.px / m) * MAX_P, py: (at.py / m) * MAX_P }
				: at;
	if (placed.length === 0) return want;
	const near = (c: { px: number; py: number }) => Math.hypot(c.px - want.px, c.py - want.py);
	const grid = [want];
	for (let x = -MAX_P; x <= MAX_P + 1e-9; x += 0.05)
		for (let y = -MAX_P; y <= MAX_P + 1e-9; y += 0.05)
			if (Math.hypot(x, y) <= MAX_P + 1e-9) grid.push({ px: x, py: y });
	grid.sort((a, b) => near(a) - near(b));
	let best = grid[0];
	let bestFree = -Infinity;
	for (const c of grid) {
		const free = clearance(placed, { id: '', r, ...c });
		if (free >= GAP) return c;
		if (free > bestFree) {
			best = c;
			bestFree = free;
		}
	}
	return best;
}

/** The deepest drawn membrane containing `point`, else `level`. `scale` multiplies radii. */
export function membraneAt(
	tags: Tag[],
	level: string | null,
	point: Point,
	centers: Map<string, Point>,
	scale = 1
): string | null {
	let found: string | null = level;
	let deepest = -1;
	for (const [id, c] of centers) {
		if (childrenOf(tags, id).length === 0) continue;
		if (Math.hypot(point.x - c.x, point.y - c.y) > radiusOf(tags, id) * scale) continue;
		const depth = ancestors(tags, id).length;
		if (depth > deepest) {
			deepest = depth;
			found = id;
		}
	}
	return found;
}
