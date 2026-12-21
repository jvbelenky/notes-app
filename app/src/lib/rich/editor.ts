// The only way into TipTap (with the rich/ modules it uses): components load it with
// `await import`, so a plain note never fetches the editor.
import { Editor, Extension, getSchema, type Extensions, type JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Fragment, type Mark, type Node as PMDoc, type Slice } from '@tiptap/pm/model';
import { Plugin, TextSelection, type Transaction } from '@tiptap/pm/state';
import type { EditorView, NodeViewConstructor } from '@tiptap/pm/view';
import { docJson, imageNode, type PMNode } from '../model/rich';
import { isFreeDrop } from '../model/board';
import type { Cleanup } from '../model/cleanups';
import { imageFiles, storeImages } from '../images/store';
import { openUrl } from '../links';
import { Footnote, FootnoteDocument, FootnoteRef, Footnotes } from './footnotes';
import { NoteImage, type ImageTextAction } from './image';
import { findPlugin } from './find';

export { endFind, find, findCount, findStep, replaceAll, replaceOne } from './find';

export type RichEditor = { editor: Editor; setContent(json: string): void; destroy(): void };

/** A code block with a Copy button that puts its text on the clipboard; `copied` hears how it went. */
const codeBlockView =
	(copied: (ok: boolean) => void): NodeViewConstructor =>
	(node) => {
		let shown = node;
		const dom = document.createElement('div');
		dom.setAttribute('data-code', '');
		const copy = document.createElement('button');
		copy.type = 'button';
		copy.contentEditable = 'false';
		copy.textContent = 'Copy';
		copy.addEventListener('mousedown', (e) => e.preventDefault());
		copy.addEventListener('click', () => {
			navigator.clipboard.writeText(shown.textContent).then(
				() => copied(true),
				() => copied(false)
			);
		});
		const pre = document.createElement('pre');
		const code = document.createElement('code');
		pre.append(code);
		dom.append(copy, pre);
		return {
			dom,
			contentDOM: code,
			update: (n) => {
				if (n.type !== shown.type) return false;
				shown = n;
				return true;
			},
			stopEvent: (e) => copy.contains(e.target as Node),
			ignoreMutation: (m) => !code.contains(m.target)
		};
	};

const CodeBlockCopy = Extension.create<{ copied: (ok: boolean) => void }>({
	name: 'codeBlockCopy',
	addOptions: () => ({ copied: () => {} }),
	addProseMirrorPlugins() {
		const nodeViews = { codeBlock: codeBlockView(this.options.copied) };
		return [new Plugin({ props: { nodeViews } })];
	}
});

const extensions: Extensions = [
	StarterKit.configure({
		heading: { levels: [1, 2, 3] },
		link: { openOnClick: false, autolink: true },
		underline: false,
		document: false,
		// the footnotes list stays last
		trailingNode: { notAfter: ['paragraph', 'footnotes'] }
	}),
	FootnoteDocument,
	FootnoteRef,
	Footnotes,
	Footnote,
	TaskList,
	TaskItem.configure({ nested: true }),
	NoteImage
];
const schema = getSchema(extensions);
/** The rich editor's schema, for tests that check what conversions write. */
export const richSchema = schema;

/** The stored doc as this schema reads it; throws when it holds something the editor would drop. */
function docOf(json: string): JSONContent {
	// text that is not a doc would be rewritten as one by the first keystroke; a blank note has
	// nothing to lose
	const d: PMNode | null = json === '' ? { type: 'doc' } : docJson(json);
	if (!d) throw new Error('not a doc');
	const doc = d.content?.length ? d : { type: 'doc', content: [{ type: 'paragraph' }] };
	schema.nodeFromJSON(doc).check();
	return doc as JSONContent;
}

/**
 * Typing over a selection that starts outside any text (Select all) keeps the formatting of
 * the text it replaces, as typing over a selection inside a paragraph already does.
 */
function typeOver(view: EditorView, from: number, to: number, text: string): boolean {
	const { state } = view;
	const sel = state.selection;
	if (sel.empty || sel.from !== from || sel.to !== to || state.storedMarks) return false;
	if (state.doc.resolve(from).parent.inlineContent) return false;
	let first: readonly Mark[] | null = null;
	state.doc.nodesBetween(from, to, (n) => {
		if (first === null && n.isText) first = n.marks;
		return first === null;
	});
	if (!first) return false;
	// formatting carries over; a link (or any mark that does not extend while typing) does not
	const marks = (first as readonly Mark[]).filter(
		(m) => m.type.name !== 'link' && m.type.spec.inclusive !== false
	);
	view.dispatch(state.tr.setStoredMarks(marks).insertText(text).scrollIntoView());
	return true;
}

