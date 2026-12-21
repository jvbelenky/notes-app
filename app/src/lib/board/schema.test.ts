import { expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { tipTapDefaultExtensions } from 'tldraw';
import { RICH_MARKS, TL_MARKS, TL_NODES, seedContent } from '../model/board';
import { richSchema } from '../rich/editor';
import { convertContent } from '../model/convert';

it('TL_NODES and TL_MARKS are what tldraw registers', () => {
	const s = getSchema(tipTapDefaultExtensions);
	expect([...TL_NODES].sort()).toEqual(Object.keys(s.nodes).sort());
	expect([...TL_MARKS].sort()).toEqual(Object.keys(s.marks).sort());
});

it('RICH_MARKS are what the rich editor registers', () => {
	expect([...RICH_MARKS].sort()).toEqual(Object.keys(richSchema.marks).sort());
});

it('a board with every mark tldraw has converts to a rich doc the editor reads', () => {
	const marks = [...TL_MARKS].map((type) =>
		type === 'link' ? { type, attrs: { href: 'https://x' } } : { type }
	);
	const content = seedContent([
		{
			kind: 'text',
			doc: {
				type: 'doc',
				content: [
					{ type: 'heading', attrs: { level: 6 }, content: [{ type: 'text', text: 'h' }] },
					{ type: 'paragraph', content: [{ type: 'text', text: 'all', marks }] }
				]
			},
			x: 0,
			y: 0,
			w: 300
		}
	]);
	const r = convertContent({ type: 'whiteboard', content }, 'rich');
	expect(() => richSchema.nodeFromJSON(JSON.parse(r.content)).check()).not.toThrow();
	expect(r.losses).toContain('formatting');
});
