const PAGES_ONLY = new Set(['/_headers', '/_redirects']);

export const cacheName = (version: string): string => `notes-${version}`;

export const staleCaches = (names: string[], current: string): string[] =>
	names.filter((n) => n.startsWith('notes-') && n !== current);

/** Same-origin GETs only, so sync requests to the worker never touch the cache. */
export const isAppRequest = (url: URL, origin: string, method: string): boolean =>
	method === 'GET' && url.origin === origin;

/** `/` is the shell: `/index.html` is a 404 under vite preview and a redirect on Pages.
 * Cloudflare Pages consumes _headers and _redirects without serving them; addAll would fail on them. */
export const precacheList = (build: string[], files: string[]): string[] => {
	// $app/manifest paths come without the leading slash
	const abs = (p: string) => (p.startsWith('/') ? p : `/${p}`);
	return [
		...new Set([...build.map(abs), ...files.map(abs).filter((f) => !PAGES_ONLY.has(f)), '/'])
	];
};