/**
 * Stores the images and puts those stored in at the selection, in order. Resolves false when
 * one could not be stored.
 */
export async function insertImages(editor: Editor, files: Blob[]): Promise<boolean> {
	const { ids, saved } = await storeImages(files);
	if (!editor.isDestroyed && ids.length)
		editor.chain().focus().insertContent(ids.map(imageNode)).run();
	return saved;
}

/** Puts `text` right after image `imageId` (its first), a paragraph a line, the caret at its end. */
export function insertBelowImage(editor: Editor, imageId: string, text: string): void {
	if (editor.isDestroyed) return;
	let at = -1;
	editor.state.doc.descendants((n, pos) => {
		if (at >= 0) return false;
		if (n.type.name === 'image' && n.attrs.src === `img:${imageId}`) at = pos + n.nodeSize;
	});
	if (at < 0) return;
	const paragraphs = text
		.split('\n')
		.map((line) =>
			line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' }
		);
	editor.chain().insertContentAt(at, paragraphs).focus().scrollIntoView().run();
}

/** Mod-Enter ticks the task item at the selection; in a paragraph it makes an unticked one. */
const TaskToggle = Extension.create({
	name: 'taskToggle',
	addKeyboardShortcuts() {
		return {
			'Mod-Enter': () => {
				const { state } = this.editor;
				const $from = state.selection.$from;
				for (let d = $from.depth; d > 0; d--) {
					const n = $from.node(d);
					if (n.type.name !== 'taskItem') continue;
					return this.editor.commands.command(({ tr }) => {
						tr.setNodeMarkup($from.before(d), undefined, { ...n.attrs, checked: !n.attrs.checked });
						return true;
					});
				}
				// a heading or code block stays what it is; the default Mod-Enter runs
				if ($from.parent.type.name !== 'paragraph') return false;
				return this.editor.commands.toggleTaskList();
			}
		};
	}
});

const Find = Extension.create({
	name: 'find',
	addProseMirrorPlugins: () => [findPlugin()]
});

/** Mod-z with nothing left to undo asks `undoPast`, which returns whether it did something. */
const UndoPast = Extension.create<{ undoPast: () => boolean }>({
	name: 'undoPast',
	priority: 1000,
	addOptions: () => ({ undoPast: () => false }),
	addKeyboardShortcuts() {
		return { 'Mod-z': () => !this.editor.can().undo() && this.options.undoPast() };
	}
});

/** A stand-in for each inline node that is not text, so the text keeps its positions. */
const standIn = (n: PMDoc) => (n.type.name === 'hardBreak' ? '\n' : '￼');

/**
 * `fn` over the text of each textblock from..to, every piece keeping its marks; markers and
 * breaks stay. `context`: `fn` reads the whole block and only what lies in from..to changes
 * (a selection's edge is no line's end); otherwise it reads only the text in from..to.
 */
function replaceText(
	tr: Transaction,
	from: number,
	to: number,
	fn: (s: string) => string,
	context: boolean
) {
	const { schema } = tr.doc.type;
	const blocks: { start: number; node: PMDoc }[] = [];
	tr.doc.nodesBetween(from, to, (node, pos) => {
		if (!node.isTextblock) return true;
		blocks.push({ start: pos + 1, node });
		return false;
	});
	for (const { start, node } of blocks) {
		let full = '';
		const pieces: { at: number; text: string; marks: readonly Mark[] }[] = [];
		node.forEach((child) => {
			if (child.isText) pieces.push({ at: full.length, text: child.text!, marks: child.marks });
			full += child.isText ? child.text! : standIn(child);
		});
		const lo = Math.max(from, start) - start;
		const hi = Math.min(to, start + node.content.size) - start;
		if (lo >= hi) continue;
		const base = context ? 0 : lo;
		const text = context ? full : full.slice(lo, hi);
		const out = fn(text);
		if (out === text) continue;
		// each changed stretch of text in lo..hi, as [from, to, insert] in block offsets
		const edits: [number, number, string][] = [];
		const mask = out.length === text.length ? null : kept(text, out);
		for (const p of pieces) {
			const a = Math.max(lo, p.at);
			const b = Math.min(hi, p.at + p.text.length);
			if (a >= b) continue;
			const was = full.slice(a, b);
			if (out.length === text.length) {
				const now = out.slice(a - base, b - base);
				if (now !== was) edits.push([a, b, now]);
			} else if (mask) {
				// only characters went (spaces): those in this piece go
				for (let i = a; i < b; i++) {
					if (mask[i - base]) continue;
					let j = i;
					while (j < b && !mask[j - base]) j++;
					edits.push([i, j, '']);
					i = j;
				}
			} else {
				const now = fn(was);
				if (now !== was) edits.push([a, b, now]);
			}
		}
		for (const [a, b, insert] of edits) {
			const marks = pieces.find((p) => p.at <= a && a < p.at + p.text.length)!.marks;
			const x = tr.mapping.map(start + a);
			const y = tr.mapping.map(start + b);
			if (insert) tr.replaceWith(x, y, schema.text(insert, marks));
			else tr.delete(x, y);
		}
	}
}

