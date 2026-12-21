import { describe, expect, it } from 'vitest';
import { convertContent, lossText, promotesAt } from './convert';
import { parseBoard, seedContent, type SeedItem } from './board';
import { fromPlain, toPlain, type PMNode } from './rich';

const txt = (text: string, marks?: { type: string }[]): PMNode => ({
	type: 'paragraph',
	content: [{ type: 'text', text, ...(marks ? { marks } : {}) }]
});
const card = (text: string, x: number, y: number, marks?: { type: string }[]): SeedItem => ({
	kind: 'text',
	doc: { type: 'doc', content: [txt(text, marks)] },
	x,
	y,
	w: 300
});
const img = (id: string, x: number, y: number): SeedItem => ({
	kind: 'image',
	src: `img:${id}`,
	x,
	y,
	w: 320,
	h: 240
});
const imgNode = (id: string): PMNode => ({ type: 'image', attrs: { src: `img:${id}` } });
const doc = (...content: PMNode[]) => JSON.stringify({ type: 'doc', content });
const arrow = (x: number, y: number) =>
	JSON.stringify({
		board: 1,
		doc: {
			store: {
				'shape:a': { typeName: 'shape', id: 'shape:a', type: 'arrow', x, y, props: {} }
			}
		}
	});

describe('convertContent', () => {
	it('plain to rich and back', () => {
		const rich = convertContent({ type: 'plain', content: '# A\nb' }, 'rich');
		expect(rich.losses).toEqual([]);
		expect(JSON.parse(rich.content).type).toBe('doc');
		expect(convertContent({ type: 'rich', content: rich.content }, 'plain')).toEqual({
			content: '# A\nb',
			losses: []
		});
	});

	it('same type keeps the content', () => {
		expect(convertContent({ type: 'rich', content: 'x' }, 'rich')).toEqual({
			content: 'x',
			losses: []
		});
	});

	it('rich to plain names what it drops', () => {
		const content = JSON.stringify({
			type: 'doc',
			content: [
				{ type: 'paragraph', content: [{ type: 'text', text: 'b', marks: [{ type: 'bold' }] }] }
			]
		});
		expect(convertContent({ type: 'rich', content }, 'plain')).toEqual({
			content: 'b',
			losses: ['formatting']
		});
	});

	it('rich that is not a doc gives its text', () => {
		expect(convertContent({ type: 'rich', content: '{broken\n# x' }, 'plain').content).toBe(
			'{broken\n# x'
		);
	});
});

