const PAGES_ONLY = new Set(['/_headers', '/_redirects']);

export const cacheName = (version: string): string => `notes-${version}`;

/** Where the OCR files stay once fetched: no new app version deletes it, only a new Tesseract. */
export const OCR_CACHE = 'ocr-tesseract-7';

/** The OCR files (worker, core, language data): large, fetched only when first used. */
export const isOcrFile = (url: URL): boolean => url.pathname.startsWith('/ocr/');

/** Older app caches, and OCR caches of other Tesseract versions. */
export const staleCaches = (names: string[], current: string): string[] =>
	names.filter(
		(n) => (n.startsWith('notes-') && n !== current) || (n.startsWith('ocr-') && n !== OCR_CACHE)
	);

/** Same-origin GETs only, so sync requests to the worker never touch the cache. */
export const isAppRequest = (url: URL, origin: string, method: string): boolean =>
	method === 'GET' && url.origin === origin;

/** `/` is the shell: `/index.html` is a 404 under vite preview and a redirect on Pages.
 * Cloudflare Pages consumes _headers and _redirects without serving them; addAll would fail on them.
 * The OCR files are left for their first use. */
export const precacheList = (build: string[], files: string[]): string[] => {
	// $app/manifest paths come without the leading slash
	const abs = (p: string) => (p.startsWith('/') ? p : `/${p}`);
	return [
		...new Set([
			...build.map(abs),
			...files.map(abs).filter((f) => !PAGES_ONLY.has(f) && !f.startsWith('/ocr/')),
			'/'
		])
	];
};
