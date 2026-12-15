import type { Point } from './canvasLayout';
import { resolvedParents } from './tree';
import type { Tag } from './types';

/** A leaf bubble's radius at scale 1. */
export const LEAF_R = 34;
/** Room kept between a child and its membrane's rim, and between siblings. */
export const PAD = 14;

const STEP = 8;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const byOrderThenId = (a: Tag, b: Tag): number => a.order - b.order || (a.id < b.id ? -1 : 1);

/** A membrane is sized by what it holds, never by where things sit. */
const sized = (rs: number[]): number =>
	rs.length === 0
		? LEAF_R
		: Math.max(1.6 * Math.max(...rs), 1.25 * Math.sqrt(rs.reduce((s, r) => s + (r + PAD) ** 2, 0)));

/** Parents resolved once; children by (order, id). */
function structure(tags: Tag[], withRadii = true) {
	const hit = withRadii ? solved.get(tags) : undefined;
	if (hit) return hit;
	const built = build(tags, withRadii);
	if (withRadii) solved.set(tags, built);
	return built;
}

/** Results per tags array: a new array (as every edit makes) is solved afresh; never mutate one in place. */
const solved = new WeakMap<Tag[], ReturnType<typeof build>>();

function build(tags: Tag[], withRadii: boolean) {
	const parents = resolvedParents(tags);
	const kids = new Map<string, Tag[]>();
	for (const t of tags) {
		const p = parents.get(t.id) ?? null;
		if (p !== null) kids.set(p, [...(kids.get(p) ?? []), t]);
	}
	for (const list of kids.values()) list.sort(byOrderThenId);
	const radii = new Map<string, number>();
	const radius = (id: string): number => {
		let r = radii.get(id);
		if (r === undefined) {
			r = sizeFor(kids.get(id) ?? [], radius);
			radii.set(id, r);
		}
		return r;
	};
	if (withRadii) for (const t of tags) radius(t.id);
	return { parents, kids, radii };
}

/** Every tag's radius in one pass. */
export const radii = (tags: Tag[]): Map<string, number> => structure(tags).radii;

/** Leaf: LEAF_R. Membrane: sized by its contents, recursively. */
export const radiusOf = (tags: Tag[], id: string): number =>
	structure(tags).radii.get(id) ?? LEAF_R;

interface Circle {
	x: number;
	y: number;
	r: number;
}

/** How far a circle at (x,y) is from breaking the rules; negative = broken. Tiers loosen the rules. */
function slack(placed: Circle[], c: Circle, R: number, gap: number, rim: number): number {
	let least = R - rim - Math.hypot(c.x, c.y) - c.r;
	for (const o of placed)
		least = Math.min(least, Math.hypot(o.x - c.x, o.y - c.y) - o.r - c.r - gap);
	return least;
}

const TIERS = [
	{ gap: PAD, rim: PAD },
	{ gap: 0, rim: 0 }
];

const STRICT = TIERS[0];

/** The first candidate clear in the given tier, or null. */
function firstClear(
	placed: Circle[],
	r: number,
	R: number,
	candidates: Iterable<Point>,
	tier: { gap: number; rim: number }
): Point | null {
	for (const p of candidates) if (slack(placed, { ...p, r }, R, tier.gap, tier.rim) >= 0) return p;
	return null;
}

/** The first candidate that is clear in the strictest tier possible; else the roomiest one. */
function pick(placed: Circle[], r: number, R: number, candidates: Iterable<Point>): Point {
	const list = [...candidates];
	for (const tier of TIERS) {
		const p = firstClear(placed, r, R, list, tier);
		if (p) return p;
	}
	const slacks = list.map((p) => slack(placed, { ...p, r }, R, 0, 0));
	const roomiest = Math.max(...slacks);
	return list[slacks.findIndex((s) => s >= roomiest - STEP)] ?? list[0];
}

/** Rings from the rim inward, every STEP px, ending at the centre. */
function* spiral(max: number): Generator<Point> {
	for (let rho = max, k = 0; rho > 0; rho -= STEP, k++) {
		const n = Math.ceil((2 * Math.PI * rho) / STEP);
		for (let i = 0; i < n; i++) {
			const a = (2 * Math.PI * (i + (k % 2) / 2)) / n;
			yield { x: rho * Math.cos(a), y: rho * Math.sin(a) };
		}
	}
	yield { x: 0, y: 0 };
}

