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

/** Markdown's markers go; a link keeps only its text. */
export function stripMarkdown(s: string): string {
	return s
		.split('\n')
		.map((line) =>
			line
				.replace(/^(\s*)#{1,6} /, '$1')
				.replace(/^(\s*)> ?/, '$1')
				.replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
				.replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
				.replace(/\*(\S(?:[^*]*?\S)?)\*/g, '$1')
				.replace(/(^|[^\p{L}\p{N}_])_(\S(?:[^_]*?\S)?)_(?![\p{L}\p{N}_])/gu, '$1$2')
				.replace(/`/g, '')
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
	return low.replace(/(^\s*|[.!?]\s+)(\p{L})/gu, up);
}

export type Cleanup = {
	label: string;
	fn: (s: string) => string;
	/** Works on whole lines: in a rich note, the blocks it touches become plain paragraphs. */
	lines: boolean;
	/** In a rich note, formatting is removed from the doc itself rather than from the text. */
	strip?: boolean;
};

export const CLEANUPS: Cleanup[] = [
	{ label: 'Join lines', fn: joinWrapped, lines: true },
	{ label: 'Tidy spaces', fn: tidySpace, lines: true },
	{ label: 'Strip formatting', fn: stripMarkdown, lines: false, strip: true },
	{ label: 'Sort lines', fn: sortLines, lines: true },
	{ label: 'Remove duplicates', fn: dedupeLines, lines: true },
	{ label: 'UPPERCASE', fn: (s) => changeCase(s, 'upper'), lines: false },
	{ label: 'lowercase', fn: (s) => changeCase(s, 'lower'), lines: false },
	{ label: 'Title Case', fn: (s) => changeCase(s, 'title'), lines: false },
	{ label: 'Sentence case', fn: (s) => changeCase(s, 'sentence'), lines: false }
];
