import { describe, expect, it } from 'vitest';
import {
	boardImages,
	boardText,
	forBoardText,
	gridOf,
	isFreeDrop,
	parseBoard,
	readingOrder,
	richToSeed,
	seedContent,
	splitParts,
	TL_NODES
} from './board';
import { textOf, noteImages } from './text';
import { fromPlain, toPlain, type PMNode } from './rich';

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
	it('reads the asset: form tldraw stores an image as', () => {
		const c = docBoard([
			shape('i', 'image', 0, 0, { assetId: 'asset:1', w: 50, h: 40 }),
			{ id: 'asset:1', typeName: 'asset', props: { src: 'asset:img:b' } } as never
		]);
		expect(parseBoard(c).items[0].src).toBe('img:b');
		expect(boardImages(c)).toEqual(['b']);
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

describe('forBoardText', () => {
	const t = (text: string, marks?: { type: string }[]) => ({
		type: 'text',
		text,
		...(marks ? { marks } : {})
	});
	const p = (...content: object[]) => ({ type: 'paragraph', content });
	const d = (...content: object[]) => ({ type: 'doc', content }) as PMNode;
	const mixed = d(
		{ type: 'heading', attrs: { level: 2 }, content: [t('Head')] },
		p(t('bold', [{ type: 'bold' }]), t(' and '), t('gone', [{ type: 'unknownMark' }])),
		{ type: 'blockquote', content: [p(t('q'))] },
		{
			type: 'taskList',
			content: [{ type: 'taskItem', attrs: { checked: true }, content: [p(t('a'))] }]
		},
		{ type: 'codeBlock', content: [t('x = 1\ny = 2')] },
		{ type: 'horizontalRule' },
		{ type: 'image', attrs: { src: 'img:z' } },
		p(t('see'), { type: 'footnoteRef', attrs: { id: 'f1' } }),
		{
			type: 'footnotes',
			content: [{ type: 'footnote', attrs: { id: 'f1' }, content: [p(t('note'))] }]
		}
	);
	const texts = (n: PMNode) => (n.content ?? []).map((c) => toPlain(d(c)));

	it('keeps what tldraw shows', () => {
		const out = forBoardText(mixed);
		expect(out.content![0]).toEqual(mixed.content![0]);
		expect(out.content![1].content![0]).toEqual(t('bold', [{ type: 'bold' }]));
		expect(out.content![1].content![2]).toEqual(t('gone'));
		// tldraw 5.7.0 has task lists
		expect(out.content!.find((n) => n.type === 'taskList')).toEqual(mixed.content![3]);
	});
	it('flattens the rest', () => {
		const out = forBoardText(mixed);
		for (const n of out.content!) expect([...TL_NODES]).toContain(n.type);
		const all = texts(out);
		expect(all).toContain('> q');
		expect(all).toContain('x = 1');
		expect(all).toContain('y = 2');
		expect(all).toContain('---');
		expect(all).toContain('see[1]');
		expect(all.at(-1)).toBe('[1] note');
		expect(JSON.stringify(out)).not.toContain('img:z');
		const code = out.content!.find((n) => toPlain(d(n)) === 'x = 1')!;
		expect(code.content![0].marks).toEqual([{ type: 'code' }]);
	});
	it('upgrade loses no text', () => {
		const got = toPlain(forBoardText(mixed));
		for (const line of toPlain(mixed).split('\n').filter(Boolean)) expect(got).toContain(line);
	});
});

describe('boardText', () => {
	it('survives a malformed card', () => {
		// nested deep enough that walking it overflows the stack
		const N = 50_000;
		const rich =
			'{"type":"doc","content":[' +
			'{"type":"x","content":['.repeat(N) +
			'{"type":"text","text":"a"}' +
			']}'.repeat(N) +
			']}';
		const c = `{"board":1,"doc":{"schema":{},"store":{"shape:t":{"id":"shape:t","typeName":"shape","type":"text","x":0,"y":0,"parentId":"page:p","props":{"richText":${rich}}},"shape:u":${JSON.stringify(shape('u', 'text', 0, 99, { richText: rt('fine') }))}}}}`;
		expect(boardText(c)).toContain('fine');
	});
});

describe('richToSeed', () => {
	const imgN = (id: string) => ({ type: 'image', attrs: { src: `img:${id}` } });
	const d = { type: 'doc', content: [imgN('a'), imgN('b'), imgN('c')] };

	it('an empty doc gives nothing', () => {
		expect(richToSeed({ type: 'doc', content: [{ type: 'paragraph' }] })).toEqual([]);
	});

	it('the placed image goes at its height and the rest stack without it', () => {
		const items = richToSeed(d, { src: 'img:b', y: 700 });
		expect(items.map((i) => (i.kind === 'image' ? [i.src, i.x, i.y] : null))).toEqual([
			['img:a', 520, 0],
			['img:c', 520, 264],
			['img:b', 520, 700]
		]);
	});

	it('a size lookup gives images their natural aspect at 320 wide', () => {
		const sizes = (id: string) => (id === 'a' ? { w: 640, h: 160 } : undefined);
		const items = richToSeed(d, undefined, sizes);
		expect(items.map((i) => (i.kind === 'image' ? [i.src, i.y, i.w, i.h] : null))).toEqual([
			['img:a', 0, 320, 80],
			['img:b', 104, 320, 240],
			['img:c', 368, 320, 240]
		]);
	});
});

describe('isFreeDrop', () => {
	it('is beside the block, 96 px past its content and inside the column', () => {
		expect(isFreeDrop(300, 900, 396)).toBe(true);
		expect(isFreeDrop(300, 900, 395)).toBe(false);
		expect(isFreeDrop(300, 900, 900)).toBe(true);
		expect(isFreeDrop(300, 900, 901)).toBe(false);
	});
});

describe('splitParts', () => {
	const p = (text: string): PMNode =>
		text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' };
	const h = (text: string): PMNode => ({
		type: 'heading',
		attrs: { level: 1 },
		content: [{ type: 'text', text }]
	});
	const d = (...content: PMNode[]): PMNode => ({ type: 'doc', content });
	const li = (text: string): PMNode => ({ type: 'listItem', content: [p(text)] });

	it('splitParts by headings', () => {
		const parts = splitParts(d(p('intro'), h('A'), p('a1'), h('B')));
		expect(parts.map((x) => toPlain(x))).toEqual(['intro', '# A\na1', '# B']);
		expect(parts[1].content?.[0].type).toBe('heading');
	});

	it('splitParts by lines', () => {
		const parts = splitParts(
			d(p('x'), p(''), p('y'), { type: 'bulletList', content: [li('z1'), li('z2')] })
		);
		expect(parts.map((x) => toPlain(x))).toEqual(['x', 'y', 'z1', 'z2']);
	});

	it('one line does not split', () => {
		const one = d(p('only'));
		expect(splitParts(one)).toEqual([one]);
	});
});

describe('gridOf', () => {
	it('lays five cards out in three columns', () => {
		const sizes = Array.from({ length: 5 }, () => ({ w: 100, h: 50 }));
		expect(gridOf(sizes, { x: 10, y: 10 })).toEqual([
			{ x: 10, y: 10 },
			{ x: 134, y: 10 },
			{ x: 258, y: 10 },
			{ x: 10, y: 84 },
			{ x: 134, y: 84 }
		]);
	});

	it('columns take the widest card and rows the tallest', () => {
		const out = gridOf(
			[
				{ w: 100, h: 20 },
				{ w: 50, h: 80 },
				{ w: 200, h: 10 },
				{ w: 10, h: 10 }
			],
			{ x: 0, y: 0 }
		);
		expect(out).toEqual([
			{ x: 0, y: 0 },
			{ x: 224, y: 0 },
			{ x: 0, y: 104 },
			{ x: 224, y: 104 }
		]);
	});
});
