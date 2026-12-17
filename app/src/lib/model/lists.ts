export type Edit = { from: number; to: number; insert: string };

const ITEM = /^(\s*)(?:([-*])|(\d+)\.)\s(?:\[([ xX])\](?:\s|$))?/;
const CHECK = /^(\s*)(?:(?:[-*]|\d+\.)\s)?\[([ xX])\](?:\s|$)/;

function lineAt(text: string, caret: number) {
	const start = text.lastIndexOf('\n', caret - 1) + 1;
	const nl = text.indexOf('\n', caret);
	const end = nl < 0 ? text.length : nl;
	return { start, end, line: text.slice(start, end) };
}

/**
 * Enter at the end of a list item (`- `, `* `, `1. `, with or without a `[ ]` box) starts the
 * next one; on an empty item it ends the list. Anywhere else null: Enter is left alone.
 */
export function continueList(text: string, caret: number): Edit | null {
	const { start, end, line } = lineAt(text, caret);
	if (caret !== end) return null;
	const m = ITEM.exec(line);
	if (!m) return null;
	if (m[0].length === line.length) return { from: start, to: end, insert: '' };
	const [, indent, bullet, num, box] = m;
	const marker = bullet ? bullet : `${Number(num) + 1}.`;
	return { from: end, to: end, insert: `\n${indent}${marker} ${box === undefined ? '' : '[ ] '}` };
}

/** Ticks or unticks the caret's line; a line that is no checklist item becomes an unticked one. */
export function toggleCheck(text: string, caret: number): Edit {
	const { start, end, line } = lineAt(text, caret);
	const m = CHECK.exec(line);
	if (m) {
		const box = start + line.indexOf('[') + 1;
		return { from: box, to: box + 1, insert: m[2] === ' ' ? 'x' : ' ' };
	}
	const bullet = ITEM.exec(line);
	if (bullet) {
		// `- a` and `1. a` gain a box
		const at = start + bullet[0].length;
		return { from: at, to: at, insert: '[ ] ' };
	}
	const indent = /^\s*/.exec(line)![0];
	return { from: start + indent.length, to: start + indent.length, insert: '- [ ] ' };
}
