// The ⋯ → Clean up transforms: each takes text and gives it back cleaned.

const blank = (l: string) => l.trim() === '';

/** Each run of non-blank lines becomes one line; a hyphen before a lowercase letter mends a word. */
export function joinWrapped(s: string): string {
	const out: string[] = [];
	let run: string | null = null;
	for (const line of s.split('\n')) {
		if (blank(line)) {
			if (run !== null) out.push(run);
			run = null;
			out.push(line);
		} else if (run === null) run = line;
		else {
			const head: string = run.trimEnd();
			const next = line.trimStart();
			run =
				head.endsWith('-') && /^\p{Ll}/u.test(next) ? head.slice(0, -1) + next : `${head} ${next}`;
		}
	}
	if (run !== null) out.push(run);
	return out.join('\n');
}

/** No trailing spaces, single inner spaces (indentation kept), at most one blank line, none at the ends. */
export function tidySpace(s: string): string {
	const out: string[] = [];
	for (const raw of s.split('\n')) {
		const line = raw.trimEnd();
		if (line === '') {
			if (out.length && out[out.length - 1] !== '') out.push('');
			continue;
		}
		const indent = /^\s*/.exec(line)![0];
		out.push(indent + line.slice(indent.length).replace(/ {2,}/g, ' '));
	}
	while (out.length && out[out.length - 1] === '') out.pop();
	return out.join('\n');
}

const LINK = /\[([^\]\n]*)\]\((?:[^()\s]|\([^()\s]*\))*\)/g;
const URL_TOKEN = /(\S+:\/\/\S+)/;

/** Emphasis and code markers go from text that is not a URL. */
const unmark = (s: string) =>
	s
		.replace(/(\*\*|~~)(\S(?:.*?\S)?)\1/g, '$2')
		// `__init__` is a name, not bold
		.replace(
			/(^|[^\p{L}\p{N}_])__(\S(?:.*?\S)?)__(?![\p{L}\p{N}_])/gu,
			(m, before: string, inner: string) => (/^\w+$/.test(inner) ? m : before + inner)
		)
		.replace(/(^|[^\p{L}\p{N}*])\*([^\s*](?:[^*]*?[^\s*])?)\*(?![\p{L}\p{N}*])/gu, '$1$2')
		.replace(/(^|[^\p{L}\p{N}_])_([^\s_](?:[^_]*?[^\s_])?)_(?![\p{L}\p{N}_])/gu, '$1$2')
		.replace(/`/g, '');

/** Markdown's markers go; a link keeps only its text; URLs are left as they are. */
export function stripMarkdown(s: string): string {
	return s
		.split('\n')
		.map((line) =>
			line
				.replace(/^(\s*)#{1,6} /, '$1')
				.replace(/^(\s*)> ?/, '$1')
				.replace(LINK, '$1')
				.split(URL_TOKEN)
				.map((part, i) => (i % 2 ? part : unmark(part)))
				.join('')
		)
		.join('\n');
}

/** Lines in order, ignoring case and accents, numbers by value. */
export function sortLines(s: string): string {
	return s
		.split('\n')
		.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }))
		.join('\n');
}

/** Only the first of each repeated line stays; blank lines always do. */
export function dedupeLines(s: string): string {
	const seen = new Set<string>();
	return s
		.split('\n')
		.filter((l) => {
			if (blank(l)) return true;
			if (seen.has(l)) return false;
			seen.add(l);
			return true;
		})
		.join('\n');
}

export function changeCase(s: string, mode: 'upper' | 'lower' | 'title' | 'sentence'): string {
	if (mode === 'upper') return s.toUpperCase();
	const low = s.toLowerCase();
	const up = (_: string, before: string, letter: string) => before + letter.toUpperCase();
	if (mode === 'lower') return low;
	if (mode === 'title') return low.replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, up);
	// a new line starts a sentence; the dot of an initial or of `e.g.` ends none
	return low.replace(/(^\s*|\n\s*|(?:(?<!(?:^|[^\p{L}\p{N}])\p{L})\.|[!?])\s+)(\p{L})/gu, up);
}

export type Cleanup = {
	/** What it does, for an editor that cleans up its own structure rather than text. */
	id: 'join' | 'tidy' | 'strip' | 'sort' | 'dedupe' | 'case';
	label: string;
	fn: (s: string) => string;
	/** Works on whole lines. */
	lines: boolean;
};

export const CLEANUPS: Cleanup[] = [
	{ id: 'join', label: 'Join lines', fn: joinWrapped, lines: true },
	{ id: 'tidy', label: 'Tidy spaces', fn: tidySpace, lines: true },
	{ id: 'strip', label: 'Strip formatting', fn: stripMarkdown, lines: false },
	{ id: 'sort', label: 'Sort lines', fn: sortLines, lines: true },
	{ id: 'dedupe', label: 'Remove duplicates', fn: dedupeLines, lines: true },
	{ id: 'case', label: 'UPPERCASE', fn: (s) => changeCase(s, 'upper'), lines: false },
	{ id: 'case', label: 'lowercase', fn: (s) => changeCase(s, 'lower'), lines: false },
	{ id: 'case', label: 'Title Case', fn: (s) => changeCase(s, 'title'), lines: false },
	{ id: 'case', label: 'Sentence case', fn: (s) => changeCase(s, 'sentence'), lines: false }
];