/** Which characters of `a` stay when `b` is `a` with some taken out; null when it is not. */
function kept(a: string, b: string): boolean[] | null {
	let j = 0;
	const mask: boolean[] = new Array(a.length).fill(false);
	for (let i = 0; i < a.length; i++) if (j < b.length && a[i] === b[j]) ((mask[i] = true), j++);
	return j === b.length ? mask : null;
}

type Siblings = { parent: PMDoc; index: number; pos: number; nodes: PMDoc[] };

const blankBlock = (n: PMDoc) => n.isTextblock && n.content.size === 0;

/**
 * The sibling blocks the selection spans (the whole note's blocks when it is empty), never the
 * footnotes list. `narrow`: blank blocks at either end are left out, and a lone list or quote
 * is looked into.
 */
function siblings(
	doc: PMDoc,
	from: number,
	to: number,
	whole: boolean,
	narrow: boolean
): Siblings | null {
	let parent = doc;
	let first = 0;
	let end = doc.childCount;
	let start = 0;
	if (!whole) {
		const range = doc.resolve(from).blockRange(doc.resolve(to));
		if (!range) return null;
		({ parent, startIndex: first, endIndex: end, start } = range);
	}
	let s: Siblings = { parent, index: first, pos: start, nodes: [] };
	for (let i = first; i < end; i++)
		if (parent.child(i).type.name !== 'footnotes') s.nodes.push(parent.child(i));
	while (narrow) {
		while (s.nodes.length && blankBlock(s.nodes[0])) {
			s.pos += s.nodes.shift()!.nodeSize;
			s.index++;
		}
		while (s.nodes.length && blankBlock(s.nodes[s.nodes.length - 1])) s.nodes.pop();
		const lone = s.nodes.length === 1 ? s.nodes[0] : null;
		if (!lone || lone.isTextblock || lone.isLeaf) break;
		s = { parent: lone, index: 0, pos: s.pos + 1, nodes: [] };
		lone.forEach((n) => s.nodes.push(n));
	}
	return s;
}

const endOf = (s: Siblings) => s.nodes.reduce((at, n) => at + n.nodeSize, s.pos);

/** Puts `nodes` where the siblings were, if their parent can hold them. */
function replaceSiblings(tr: Transaction, s: Siblings, nodes: PMDoc[]) {
	const changed = nodes.length !== s.nodes.length || nodes.some((n, i) => n !== s.nodes[i]);
	if (!changed) return;
	if (!s.parent.canReplace(s.index, s.index + s.nodes.length, Fragment.from(nodes))) return;
	tr.replaceWith(s.pos, endOf(s), nodes);
}

/** Consecutive non-empty paragraphs become one, their content joined by a space. */
function joinParagraphs(tr: Transaction, s: Siblings) {
	const { schema } = tr.doc.type;
	const out: PMDoc[] = [];
	let run: PMDoc[] = [];
	const flush = () => {
		if (!run.length) return;
		let content = run[0].content;
		for (const next of run.slice(1)) {
			const last = content.lastChild;
			const head = next.firstChild;
			const lastText = last?.isText ? last.text! : '';
			const headText = head?.isText ? head.text! : '';
			if (lastText.endsWith('-') && /^\p{Ll}/u.test(headText))
				content = content.cut(0, content.size - 1);
			else if (!/\s$/.test(lastText) && !/^\s/.test(headText))
				content = content.append(Fragment.from(schema.text(' ')));
			content = content.append(next.content);
		}
		out.push(run.length > 1 ? run[0].type.create(run[0].attrs, content) : run[0]);
		run = [];
	};
	for (const n of s.nodes) {
		if (n.type.name === 'paragraph' && n.content.size > 0) run.push(n);
		else {
			flush();
			out.push(n);
		}
	}
	flush();
	replaceSiblings(tr, s, out);
}

const SORT = { sensitivity: 'base', numeric: true } as const;

