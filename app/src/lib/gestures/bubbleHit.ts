import { canFile, childrenOf, parentOf } from '../model/tree';
import type { Tag } from '../model/types';

/** The smallest bubble whose rect, grown by `pad`, contains the point: a subproject beats its group. */
export function hitBubble(
	rects: { id: string; r: DOMRect }[],
	x: number,
	y: number,
	pad = 10
): string | null {
	let best: string | null = null;
	let area = Infinity;
	for (const { id, r } of rects) {
		if (
			x > r.left - pad &&
			x < r.right + pad &&
			y > r.top - pad &&
			y < r.bottom + pad &&
			r.width * r.height < area
		) {
			best = id;
			area = r.width * r.height;
		}
	}
	return best;
}

export type BubbleZone = 'before' | 'into' | 'after';

/**
 * Where on a bubble a dragged bubble lands, by how far across it the pointer is (0 to 1):
 * its sides put it beside, its middle files it inside. A membrane's sides are thinner.
 */
export function bubbleZone(fx: number, membrane: boolean): BubbleZone {
	const side = membrane ? 0.15 : 0.3;
	return fx < side ? 'before' : fx > 1 - side ? 'after' : 'into';
}

/** What a bubble dropped in the tag bubbles does: file it, and maybe place it between siblings. */
export type BubblePlan = {
	parent: string | null;
	/** Present when it goes beside a sibling: its neighbours there, in shown order. */
	between?: { above: string | null; below: string | null };
};

/**
 * Plans dropping tag `id` on `over` (null: the top level, or open space there) at `zone`.
 * Null when the drop would change nothing, or would file a tag into itself or what it holds.
 */
export function planBubbleDrop(
	tags: Tag[],
	id: string,
	over: string | null,
	zone: BubbleZone
): BubblePlan | null {
	if (over === id) return null;
	const was = parentOf(tags, id);
	if (zone === 'into' || over === null) {
		if (was === over || !canFile(tags, id, over)) return null;
		return { parent: over };
	}
	const parent = parentOf(tags, over);
	if (!canFile(tags, id, parent)) return null;
	const sibs = childrenOf(tags, parent).map((t) => t.id);
	const rest = sibs.filter((x) => x !== id);
	const i = rest.indexOf(over) + (zone === 'after' ? 1 : 0);
	const above = rest[i - 1] ?? null;
	const below = rest[i] ?? null;
	if (was === parent) {
		const j = sibs.indexOf(id);
		if ((sibs[j - 1] ?? null) === above && (sibs[j + 1] ?? null) === below) return null;
	}
	return { parent, between: { above, below } };
}
