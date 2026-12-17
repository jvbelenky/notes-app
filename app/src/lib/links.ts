import { isDesktop } from './desktop';

const SAFE = new Set(['http:', 'https:', 'mailto:']);

/** The URL, when it is a web or mail link; anything else (javascript:, data:, file:) is null. */
export function safeUrl(s: string): string | null {
	try {
		const url = new URL(s);
		return SAFE.has(url.protocol) ? url.href : null;
	} catch {
		return null;
	}
}

/** What a link typed in is stored as: a web address without a scheme gets https, a mail address mailto. */
export function linkHref(s: string): string {
	const href = s.trim();
	if (!href || /^[a-z][a-z0-9+-]*:/i.test(href)) return href;
	return /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(href) ? `mailto:${href}` : `https://${href}`;
}

const URL_RUN = /https?:\/\/\S+/g;
const TRAILING = /[.,;:!?)\]}'"]+$/;

/** The web address in `text` that `index` is on, without the punctuation that ends a sentence. */
export function urlAt(text: string, index: number): string | null {
	for (const m of text.matchAll(URL_RUN)) {
		const url = m[0].replace(TRAILING, '');
		if (index >= m.index && index <= m.index + url.length) return url;
	}
	return null;
}

/**
 * Opens a link in the browser (the default one, on desktop). Anything unsafe does nothing, and
 * it never rejects: a link that would not open is left as it was.
 */
export async function openUrl(url: string): Promise<void> {
	const safe = safeUrl(url);
	if (!safe) return;
	try {
		if (isDesktop()) await (await import('@tauri-apps/plugin-opener')).openUrl(safe);
		else window.open(safe, '_blank', 'noopener');
	} catch {
		// nothing to undo
	}
}
