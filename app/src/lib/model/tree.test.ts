import { describe, expect, test } from 'vitest';
import {
	ancestors,
	canFile,
	childrenOf,
	deleteTags,
	descendantIds,
	fileTag,
	inTag,
	levelsBelow,
	nestTags,
	keep,
	parentOf,
	resolvedParents,
	shownColor,
	takeOut,
	walk,
	withGroupFlags,
	within
} from './tree';
import { newNote } from './edits';
import type { Tag } from './types';

const T = (id: string, parent: string | null, changedAt = 1, extra: Partial<Tag> = {}): Tag => ({
	id,
	name: id,
	color: 'blue',
	parent,
	group: false,
	order: 0,
	x: null,
	y: null,
	changedAt,
	...extra
});

describe('tree', () => {
	test('ancestors run outermost first', () => {
		const tags = [T('a', null), T('b', 'a'), T('c', 'b')];
		expect(ancestors(tags, 'c').map((t) => t.id)).toEqual(['a', 'b']);
		expect([...descendantIds(tags, 'a')].sort()).toEqual(['b', 'c']);
		expect([levelsBelow(tags, 'a'), levelsBelow(tags, 'b'), levelsBelow(tags, 'c')]).toEqual([
			2, 1, 0
		]);
	});

	test('a synced loop is broken at its oldest tag', () => {
		const two = [T('a', 'b', 5), T('b', 'a', 3)];
		expect(resolvedParents(two).get('b')).toBeNull();
		expect(resolvedParents(two).get('a')).toBe('b');
		const three = [T('a', 'c', 9), T('b', 'a', 2), T('c', 'b', 7)];
		expect(resolvedParents(three).get('b')).toBeNull();
	});

	test('a loop with equal ages is broken at the smallest id', () => {
		const two = [T('b', 'a', 4), T('a', 'b', 4)];
		expect(resolvedParents(two).get('a')).toBeNull();
		expect(resolvedParents(two).get('b')).toBe('a');
	});

	test('a tag that is its own parent becomes top level', () => {
		expect(parentOf([T('a', 'a')], 'a')).toBeNull();
	});

	test('a dangling parent counts as top level', () => {
		expect(parentOf([T('a', 'gone')], 'a')).toBeNull();
		expect(childrenOf([T('a', 'gone')], null).map((t) => t.id)).toEqual(['a']);
	});

	test('childrenOf comes in hand-arranged order; null is the top level', () => {
		const ts = [
			T('b', null, 1, { order: 2 }),
			T('a', null, 1, { order: 1 }),
			T('g', null, 1, { order: 0.5 }),
			T('k2', 'g', 1, { order: 3 }),
			T('k1', 'g', 1, { order: -1 })
		];
		expect(childrenOf(ts, null).map((t) => t.id)).toEqual(['g', 'a', 'b']);
		expect(childrenOf(ts, 'g').map((t) => t.id)).toEqual(['k1', 'k2']);
	});

	test('no filing into itself or a descendant', () => {
		const tags = [T('a', null), T('b', 'a'), T('c', 'b')];
		expect(canFile(tags, 'a', 'c')).toBe(false);
		expect(fileTag(tags, 'a', 'a')).toBe(tags);
		expect(canFile(tags, 'c', 'a')).toBe(true);
		expect(canFile(tags, 'c', 'gone')).toBe(false);
	});

	test('filing keeps color and x/y', () => {
		const tags = [T('a', null, 1, { color: 'pink' }), T('b', null, 1, { x: 40, y: 50 })];
		const b = fileTag(tags, 'b', 'a', { px: 0.2, py: -0.1 }).find((t) => t.id === 'b')!;
		expect(b).toMatchObject({ parent: 'a', color: 'blue', x: 40, y: 50, px: 0.2, py: -0.1 });
	});

	test('deleting moves children up one level', () => {
		const tags = [T('a', null), T('b', 'a'), T('c', 'b')];
		expect(deleteTags(tags, [], ['b']).tags.find((t) => t.id === 'c')!.parent).toBe('a');
	});

	test('deleting strips notes and takes a tag with its parent to the next one up', () => {
		const tags = [T('a', null), T('b', 'a'), T('c', 'b'), T('d', null)];
		const notes = [
			{ ...newNote('n', 1), tags: ['a', 'd'] },
			{ ...newNote('m', 1), tags: ['d'] }
		];
		const r = deleteTags(tags, notes, ['a', 'b']);
		expect(r.tags.map((t) => [t.id, t.parent])).toEqual([
			['c', null],
			['d', null]
		]);
		expect([...r.notePatches.keys()]).toEqual(['n']);
		expect(r.notePatches.get('n')!.tags).toEqual(['d']);
	});

	test('take out moves to the grandparent', () => {
		const tags = [T('a', null), T('b', 'a'), T('c', 'b')];
		expect(takeOut(tags, ['c']).find((t) => t.id === 'c')!.parent).toBe('a');
		expect(takeOut(tags, ['a'])).toEqual(tags);
	});

	test('group them nests at the shared level in the first color', () => {
		const tags = [T('p', null), T('a', 'p', 1, { color: 'green', order: 3 }), T('b', 'p')];
		const out = nestTags(tags, ['a', 'b'], 'n');
		expect(out.find((t) => t.id === 'n')).toMatchObject({
			parent: 'p',
			color: 'green',
			order: 3,
			name: ''
		});
		expect(
			out
				.filter((t) => t.parent === 'n')
				.map((t) => t.id)
				.sort()
		).toEqual(['a', 'b']);
	});

	test('group flag means has children', () => {
		const out = withGroupFlags([T('a', null), T('b', 'a', 1, { group: true })]);
		expect(out.map((t) => t.group)).toEqual([true, false]);
		const fine = [T('a', null, 1, { group: true }), T('b', 'a')];
		const again = withGroupFlags(fine);
		expect(again[0]).toBe(fine[0]);
		expect(again[1]).toBe(fine[1]);
		expect(again).toBe(fine);
	});

	test('the index answers as the parents do, loops and missing parents included', () => {
		const cases = [
			[T('a', null), T('b', 'a'), T('c', 'b'), T('d', 'a'), T('e', 'gone')],
			[T('a', 'b', 5), T('b', 'a', 3), T('c', 'd', 2), T('d', 'c', 8), T('e', 'a')],
			[T('a', 'c', 2), T('b', 'a', 2), T('c', 'b', 2), T('x', 'b')]
		];
		for (const tags of cases) {
			const p = resolvedParents(tags);
			for (const t of tags) {
				expect(parentOf(tags, t.id)).toBe(p.get(t.id));
				const up: string[] = [];
				for (let q = p.get(t.id) ?? null; q !== null; q = p.get(q) ?? null) up.unshift(q);
				expect(ancestors(tags, t.id).map((x) => x.id)).toEqual(up);
				const below = tags
					.filter((x) => up.length >= 0 && x.id !== t.id)
					.filter((x) => {
						for (let q = p.get(x.id) ?? null; q !== null; q = p.get(q) ?? null)
							if (q === t.id) return true;
						return false;
					});
				expect([...descendantIds(tags, t.id)].sort()).toEqual(below.map((x) => x.id).sort());
				expect(childrenOf(tags, t.id).map((x) => x.id)).toEqual(
					tags.filter((x) => p.get(x.id) === t.id).map((x) => x.id)
				);
			}
		}
	});

	test('colors for a big deep tree stay cheap', () => {
		const sizes = [4, 12, 36, 72, 100];
		const tags: Tag[] = [];
		let prev: Tag[] = [];
		sizes.forEach((n, level) => {
			const row = Array.from({ length: n }, (_, j) =>
				T(`l${level}-${j}`, prev.length ? prev[j % prev.length].id : null, 1, { order: j })
			);
			tags.push(...row);
			prev = row;
		});
		expect(tags.length).toBe(224);
		expect(levelsBelow(tags, 'l0-0')).toBe(4);
		const start = performance.now();
		for (let i = 0; i < 500; i++) for (const t of tags) shownColor(tags, t.id);
		expect(performance.now() - start).toBeLessThan(200);
	});

	test('two independent loops are each broken at their own oldest tag', () => {
		const tags = [T('a', 'b', 5), T('b', 'a', 3), T('c', 'd', 2), T('d', 'c', 8)];
		const p = resolvedParents(tags);
		expect([p.get('a'), p.get('b'), p.get('c'), p.get('d')]).toEqual(['b', null, null, 'c']);
	});

	test('a chain hanging off a loop keeps its parent; only the loop is cut', () => {
		const tags = [T('a', 'b', 5), T('b', 'a', 3), T('x', 'a', 1), T('y', 'x', 1)];
		const p = resolvedParents(tags);
		expect([p.get('b'), p.get('a'), p.get('x'), p.get('y')]).toEqual([null, 'b', 'a', 'x']);
		expect(ancestors(tags, 'y').map((t) => t.id)).toEqual(['b', 'a', 'x']);
	});

	test('canFile, descendantIds and withGroupFlags cope with a loop', () => {
		const tags = [T('a', 'b', 5), T('b', 'a', 3), T('x', 'a', 1)];
		// b is cut to top level, so a sits under b and x under a
		expect([...descendantIds(tags, 'b')].sort()).toEqual(['a', 'x']);
		expect(canFile(tags, 'b', 'x')).toBe(false);
		expect(canFile(tags, 'x', 'b')).toBe(true);
		expect(withGroupFlags(tags).map((t) => t.group)).toEqual([true, true, false]);
	});

	test('landing at top level clears x/y on every path; staying nested keeps them', () => {
		const at = { x: 10, y: 20 };
		const tags = [T('a', null), T('b', 'a'), T('c', 'b', 1, at), T('d', 'a', 1, at)];
		expect(fileTag(tags, 'd', null).find((t) => t.id === 'd')).toMatchObject({ x: null, y: null });
		expect(takeOut(tags, ['d']).find((t) => t.id === 'd')).toMatchObject({ x: null, y: null });
		expect(takeOut(tags, ['c']).find((t) => t.id === 'c')).toMatchObject({ x: 10, y: 20 });
		expect(deleteTags(tags, [], ['a']).tags.find((t) => t.id === 'd')).toMatchObject({
			parent: null,
			x: null,
			y: null
		});
		expect(deleteTags(tags, [], ['b']).tags.find((t) => t.id === 'c')).toMatchObject({
			parent: 'a',
			x: 10,
			y: 20
		});
	});
});

