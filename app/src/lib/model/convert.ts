import { fromPlain, losses, parseDoc, toPlain, type Loss } from './rich';
import type { Note, NoteType } from './types';

/** A note's content as type `to`, and what that conversion drops. */
export function convertContent(
	n: Pick<Note, 'type' | 'content'>,
	to: NoteType
): { content: string; losses: Loss[] } {
	if (n.type === to) return { content: n.content, losses: [] };
	if (n.type === 'plain' && to === 'rich')
		return { content: JSON.stringify(fromPlain(n.content)), losses: [] };
	if (n.type === 'rich' && to === 'plain') {
		const doc = parseDoc(n.content);
		return { content: toPlain(doc), losses: losses(doc) };
	}
	throw new Error(`no conversion from ${n.type} to ${to}`);
}

export function lossText(l: Loss[]): string {
	const what = l.includes('images')
		? l.includes('formatting')
			? 'images and formatting'
			: 'images'
		: 'formatting';
	return `Plain text drops ${what}`;
}

/** The caret's line when the space just typed makes it a `#`–`###` heading line; else null. */
export function promotesAt(
	text: string,
	caret: number,
	inputType: string,
	data: string | null
): number | null {
	if (inputType !== 'insertText' || data !== ' ') return null;
	const before = text.slice(0, caret);
	const start = before.lastIndexOf('\n') + 1;
	if (!/^#{1,3} $/.test(before.slice(start))) return null;
	return before.split('\n').length - 1;
}
