import { describe, expect, it } from 'vitest';
import { claudeCopy, copyKey } from './copy';
import { newNote } from '../model/edits';
import { fromPlain, imageNode } from '../model/rich';
import { seedContent } from '../model/board';
import { snippet } from '../model/search';
import type { Note, Tag } from '../model/types';

const mk = (over: Partial<Note>): Note => ({ ...newNote('n1', 1), ...over });
const tag = (id: string, name: string, parent: string | null = null): Tag => ({
	id,
	name,
	color: '#000',
	parent,
	group: false,
	order: 0,
	x: null,
	y: null,
	changedAt: 0
});

describe('claudeCopy', () => {
	it('rich copy is markdown with numbered images', () => {
		const doc = {
			type: 'doc',
			content: [
				{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Hi' }] },
				imageNode('a'),
				{ type: 'paragraph', content: [{ type: 'text', text: 'between' }] },
				imageNode('b'),
				imageNode('a')
			]
		};
		const c = claudeCopy(mk({ type: 'rich', title: 'T', content: JSON.stringify(doc) }), []);
		expect(c.kind).toBe('rich');
		expect(c.title).toBe('T');
		expect(c.body).toBe('# Hi\n\n[image 1]\n\nbetween\n\n[image 2]\n\n[image 1]');
		expect(c.imageIds).toEqual(['a', 'b']);
	});

	it('plain copy is the text', () => {
		const c = claudeCopy(mk({ content: 'just text\nmore' }), []);
		expect(c).toEqual({
			kind: 'plain',
			title: 'just text more',
			body: 'just text\nmore',
			tags: [],
			imageIds: []
		});
	});

	it('an untitled note is named by the snippet the notes list shows', () => {
		const rich = mk({
			type: 'rich',
			title: '  ',
			content: JSON.stringify(fromPlain('# Plan\nthe rest'))
		});
		expect(claudeCopy(rich, []).title).toBe(snippet(rich));
		expect(claudeCopy(rich, []).title).toBe('Plan the rest');
		expect(claudeCopy(mk({ title: 'Named', content: 'x' }), []).title).toBe('Named');
	});

	it('board copy is its text in reading order', () => {
		const content = seedContent([
			{ kind: 'text', doc: fromPlain('second'), x: 0, y: 200, w: 480 },
			{ kind: 'text', doc: fromPlain('first'), x: 0, y: 0, w: 480 },
			{ kind: 'image', src: 'img:z', x: 500, y: 0, w: 10, h: 10 }
		]);
		const c = claudeCopy(mk({ type: 'whiteboard', content }), []);
		expect(c.kind).toBe('board');
		expect(c.body).toBe('first\nsecond');
		expect(c.imageIds).toEqual([]);
	});

	it('tags are flattened paths', () => {
		const tags = [tag('p', 'Work'), tag('c', 'Plans', 'p'), tag('o', 'Other')];
		const c = claudeCopy(mk({ tags: ['c', 'o', 'missing'] }), tags);
		expect(c.tags).toEqual(['Work/Plans', 'Other']);
	});

	it('copyKey changes with the copy', () => {
		const a = claudeCopy(mk({ content: 'a' }), []);
		expect(copyKey(a)).toBe(copyKey(claudeCopy(mk({ content: 'a' }), [])));
		expect(copyKey(a)).not.toBe(copyKey(claudeCopy(mk({ content: 'b' }), [])));
	});

	it("a board's copyKey changes when its shapes move, not only its text", () => {
		const at = (x: number) =>
			mk({
				type: 'whiteboard',
				content: seedContent([{ kind: 'text', doc: fromPlain('same'), x, y: 0, w: 200 }])
			});
		expect(copyKey(claudeCopy(at(0), []))).toBe(copyKey(claudeCopy(at(0), [])));
		expect(copyKey(claudeCopy(at(0), []))).not.toBe(copyKey(claudeCopy(at(300), [])));
	});
});