describe('shown color', () => {
	test('keep fades by 0.62 per level', () => {
		expect([0, 1, 2, 3].map(keep)).toEqual([100, 62, 38, 24]);
	});

	test('a leaf shows its own color', () => {
		expect(shownColor([T('a', null)], 'a')).toBe('var(--t-blue)');
	});

	test('an umbrella mixes toward the fade grey', () => {
		const tags = [T('a', null), T('b', 'a'), T('c', 'b')];
		expect(shownColor(tags, 'a')).toBe('color-mix(in oklch, var(--t-blue) 38%, var(--fade))');
		expect(shownColor(tags, 'b')).toContain('62%');
		expect(shownColor(tags, 'b')).toContain('var(--fade)');
	});

	test('a custom color fades the same way', () => {
		const tags = [T('a', null, 1, { color: '#123456' }), T('b', 'a')];
		expect(shownColor(tags, 'a')).toBe('color-mix(in oklch, #123456 62%, var(--fade))');
	});

	test('within is the tag plus all its descendants', () => {
		const tags = [T('a', null), T('b', 'a'), T('c', 'b'), T('x', null)];
		expect([...within(tags, 'a')].sort()).toEqual(['a', 'b', 'c']);
		expect([...within(tags, 'c')]).toEqual(['c']);
	});

	describe('inTag', () => {
		const tags = [T('a', null), T('b', 'a'), T('c', 'b'), T('s', 'a'), T('x', null)];
		const n = (ids: string[]) => ({ ...newNote('n', 1), tags: ids });
		test('a note belongs to its tag and every tag above it', () => {
			expect(inTag(tags, n(['c']), 'c')).toBe(true);
			expect(inTag(tags, n(['c']), 'b')).toBe(true);
			expect(inTag(tags, n(['c']), 'a')).toBe(true);
		});
		test('not to a sibling, a child, or an unrelated tag', () => {
			expect(inTag(tags, n(['c']), 's')).toBe(false);
			expect(inTag(tags, n(['a']), 'c')).toBe(false);
			expect(inTag(tags, n(['c']), 'x')).toBe(false);
			expect(inTag(tags, n([]), 'a')).toBe(false);
		});
	});
});

describe('walk', () => {
	test('lists tags depth-first with their level', () => {
		const tags = [T('a', null), T('c', 'b'), T('b', 'a'), T('z', null, 1, { order: 1 })];
		expect(walk(tags).map((x) => [x.tag.id, x.depth])).toEqual([
			['a', 0],
			['b', 1],
			['c', 2],
			['z', 0]
		]);
	});
});