/**
 * Runs a cleanup on the selection, or the whole note when it is empty, in one transaction. Line
 * cleanups move, merge or drop whole blocks (list items, paragraphs) and never rebuild them, so
 * formatting, lists, markers and images stay; inside one block they work on its text.
 */
export function transform(editor: Editor, c: Pick<Cleanup, 'id' | 'fn'>): void {
	const { state, view } = editor;
	try {
		const sel = state.selection;
		const doc = state.doc;
		const last = doc.lastChild;
		// the footnotes list is kept as it is, except by the case changes
		const limit = doc.content.size - (last?.type.name === 'footnotes' ? last.nodeSize : 0);
		const whole = sel.empty;
		const from = whole ? 0 : sel.from;
		const to = whole ? (c.id === 'case' ? doc.content.size : limit) : sel.to;
		if (from >= to || (c.id !== 'case' && from >= limit)) return;
		if (c.id === 'strip') {
			const range = TextSelection.between(doc.resolve(from), doc.resolve(Math.min(to, limit)));
			editor
				.chain()
				.command(({ tr }) => {
					tr.setSelection(range);
					return true;
				})
				.unsetAllMarks()
				.clearNodes()
				.command(({ tr }) => {
					if (whole) tr.setSelection(TextSelection.near(tr.doc.resolve(tr.mapping.map(sel.head))));
					return true;
				})
				.run();
			return;
		}
		const tr = state.tr;
		if (c.id === 'case') replaceText(tr, from, to, c.fn, true);
		else if (c.id === 'tidy') {
			replaceText(tr, from, Math.min(to, limit), c.fn, true);
			// then runs of empty paragraphs shrink to one
			const s = siblings(
				tr.doc,
				tr.mapping.map(from),
				tr.mapping.map(Math.min(to, limit)),
				whole,
				false
			);
			if (s) {
				const out = s.nodes.filter(
					(n, i) =>
						!(
							n.type.name === 'paragraph' &&
							blankBlock(n) &&
							i > 0 &&
							blankBlock(s.nodes[i - 1]) &&
							s.nodes[i - 1].type.name === 'paragraph'
						)
				);
				replaceSiblings(tr, s, out);
			}
		} else {
			const s = siblings(doc, from, Math.min(to, limit), whole, true);
			if (!s?.nodes.length) return;
			if (s.nodes.length === 1) {
				// one block: its own lines, unless something other than text sits in it
				const n = s.nodes[0];
				let plain = n.isTextblock;
				n.forEach((child) => (plain &&= child.isText));
				if (plain)
					replaceText(
						tr,
						whole ? s.pos + 1 : Math.max(from, s.pos + 1),
						whole ? endOf(s) - 1 : Math.min(to, endOf(s) - 1),
						c.fn,
						false
					);
			} else if (c.id === 'sort')
				replaceSiblings(
					tr,
					s,
					[...s.nodes].sort((a, b) => a.textContent.localeCompare(b.textContent, undefined, SORT))
				);
			else if (c.id === 'dedupe')
				replaceSiblings(
					tr,
					s,
					s.nodes.filter(
						(n, i) => n.textContent.trim() === '' || !s.nodes.slice(0, i).some((m) => m.eq(n))
					)
				);
			else if (c.id === 'join') joinParagraphs(tr, s);
		}
		if (tr.docChanged) view.dispatch(tr.scrollIntoView());
	} finally {
		view.focus();
	}
}

/**
 * A moved slice that is one image, dropped beside a top-level block (see `isFreeDrop`): tells
 * `onFree` where, and leaves the doc as it is.
 */
function freeDrag(
	view: EditorView,
	event: DragEvent,
	slice: Slice,
	onFree: (src: string, y: number) => void
): boolean {
	const img = slice.content.childCount === 1 ? slice.content.firstChild : null;
	const src = img?.type.name === 'image' ? img.attrs.src : null;
	if (typeof src !== 'string' || slice.openStart || slice.openEnd) return false;
	const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
	if (!at) return false;
	const $pos = view.state.doc.resolve(at.pos);
	// the block under the pointer, or (pointer in the margin) the one the position is in
	const index = $pos.depth ? $pos.index(0) : Math.min($pos.index(0), view.state.doc.childCount - 1);
	let start = 0;
	for (let i = 0; i < index; i++) start += view.state.doc.child(i).nodeSize;
	const dom = view.nodeDOM(start);
	if (!(dom instanceof HTMLElement)) return false;
	const range = document.createRange();
	range.selectNodeContents(dom);
	let right = -Infinity;
	for (const r of range.getClientRects()) right = Math.max(right, r.right);
	if (right === -Infinity) return false;
	const column = view.dom.getBoundingClientRect();
	if (!isFreeDrop(right, column.right, event.clientX)) return false;
	onFree(src, event.clientY - column.top);
	return true;
}

