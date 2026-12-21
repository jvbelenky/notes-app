import { describe, expect, it } from 'vitest';
import { byEdited, byOrder, listNotes, search, snippet } from './search';
import { newNote } from './edits';
import type { Note, Tag } from './types';

const mk = (id: string, over: Partial<Note> = {}): Note => ({
	...newNote(id, 1),
	content: 'hello world',
	...over
});
const tags: Tag[] = [
	{
		id: 't1',
		name: 'Garden',
		color: 'green',
		parent: null,
		group: false,
		order: 0,
		x: null,
		y: null,
		changedAt: 0
	}
];

describe('search', () => {
	it('search finds board text', () => {
		const content = JSON.stringify({
			board: 1,
			seed: [
				{
					kind: 'text',
					doc: {
						type: 'doc',
						content: [{ type: 'paragraph', content: [{ type: 'text', text: 'wifi password' }] }]
					},
					x: 0,
					y: 0,
					w: 480
				}
			]
		});
		const n = mk('b', { type: 'whiteboard', content });
		expect(search([n], tags, 'wifi').live.map((x) => x.id)).toEqual(['b']);
		expect(snippet(n)).toBe('wifi password');
	});

	it('sorts into live / archived, drops trashed, blank and deleted', () => {
		const notes = [
			mk('live', { editedAt: 1 }),
			mk('arch', { archived: true }),
			mk('trash', { trashedAt: 5 }),
			mk('blank', { content: '' }),
			mk('gone', { deleted: true })
		];
		const r = search(notes, tags, 'HELLO');
		expect(r.live.map((n) => n.id)).toEqual(['live']);
		expect(r.archived.map((n) => n.id)).toEqual(['arch']);
	});

	it('matches title and tag names, newest edit first', () => {
		const notes = [
			mk('a', { content: 'x', tags: ['t1'], editedAt: 1 }),
			mk('b', { content: 'x', title: 'my garden', editedAt: 2 }),
			mk('c', { content: 'x', editedAt: 3 })
		];
		expect(search(notes, tags, 'garden').live.map((n) => n.id)).toEqual(['b', 'a']);
	});

	it('a query for an umbrella finds notes tagged anywhere inside it', () => {
		const nested: Tag[] = [
			{ ...tags[0], id: 'u', name: 'illuminate' },
			{ ...tags[0], id: 'e', name: 'export', parent: 'u' },
			{ ...tags[0], id: 'p', name: 'pdf', parent: 'e' }
		];
		const notes = [mk('a', { content: 'x', tags: ['p'] }), mk('b', { content: 'x' })];
		expect(search(notes, nested, 'illuminate').live.map((n) => n.id)).toEqual(['a']);
		expect(search(notes, nested, 'export').live.map((n) => n.id)).toEqual(['a']);
		expect(search(notes, nested, 'pdf').live.map((n) => n.id)).toEqual(['a']);
	});

	it('empty query returns nothing', () => {
		expect(search([mk('a')], tags, '  ')).toEqual({ live: [], archived: [] });
	});

	it('listNotes filters by place and tags', () => {
		const notes = [
			mk('a', { tags: ['t1'] }),
			mk('b'),
			mk('c', { archived: true }),
			mk('d', { content: '' })
		];
		expect(listNotes(notes, { place: 'live' }).map((n) => n.id)).toEqual(['a', 'b']);
		expect(listNotes(notes, { place: 'live', tagIds: ['t1'] }).map((n) => n.id)).toEqual(['a']);
		expect(listNotes(notes, { place: 'archived' }).map((n) => n.id)).toEqual(['c']);
	});

	it('sorters are descending', () => {
		const a = mk('a', { editedAt: 1, order: 5 });
		const b = mk('b', { editedAt: 2, order: 3 });
		expect([a, b].sort(byEdited).map((n) => n.id)).toEqual(['b', 'a']);
		expect([a, b].sort(byOrder).map((n) => n.id)).toEqual(['a', 'b']);
	});

	it('reads rich notes as text', () => {
		const content = JSON.stringify({
			type: 'doc',
			content: [
				{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Beans' }] }
			]
		});
		const n = mk('r', { type: 'rich', content });
		expect(snippet(n)).toBe('Beans');
		expect(search([n], [], 'beans').live).toEqual([n]);
		expect(search([n], [], 'heading').live).toEqual([]);
	});

	it('snippet is bounded and clean', () => {
		expect(snippet(mk('a', { content: 'x'.repeat(1_000_000) })).length).toBeLessThanOrEqual(140);
		expect(snippet(mk('a', { content: '# Title\n\n## Sub   text\nmore' }))).toBe(
			'Title Sub text more'
		);
	});
});