/** Stored positions pulled inside the rim; null where there is none. */
function keptAt(t: Tag, r: number, R: number): Point | null {
	if (!finite(t.px) || !finite(t.py)) return null;
	const reach = Math.max(0, R - r - PAD);
	const m = Math.hypot(t.px * R, t.py * R);
	const k = m > reach && m > 0 ? reach / m : 1;
	return { x: t.px * R * k, y: t.py * R * k };
}

/** Children at radius R: stored ones kept (pulled inside), the rest found; `ok` when all clear by PAD. */
function arrange(list: Tag[], rs: (id: string) => number, R: number, quit = false) {
	const at = new Map<string, Circle>();
	for (const t of list) {
		const r = rs(t.id);
		const p = keptAt(t, r, R);
		if (p) at.set(t.id, { ...p, r });
	}
	const placed = [...at.values()];
	const ids = list.filter((t) => at.has(t.id));
	const reach = 3 * sized(list.map((t) => rs(t.id)));
	let ok = true;
	for (let i = 0; i < placed.length; i++)
		for (let j = i + 1; j < placed.length; j++) {
			const d = Math.hypot(placed[i].x - placed[j].x, placed[i].y - placed[j].y);
			const need = placed[i].r + placed[j].r + PAD;
			if (d >= need) continue;
			// Stored pairs too close to ever clear within 3 x the content bound are tolerated
			// (and exact coincidences); any other pair separates as R grows.
			const apart = Math.hypot(
				(ids[i].px as number) - (ids[j].px as number),
				(ids[i].py as number) - (ids[j].py as number)
			);
			if (apart > 1e-9 && need / apart <= reach) ok = false;
		}
	if (quit && !ok) return { at, ok };
	const loose = list
		.filter((t) => !at.has(t.id))
		.sort((a, b) => rs(b.id) - rs(a.id) || byOrderThenId(a, b));
	for (const t of loose) {
		const r = rs(t.id);
		const strict =
			list.length === 1
				? { x: 0, y: 0 }
				: firstClear(placed, r, R, spiral(Math.max(0, R - r)), STRICT);
		ok &&= strict !== null;
		if (quit && !ok) return { at, ok };
		const p = strict ?? pick(placed, r, R, spiral(Math.max(0, R - r)));
		const c = { ...p, r };
		at.set(t.id, c);
		placed.push(c);
	}
	return { at, ok };
}

const GROW = 1.04;
const STEPS = 80;

/** The content bound, stepped up until every child clears the others and the rim by PAD. */
function solve(list: Tag[], rs: (id: string) => number): number {
	const base = sized(list.map((t) => rs(t.id)));
	if (list.length <= 1) return base;
	for (let i = 0, R = base; i < STEPS; i++, R *= GROW) if (arrange(list, rs, R, true).ok) return R;
	return base * GROW ** STEPS;
}

/** `solve`, remembered per distinct child set. */
function sizeFor(list: Tag[], rs: (id: string) => number): number {
	const key = list.map((t) => `${rs(t.id).toFixed(2)},${t.px ?? ''},${t.py ?? ''}`).join(';');
	let found = fitted.get(key);
	if (found === undefined) {
		found = solve(list, rs);
		if (fitted.size > 2000) fitted.clear();
		fitted.set(key, found);
	}
	return found;
}

/** What `sizeFor` found for a given set of children, so equal membranes are solved once. */
const fitted = new Map<string, number>();

/** Lays out the children of `id` in absolute units from its centre, at its radius. */
function layout(tags: Tag[], id: string) {
	const { kids, radii: rs } = structure(tags);
	const list = kids.get(id) ?? [];
	const R = rs.get(id) ?? LEAF_R;
	return { list, at: arrange(list, (c) => rs.get(c)!, R).at, R };
}

/** Every child's place inside `id` (as a share of its radius): kept where stored, found for the rest. */
export function placeChildren(tags: Tag[], id: string): Map<string, { px: number; py: number }> {
	const { list, at, R } = layout(tags, id);
	return new Map(list.map((t) => [t.id, { px: at.get(t.id)!.x / R, py: at.get(t.id)!.y / R }]));
}

