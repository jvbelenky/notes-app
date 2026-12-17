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
		expect(stripMarkdown('> ~~a~~ *b* _c_ __d__')).toBe('a b c d'));
	it('leaves snake_case alone', () => expect(stripMarkdown('a_b_c')).toBe('a_b_c'));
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
	it('title leaves the letter after an apostrophe', () =>
		expect(changeCase("don't stop", 'title')).toBe("Don't Stop"));
	it('upper and lower', () => {
		expect(changeCase('aB', 'upper')).toBe('AB');
		expect(changeCase('aB', 'lower')).toBe('ab');
	});
});

describe('CLEANUPS', () => {
	it('is in menu order, with the line-based ones marked', () => {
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
		expect(CLEANUPS.filter((c) => c.lines).map((c) => c.label)).toEqual([
			'Join lines',
			'Tidy spaces',
			'Sort lines',
			'Remove duplicates'
		]);
	});
});
