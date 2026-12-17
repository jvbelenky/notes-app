import { describe, expect, it } from 'vitest';
import {
	CLEANUPS,
	changeCase,
	dedupeLines,
	joinWrapped,
	sortLines,
	stripMarkdown,
	tidySpace
} from './cleanups';

describe('joinWrapped', () => {
	it('joins runs, mends hyphens, keeps paragraph breaks', () =>
		expect(joinWrapped('a\nb\n\nc-\nd')).toBe('a b\n\ncd'));
	it('keeps a hyphen before a capital', () => expect(joinWrapped('Foo-\nBar')).toBe('Foo- Bar'));
});

describe('tidySpace', () => {
	it('trims, collapses runs and blank lines, keeps indentation', () =>
		expect(tidySpace('  a  b  \n\n\n\nc\n')).toBe('  a b\n\nc'));
	it('drops leading blank lines', () => expect(tidySpace('\n\na')).toBe('a'));
});

describe('stripMarkdown', () => {
	it('removes markers and keeps link text', () =>
		expect(stripMarkdown('# **Hi** [x](u) `c`')).toBe('Hi x c'));
	it('removes quotes, strikes and single emphasis', () =>
		expect(stripMarkdown('> ~~a~~ *b* _c_ __d e__')).toBe('a b c d e'));
	it('leaves snake_case alone', () => expect(stripMarkdown('a_b_c')).toBe('a_b_c'));
	it('bold and strike around single characters match pairwise', () => {
		expect(stripMarkdown('**a**, **b**')).toBe('a, b');
		expect(stripMarkdown('x **a** y **b** z')).toBe('x a y b z');
		expect(stripMarkdown('~~a~~ ~~b~~')).toBe('a b');
		expect(stripMarkdown('**ab** and **cd**')).toBe('ab and cd');
	});
	it('leaves arithmetic alone', () => expect(stripMarkdown('2*3*4 = 24')).toBe('2*3*4 = 24'));
	it('leaves spaced asterisks alone', () =>
		expect(stripMarkdown('a ** b ** c')).toBe('a ** b ** c'));
	it('leaves dunders alone', () =>
		expect(stripMarkdown('call __init__ and x.__eq__()')).toBe('call __init__ and x.__eq__()'));
	it('still strips __two words__', () => expect(stripMarkdown('__two words__')).toBe('two words'));
	it('leaves URLs alone', () =>
		expect(stripMarkdown('see http://x.org/_private_/x now')).toBe(
			'see http://x.org/_private_/x now'
		));
	it('keeps parentheses in a link URL out', () =>
		expect(stripMarkdown('[x](https://a.com/f(1)) y')).toBe('x y'));
});

describe('sortLines', () => {
	it('sorts ignoring case, numbers by value', () =>
		expect(sortLines('b\nA\na10\na2')).toBe('A\na2\na10\nb'));
});

describe('dedupeLines', () => {
	it('keeps the first and every blank line', () =>
		expect(dedupeLines('a\nb\na\n\n\n')).toBe('a\nb\n\n\n'));
});

describe('changeCase', () => {
	it('sentence', () =>
		expect(changeCase('hello world. new one', 'sentence')).toBe('Hello world. New one'));
	it('title', () =>
		expect(changeCase('hello world. new one', 'title')).toBe('Hello World. New One'));
	it('sentence: a new line starts a sentence', () =>
		expect(changeCase('first line\nsecond line', 'sentence')).toBe('First line\nSecond line'));
	it('sentence: an initial or abbreviation ends no sentence', () => {
		expect(changeCase('e.g. this', 'sentence')).toBe('E.g. this');
		expect(changeCase('j. smith went', 'sentence')).toBe('J. smith went');
	});
	it('title leaves the letter after an apostrophe', () =>
		expect(changeCase("don't stop", 'title')).toBe("Don't Stop"));
	it('upper and lower', () => {
		expect(changeCase('aB', 'upper')).toBe('AB');
		expect(changeCase('aB', 'lower')).toBe('ab');
	});
});

describe('CLEANUPS', () => {
	it('is in menu order', () => {
		expect(CLEANUPS.map((c) => c.label)).toEqual([
			'Join lines',
			'Tidy spaces',
			'Strip formatting',
			'Sort lines',
			'Remove duplicates',
			'UPPERCASE',
			'lowercase',
			'Title Case',
			'Sentence case'
		]);
	});
});
