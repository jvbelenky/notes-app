import { describe, expect, it } from 'vitest';
import { boardImages, boardText, parseBoard, readingOrder, seedContent } from './board';
import { textOf, noteImages } from './text';
import { fromPlain } from './rich';

const rt = (text: string) => ({
	type: 'doc',
	content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
});
const docBoard = (records: { id: string }[]) =>
	JSON.stringify({
		board: 1,
		doc: { store: Object.fromEntries(records.map((r) => [r.id, r])), schema: {} }
	});
const shape = (
	id: string,
	type: string,
	x: number,
	y: number,
	props: object = {},
	parentId = 'page:p'
) => ({
	id: `shape:${id}`,
	typeName: 'shape',
	type,
	x,
	y,
	parentId,
	props
});

describe('parseBoard', () => {
	it('reads empty and seed content', () => {
		expect(parseBoard('')).toEqual({ form: 'seed', items: [] });
		const b = parseBoard(
			seedContent([
				{ kind: 'text', doc: fromPlain('hi'), x: 0, y: 0, w: 480 },
				{ kind: 'image', src: 'img:a', x: 520, y: 0, w: 320, h: 240 }
			])
		);
		expect(b.form).toBe('seed');
		expect(b.items.map((i) => [i.id, i.kind])).toEqual([
			['seed:0', 'text'],
			['seed:1', 'image']
		]);
		expect(b.items[1].src).toBe('img:a');
	});
	it('gives bad for anything else', () => {
		for (const c of ['{"x":1}', 'not json', '{"board":2}', '[]'])
			expect(parseBoard(c)).toEqual({ form: 'bad', items: [] });
	});
	it('reads doc shapes at page coordinates', () => {
		const b = parseBoard(
			docBoard([
				shape('f', 'frame', 100, 100, { w: 500, h: 500 }),
				shape('t', 'text', 10, 20, { richText: rt('x'), w: 100 }, 'shape:f')
			])
		);
		expect(b.form).toBe('doc');
		const t = b.items.find((i) => i.id === 'shape:t')!;
		expect([t.kind, t.x, t.y]).toEqual(['text', 110, 120]);
		expect(b.items.find((i) => i.id === 'shape:f')!.kind).toBe('shape');
	});
	it('reads an image shape src from its asset', () => {
		const b = parseBoard(
			docBoard([
				shape('i', 'image', 0, 0, { assetId: 'asset:1', w: 50, h: 40 }),
				{ id: 'asset:1', typeName: 'asset', props: { src: 'img:b' } } as never
			])
		);
		expect(b.items).toHaveLength(1);
		expect(b.items[0]).toMatchObject({ kind: 'image', src: 'img:b', w: 50, h: 40 });
	});
	it('sizes use scale, notes are 200 square, text height by lines', () => {
		const b = parseBoard(
			docBoard([
				shape('n', 'note', 0, 0, { scale: 2, richText: rt('a') }),
				shape('t', 'text', 0, 0, { w: 100, richText: rt('a') })
			])
		);
		const n = b.items.find((i) => i.kind === 'note')!;
		expect([n.w, n.h]).toEqual([400, 400]);
		const t = b.items.find((i) => i.kind === 'text')!;
		expect([t.w, t.h]).toEqual([100, 26]);
	});
});

describe('readingOrder', () => {
	it('groups rows within 24px, left to right', () => {
		const o = readingOrder([
			{ x: 300, y: 0 },
			{ x: 0, y: 10 },
			{ x: 0, y: 200 }
		]);
		expect(o.map((i) => [i.x, i.y])).toEqual([
			[0, 10],
			[300, 0],
			[0, 200]
		]);
	});
	it('separates rows further apart', () => {
		const o = readingOrder([
			{ x: 300, y: 30 },
			{ x: 0, y: 0 }
		]);
		expect(o.map((i) => i.y)).toEqual([0, 30]);
		const p = readingOrder([
			{ x: 50, y: 0 },
			{ x: 0, y: 30 }
		]);
		expect(p.map((i) => i.x)).toEqual([50, 0]);
	});
});

describe('boardText', () => {
	it('reads text, notes and shapes with text in reading order', () => {
		const c = docBoard([
			shape('b', 'text', 300, 0, { richText: rt('B') }),
			shape('a', 'text', 0, 5, { richText: rt('A') }),
			shape('c', 'note', 0, 300, { richText: rt('C') }),
			shape('d', 'geo', 0, 600, { richText: rt('D'), w: 10, h: 10 }),
			shape('e', 'draw', 0, 900)
		]);
		expect(boardText(c)).toBe('A\nB\nC\nD');
	});
	it('gives a bad board as is', () => {
		expect(boardText('{"x":1}')).toBe('{"x":1}');
	});
});

describe('boardImages', () => {
	it('lists image ids deduped', () => {
		const img = (src: string, x: number) => ({ kind: 'image' as const, src, x, y: 0, w: 1, h: 1 });
		expect(boardImages(seedContent([img('img:a', 0), img('img:b', 10), img('img:a', 20)]))).toEqual(
			['a', 'b']
		);
	});
});

describe('text', () => {
	it('reads whiteboard text and images', () => {
		const content = seedContent([{ kind: 'text', doc: fromPlain('hello'), x: 0, y: 0, w: 480 }]);
		expect(textOf({ type: 'whiteboard', content })).toBe('hello');
		expect(noteImages({ type: 'plain', content: 'x' })).toEqual([]);
		expect(noteImages({ type: 'whiteboard', content })).toEqual([]);
	});
});
