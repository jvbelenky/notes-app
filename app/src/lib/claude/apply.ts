import { parseBoard } from '../model/board';
import { answerLetGo, answerSnooze, at9, placeOf } from '../model/lifecycle';
import { docJson, fromPlain, type PMNode } from '../model/rich';
import type { Note } from '../model/types';

export type InboxItem = {
	id: string;
	kind: 'reply' | 'finish' | 'snooze' | 'create';
	noteId: string | null;
	payload: { text?: string; until?: string; title?: string; body?: string };
	createdAt: number;
};

export type Applied = {
	patch?: Partial<Note>;
	create?: { title: string; content: string };
};

/** Height of a tldraw sticky note, and so the gap Claude's reply leaves. */
const STICKY = 200;

/**
 * Whether the note moved on since Claude queued `item`: no longer marked, no longer live, or
 * edited by Vivian after. `claudeEditedAt` is the editedAt Claude's last applied reply gave it:
 * that edit is not hers.
 */
export function takenBack(note: Note, item: InboxItem, claudeEditedAt?: number): boolean {
	return (
		!note.forClaude ||
		placeOf(note) !== 'live' ||
		(note.editedAt > item.createdAt && note.editedAt !== claudeEditedAt)
	);
}

type Rec = Record<string, unknown>;
const isRec = (x: unknown): x is Rec => typeof x === 'object' && x !== null && !Array.isArray(x);

const paragraph = (text: string): PMNode => ({
	type: 'paragraph',
	content: [{ type: 'text', text }]
});

/** A board with Claude's reply as a new sticky note below the lowest shape, left-aligned. */
export function boardReply(content: string, text: string): string {
	const board = parseBoard(content);
	if (board.form === 'bad') return content;
	const x = board.items.length ? Math.min(...board.items.map((i) => i.x)) : 0;
	const y = board.items.length ? Math.max(...board.items.map((i) => i.y + i.h)) + STICKY : 0;
	const body = `Claude: ${text}`;
	const parsed = JSON.parse(content === '' ? '{"board":1,"seed":[]}' : content) as Rec;
	if (board.form === 'seed') {
		// a seed holds only text and images: the reply is a text card
		const seed = Array.isArray(parsed.seed) ? parsed.seed : [];
		return JSON.stringify({
			...parsed,
			seed: [...seed, { kind: 'text', doc: fromPlain(body), x, y, w: 480 }]
		});
	}
	const doc = parsed.doc as Rec;
	const store = doc.store as Rec;
	const records = Object.entries(store).filter(([, r]) => isRec(r));
	const page = records.find(([, r]) => isRec(r) && r.typeName === 'page')?.[0] ?? 'page:page';
	const topIndex = records
		.map(([, r]) => (isRec(r) && r.typeName === 'shape' ? String(r.index ?? '') : ''))
		.reduce((a, b) => (b > a ? b : a), 'a0');
	let id = 'shape:claude-reply';
	for (let n = 2; id in store; n++) id = `shape:claude-reply-${n}`;
	const sticky = {
		id,
		typeName: 'shape',
		type: 'note',
		x,
		y,
		rotation: 0,
		isLocked: false,
		opacity: 1,
		meta: {},
		parentId: page,
		// a character after the highest key sorts above it and keeps the key valid
		index: topIndex + 'V',
		props: {
			color: 'yellow',
			labelColor: 'black',
			size: 'm',
			font: 'draw',
			fontSizeAdjustment: 0,
			align: 'middle',
			verticalAlign: 'middle',
			growY: 0,
			url: '',
			richText: paragraphDoc(body),
			scale: 1,
			textLastEditedBy: null
		}
	};
	return JSON.stringify({ ...parsed, doc: { ...doc, store: { ...store, [id]: sticky } } });
}

const paragraphDoc = (text: string): PMNode => ({ type: 'doc', content: [paragraph(text)] });

/** `note`'s content with Claude's reply added, in its own form. */
function withReply(note: Note, text: string): string {
	if (note.type === 'plain')
		return note.content === '' ? `Claude: ${text}` : `${note.content}\n\nClaude: ${text}`;
	if (note.type === 'whiteboard') return boardReply(note.content, text);
	const doc = docJson(note.content) ?? fromPlain(note.content);
	return JSON.stringify({
		...doc,
		content: [...(doc.content ?? []), paragraph(`Claude: ${text}`)]
	});
}

/** `YYYY-MM-DD` at 09:00 local, or null if it is not a date. */
function morning(until: string | undefined): number | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(until ?? '');
	return m ? at9(new Date(+m[1], +m[2] - 1, +m[3])) : null;
}

/**
 * What an inbox item does to the note, as one patch (or a note to create); null when the note
 * is gone. A reply always lands; finishing and snoozing are skipped once the note is taken back.
 */
export function applyItem(
	note: Note | undefined,
	item: InboxItem,
	now: number,
	claudeEditedAt?: number
): Applied | null {
	if (item.kind === 'create') {
		return { create: { title: item.payload.title ?? '', content: item.payload.body ?? '' } };
	}
	if (!note || note.deleted) return null;
	const taken = takenBack(note, item, claudeEditedAt);
	const patch: Partial<Note> = {};
	const text = item.payload.text;
	if (text) {
		patch.content = withReply(note, text);
		patch.editedAt = now;
	}
	if (!taken && item.kind === 'finish')
		Object.assign(patch, answerLetGo(note), { forClaude: false });
	if (!taken && item.kind === 'snooze') {
		const at = morning(item.payload.until);
		if (at !== null)
			Object.assign(patch, answerSnooze(note, at), {
				snoozeStep: note.snoozeStep,
				forClaude: false
			});
	}
	return Object.keys(patch).length ? { patch } : {};
}
