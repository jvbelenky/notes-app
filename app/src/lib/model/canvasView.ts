import type { Point } from './canvasLayout';
import {
	LEAF_R,
	membraneAt,
	placeChildren,
	radiusOf,
	spotInside,
	unplacedPlaces
} from './membranes';
import { childrenOf } from './tree';
import type { Tag } from './types';

/** A bubble as drawn: centre and radius in canvas px. */
export interface Drawn {
	id: string;
	parent: string | null;
	/** The tag at the level in view that holds it (itself, at that level). */
	top: string;
	cx: number;
	cy: number;
	r: number;
	/** Has tags inside. */
	mem: boolean;
	/** Has a place on the canvas (top-level tags wait for one). */
	placed: boolean;
}

/** Where the zoomed membrane sits: its centre and the scale of everything in it. */
export interface Frame {
	cx: number;
	cy: number;
	scale: number;
}

/** Zoomed, a small membrane fills the view only up to this. */
export const MAX_SCALE = 2.5;
const MARGIN = 28;
/** Room per faint ancestor rim outside the zoomed membrane. */
export const RIM_STEP = 10;

/** The zoomed membrane centred in a w×h view, as large as fits (leaving room for its rims). */
export function zoomFrame(
	tags: Tag[],
	level: string,
	w: number,
	h: number,
	sizes: Map<string, number>,
	rims = 0
): Frame {
	const R = sizes.get(level) ?? LEAF_R;
	const room = Math.max(40, Math.min(w, h) / 2 - MARGIN - rims * RIM_STEP);
	return { cx: w / 2, cy: h / 2, scale: Math.min(MAX_SCALE, room / R) };
}

/**
 * Every bubble in view, outer first. At the top level (`frame` null) tags sit at their x/y
 * corner at scale 1; zoomed, the level's children are placed around `frame`.
 */
export function drawn(
	tags: Tag[],
	level: string | null,
	frame: Frame | null,
	sizes: Map<string, number>
): Drawn[] {
	const out: Drawn[] = [];
	const scale = frame?.scale ?? 1;
	const inside = (id: string, cx: number, cy: number, top: string) => {
		const R = (sizes.get(id) ?? LEAF_R) * scale;
		for (const [kid, p] of placeChildren(tags, id)) {
			const r = (sizes.get(kid) ?? LEAF_R) * scale;
			add(kid, id, cx + p.px * R, cy + p.py * R, r, top, true);
		}
	};
	const add = (
		id: string,
		parent: string | null,
		cx: number,
		cy: number,
		r: number,
		top: string,
		placed: boolean
	) => {
		const mem = childrenOf(tags, id).length > 0;
		out.push({ id, parent, top, cx, cy, r, mem, placed });
		if (mem) inside(id, cx, cy, top);
	};
	if (level === null || !frame) {
		for (const t of childrenOf(tags, null)) {
			const r = sizes.get(t.id) ?? LEAF_R;
			const placed = t.x !== null && t.y !== null;
			add(t.id, null, (t.x ?? 0) + r, (t.y ?? 0) + r, r, t.id, placed);
		}
	} else {
		const R = (sizes.get(level) ?? LEAF_R) * scale;
		for (const [kid, p] of placeChildren(tags, level)) {
			const r = (sizes.get(kid) ?? LEAF_R) * scale;
			add(kid, level, frame.cx + p.px * R, frame.cy + p.py * R, r, kid, true);
		}
	}
	return out;
}

/** The zoomed membrane as drawn, and the tags it sits in (parent first), one faint rim each. */
export interface Zoom {
	cx: number;
	cy: number;
	r: number;
	outer: string[];
}

/**
 * Where a drop at `point` would file the dragged tags: the deepest membrane under it, or a
 * bubble with nothing inside yet, else `level`. What is dragged, and all inside it, never
 * counts. Zoomed, a drop outside the membrane goes into the tag whose rim band holds it,
 * or to the top level (null) beyond every rim.
 */
