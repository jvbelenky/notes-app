import { describe, expect, it } from 'vitest';
import { findMatches, mapThroughEdit, replaceAllText } from './find';

const any = { matchCase: false, wholeWord: false };

describe('findMatches', () => {
	it('ignores case unless asked not to', () => {
		expect(findMatches('Cat cat CAT', 'cat', any)).toHaveLength(3);
		expect(findMatches('Cat cat CAT', 'cat', { ...any, matchCase: true })).toEqual([
			{ from: 4, to: 7 }
		]);
	});

	it('whole word: no letter, digit or underscore on either side', () => {
		const hits = findMatches('cat concat cat_x cat.', 'cat', { ...any, wholeWord: true });
		expect(hits.map((h) => h.from)).toEqual([0, 17]);
	});

	it('matches never overlap', () => {
		expect(findMatches('aaa', 'aa', any)).toHaveLength(1);
	});

	it('an empty query finds nothing', () => {
		expect(findMatches('abc', '', any)).toEqual([]);
	});

	it('is literal, not a pattern', () => {
		expect(findMatches('abc', 'a.c', any)).toEqual([]);
		expect(findMatches('a.c', 'a.c', any)).toEqual([{ from: 0, to: 3 }]);
	});
});

describe('replaceAllText', () => {
	it('replaces every match', () => {
		expect(replaceAllText('Foo foo bar', 'foo', 'x', any)).toBe('x x bar');
		expect(replaceAllText('foo food', 'foo', '$&!', { ...any, wholeWord: true })).toBe('$&! food');
	});
});

describe('mapThroughEdit', () => {
	it('moves a position after the edit by its length, and leaves one before it', () => {
		expect(mapThroughEdit(4, 'foo foo', 'xxfoo foo')).toBe(6);
		expect(mapThroughEdit(4, 'foo foo', 'foo fooyy')).toBe(4);
		expect(mapThroughEdit(4, 'abcdefg', 'abg')).toBe(2);
	});

	it('a position inside a replaced stretch goes to its end', () => {
		expect(mapThroughEdit(3, 'abcdefg', 'abXYZfg')).toBe(5);
	});
});
