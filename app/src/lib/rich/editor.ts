// The only module that imports TipTap: components load it with `await import`, so a plain
// note never fetches the editor.
import { Editor, Extension, getSchema, type Extensions, type JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import Image from '@tiptap/extension-image';
import type { Mark, Node as PMDoc } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { docJson, type PMNode } from '../model/rich';
import { Footnote, FootnoteDocument, FootnoteRef, Footnotes } from './footnotes';

export type RichEditor = { editor: Editor; setContent(json: string): void; destroy(): void };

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
	Image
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

/** Mod-z with nothing left to undo asks `undoPast`, which returns whether it did something. */
const UndoPast = Extension.create<{ undoPast: () => boolean }>({
	name: 'undoPast',
	priority: 1000,
	addOptions: () => ({ undoPast: () => false }),
	addKeyboardShortcuts() {
		return { 'Mod-z': () => !this.editor.can().undo() && this.options.undoPast() };
	}
});

export function createRichEditor(
	el: HTMLElement,
	opts: {
		content: string;
		editable: boolean;
		onChange: (json: string) => void;
		onTransaction: () => void;
		/** Mod-z past the editor's own history (a conversion's undo); true when it acted. */
		undoPast?: () => boolean;
	}
): RichEditor {
	// what was loaded, as the editor holds it: back to that doc (all typing undone) saves the
	// loaded text as it was, so a conversion's Undo still sees what it made
	let loaded = { doc: null as PMDoc | null, json: opts.content };
	const editor = new Editor({
		element: el,
		extensions: [...extensions, UndoPast.configure({ undoPast: opts.undoPast ?? (() => false) })],
		content: docOf(opts.content),
		editable: opts.editable,
		editorProps: {
			handleTextInput: typeOver,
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
