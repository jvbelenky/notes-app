import { boardToDoc, parseBoard, richToSeed, seedContent } from './board';
import { fromPlain, losses, parseDoc, toPlain, type Loss } from './rich';
import type { Note, NoteType } from './types';

/** A note's content as type `to`, and what that conversion drops. */
export function convertContent(
	n: Pick<Note, 'type' | 'content'>,
	to: NoteType,
	opts: { sizes?: (id: string) => { w: number; h: number } | undefined } = {}
): { content: string; losses: Loss[] } {
	if (n.type === to) return { content: n.content, losses: [] };
	if (n.type === 'plain' && to === 'rich')
		return { content: JSON.stringify(fromPlain(n.content)), losses: [] };
	if (n.type === 'rich' && to === 'plain') {
		const doc = parseDoc(n.content);
		return { content: toPlain(doc), losses: losses(doc) };
	}
	if (to === 'whiteboard' && (n.type === 'plain' || n.type === 'rich')) {
		const doc = n.type === 'plain' ? fromPlain(n.content) : parseDoc(n.content);
		return { content: seedContent(richToSeed(doc, undefined, opts.sizes)), losses: [] };
	}
	if (n.type === 'whiteboard' && (to === 'plain' || to === 'rich')) {
		const b = parseBoard(n.content);
		if (b.form === 'bad') throw new Error('this board cannot be read');
		const { doc, drawings, positions, dropped, formatting } = boardToDoc(b);
		const flat: Loss[] = [
			...(drawings ? ['drawings' as const] : []),
			...(positions ? ['positions' as const] : [])
		];
		const lost = (l: Loss[]) => {
			const out: Loss[] = [...l];
			if (formatting && !out.includes('formatting')) out.unshift('formatting');
			if (dropped && !out.includes('images')) out.unshift('images');
			return LOSS_ORDER.filter((x) => out.includes(x));
		};
		if (to === 'rich') return { content: JSON.stringify(doc), losses: lost(flat) };
		const l = lost(losses(doc));
		return {
			content: toPlain(doc),
			losses: [...l, ...flat]
		};
	}
	throw new Error(`no conversion from ${n.type} to ${to}`);
}

const LOSS_ORDER: Loss[] = ['images', 'formatting', 'drawings', 'positions'];

export function lossText(to: NoteType, l: Loss[]): string {
	const what = LOSS_ORDER.filter((x) => l.includes(x));
	const list =
		what.length > 1 ? `${what.slice(0, -1).join(', ')} and ${what[what.length - 1]}` : what[0];
	return `${to === 'rich' ? 'Rich' : 'Plain'} text drops ${list}`;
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