export function dropTarget(
	tags: Tag[],
	level: string | null,
	point: Point,
	nodes: Drawn[],
	dragged: string[],
	scale: number,
	sizes: Map<string, number>,
	zoom?: Zoom
): string | null {
	if (zoom) {
		const out = Math.hypot(point.x - zoom.cx, point.y - zoom.cy) - zoom.r;
		if (out > 0) return zoom.outer[Math.ceil(out / RIM_STEP) - 1] ?? null;
	}
	const byId = new Map(nodes.map((n) => [n.id, n]));
	const carried = (n: Drawn) => {
		for (let k: Drawn | undefined = n; k; k = byId.get(k.parent ?? ''))
			if (dragged.includes(k.id)) return true;
		return false;
	};
	const live = nodes.filter((n) => n.placed && !carried(n));
	const centers = new Map(live.map((n) => [n.id, { x: n.cx, y: n.cy }]));
	const m = membraneAt(tags, level, point, centers, scale, sizes);
	const leaf = live.find((n) => !n.mem && Math.hypot(point.x - n.cx, point.y - n.cy) <= n.r);
	const depth = (id: string | null) => {
		let d = 0;
		for (let n = id === null ? undefined : byId.get(id); n; n = byId.get(n.parent ?? '')) d++;
		return d;
	};
	return leaf && depth(leaf.id) > depth(m) ? leaf.id : m;
}

/** A point relative to a circle's centre, as a share of its radius. */
export const shareOf = (p: Point, c: { cx: number; cy: number; r: number }) => ({
	px: (p.x - c.cx) / c.r,
	py: (p.y - c.cy) / c.r
});

/**
 * The places to store so `id` (already filed in `into`) sits at the free spot nearest `want`,
 * with those of its siblings that had none, as the spot was found among them.
 */
export function settledPlaces(
	tags: Tag[],
	id: string,
	into: string,
	want: { px: number; py: number }
): Map<string, { px: number; py: number }> {
	const loose = tags.map((t) => (t.id === id ? { ...t, parent: null } : t));
	const places = unplacedPlaces(loose, into);
	places.set(id, spotInside(loose, into, want, radiusOf(tags, id)));
	return places;
}

/**
 * Where a dropped tag would like to sit in the bubble it lands in: the drop point as a share
 * of that bubble as drawn, or, on an ancestor's rim (not drawn), the side facing the drop.
 */
export function dropWish(
	p: Point,
	host: { cx: number; cy: number; r: number } | undefined,
	circle: { cx: number; cy: number; r: number } | null | undefined
): { px: number; py: number } {
	if (host) return shareOf(p, host);
	if (!circle) return { px: 0, py: 0 };
	const out = shareOf(p, circle);
	const away = Math.hypot(out.px, out.py) || 1;
	return { px: (0.7 * out.px) / away, py: (0.7 * out.py) / away };
}

/** How a narrow screen shows the canvas: canvas point v shows at (v - o) * k; `w`×`h` is the room it takes. */
export interface Fit {
	k: number;
	ox: number;
	oy: number;
	w: number;
	h: number;
}

/**
 * The placed top-level bubbles, scaled down (never up) as one to fit width `w` with `pad`
 * around, but never below `least`: wider than that, the arrangement runs past the width.
 */
export function fitWidth(nodes: Drawn[], w: number, pad: number, least = 0.05): Fit {
	const tops = nodes.filter((n) => n.placed && n.parent === null);
	if (!tops.length) return { k: 1, ox: -pad, oy: -pad, w: 2 * pad, h: 2 * pad };
	const x0 = Math.min(...tops.map((n) => n.cx - n.r));
	const x1 = Math.max(...tops.map((n) => n.cx + n.r));
	const y0 = Math.min(...tops.map((n) => n.cy - n.r));
	const y1 = Math.max(...tops.map((n) => n.cy + n.r));
	const k = Math.min(1, Math.max(least, (w - 2 * pad) / (x1 - x0)));
	return {
		k,
		ox: x0 - pad / k,
		oy: y0 - pad / k,
		w: (x1 - x0) * k + 2 * pad,
		h: (y1 - y0) * k + 2 * pad
	};
}

export const toScreen = (p: Point, f: Fit): Point => ({
	x: (p.x - f.ox) * f.k,
	y: (p.y - f.oy) * f.k
});

export const fromScreen = (p: Point, f: Fit): Point => ({
	x: p.x / f.k + f.ox,
	y: p.y / f.k + f.oy
});
