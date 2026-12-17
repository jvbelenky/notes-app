// Whether a plain note reads as shell commands or code, so it shows in a monospace font.

const COMMANDS =
	'sudo|ssh|scp|git|npm|npx|pnpm|yarn|uv|pip|python|node|cd|ls|cat|curl|wget|docker|kubectl|cargo|rustup|make|export|source';
const COMMAND = new RegExp(`^(?:\\$ |# (?=(?:${COMMANDS})(?: |$))|(?:${COMMANDS})(?: |$))`);
const ENDS = /[;{})\\]$/;
const SYMBOLS = /=>|::|&&|\|\|| \| |\$\(|\S:\/\/\S/;
const INDENTED = /^ {2,}[{}[\]();=<>]/;

const LINES = 40;
const SHARE = 0.6;

function isCodeLine(line: string): boolean {
	const t = line.trimEnd();
	return COMMAND.test(t) || ENDS.test(t) || SYMBOLS.test(t) || INDENTED.test(t);
}

/** Over its first 40 non-blank lines, at least 60% look like commands or code. */
export function looksLikeCode(text: string): boolean {
	let seen = 0;
	let code = 0;
	// reads only the lines it needs: a long note is not split whole on every keystroke
	for (let at = 0; at <= text.length && seen < LINES;) {
		let end = text.indexOf('\n', at);
		if (end < 0) end = text.length;
		const line = text.slice(at, end);
		at = end + 1;
		if (!line.trim()) continue;
		seen++;
		if (isCodeLine(line)) code++;
	}
	return code > 0 && code >= seen * SHARE;
}
