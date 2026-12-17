import { describe, expect, it } from 'vitest';
import { Selection } from './selection.svelte';

describe('Selection', () => {
	it('toggle sets anchor', () => {
		const s = new Selection();
		s.toggle('a');
		expect(s.has('a')).toBe(true);
		expect(s.anchor).toBe('a');
		s.toggle('b');
		expect(s.anchor).toBe('b');
		s.toggle('a');
		expect(s.has('a')).toBe(false);
		expect(s.anchor).toBe('a');
	});

	it('range from anchor', () => {
		const s = new Selection();
		const order = ['a', 'b', 'c', 'd'];
		s.toggle('b');
		s.range(order, 'd');
		expect([...s.ids].sort()).toEqual(['b', 'c', 'd']);
	});

	it('range runs upwards too, and without an anchor selects just the one', () => {
		const s = new Selection();
		const order = ['a', 'b', 'c', 'd'];
		s.range(order, 'c');
		expect([...s.ids]).toEqual(['c']);
		s.range(order, 'a');
		expect([...s.ids].sort()).toEqual(['a', 'b', 'c']);
	});

	it('clear empties and leaves mode', () => {
		const s = new Selection();
		s.mode = true;
		s.toggle('a');
		s.clear();
		expect(s.ids.size).toBe(0);
		expect(s.anchor).toBe(null);
		expect(s.mode).toBe(true);
	});

	it('keep drops what is no longer listed, and the anchor with it', () => {
		const s = new Selection();
		s.toggle('a');
		s.toggle('b');
		s.keep(new Set(['a', 'c']));
		expect([...s.ids]).toEqual(['a']);
		expect(s.anchor).toBe(null);
		s.toggle('c');
		const ids = s.ids;
		s.keep(new Set(['a', 'c']));
		expect(s.ids).toBe(ids);
		expect(s.anchor).toBe('c');
	});
});
