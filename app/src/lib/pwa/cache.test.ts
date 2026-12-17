import { describe, expect, it } from 'vitest';
import { OCR_CACHE, cacheName, isAppRequest, isOcrFile, precacheList, staleCaches } from './cache';

const ORIGIN = 'https://swipe-notes.pages.dev';

describe('service worker cache helpers', () => {
	it('names the cache after the build version', () => {
		expect(cacheName('abc')).toBe('notes-abc');
	});

	it('marks only older notes caches stale', () => {
		expect(staleCaches(['notes-a', 'notes-b', 'other'], 'notes-b')).toEqual(['notes-a']);
	});

	it('only answers same-origin GETs', () => {
		const sync = new URL('https://notes-sync.notes-sync-server.workers.dev/v1/pull');
		expect(isAppRequest(sync, ORIGIN, 'GET')).toBe(false);
		expect(isAppRequest(new URL(`${ORIGIN}/v1/push`), ORIGIN, 'POST')).toBe(false);
		expect(isAppRequest(new URL(`${ORIGIN}/_app/x.js`), ORIGIN, 'GET')).toBe(true);
	});

	it('makes manifest paths absolute and leaves out Pages-only files without a leading slash', () => {
		const list = precacheList(['_app/a.js'], ['_headers', 'icon.png']);
		expect(list).toEqual(['/_app/a.js', '/icon.png', '/']);
	});

	it('precaches build and static files plus the shell, without Pages-only files', () => {
		const list = precacheList(
			['/_app/a.js'],
			['/manifest.webmanifest', '/_headers', '/_redirects', '/icon.png']
		);
		expect(list).not.toContain('/_headers');
		expect(list).not.toContain('/_redirects');
		expect(list).toEqual(
			expect.arrayContaining(['/_app/a.js', '/manifest.webmanifest', '/icon.png', '/'])
		);
		expect(new Set(list).size).toBe(list.length);
	});

	it('ocr files are not precached', () => {
		const list = precacheList(
			['/_app/a.js'],
			['/ocr/worker.min.js', 'ocr/eng.traineddata', '/icon.png']
		);
		expect(list.some((p) => p.startsWith('/ocr/'))).toBe(false);
		expect(list).toContain('/icon.png');
		expect(isOcrFile(new URL(`${ORIGIN}/ocr/eng.traineddata`))).toBe(true);
		expect(isOcrFile(new URL(`${ORIGIN}/_app/ocr.js`))).toBe(false);
	});

	it('ocr cache survives activation', () => {
		expect(OCR_CACHE).toBe('ocr-tesseract-7');
		expect(staleCaches(['notes-a', OCR_CACHE, 'notes-b'], 'notes-b')).toEqual(['notes-a']);
	});

	it('older ocr caches go on activation', () => {
		expect(staleCaches(['ocr-tesseract-6', OCR_CACHE, 'notes-b', 'other'], 'notes-b')).toEqual([
			'ocr-tesseract-6'
		]);
	});
});
