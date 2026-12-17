import { describe, expect, it } from 'vitest';
import { safeUrl, urlAt } from './links';

describe('safeUrl', () => {
	it('rejects what is not a web or mail link', () => {
		for (const s of [
			'javascript:alert(1)',
			'data:text/html,x',
			'file:///c:/x',
			'  javascript:x',
			'JAVASCRIPT:x'
		])
			expect(safeUrl(s)).toBeNull();
	});
	it('accepts web and mail links', () => {
		expect(safeUrl('https://a.b/c?d')).toBe('https://a.b/c?d');
		expect(safeUrl('mailto:a@b.c')).toBe('mailto:a@b.c');
	});
});

describe('urlAt', () => {
	it('finds the link around an index, without trailing punctuation', () => {
		expect(urlAt('see https://a.b/c). ok', 8)).toBe('https://a.b/c');
	});
	it('is null away from a link', () => {
		expect(urlAt('no link', 2)).toBeNull();
	});
});
