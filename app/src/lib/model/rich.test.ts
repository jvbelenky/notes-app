import { describe, expect, it } from 'vitest';
import { isBlank } from './lifecycle';
import { search } from './search';
import { newNote } from './edits';
import {
	docJson,
	fromPlain,
	headingsOf,
	imagesOf,
	losses,
	parseDoc,
	toMarkdown,
	toPlain,
	type PMNode
} from './rich';
import { textOf } from './text';

const t = (text: string, marks?: PMNode['marks']): PMNode => ({ type: 'text', text, marks });
const p = (...content: PMNode[]): PMNode => ({ type: 'paragraph', content });
const doc = (...content: PMNode[]): PMNode => ({ type: 'doc', content });
const link = (href: string) => [{ type: 'link', attrs: { href } }];
const img = (id: string): PMNode => ({ type: 'image', attrs: { src: `img:${id}` } });
const item = (type: string, ...content: PMNode[]): PMNode => ({ type, content });
const styled = p(
	t('Hi', [{ type: 'bold' }, { type: 'italic' }]),
	t(' '),
	t('site', link('https://x.y'))
);
const noted = doc(
	p(t('a'), { type: 'footnoteRef', attrs: { id: 'f2' } }, t(' b'), {
		type: 'footnoteRef',
		attrs: { id: 'f1' }
	}),
	{
		type: 'footnotes',
		content: [
			{ type: 'footnote', attrs: { id: 'f1' }, content: [p(t('note for f1'))] },
			{ type: 'footnote', attrs: { id: 'f2' }, content: [p(t('note for f2'))] }
		]
	}
);

describe('fromPlain', () => {
	it('makes headings and paragraphs', () => {
		expect(fromPlain('# Title\nbody\n\n## Sub').content).toEqual([
			{ type: 'heading', attrs: { level: 1 }, content: [t('Title')] },
			p(t('body')),
			{ type: 'paragraph' },
			{ type: 'heading', attrs: { level: 2 }, content: [t('Sub')] }
		]);
	});
	it('leaves four hashes and a missing space alone', () => {
		expect(fromPlain('#### x\n#nospace').content!.map((n) => n.type)).toEqual([
			'paragraph',
			'paragraph'
		]);
	});
	it('round-trips through toPlain', () => {
		expect(toPlain(fromPlain('# A\nb\n\n### C'))).toBe('# A\nb\n\n### C');
	});
});

describe('toPlain', () => {
	it('drops marks and spells out links', () => {
		expect(toPlain(doc(styled))).toBe('Hi site (https://x.y)');
	});
	it('keeps a link that is its own text', () => {
		expect(toPlain(doc(p(t('https://x.y', link('https://x.y')))))).toBe('https://x.y');
	});
	it('numbers from start', () => {
		const list = {
			type: 'orderedList',
			attrs: { start: 3 },
			content: [item('listItem', p(t('a'))), item('listItem', p(t('b')))]
		};
		expect(toPlain(doc(list))).toBe('3. a\n4. b');
	});
	it('marks tasks', () => {
		const list = item(
			'taskList',
			{ type: 'taskItem', attrs: { checked: true }, content: [p(t('done'))] },
			{ type: 'taskItem', attrs: { checked: false }, content: [p(t('todo'))] }
		);
		expect(toPlain(doc(list))).toBe('- [x] done\n- [ ] todo');
	});
	it('indents nested lists', () => {
		const list = item(
			'bulletList',
			item('listItem', p(t('a')), item('bulletList', item('listItem', p(t('b')))))
		);
		expect(toPlain(doc(list))).toBe('- a\n  - b');
	});
	it('quotes, divides', () => {
		expect(
			toPlain(doc(item('blockquote', p(t('q1')), p(t('q2'))), { type: 'horizontalRule' }))
		).toBe('> q1\n> q2\n---');
	});
	it('numbers footnotes by reference order', () => {
		expect(toPlain(noted)).toBe('a[1] b[2]\n\n[1] note for f2\n[2] note for f1');
	});
	it('leaves out footnotes nobody refers to', () => {
		const d = doc(p(t('a')), {
			type: 'footnotes',
			content: [{ type: 'footnote', attrs: { id: 'x' }, content: [p(t('lost'))] }]
		});
		expect(toPlain(d)).toBe('a');
	});
	it('keeps code as is and breaks lines', () => {
		const code = { type: 'codeBlock', content: [t('a\n  b')] };
		expect(toPlain(doc(code, p(t('x'), { type: 'hardBreak' }, t('y'))))).toBe('a\n  b\nx\ny');
	});
	it('drops images', () => {
		expect(toPlain(doc(p(t('a'), img('i'))))).toBe('a');
	});
});