describe('boards', () => {
	it('plain to board is one text card', () => {
		const r = convertContent({ type: 'plain', content: 'a\n# B' }, 'whiteboard');
		expect(r.losses).toEqual([]);
		const b = parseBoard(r.content);
		expect(b.form).toBe('seed');
		expect(b.items).toHaveLength(1);
		expect(b.items[0]).toMatchObject({ kind: 'text', x: 0, y: 0, w: 480 });
		expect(toPlain(b.items[0].doc!)).toBe('a\n# B');
	});

	it('rich to board puts images in a column', () => {
		const content = doc(txt('hi'), imgNode('p'), imgNode('q'));
		const b = parseBoard(convertContent({ type: 'rich', content }, 'whiteboard').content);
		const images = b.items.filter((i) => i.kind === 'image');
		expect(images.map((i) => [i.src, i.x, i.y, i.w])).toEqual([
			['img:p', 520, 0, 320],
			['img:q', 520, 264, 320]
		]);
	});

	it('board to rich in reading order', () => {
		const content = seedContent([card('B', 300, 0), card('A', 0, 0), img('x', 0, 400)]);
		const r = convertContent({ type: 'whiteboard', content }, 'rich');
		expect(r.losses).toEqual(['positions']);
		const d = JSON.parse(r.content);
		expect(d.content.map((n: PMNode) => n.type)).toEqual(['paragraph', 'paragraph', 'image']);
		expect(toPlain(d)).toBe('A\nB');
		expect(d.content[2].attrs.src).toBe('img:x');
	});

	it('board to plain names everything', () => {
		const withArrow = JSON.parse(arrow(0, 600));
		const both = {
			board: 1,
			doc: {
				store: {
					...withArrow.doc.store,
					'shape:t': {
						typeName: 'shape',
						id: 'shape:t',
						type: 'text',
						x: 0,
						y: 0,
						props: {
							w: 100,
							richText: { type: 'doc', content: [txt('b', [{ type: 'bold' }])] }
						}
					},
					'shape:i': {
						typeName: 'shape',
						id: 'shape:i',
						type: 'image',
						x: 0,
						y: 300,
						props: { w: 100, h: 100, assetId: 'asset:i' }
					},
					'asset:i': { props: { src: 'asset:img:x' } }
				}
			}
		};
		const r = convertContent({ type: 'whiteboard', content: JSON.stringify(both) }, 'plain');
		expect(r.losses).toEqual(['images', 'formatting', 'drawings', 'positions']);
		expect(r.content).toBe('b');
	});

	it('conversion passes image sizes on', () => {
		const content = doc(imgNode('p'));
		const r = convertContent({ type: 'rich', content }, 'whiteboard', {
			sizes: () => ({ w: 100, h: 50 })
		});
		expect(parseBoard(r.content).items[0]).toMatchObject({ w: 320, h: 160 });
	});

	it('dropped images and damaged cards are named', () => {
		const foreign = JSON.stringify({
			board: 1,
			doc: {
				store: {
					'shape:i': {
						typeName: 'shape',
						id: 'shape:i',
						type: 'image',
						x: 0,
						y: 0,
						props: { w: 1, h: 1, assetId: 'asset:i' }
					},
					'asset:i': { props: { src: 'https://x/y.png' } }
				}
			}
		});
		expect(convertContent({ type: 'whiteboard', content: foreign }, 'rich').losses).toEqual([
			'images'
		]);
	});

	it('empty cards do not make positions', () => {
		const content = seedContent([card('only', 0, 0), card('', 400, 0)]);
		expect(convertContent({ type: 'whiteboard', content }, 'rich').losses).toEqual([]);
	});

	it('one card converts without losses', () => {
		const content = seedContent([card('only', 0, 0)]);
		expect(convertContent({ type: 'whiteboard', content }, 'rich').losses).toEqual([]);
		expect(convertContent({ type: 'whiteboard', content }, 'plain')).toEqual({
			content: 'only',
			losses: []
		});
	});

	it('a drawing alone is a drawings loss', () => {
		expect(convertContent({ type: 'whiteboard', content: arrow(0, 0) }, 'rich').losses).toEqual([
			'drawings'
		]);
	});

	it('an unreadable board does not convert', () => {
		expect(() => convertContent({ type: 'whiteboard', content: '{no' }, 'rich')).toThrow();
	});

	it('formatting rich text cannot hold is dropped and named', () => {
		const h5: PMNode = {
			type: 'heading',
			attrs: { level: 5 },
			content: [{ type: 'text', text: 'deep' }]
		};
		const content = seedContent([
			{
				kind: 'text',
				doc: {
					type: 'doc',
					content: [
						h5,
						txt('marked', [{ type: 'highlight' }, { type: 'bold' }]),
						txt('under', [{ type: 'underline' }])
					]
				},
				x: 0,
				y: 0,
				w: 300
			}
		]);
		const r = convertContent({ type: 'whiteboard', content }, 'rich');
		expect(r.losses).toEqual(['formatting']);
		const d = JSON.parse(r.content);
		expect(d.content[0]).toEqual({ ...h5, attrs: { level: 3 } });
		expect(d.content[1].content[0].marks).toEqual([{ type: 'bold' }]);
		expect(d.content[2].content[0]).toEqual({ type: 'text', text: 'under' });
		expect(toPlain(d)).toBe('### deep\nmarked\nunder');
		const p = convertContent({ type: 'whiteboard', content }, 'plain');
		expect(p.losses).toEqual(['formatting']);
	});

	it('rich text it can hold is kept without a loss', () => {
		const content = seedContent([
			card('b', 0, 0, [
				{ type: 'bold' },
				{ type: 'link', attrs: { href: 'https://x' } } as { type: string }
			])
		]);
		expect(convertContent({ type: 'whiteboard', content }, 'rich').losses).toEqual([]);
	});

	it('plain text and an empty board', () => {
		expect(
			parseBoard(convertContent({ type: 'plain', content: '' }, 'whiteboard').content).items
		).toEqual([]);
		expect(fromPlain('').type).toBe('doc');
	});
});

it('lossText', () => {
	expect(lossText('plain', ['images'])).toBe('Plain text drops images');
	expect(lossText('plain', ['formatting'])).toBe('Plain text drops formatting');
	expect(lossText('plain', ['images', 'formatting'])).toBe(
		'Plain text drops images and formatting'
	);
	expect(lossText('rich', ['drawings', 'positions'])).toBe(
		'Rich text drops drawings and positions'
	);
	expect(lossText('plain', ['images', 'formatting', 'drawings', 'positions'])).toBe(
		'Plain text drops images, formatting, drawings and positions'
	);
});

describe('promotesAt', () => {
	it('a space typed after # starts a heading', () => {
		expect(promotesAt('# ', 2, 'insertText', ' ')).toBe(0);
		expect(promotesAt('x\n## ', 5, 'insertText', ' ')).toBe(1);
		expect(promotesAt('x\n### \ny', 6, 'insertText', ' ')).toBe(1);
	});

	it('anything else stays plain', () => {
		expect(promotesAt('#### ', 5, 'insertText', ' ')).toBe(null);
		expect(promotesAt('a # ', 4, 'insertText', ' ')).toBe(null);
		expect(promotesAt('# ', 2, 'insertFromPaste', ' ')).toBe(null);
		expect(promotesAt('# ', 2, 'insertFromPaste', null)).toBe(null);
		expect(promotesAt('#a', 2, 'insertText', 'a')).toBe(null);
		expect(promotesAt('# x', 2, 'insertText', ' ')).toBe(0);
	});
});
