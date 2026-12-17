import { afterEach, expect, it } from 'vitest';
import { TextSelection } from '@tiptap/pm/state';
import { CLEANUPS } from '../model/cleanups';
import { createRichEditor, transform, type RichEditor } from './editor';

type J = Record<string, unknown>;
const t = (text: string, marks?: string[]): J =>
	marks ? { type: 'text', text, marks: marks.map((m) => ({ type: m })) } : { type: 'text', text };
const p = (...content: J[]): J =>
	content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
const li = (...content: J[]): J => ({ type: 'listItem', content: [p(...content)] });
const ul = (...items: J[]): J => ({ type: 'bulletList', content: items });
const ref = (id: string): J => ({ type: 'footnoteRef', attrs: { id } });
const notes = (...ids: string[]): J => ({
	type: 'footnotes',
	content: ids.map((id) => ({ type: 'footnote', attrs: { id }, content: [p(t('note ' + id))] }))
});
const br: J = { type: 'hardBreak' };

let open: RichEditor | null = null;
afterEach(() => {
	open?.destroy();
	open = null;
	document.body.innerHTML = '';
});

function make(...content: J[]): RichEditor {
	const el = document.createElement('div');
	document.body.append(el);
	open = createRichEditor(el, {
		content: JSON.stringify({ type: 'doc', content }),
		editable: true,
		onChange: () => {},
		onTransaction: () => {}
	});
	return open;
}

/** Document position of `text`'s first character (or just after it with `end`). */
function at(r: RichEditor, text: string, end = false): number {
	let found = -1;
	r.editor.state.doc.descendants((n, pos) => {
		if (found >= 0) return false;
		const i = n.isText ? n.text!.indexOf(text) : -1;
		if (i >= 0) found = pos + i + (end ? text.length : 0);
	});
	if (found < 0) throw new Error('no ' + text);
	return found;
}

function select(r: RichEditor, from: number, to: number) {
	const { state, view } = r.editor;
	view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
}

const run = (r: RichEditor, label: string) =>
	transform(
		r.editor,
		CLEANUPS.find((c) => c.label === label)!
	);

/** The doc's blocks, without the trailing empty paragraph the editor keeps. */
function blocks(r: RichEditor): J[] {
	const c = [...(r.editor.getJSON().content as J[])];
	const last = c[c.length - 1];
	if (last?.type === 'paragraph' && !last.content) c.pop();
	return c;
}

it('Sort lines sorts a list in place, keeping it a list and its formatting', () => {
	const r = make(ul(li(t('c')), li(t('b', ['bold'])), li(t('a'))));
	run(r, 'Sort lines');
	expect(blocks(r)).toEqual([ul(li(t('a')), li(t('b', ['bold'])), li(t('c')))]);
});

it('Sort lines moves only the selected items', () => {
	const r = make(ul(li(t('c')), li(t('b')), li(t('a'))));
	select(r, at(r, 'b'), at(r, 'a', true));
	run(r, 'Sort lines');
	expect(blocks(r)).toEqual([ul(li(t('c')), li(t('a')), li(t('b')))]);
});

it('Sort lines keeps footnote markers and their text', () => {
	const r = make(p(t('b'), ref('f')), p(t('a')), notes('f'));
	run(r, 'Sort lines');
	expect(r.editor.getJSON().content).toEqual([p(t('a')), p(t('b'), ref('f')), notes('f')]);
});

it('Sort lines in a code block sorts its lines', () => {
	const r = make({ type: 'codeBlock', attrs: { language: null }, content: [t('b\na')] });
	run(r, 'Sort lines');
	expect(blocks(r)).toEqual([
		{ type: 'codeBlock', attrs: { language: null }, content: [t('a\nb')] }
	]);
});

it('Remove duplicates drops later equal items only', () => {
	const r = make(ul(li(t('a')), li(t('b')), li(t('a')), li(t('a', ['bold']))));
	run(r, 'Remove duplicates');
	expect(blocks(r)).toEqual([ul(li(t('a')), li(t('b')), li(t('a', ['bold'])))]);
});

it('Tidy spaces keeps lists and footnotes, collapsing spaces and blank paragraphs', () => {
	const r = make(ul(li(t('a  b  '))), p(), p(), p(), p(t('x  '), ref('f'), t('  y')), notes('f'));
	run(r, 'Tidy spaces');
	expect(r.editor.getJSON().content).toEqual([
		ul(li(t('a b'))),
		p(),
		p(t('x '), ref('f'), t(' y')),
		notes('f')
	]);
});

it('Tidy spaces on part of a paragraph does not glue words', () => {
	const r = make(p(t('foo bar')));
	select(r, at(r, 'foo'), at(r, 'foo ', true));
	run(r, 'Tidy spaces');
	expect(blocks(r)).toEqual([p(t('foo bar'))]);
});

it('Tidy spaces keeps the space before a footnote marker', () => {
	const r = make(p(t('see '), ref('f'), t(' here')), notes('f'));
	run(r, 'Tidy spaces');
	expect(r.editor.getJSON().content).toEqual([p(t('see '), ref('f'), t(' here')), notes('f')]);
});

it('Tidy spaces trims before a line break', () => {
	const r = make(p(t('a  '), br, t('b')));
	run(r, 'Tidy spaces');
	expect(blocks(r)).toEqual([p(t('a'), br, t('b'))]);
});

it('Sentence case reads on past a footnote marker; a line break starts a sentence', () => {
	const r = make(p(t('a claim'), ref('f'), t(' and more'), br, t('next line')), notes('f'));
	run(r, 'Sentence case');
	expect(blocks(r)[0]).toEqual(p(t('A claim'), ref('f'), t(' and more'), br, t('Next line')));
});

it('Join lines merges paragraphs, keeping marks and the blank line between', () => {
	const r = make(p(t('hello')), p(t('world', ['bold'])), p(), p(t('c-')), p(t('d')));
	run(r, 'Join lines');
	expect(blocks(r)).toEqual([p(t('hello '), t('world', ['bold'])), p(), p(t('cd'))]);
});

it('Join lines leaves a list alone', () => {
	const r = make(ul(li(t('a')), li(t('b'))));
	run(r, 'Join lines');
	expect(blocks(r)).toEqual([ul(li(t('a')), li(t('b')))]);
});

it('Title Case does not glue text across a line break', () => {
	const r = make(p(t('hello'), br, t('world')));
	run(r, 'Title Case');
	expect(blocks(r)).toEqual([p(t('Hello'), br, t('World'))]);
});

it('lowercase on part of a paragraph changes only that part', () => {
	const r = make(p(t('ABC DEF')));
	select(r, at(r, 'DEF'), at(r, 'DEF', true));
	run(r, 'lowercase');
	expect(blocks(r)).toEqual([p(t('ABC def'))]);
});

it('a cleanup that changes nothing still focuses the editor', () => {
	const r = make(p(t('a')));
	r.editor.view.dom.blur();
	expect(r.editor.view.hasFocus()).toBe(false);
	run(r, 'Sort lines');
	expect(r.editor.view.hasFocus()).toBe(true);
});
