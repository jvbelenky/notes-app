import { describe, expect, it } from 'vitest';
import { applyItem, boardReply, takenBack, type InboxItem } from './apply';
import { newNote } from '../model/edits';
import { parseBoard } from '../model/board';
import { boardText } from '../model/board';
import { fromPlain, toPlain } from '../model/rich';
import type { Note } from '../model/types';

const mk = (over: Partial<Note> = {}): Note => ({
	...newNote('n1', 100),
	forClaude: true,
	...over
});
const item = (over: Partial<InboxItem> = {}): InboxItem => ({
	id: 'i1',
	kind: 'reply',
	noteId: 'n1',
	payload: {},
	createdAt: 1000,
	...over
});
const NOW = 5000;

const rec = (id: string, x: number, y: number, props: object = {}) => ({
	id: `shape:${id}`,
	typeName: 'shape',
	type: 'geo',
	x,
	y,
	parentId: 'page:p',
	index: 'a1',
	props
});
const docBoard = (shapes: ReturnType<typeof rec>[]) =>
	JSON.stringify({
		board: 1,
		doc: {
			store: {
				'page:p': { id: 'page:p', typeName: 'page' },
				...Object.fromEntries(shapes.map((s) => [s.id, s]))
			},
			schema: {}
		}
	});

describe('reply', () => {
	it('reply appends a Claude paragraph (plain)', () => {
		const r = applyItem(mk({ content: 'hello' }), item({ payload: { text: 'hi there' } }), NOW);
		expect(r?.patch).toEqual({ content: 'hello\n\nClaude: hi there', editedAt: NOW });
	});

	it('reply appends a Claude paragraph (rich)', () => {
		const note = mk({ type: 'rich', content: JSON.stringify(fromPlain('hello')) });
		const r = applyItem(note, item({ payload: { text: 'hi there' } }), NOW);
		expect(r?.patch?.editedAt).toBe(NOW);
		const doc = JSON.parse(r!.patch!.content!);
		expect(doc.content.at(-1)).toEqual({
			type: 'paragraph',
			content: [{ type: 'text', text: 'Claude: hi there' }]
		});
		expect(toPlain(doc)).toBe('hello\nClaude: hi there');
	});

	it('board reply lands below everything, aligned left', () => {
		const content = docBoard([
			rec('a', 100, 50, { w: 300, h: 100 }),
			rec('b', 40, 400, { w: 100, h: 60 }),
			rec('c', 700, 10, { w: 10, h: 10 })
		]);
		const out = boardReply(content, 'hey');
		const b = parseBoard(out);
		expect(b.form).toBe('doc');
		const made = b.items.find((i) => i.kind === 'note')!;
		expect(made.x).toBe(40);
		// lowest bottom is 460; one sticky height (200) below
		expect(made.y).toBe(660);
		expect(boardText(out)).toBe('Claude: hey');
		const store = JSON.parse(out).doc.store;
		const rec2 = store[made.id];
		expect(rec2.parentId).toBe('page:p');
		expect(rec2.props.richText.content[0].content[0].text).toBe('Claude: hey');
		// above the others in z order
		expect(rec2.index > 'a1').toBe(true);
	});

	it('board reply on an empty board lands at 0,0', () => {
		const b = parseBoard(boardReply('', 'hey'));
		expect(b.items).toHaveLength(1);
		expect([b.items[0].x, b.items[0].y]).toEqual([0, 0]);
		expect(boardText(boardReply('', 'hey'))).toBe('Claude: hey');
	});

	it('board reply leaves a damaged board alone', () => {
		expect(boardReply('not json', 'x')).toBe('not json');
	});
});

describe('finish and snooze', () => {
	it('finish archives and unmarks', () => {
		const r = applyItem(mk(), item({ kind: 'finish' }), NOW);
		expect(r?.patch).toEqual({ archived: true, forClaude: false });
	});

	it('finish with a reply is one patch, reply then archive', () => {
		const r = applyItem(
			mk({ content: 'x' }),
			item({ kind: 'finish', payload: { text: 'done' } }),
			NOW
		);
		expect(r?.patch).toEqual({
			content: 'x\n\nClaude: done',
			editedAt: NOW,
			archived: true,
			forClaude: false
		});
	});

	it('snooze sets 09:00 local and keeps snoozeStep', () => {
		const r = applyItem(
			mk({ snoozeStep: 2 }),
			item({ kind: 'snooze', payload: { until: '2027-01-15' } }),
			NOW
		);
		expect(r?.patch).toEqual({
			triage: 'on',
			triageDue: new Date(2027, 0, 15, 9, 0, 0, 0).getTime(),
			snoozeStep: 2,
			forClaude: false
		});
	});

	it('taken back keeps the reply only', () => {
		const it = item({ kind: 'finish', payload: { text: 'done' } });
		const keepsReply = (n: Note) => {
			const r = applyItem(n, it, NOW);
			expect(takenBack(n, it)).toBe(true);
			expect(r?.patch).toEqual({ content: `${n.content}\n\nClaude: done`, editedAt: NOW });
		};
		keepsReply(mk({ content: 'a', forClaude: false }));
		keepsReply(mk({ content: 'b', archived: true }));
		keepsReply(mk({ content: 'c', editedAt: 2000 }));
		const snooze = item({ kind: 'snooze', payload: { until: '2027-01-15' } });
		expect(applyItem(mk({ editedAt: 2000 }), snooze, NOW)).toEqual({});
	});

	it("Claude's own reply is not Vivian's edit", () => {
		const n = mk({ editedAt: 2000 });
		const it = item({ kind: 'finish' });
		expect(takenBack(n, it)).toBe(true);
		expect(takenBack(n, it, 2000)).toBe(false);
		expect(takenBack(n, it, 1500)).toBe(true);
		expect(applyItem(n, it, NOW, 2000)?.patch).toEqual({ archived: true, forClaude: false });
	});
});

describe('missing and create', () => {
	it('deleted note drops everything', () => {
		expect(applyItem(mk({ deleted: true }), item({ payload: { text: 'x' } }), NOW)).toBeNull();
		expect(applyItem(undefined, item({ kind: 'finish' }), NOW)).toBeNull();
	});

	it('create makes a plain note', () => {
		const r = applyItem(
			undefined,
			item({ kind: 'create', noteId: null, payload: { title: 'T', body: 'B' } }),
			NOW
		);
		expect(r).toEqual({ create: { title: 'T', content: 'B' } });
	});
});