/** The places `placeChildren` finds for the children of `id` that have no stored position. */
export function unplacedPlaces(tags: Tag[], id: string): Map<string, { px: number; py: number }> {
	const { list, at, R } = layout(tags, id);
	return new Map(
		list
			.filter((t) => !finite(t.px) || !finite(t.py))
			.map((t) => [t.id, { px: at.get(t.id)!.x / R, py: at.get(t.id)!.y / R }])
	);
}

const NEW = '\u0000new';
/** Most `solve` calls one `spotInside` makes before it stops verifying. */
const SOLVES = 120;

/**
 * The free spot nearest `at` for a new child of radius `r`, clear of every sibling and the
 * rim by PAD. Siblings without a position are held at their `unplacedPlaces`, and only the
 * new child is moved. Contract: a caller that stores the returned spot must also store
 * `unplacedPlaces(tags, id)` for that membrane; then `radii` and `placeChildren` keep the
 * spot as is and nothing overlaps.
 */
export function spotInside(
	tags: Tag[],
	id: string,
	at: { px: number; py: number },
	r: number
): { px: number; py: number } {
	const { kids, radii: rs } = structure(tags);
	const frozen = unplacedPlaces(tags, id);
	const list = (kids.get(id) ?? []).map((t) =>
		frozen.has(t.id) ? { ...t, ...frozen.get(t.id)! } : t
	);
	const size = (c: string) => (c === NEW ? r : rs.get(c)!);
	const base = sized([...list.map((t) => size(t.id)), r]);
	let solves = 0;
	let fallback = { px: 0, py: 0 };
	for (let i = 0, R = base; i <= STEPS; i++, R *= GROW) {
		const others = [...arrange(list, size, R).at.values()];
		// Far enough in that the spot is still inside the rim if the radius settles one step lower.
		const reach = Math.max(0, R - GROW * (r + PAD));
		let want = { x: finite(at.px) ? at.px * R : 0, y: finite(at.py) ? at.py * R : 0 };
		const m = Math.hypot(want.x, want.y);
		if (m > reach && m > 0) want = { x: (want.x / m) * reach, y: (want.y / m) * reach };
		const grid: Point[] = [want, ...spiral(reach)];
		const aim = Math.atan2(want.y, want.x);
		for (let rho = reach; rho > 0; rho -= STEP)
			grid.push({ x: rho * Math.cos(aim), y: rho * Math.sin(aim) });
		const dist = (p: Point) => Math.hypot(p.x - want.x, p.y - want.y);
		grid.sort((a, b) => dist(a) - dist(b));
		let tries = 0;
		for (const p of grid) {
			if (slack(others, { ...p, r }, R, PAD, PAD) < 0) continue;
			const spot = { px: p.x / R, py: p.y / R };
			fallback = spot;
			if (solves >= SOLVES) return spot;
			solves++;
			const withIt = [...list, { id: NEW, order: Infinity, ...spot } as Tag];
			const R2 = solve(withIt, size);
			const inside = Math.hypot(spot.px, spot.py) * R2 + r + PAD <= R2 + 1e-9;
			const clear = arrange(withIt, size, R2).ok;
			if (inside && clear) return spot;
			// The set cannot settle at any radius: stop growing and keep the nearest clear spot.
			if (!clear) return spot;
			if (++tries >= 5) break;
		}
	}
	return fallback;
}

/**
 * The deepest drawn membrane containing `point`, else `level`. `scale` multiplies radii;
 * pass `sizes` (from `radii`) to skip recomputing them.
 */
export function membraneAt(
	tags: Tag[],
	level: string | null,
	point: Point,
	centers: Map<string, Point>,
	scale = 1,
	sizes?: Map<string, number>
): string | null {
	const { parents, kids, radii: own } = structure(tags, !sizes);
	const rs = sizes ?? own;
	let found: string | null = level;
	let deepest = -1;
	for (const [id, c] of centers) {
		if (!kids.has(id)) continue;
		if (Math.hypot(point.x - c.x, point.y - c.y) > (rs.get(id) ?? LEAF_R) * scale) continue;
		let depth = 0;
		for (let p = parents.get(id) ?? null; p !== null; p = parents.get(p) ?? null) depth++;
		if (depth > deepest) {
			deepest = depth;
			found = id;
		}
	}
	return found;
}
