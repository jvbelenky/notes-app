import { cssColor } from './tags';
import type { Note, Tag } from './types';

/** Projects are arranged by hand: lowest `order` first. */
const byOrder = (a: Tag, b: Tag): number => a.order - b.order;

/**
 * Each tag's parent after repairing what sync can leave behind: a parent that
 * no longer exists counts as top level, and a loop is cut at its oldest tag
 * (then its smallest id), which becomes top level.
 */
export function resolvedParents(tags: Tag[]): Map<string, string | null> {
	const byId = new Map(tags.map((t) => [t.id, t]));
	const parents = new Map<string, string | null>();
	for (const t of tags)
		parents.set(t.id, t.parent !== null && byId.has(t.parent) ? t.parent : null);
	for (;;) {
		const loop = findLoop(parents);
		if (!loop) return parents;
		const oldest = loop
			.map((id) => byId.get(id)!)
			.reduce((a, b) =>
				b.changedAt < a.changedAt || (b.changedAt === a.changedAt && b.id < a.id) ? b : a
			);
		parents.set(oldest.id, null);
	}
}

function findLoop(parents: Map<string, string | null>): string[] | null {
	const done = new Set<string>();
	for (const start of parents.keys()) {
		const path: string[] = [];
		const at = new Map<string, number>();
		let cur: string | null = start;
		while (cur !== null && !done.has(cur)) {
			const seen = at.get(cur);
			if (seen !== undefined) return path.slice(seen);
			at.set(cur, path.length);
			path.push(cur);
			cur = parents.get(cur) ?? null;
		}
		for (const id of path) done.add(id);
	}
	return null;
}

export const parentOf = (tags: Tag[], id: string): string | null =>
	resolvedParents(tags).get(id) ?? null;

/** Direct children by `order`; `null` is the top level. */
export function childrenOf(tags: Tag[], id: string | null): Tag[] {
	const parents = resolvedParents(tags);
	return tags.filter((t) => parents.get(t.id) === id).sort(byOrder);
}

/** Every tag depth-first, each with its level, siblings by `order`. */
export function walk(
	tags: Tag[],
	from: string | null = null,
	depth = 0
): { tag: Tag; depth: number }[] {
	return childrenOf(tags, from).flatMap((tag) => [
		{ tag, depth },
		...walk(tags, tag.id, depth + 1)
	]);
}

/** Outermost first, not including the tag itself. */
export function ancestors(tags: Tag[], id: string): Tag[] {
	const parents = resolvedParents(tags);
	const byId = new Map(tags.map((t) => [t.id, t]));
	const out: Tag[] = [];
	for (let p = parents.get(id) ?? null; p !== null; p = parents.get(p) ?? null) {
		out.unshift(byId.get(p)!);
	}
	return out;
}

export function descendantIds(tags: Tag[], id: string): Set<string> {
	const parents = resolvedParents(tags);
	const out = new Set<string>();
	const walk = (from: string) => {
		for (const [k, p] of parents) {
			if (p === from && !out.has(k)) {
				out.add(k);
				walk(k);
			}
		}
	};
	walk(id);
	return out;
}

/** The tag itself and everything inside it: the tags whose notes belong to it. */
export const within = (tags: Tag[], tagId: string): Set<string> =>
	new Set([tagId, ...descendantIds(tags, tagId)]);

/** The one definition of belonging: a note is in its own tags and every tag above them. */
export function inTag(tags: Tag[], note: Note, tagId: string): boolean {
	const set = within(tags, tagId);
	return note.tags.some((id) => set.has(id));
}

/** How many levels of tags sit beneath this one; a leaf has none. */
export function levelsBelow(tags: Tag[], id: string): number {
	const parents = resolvedParents(tags);
	const depth = (from: string): number => {
		let deepest = 0;
		for (const [k, p] of parents) if (p === from) deepest = Math.max(deepest, 1 + depth(k));
		return deepest;
	};
	return depth(id);
}

