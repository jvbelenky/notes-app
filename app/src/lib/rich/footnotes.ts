// Footnotes: a numbered marker in the text and its entry in a list at the end of the note. The
// list always holds exactly one entry per marker, in marker order; numbers are never stored.
import { Node, mergeAttributes } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';

declare module '@tiptap/core' {
	interface Commands<ReturnType> {
		footnoteRef: {
			/** A new marker at the caret, with the caret moved into its (empty) entry. */
			insertFootnote: () => ReturnType;
		};
	}
}

const idAttr = {
	id: {
		default: null,
		parseHTML: (el: HTMLElement) => el.getAttribute('data-id'),
		renderHTML: (a: { id?: string | null }) => ({ 'data-id': a.id })
	}
};

/** The doc, with room for the footnotes list as its last child. */
export const FootnoteDocument = Node.create({
	name: 'doc',
	topNode: true,
	content: 'block+ footnotes?'
});

/** Marker ids in document order, each once. */
function refIds(doc: PMNode): string[] {
	const ids: string[] = [];
	doc.descendants((n) => {
		if (n.type.name === 'footnoteRef' && !ids.includes(n.attrs.id)) ids.push(n.attrs.id);
	});
	return ids;
}

/** Makes the footnotes list match the markers: kept text, new empty entries, orphans gone. */
function rebuild(tr: Transaction): void {
	const { doc } = tr;
	const { schema } = doc.type;
	const last = doc.lastChild;
	const box = last?.type.name === 'footnotes' ? last : null;
	const have = new Map<string, PMNode>();
	box?.forEach((f) => {
		if (!have.has(f.attrs.id)) have.set(f.attrs.id, f);
	});
	const want = refIds(doc).map(
		(id) => have.get(id) ?? schema.nodes.footnote.create({ id }, schema.nodes.paragraph.create())
	);
	if (box && box.childCount === want.length && want.every((f, i) => box.child(i) === f)) return;
	if (!box && !want.length) return;
	const end = doc.content.size;
	const start = box ? end - box.nodeSize : end;
	if (want.length) tr.replaceWith(start, end, schema.nodes.footnotes.create(null, want));
	else tr.delete(start, end);
}

/** Position inside the end of footnote `id`'s last paragraph, or null. */
function entryEnd(doc: PMNode, id: string): number | null {
	const box = doc.lastChild;
	if (box?.type.name !== 'footnotes') return null;
	let pos = doc.content.size - box.nodeSize + 1;
	for (let i = 0; i < box.childCount; i++) {
		const f = box.child(i);
		if (f.attrs.id === id) return pos + f.nodeSize - 2;
		pos += f.nodeSize;
	}
	return null;
}

function jump(view: EditorView, id: string): boolean {
	const at = entryEnd(view.state.doc, id);
	if (at === null) return false;
	const { tr } = view.state;
	view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at)).scrollIntoView());
	view.focus();
	return true;
}

const numbers = new PluginKey<DecorationSet>('footnoteNumbers');

function numberDecos(doc: PMNode): DecorationSet {
	const order = new Map(refIds(doc).map((id, i) => [id, i + 1]));
	const decos: Decoration[] = [];
	doc.descendants((n, pos) => {
		if (n.type.name !== 'footnoteRef') return;
		const k = order.get(n.attrs.id) ?? 0;
		decos.push(Decoration.node(pos, pos + n.nodeSize, { 'data-n': String(k) }, { n: k }));
	});
	return DecorationSet.create(doc, decos);
}

export const FootnoteRef = Node.create({
	name: 'footnoteRef',
	group: 'inline',
	inline: true,
	atom: true,

	addAttributes: () => idAttr,
	parseHTML: () => [{ tag: 'sup[data-fn]' }],
	renderHTML: ({ HTMLAttributes }) => ['sup', mergeAttributes({ 'data-fn': '' }, HTMLAttributes)],

	addNodeView() {
		return ({ node, decorations }) => {
			const dom = document.createElement('sup');
			dom.setAttribute('data-fn', '');
			dom.setAttribute('data-id', node.attrs.id);
			const show = (ds: readonly Decoration[]) => {
				const n = ds.find((d) => d.spec.n)?.spec.n;
				dom.textContent = n ? String(n) : '';
			};
			show(decorations as readonly Decoration[]);
			return {
				dom,
				update: (next, ds) => {
					if (next.type.name !== 'footnoteRef' || next.attrs.id !== node.attrs.id) return false;
					show(ds as readonly Decoration[]);
					return true;
				}
			};
		};
	},

	addCommands() {
		return {
			insertFootnote:
				() =>
				({ state, tr, dispatch }) => {
					// after the selection, which stays
					const { $to } = state.selection;
					for (let d = $to.depth; d > 0; d--)
						if ($to.node(d).type.name === 'footnotes') return false;
					const type = state.schema.nodes.footnoteRef;
					if (!$to.parent.canReplaceWith($to.index(), $to.index(), type)) return false;
					if (!dispatch) return true;
					const id = crypto.randomUUID();
					tr.insert($to.pos, type.create({ id }));
					rebuild(tr);
					const at = entryEnd(tr.doc, id);
					if (at !== null) tr.setSelection(TextSelection.create(tr.doc, at));
					tr.scrollIntoView();
					return true;
				}
		};
	},

	addProseMirrorPlugins() {
		return [
			new Plugin({
				key: numbers,
				state: {
					init: (_, state) => numberDecos(state.doc),
					apply: (tr, old) => (tr.docChanged ? numberDecos(tr.doc) : old)
				},
				props: {
					decorations: (state) => numbers.getState(state),
					handleClickOn: (view, _pos, node) =>
						node.type.name === 'footnoteRef' && jump(view, node.attrs.id)
				},
				appendTransaction: (trs, _old, state) => {
					if (!trs.some((tr) => tr.docChanged)) return null;
					const tr = state.tr;
					rebuild(tr);
					return tr.docChanged ? tr : null;
				}
			})
		];
	}
});

export const Footnotes = Node.create({
	name: 'footnotes',
	content: 'footnote+',
	isolating: true,
	selectable: false,
	draggable: false,
	parseHTML: () => [{ tag: 'ol[data-footnotes]', priority: 1000 }],
	renderHTML: ({ HTMLAttributes }) => [
		'ol',
		mergeAttributes({ 'data-footnotes': '' }, HTMLAttributes),
		0
	]
});

export const Footnote = Node.create({
	name: 'footnote',
	content: 'paragraph+',
	isolating: true,
	selectable: false,
	draggable: false,
	addAttributes: () => idAttr,
	parseHTML: () => [{ tag: 'li[data-footnote]', priority: 1000 }],
	renderHTML: ({ HTMLAttributes }) => [
		'li',
		mergeAttributes({ 'data-footnote': '' }, HTMLAttributes),
		0
	]
});
