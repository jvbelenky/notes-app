// Find and replace in the rich editor: the matches are decorations, never part of the doc.
import { closeHistory } from '@tiptap/pm/history';
import type { Node as PMDoc } from '@tiptap/pm/model';
import {
	Plugin,
	PluginKey,
	TextSelection,
	type EditorState,
	type Transaction
} from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { findMatches, firstFrom, type FindOptions, type Match } from '../model/find';

type Query = { q: string; o: FindOptions };
type FindState = { query: Query | null; hits: Match[]; cur: number };

const key = new PluginKey<FindState & { deco: DecorationSet }>('find');
const NONE: FindState = { query: null, hits: [], cur: -1 };
// stands in for each inline node that is not text: no match takes one in
const ATOM = '￼';

/** The matches in the doc, each inside one textblock. */
function matchesIn(doc: PMDoc, { q, o }: Query): Match[] {
	const out: Match[] = [];
	doc.descendants((node, pos) => {
		if (!node.isTextblock) return true;
		let text = '';
		node.forEach((child) => (text += child.isText ? child.text! : ATOM.repeat(child.nodeSize)));
		for (const m of findMatches(text, q, o))
			if (!text.slice(m.from, m.to).includes(ATOM))
				out.push({ from: pos + 1 + m.from, to: pos + 1 + m.to });
		return false;
	});
	return out;
}

function decorate(doc: PMDoc, s: FindState): DecorationSet {
	return DecorationSet.create(
		doc,
		s.hits.map((h, i) =>
			Decoration.inline(h.from, h.to, {
				nodeName: 'mark',
				'data-find-hit': '',
				...(i === s.cur ? { 'data-find-cur': '' } : {})
			})
		)
	);
}

export function findPlugin(): Plugin {
	return new Plugin({
		key,
		state: {
			init: () => ({ ...NONE, deco: DecorationSet.empty }),
			apply(tr, prev) {
				const meta = tr.getMeta(key) as FindState | undefined;
				if (meta) return { ...meta, deco: decorate(tr.doc, meta) };
				if (!tr.docChanged || !prev.query) return prev;
				// edited while finding: the matches are found again, the current one kept in place
				const hits = matchesIn(tr.doc, prev.query);
				const at = prev.hits[prev.cur];
				const s = {
					query: prev.query,
					hits,
					cur: at ? firstFrom(hits, tr.mapping.map(at.from)) : -1
				};
				return { ...s, deco: decorate(tr.doc, s) };
			}
		},
		props: { decorations: (state) => key.getState(state)?.deco }
	});
}

/** Sets the find state on `tr`, selecting the current match unless `select` is false. */
function show(view: EditorView, tr: Transaction, s: FindState, select = true) {
	const h = select ? s.hits[s.cur] : undefined;
	if (h) tr.setSelection(TextSelection.create(tr.doc, h.from, h.to));
	view.dispatch(tr.setMeta(key, s));
	if (!h) return;
	// ProseMirror scrolls from where the DOM selection is, and that is in the find bar
	view.dom.querySelector('[data-find-cur]')?.scrollIntoView({ block: 'nearest' });
}

export function find(view: EditorView, q: string, o: FindOptions, select = true): boolean {
	const { state } = view;
	const query = { q, o };
	const hits = matchesIn(state.doc, query);
	show(view, state.tr, { query, hits, cur: firstFrom(hits, state.selection.from) }, select);
	return hits.length > 0;
}

export function findStep(view: EditorView, dir: 1 | -1): void {
	const s = key.getState(view.state);
	if (!s?.query || !s.hits.length) return;
	const n = s.hits.length;
	const cur = s.cur < 0 ? (dir > 0 ? 0 : n - 1) : (s.cur + dir + n) % n;
	show(view, view.state.tr, { query: s.query, hits: s.hits, cur });
}

/** The match's text becomes `r`, with the formatting the match starts with. */
function replace(tr: Transaction, h: Match, r: string) {
	const marks = tr.doc.resolve(h.from).nodeAfter?.marks ?? [];
	if (r) tr.replaceWith(h.from, h.to, tr.doc.type.schema.text(r, marks));
	else tr.delete(h.from, h.to);
}

/** Dispatches `tr` as an undo step of its own. */
function commit(view: EditorView, tr: Transaction, s: FindState) {
	show(view, closeHistory(tr), s);
	view.dispatch(closeHistory(view.state.tr));
}

export function replaceOne(view: EditorView, r: string): void {
	const s = key.getState(view.state);
	const h = s?.hits[s.cur];
	if (!s?.query || !h) return;
	const tr = view.state.tr;
	replace(tr, h, r);
	const hits = matchesIn(tr.doc, s.query);
	commit(view, tr, { query: s.query, hits, cur: firstFrom(hits, h.from + r.length) });
}

export function replaceAll(view: EditorView, r: string): void {
	const s = key.getState(view.state);
	if (!s?.query || !s.hits.length) return;
	const tr = view.state.tr;
	for (const h of [...s.hits].reverse()) replace(tr, h, r);
	commit(view, tr, { query: s.query, hits: matchesIn(tr.doc, s.query), cur: -1 });
}

export function findCount(state: EditorState): number {
	return key.getState(state)?.hits.length ?? 0;
}

export function endFind(view: EditorView): void {
	if (key.getState(view.state)?.query) view.dispatch(view.state.tr.setMeta(key, NONE));
}