export function canFile(tags: Tag[], id: string, into: string | null): boolean {
	if (!tags.some((t) => t.id === id)) return false;
	if (into === null) return true;
	if (into === id || !tags.some((t) => t.id === into)) return false;
	return !descendantIds(tags, id).has(into);
}

/** Moves a tag under another (or to the top level, where the canvas places it afresh). Color stays. */
export function fileTag(
	tags: Tag[],
	id: string,
	into: string | null,
	at?: { px: number; py: number }
): Tag[] {
	if (!canFile(tags, id, into)) return tags;
	return tags.map((t) =>
		t.id === id
			? {
					...t,
					parent: into,
					px: at?.px ?? null,
					py: at?.py ?? null,
					...(into === null ? { x: null, y: null } : {})
				}
			: t
	);
}

/** Wraps the selection in a new unnamed tag, at the level they share. */
export function nestTags(tags: Tag[], ids: string[], newId: string): Tag[] {
	const first = tags.find((t) => t.id === ids[0]);
	if (!first) return tags;
	const parents = resolvedParents(tags);
	const shared = parents.get(first.id) ?? null;
	const together = ids.every((id) => (parents.get(id) ?? null) === shared);
	const nest: Tag = {
		id: newId,
		name: '',
		color: first.color,
		parent: together ? shared : null,
		group: true,
		order: first.order,
		x: first.x,
		y: first.y,
		px: first.px ?? null,
		py: first.py ?? null,
		changedAt: 0
	};
	const moved = tags.map((t) =>
		ids.includes(t.id) ? { ...t, parent: newId, px: null, py: null } : t
	);
	return [...moved, nest];
}

/** Each tag leaves its parent for its grandparent; top-level tags stay. */
export function takeOut(tags: Tag[], ids: string[]): Tag[] {
	const parents = resolvedParents(tags);
	return tags.map((t) => {
		const p = parents.get(t.id) ?? null;
		if (!ids.includes(t.id) || p === null) return t;
		const up = parents.get(p) ?? null;
		return { ...t, parent: up, px: null, py: null, ...(up === null ? { x: null, y: null } : {}) };
	});
}

/** Deleted tags drop off notes; their children rise to the nearest tag that stays. */
export function deleteTags(
	tags: Tag[],
	notes: Note[],
	ids: string[]
): { tags: Tag[]; notePatches: Map<string, Partial<Note>> } {
	const gone = new Set(ids);
	const parents = resolvedParents(tags);
	const kept = tags
		.filter((t) => !gone.has(t.id))
		.map((t) => {
			let p = parents.get(t.id) ?? null;
			if (p === null || !gone.has(p)) return t;
			while (p !== null && gone.has(p)) p = parents.get(p) ?? null;
			return { ...t, parent: p, px: null, py: null, ...(p === null ? { x: null, y: null } : {}) };
		});
	const notePatches = new Map<string, Partial<Note>>();
	for (const n of notes) {
		if (n.tags.some((id) => gone.has(id))) {
			notePatches.set(n.id, { tags: n.tags.filter((id) => !gone.has(id)) });
		}
	}
	return { tags: kept, notePatches };
}

/** `group` just says "has children"; this is the only place that writes it. */
export function withGroupFlags(tags: Tag[]): Tag[] {
	const parents = resolvedParents(tags);
	const parentIds = new Set(parents.values());
	return tags.map((t) => (t.group === parentIds.has(t.id) ? t : { ...t, group: !t.group }));
}

/** Each level of tags below a tag keeps this share of its color. */
export const FADE = 0.62;

export const keep = (levels: number): number => Math.round(100 * FADE ** levels);

/** The color to show for a tag: umbrellas fade toward grey the more levels they hold. */
export function shownColor(tags: Tag[], id: string): string {
	const tag = tags.find((t) => t.id === id);
	const color = cssColor(tag?.color ?? 'gray');
	const levels = tag ? levelsBelow(tags, id) : 0;
	return levels === 0 ? color : `color-mix(in oklch, ${color} ${keep(levels)}%, var(--fade))`;
}
