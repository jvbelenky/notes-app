import { describe, expect, it } from 'vitest';
import { continueList, toggleCheck, type Edit } from './lists';

const apply = (t: string, e: Edit) => t.slice(0, e.from) + e.insert + t.slice(e.to);
const enter = (t: string, caret = t.length) => {
	const e = continueList(t, caret);
	return e && apply(t, e);
};

describe('continueList', () => {
	it('continues a checklist with an unticked box', () =>
		expect(enter('- [x] a')).toBe('- [x] a\n- [ ] '));
	it('numbers on', () => expect(enter('1. a')).toBe('1. a\n2. '));
	it('keeps the bullet', () => expect(enter('* a')).toBe('* a\n* '));
	it('keeps indentation', () => expect(enter('  - a')).toBe('  - a\n  - '));
	it('ends the list on an empty item', () => expect(enter('- ')).toBe(''));
	it('ends a checklist on an empty box', () => expect(enter('x\n- [ ] ')).toBe('x\n'));
	it('leaves mid-line alone', () => expect(continueList('- ab', 3)).toBeNull());
	it('leaves other lines alone', () => {
		expect(continueList('plain', 5)).toBeNull();
		expect(continueList('# head', 6)).toBeNull();
	});
	it('continues a numbered checklist', () => expect(enter('1. [ ] a')).toBe('1. [ ] a\n2. [ ] '));
	it('takes a box with no space after it as a box', () => {
		expect(enter('- [ ] a\n- [x]')).toBe('- [ ] a\n');
		expect(enter('- [x] a')).toBe('- [x] a\n- [ ] ');
	});
	it('works on a later line', () => expect(enter('x\n- a\ny', 5)).toBe('x\n- a\n- \ny'));
});

describe('toggleCheck', () => {
	const t = (s: string, caret = s.length) => apply(s, toggleCheck(s, caret));
	it('ticks and unticks', () => {
		expect(t('- [ ] a')).toBe('- [x] a');
		expect(t('- [x] a')).toBe('- [ ] a');
	});
	it('makes a plain line an item', () => expect(t('a')).toBe('- [ ] a'));
	it('adds a box to a bullet', () => expect(t('- a')).toBe('- [ ] a'));
	it('keeps indentation', () => {
		expect(t('  - [ ] a')).toBe('  - [x] a');
		expect(t('  a')).toBe('  - [ ] a');
	});
	it('adds the box to a numbered item', () => expect(t('1. a')).toBe('1. [ ] a'));
	it('ticks a box with no space after it', () => {
		expect(t('- [ ]')).toBe('- [x]');
		expect(t('- [x]')).toBe('- [ ]');
	});
	it('ticks numbered boxes', () => {
		expect(t('1. [ ] a')).toBe('1. [x] a');
		expect(t('1. [x] a')).toBe('1. [ ] a');
		expect(t('10. [x]')).toBe('10. [ ]');
		expect(t('  1. [ ] a')).toBe('  1. [x] a');
	});
	it('acts on the caret line', () => expect(t('- [ ] a\n- [ ] b', 3)).toBe('- [x] a\n- [ ] b'));
});
