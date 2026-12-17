// The only way into TipTap (with the rich/ modules it uses): components load it with
// `await import`, so a plain note never fetches the editor.
import { Editor, Extension, getSchema, type Extensions, type JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import type { Mark, Node as PMDoc } from '@tiptap/pm/model';
import { Plugin, TextSelection, type Transaction } from '@tiptap/pm/state';
import type { EditorView, NodeViewConstructor } from '@tiptap/pm/view';
import { docJson, imageNode, type PMNode } from '../model/rich';
import type { Cleanup } from '../model/cleanups';
import { imageFiles, storeImages } from '../images/store';
import { openUrl } from '../links';
import { Footnote, FootnoteDocument, FootnoteRef, Footnotes } from './footnotes';
import { NoteImage } from './image';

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

/** Mod-z with nothing left to undo asks `undoPast`, which returns whether it did something. */
const UndoPast = Extension.create<{ undoPast: () => boolean }>({
	name: 'undoPast',
	priority: 1000,
	addOptions: () => ({ undoPast: () => false }),
	addKeyboardShortcuts() {
		return { 'Mod-z': () => !this.editor.can().undo() && this.options.undoPast() };
	}
});

const leafText = (n: PMDoc) => (n.type.name === 'hardBreak' ? '\n' : '');

/** Top-level blocks touching from..to become one paragraph per line of `fn` over their text. */
function replaceLines(tr: Transaction, from: number, to: number, fn: (s: string) => string) {
	const { schema } = tr.doc.type;
	// runs of text-bearing blocks; an image (or any leaf block) stays where it is, between runs
	const runs: { start: number; end: number; text: string[] }[] = [];
	let run: (typeof runs)[number] | null = null;
	tr.doc.forEach((node, offset) => {
		const end = offset + node.nodeSize;
		const touched = offset < to && end > from && node.type.name !== 'footnotes';
		if (!touched || node.isLeaf) {
			run = null;
			return;
		}
		if (!run) runs.push((run = { start: offset, end, text: [] }));
		run.end = end;
		run.text.push(node.textBetween(0, node.content.size, '\n', leafText));
	});
	for (const r of runs.reverse()) {
		const paragraphs = fn(r.text.join('\n'))
			.split('\n')
			.map((l) => schema.nodes.paragraph.create(null, l ? schema.text(l) : null));
		tr.replaceWith(r.start, r.end, paragraphs);
	}
}

/** `fn` over the text from..to, one textblock at a time, each piece keeping its marks. */
function replaceText(tr: Transaction, from: number, to: number, fn: (s: string) => string) {
	const pieces: { from: number; to: number; text: string; marks: readonly Mark[] }[][] = [];
	tr.doc.nodesBetween(from, to, (node, pos) => {
		if (!node.isTextblock) return true;
		const block: (typeof pieces)[number] = [];
		node.forEach((child, offset) => {
			if (!child.isText) return;
			const start = pos + 1 + offset;
			const a = Math.max(from, start);
			const b = Math.min(to, start + child.nodeSize);
			if (a < b)
				block.push({
					from: a,
					to: b,
					text: child.text!.slice(a - start, b - start),
					marks: child.marks
				});
		});
		pieces.push(block);
		return false;
	});
	for (const block of pieces) {
		// the block's text as one, so a sentence or word running across formatting is seen whole
		const whole = block.map((p) => p.text).join('');
		const out = fn(whole);
		let at = 0;
		for (const p of block) {
			const text = out.length === whole.length ? out.slice(at, (at += p.text.length)) : fn(p.text);
			if (text === p.text) continue;
			const a = tr.mapping.map(p.from);
			const b = tr.mapping.map(p.to);
			tr.replaceWith(a, b, tr.doc.type.schema.text(text, p.marks));
		}
	}
}

/** Runs a cleanup on the selection, or the whole note when it is empty, in one transaction. */
export function transform(editor: Editor, c: Pick<Cleanup, 'fn' | 'lines' | 'strip'>): void {
	const { state, view } = editor;
	const sel = state.selection;
	const doc = state.doc;
	const last = doc.lastChild;
	// the footnotes list is kept as it is, except by the case changes
	const limit = doc.content.size - (last?.type.name === 'footnotes' ? last.nodeSize : 0);
	const whole = sel.empty;
	const from = whole ? 0 : sel.from;
	const to = whole ? (c.lines || c.strip ? limit : doc.content.size) : sel.to;
	if (from >= to || ((c.lines || c.strip) && from >= limit)) return;
	if (c.strip) {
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
	} else {
		const tr = state.tr;
		if (c.lines) replaceLines(tr, from, Math.min(to, limit), c.fn);
		else replaceText(tr, from, to, c.fn);
		if (tr.docChanged) view.dispatch(tr.scrollIntoView());
	}
	view.focus();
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
	}
): RichEditor {
	// what was loaded, as the editor holds it: back to that doc (all typing undone) saves the
	// loaded text as it was, so a conversion's Undo still sees what it made
	let loaded = { doc: null as PMDoc | null, json: opts.content };
	const editor = new Editor({
		element: el,
		extensions: [
			...extensions,
			TaskToggle,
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
			handleDrop: (view, event, _slice, moved) => {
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