export function createRichEditor(
	el: HTMLElement,
	opts: {
		content: string;
		editable: boolean;
		onChange: (json: string) => void;
		onTransaction: () => void;
		/** Mod-z past the editor's own history (a conversion's undo); true when it acted. */
		undoPast?: () => boolean;
		/** A pasted or dropped image could not be stored. */
		onNotSaved?: () => void;
		/** A code block's Copy finished: true when its text is on the clipboard. */
		onCopied?: (ok: boolean) => void;
		/** A link was clicked without Ctrl (Ctrl+click opens it). */
		onLink?: (url: string, at: DOMRect) => void;
		/** An image was dragged free, beside a block: its `img:` src and its height in the note. */
		onFreeDrag?: (src: string, y: number) => void;
		/** Something was picked from an image's Text button. */
		onImageText?: (imageId: string, action: ImageTextAction) => void;
	}
): RichEditor {
	// what was loaded, as the editor holds it: back to that doc (all typing undone) saves the
	// loaded text as it was, so a conversion's Undo still sees what it made
	let loaded = { doc: null as PMDoc | null, json: opts.content };
	const editor = new Editor({
		element: el,
		extensions: [
			...extensions.map((e) =>
				e === NoteImage ? NoteImage.configure({ onText: opts.onImageText ?? (() => {}) }) : e
			),
			TaskToggle,
			Find,
			UndoPast.configure({ undoPast: opts.undoPast ?? (() => false) }),
			CodeBlockCopy.configure({ copied: opts.onCopied ?? (() => {}) })
		],
		content: docOf(opts.content),
		editable: opts.editable,
		editorProps: {
			handleTextInput: typeOver,
			handleDOMEvents: {
				// a link is followed only by Ctrl+click (handleClick), never by the webview itself
				click: (view, event) => {
					const a = (event.target as Element | null)?.closest?.('a[href]');
					if (a && view.dom.contains(a)) event.preventDefault();
					return false;
				}
			},
			handleClick: (view, _pos, event) => {
				const a = (event.target as Element | null)?.closest?.('a[href]');
				const url = a && view.dom.contains(a) ? a.getAttribute('href') : null;
				if (!a || !url) return false;
				if (!event.ctrlKey && !event.metaKey) {
					opts.onLink?.(url, a.getBoundingClientRect());
					return false;
				}
				void openUrl(url);
				return true;
			},
			handlePaste: (_view, event) => {
				const files = imageFiles(event.clipboardData);
				if (!files.length) return false;
				void insertImages(editor, files).then((saved) => saved || opts.onNotSaved?.());
				return true;
			},
			handleDrop: (view, event, slice, moved) => {
				if (moved && opts.onFreeDrag && freeDrag(view, event, slice, opts.onFreeDrag)) return true;
				const files = moved ? [] : imageFiles(event.dataTransfer);
				if (!files.length) return false;
				// they go where they were dropped
				const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
				if (at) {
					const sel = TextSelection.near(view.state.doc.resolve(at.pos));
					view.dispatch(view.state.tr.setSelection(sel));
				}
				void insertImages(editor, files).then((saved) => saved || opts.onNotSaved?.());
				return true;
			},
			attributes: {
				'data-editor': '',
				role: 'textbox',
				'aria-multiline': 'true',
				'aria-label': 'Note',
				spellcheck: 'true'
			}
		},
		// only what the person did: a doc fixed up on the side (TrailingNode adding a paragraph after a
		// last heading, on a mere click) is saved with the next real edit
		onUpdate: ({ editor, transaction }) => {
			if (!transaction.docChanged) return;
			const back = loaded.doc?.eq(editor.state.doc);
			opts.onChange(back ? loaded.json : JSON.stringify(editor.getJSON()));
		},
		onTransaction: () => opts.onTransaction()
	});
	/** Lets the doc's fix-ups (a trailing paragraph) happen now, outside the undo history. */
	const settle = (json: string) => {
		editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false));
		loaded = { doc: editor.state.doc, json };
	};
	settle(opts.content);
	return {
		editor,
		// a change from elsewhere (sync, another tab, history) is not this editor's to undo
		setContent: (json) => {
			editor
				.chain()
				.command(({ tr }) => {
					tr.setMeta('addToHistory', false);
					return true;
				})
				.setContent(docOf(json), { emitUpdate: false })
				.run();
			settle(json);
		},
		destroy: () => editor.destroy()
	};
}
