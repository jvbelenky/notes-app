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

/** Where `pos` in `prev` is in `next`, the text one edit later; inside the edit, its end. */
export function mapThroughEdit(pos: number, prev: string, next: string): number {
	let a = 0;
	while (a < prev.length && a < next.length && prev[a] === next[a]) a++;
	let b = 0;
	while (b < prev.length - a && b < next.length - a && prev.at(-1 - b) === next.at(-1 - b)) b++;
	if (pos <= a) return pos;
	if (pos >= prev.length - b) return pos + next.length - prev.length;
	return next.length - b;
}
