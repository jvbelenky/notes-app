export type FindOptions = { matchCase: boolean; wholeWord: boolean };
export type Match = { from: number; to: number };

const WORD = '[\\p{L}\\p{N}_]';

/** Where `q` occurs in `text`, taken literally, left to right without overlaps. */
export function findMatches(text: string, q: string, o: FindOptions): Match[] {
	if (!q) return [];
	let src = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	if (o.wholeWord) src = `(?<!${WORD})${src}(?!${WORD})`;
	const re = new RegExp(src, o.matchCase ? 'gu' : 'giu');
	return [...text.matchAll(re)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
}

export function replaceAllText(text: string, q: string, r: string, o: FindOptions): string {
	let out = '';
	let at = 0;
	for (const m of findMatches(text, q, o)) {
		out += text.slice(at, m.from) + r;
		at = m.to;
	}
	return out + text.slice(at);
}

/** The first match at or after `pos`, wrapping round to the first; -1 when there is none. */
export function firstFrom(hits: Match[], pos: number): number {
	const i = hits.findIndex((h) => h.from >= pos);
	return i >= 0 ? i : hits.length ? 0 : -1;
}
