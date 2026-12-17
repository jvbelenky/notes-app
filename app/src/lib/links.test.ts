import { afterEach, describe, expect, it, vi } from 'vitest';
import { linkHref, openUrl, safeUrl, urlAt } from './links';

vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: () => Promise.reject(new Error('no browser'))
}));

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

describe('openUrl', () => {
	afterEach(() => vi.unstubAllGlobals());
	it('never rejects, even when the desktop opener fails', async () => {
		vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
		await expect(openUrl('https://a.b/c')).resolves.toBeUndefined();
	});
});

describe('linkHref', () => {
	it('a web address without a scheme becomes https, a mail address mailto', () => {
		expect(linkHref('example.com')).toBe('https://example.com');
		expect(linkHref(' example.com/a?b ')).toBe('https://example.com/a?b');
		expect(linkHref('a@b.c')).toBe('mailto:a@b.c');
		expect(linkHref('http://x.y')).toBe('http://x.y');
		expect(linkHref('mailto:a@b.c')).toBe('mailto:a@b.c');
		expect(linkHref('javascript:alert(1)')).toBe('javascript:alert(1)');
		expect(linkHref('  ')).toBe('');
		expect(safeUrl(linkHref('example.com'))).toBe('https://example.com/');
	});
});
