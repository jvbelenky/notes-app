import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claudeUrl, linkHref, openClaude, openUrl, safeUrl, urlAt } from './links';

const opened = vi.hoisted(() => [] as string[]);
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: (url: string) => {
		opened.push(url);
		return Promise.reject(new Error('no browser'));
	}
}));

describe('safeUrl', () => {
	it('rejects what is not a web or mail link', () => {
		for (const s of [
			'javascript:alert(1)',
			'data:text/html,x',
			'file:///c:/x',
			'  javascript:x',
			'JAVASCRIPT:x',
			'claude://claude.ai/new?q=x'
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

describe('openClaude', () => {
	beforeEach(() => {
		opened.length = 0;
	});
	afterEach(() => vi.unstubAllGlobals());
	it('opens only a new chat in the Claude app, the prompt encoded', async () => {
		const prompt = 'Take care of my note “a & b?q=1#x”';
		expect(claudeUrl(prompt)).toBe(
			'claude://claude.ai/new?q=Take%20care%20of%20my%20note%20%E2%80%9Ca%20%26%20b%3Fq%3D1%23x%E2%80%9D'
		);
		vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
		await expect(openClaude(prompt)).resolves.toBeUndefined();
		expect(opened).toEqual([claudeUrl(prompt)]);
	});
	it('a claude: link in a note does not open', async () => {
		vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
		await openUrl('claude://claude.ai/new?q=x');
		expect(opened).toEqual([]);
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
