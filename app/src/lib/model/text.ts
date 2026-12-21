import type { Note } from './types';
import { imagesOf, parseDoc, toPlain } from './rich';
import { boardImages, boardText } from './board';

const MEMO_MAX = 300;
const memo = new Map<string, string>();

/** A note's text as plain lines: what search, counts and previews read. */
export function textOf(n: Pick<Note, 'type' | 'content'>): string {
	if (n.type === 'plain') return n.content;
	const key = `${n.type}:${n.content}`;
	const hit = memo.get(key);
	if (hit !== undefined) return hit;
	let text: string;
	try {
		text = n.type === 'rich' ? toPlain(parseDoc(n.content)) : boardText(n.content);
	} catch {
		return n.content;
	}
	if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value!);
	memo.set(key, text);
	return text;
}

/** The image ids a note shows. */
export function noteImages(n: Pick<Note, 'type' | 'content'>): string[] {
	if (n.type === 'rich') return imagesOf(parseDoc(n.content));
	if (n.type === 'whiteboard') return boardImages(n.content);
	return [];
}