describe('toMarkdown', () => {
	it('keeps marks', () => {
		expect(toMarkdown(doc(styled))).toBe('***Hi*** [site](https://x.y)');
		expect(toMarkdown(doc(p(t('s', [{ type: 'strike' }]), t('c', [{ type: 'code' }]))))).toBe(
			'~~s~~`c`'
		);
	});
	it('fences code', () => {
		const code = { type: 'codeBlock', attrs: { language: 'sh' }, content: [t('ls')] };
		expect(toMarkdown(doc(code))).toBe('```sh\nls\n```');
	});
	it('separates blocks by a blank line, list items by none', () => {
		expect(toMarkdown(doc(p(t('a')), p(t('b'))))).toBe('a\n\nb');
		const list = item('bulletList', item('listItem', p(t('a'))), item('listItem', p(t('b'))));
		expect(toMarkdown(doc(p(t('x')), list))).toBe('x\n\n- a\n- b');
	});
	it('writes footnotes', () => {
		expect(toMarkdown(noted)).toBe('a[^1] b[^2]\n\n[^1]: note for f2\n[^2]: note for f1');
	});
	it('drops images', () => {
		expect(toMarkdown(doc(p(t('a'), img('i'))))).toBe('a');
	});
});

describe('losses', () => {
	it('reports images, then formatting', () => {
		expect(losses(doc(p(img('a'))))).toEqual(['images']);
		expect(losses(doc(p(t('b', [{ type: 'bold' }]), img('a'))))).toEqual(['images', 'formatting']);
		expect(losses(doc(p(t('l', link('https://x.y')))))).toEqual([]);
	});
});

describe('parseDoc', () => {
	it('falls back to plain text', () => {
		for (const s of ['not json', '{"type":"paragraph"}', '[]', '']) {
			expect(parseDoc(s).type).toBe('doc');
		}
		expect(toPlain(parseDoc('not json'))).toBe('not json');
		expect(toPlain(parseDoc('[]'))).toBe('[]');
		expect(toPlain(parseDoc('{"type":"paragraph"}'))).toBe('{"type":"paragraph"}');
	});
	it('returns a doc as is', () => {
		const d = doc(p(t('a')));
		expect(parseDoc(JSON.stringify(d))).toEqual(d);
	});
});

describe('textOf', () => {
	it('reads plain, rich and whiteboard notes', () => {
		expect(textOf({ type: 'plain', content: 'x' })).toBe('x');
		const rich = JSON.stringify(doc({ type: 'heading', attrs: { level: 1 }, content: [t('H')] }));
		expect(textOf({ type: 'rich', content: rich })).toBe('# H');
		expect(textOf({ type: 'whiteboard', content: '{"a":1}' })).toBe('{"a":1}');
	});
	it('answers again for content seen before and after many others', () => {
		for (let i = 0; i < 400; i++) textOf({ type: 'rich', content: `n${i}` });
		expect(textOf({ type: 'rich', content: 'n0' })).toBe('n0');
	});
});

describe('imagesOf, headingsOf', () => {
	it('dedupes images in order', () => {
		expect(imagesOf(doc(p(img('a')), p(img('b')), p(img('a'))))).toEqual(['a', 'b']);
	});
	it('lists headings', () => {
		const h = (level: number, s: string): PMNode => ({
			type: 'heading',
			attrs: { level },
			content: [t(s)]
		});
		expect(headingsOf(doc(h(1, 'A'), p(t('x')), h(2, 'B')))).toEqual([
			{ level: 1, text: 'A' },
			{ level: 2, text: 'B' }
		]);
	});
});

describe('content this build cannot read', () => {
	const rich = (content: string) => ({ ...newNote('r', 1), type: 'rich' as const, content });
	it('keeps the text of unknown blocks and inlines', () => {
		const callout = { type: 'callout', content: [p(t('hi'))] };
		const d = doc(callout, p(t('a'), { type: 'mention', content: [t('@b')] }, t('c')));
		expect(toPlain(d)).toBe('hi\na@bc');
		expect(isBlank(rich(JSON.stringify(doc(callout))))).toBe(false);
		expect(toMarkdown(d)).toBe('hi\n\na@bc');
	});
	it('keeps the text of an unknown leaf with text', () => {
		expect(toPlain(doc(p({ type: 'emoji', text: 'x' })))).toBe('x');
	});
	it('does not throw on malformed docs', () => {
		const bad = [
			'{"type":"doc","content":[null,1,"x",{"type":"paragraph","content":[null]}]}',
			'{"type":"doc","content":"x"}'
		];
		for (const content of bad) {
			const n = rich(content);
			expect(() => textOf(n)).not.toThrow();
			expect(() => isBlank(n)).not.toThrow();
			expect(() => search([n], [], 'q')).not.toThrow();
		}
		expect(textOf(rich('{"type":"doc","content":"x"}'))).toBe('');
	});
	it('clamps heading levels the same everywhere', () => {
		const h = { type: 'heading', attrs: { level: 5 }, content: [t('Big')] };
		expect(toPlain(doc(h))).toBe('### Big');
		expect(headingsOf(doc(h))).toEqual([{ level: 3, text: 'Big' }]);
	});
});

describe('docJson', () => {
	it('is the doc for a doc, and null for text or other JSON', () => {
		expect(docJson('{"type":"doc","content":[]}')).toEqual({ type: 'doc', content: [] });
		expect(docJson('not json')).toBe(null);
		expect(docJson('{"x":1}')).toBe(null);
		expect(docJson('')).toBe(null);
	});
});
