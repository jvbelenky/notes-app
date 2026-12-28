<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import type { Editor } from '@tiptap/core';
	import { app } from '../state/app.svelte';
	import { textOf } from '../model/text';
	import { richToSeed, seedContent } from '../model/board';
	import { imagesOf, parseDoc } from '../model/rich';
	import { naturalSizes } from '../images/size';
	import type { Note } from '../model/types';
	import type { RichEditor } from '../rich/editor';
	import {
		getEditor,
		setEditor,
		setPendingCaret,
		setPendingFocus,
		takePendingCaret,
		type EditorHandle
	} from './editorHandle';
	import RichToolbar from './RichToolbar.svelte';
	import LinkChip from './LinkChip.svelte';
	import { copyText, isPhone, readImages } from './noteActions';

	/** `top`: shown under the toolbar, staying in view as the note scrolls. */
	let {
		note,
		compact = false,
		top,
		lead
	}: { note: Note; compact?: boolean; top?: Snippet; lead?: Snippet } = $props();

	let host: HTMLDivElement;
	let rich = $state.raw<RichEditor | null>(null);
	let tick = $state(0);
	let linking = $state(false);
	let chip = $state<{ url: string; x: number; y: number } | null>(null);
	// the content this editor last showed or wrote: anything else came from elsewhere
	let last = '';
	let handle: EditorHandle | null = null;
	// hears how many find matches there are
	let counted: ((n: number) => void) | null = null;
	let headHeight = $state(0);

	function release() {
		rich?.destroy();
		rich = null;
		if (handle && getEditor() === handle) setEditor(null);
		handle = null;
	}

	/** End of the last textblock inside top-level block `block` (clamped to the doc). */
	function blockEnd(editor: Editor, block: number): number {
		const doc = editor.state.doc;
		const i = Math.max(0, Math.min(block, doc.childCount - 1));
		let pos = 0;
		doc.forEach((node, offset, n) => {
			if (n !== i) return;
			pos = offset + node.nodeSize - 1;
			node.descendants((d, p) => {
				if (d.isTextblock) pos = offset + 1 + p + d.nodeSize - 1;
			});
		});
		return pos;
	}

	/** An image was dragged free beside the text: the note becomes a board with it at that height. */
	async function promote(id: string, src: string, y: number) {
		const before = note.content;
		const doc = parseDoc(before);
		const sizes = await naturalSizes(imagesOf(doc));
		// typed in, or left, while the sizes were read: the note stays as it is
		if (note.id !== id || note.content !== before || note.type !== 'rich') return;
		const content = seedContent(richToSeed(doc, { src, y }, sizes));
		// Ctrl+Z right after goes to the board, which hands it to the conversion's Undo
		setPendingFocus(id);
		app.convert(id, 'whiteboard', { content });
	}

	onMount(() => {
		let gone = false;
		const id = note.id;
		const block = takePendingCaret(id);
		// just promoted: keys typed before the editor has loaded are kept for the heading
		let typed = '';
		const keep = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
			if (document.activeElement && document.activeElement !== document.body) return;
			e.preventDefault();
			typed += e.key;
		};
		if (block !== null) window.addEventListener('keydown', keep);
		const stopKeeping = () => window.removeEventListener('keydown', keep);
		let told = false;
		void import('../rich/editor').then((m) => {
			const { createRichEditor, transform } = m;
			stopKeeping();
			if (gone) return;
			last = note.content;
			let r: RichEditor;
			try {
				r = createRichEditor(host, {
					content: last,
					editable: true,
					onChange: (json) => {
						chip = null;
						last = json;
						app.editContent(id, { content: json });
					},
					// told after the transaction: one can come while Svelte is mid-update (a blur as
					// this editor is taken away), when no state may change
					onTransaction: () => {
						if (told) return;
						told = true;
						queueMicrotask(() => {
							told = false;
							tick++;
							if (counted && rich) counted(m.findCount(rich.editor.state));
						});
					},
					onFreeDrag: (src, y) => void promote(id, src, y),
					onNotSaved: () => (app.toast = { text: 'Not saved' }),
					onCopied: (ok) => {
						if (!ok) app.toast = { text: 'Could not copy' };
					},
					onLink: (url, at) => {
						if (isPhone()) chip = { url, x: at.left + at.width / 2, y: at.bottom };
					},
					onImageText: (imageId, action) =>
						void readImages(app, [imageId], (text) =>
							// the note was left while reading: the text is not lost
							action === 'copy' || !handle
								? copyText(app, text)
								: handle.insertBelowImage(imageId, text)
						),
					undoPast: () => {
						// the plain note comes back with the caret on this block's line
						const block = r.editor.state.selection.$head.index(0);
						setPendingCaret(id, block);
						if (app.undoConversion(id)) return true;
						takePendingCaret(id);
						return false;
					}
				});
			} catch {
				return; // holds something this build's editor would drop: stays read-only
			}
			rich = r;
			const { editor } = r;
			handle = {
				noteId: id,
				kind: 'rich',
				focus: () => editor.commands.focus(),
				selectionText: () => {
					const { from, to } = editor.state.selection;
					return editor.state.doc.textBetween(from, to, '\n');
				},
				scrollToHeading: (index) => {
					let at = -1;
					let n = 0;
					editor.state.doc.descendants((d, pos) => {
						if (at >= 0) return false;
						if (d.type.name === 'heading' && n++ === index) at = pos;
					});
					if (at < 0) return;
					const el = editor.view.nodeDOM(at);
					if (el instanceof HTMLElement) el.scrollIntoView({ block: 'start' });
				},
				transform: (c) => transform(editor, c),
				find: (q, o, onCount, select) => {
					counted = onCount ?? null;
					return m.find(editor.view, q, o, select);
				},
				findStep: (dir) => m.findStep(editor.view, dir),
				replaceOne: (r) => m.replaceOne(editor.view, r),
				replaceAll: (r) => m.replaceAll(editor.view, r),
				endFind: () => {
					counted = null;
					m.endFind(editor.view);
				},
				insertBelowImage: (imageId, text) => m.insertBelowImage(editor, imageId, text)
			};
			setEditor(handle);
			if (block !== null) {
				editor.commands.focus(blockEnd(editor, block));
				if (typed) editor.view.dispatch(editor.state.tr.insertText(typed));
			} else if (compact) editor.commands.focus('end');
		}, stopKeeping);
		return () => {
			gone = true;
			stopKeeping();
			release();
		};
	});

	$effect(() => {
		const content = note.content;
		if (!rich || content === last) return;
		last = content;
		try {
			rich.setContent(content);
		} catch {
			release();
		}
	});

	function key(e: KeyboardEvent) {
		const mod = e.ctrlKey || e.metaKey;
		if (!rich || !mod || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
		e.preventDefault();
		linking = true;
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="rich"
	class:compact
	style:scroll-padding-top={top ? `${headHeight + 12}px` : undefined}
	onkeydown={key}
>
	{#if rich}
		<div class="head" bind:clientHeight={headHeight}>
			<RichToolbar editor={rich.editor} {tick} bind:linking />
			{@render top?.()}
		</div>
	{/if}
	{@render lead?.()}
	{#if !rich}
		<div class="loading">{textOf(note)}</div>
	{/if}
	<div class="host" class:hidden={!rich} bind:this={host}></div>
</div>
{#if chip}
	<LinkChip {...chip} onclose={() => (chip = null)} />
{/if}

<style>
	.rich {
		flex: 1;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
		overflow: auto;
		font-family: var(--font-note);
		font-size: var(--note-size);
		line-height: 1.55;
	}
	.head {
		position: sticky;
		top: 0;
		z-index: 2;
		flex: none;
		background: var(--bg);
	}
	.compact .head {
		background: none;
	}
	.host {
		flex: 1;
		display: flex;
		flex-direction: column;
	}
	.hidden {
		display: none;
	}
	.loading,
	.host :global([data-editor]) {
		flex: 1;
		outline: none;
		padding: 16px max(16px, env(safe-area-inset-right, 0px)) 16px 16px;
		overflow-wrap: anywhere;
	}
	.loading {
		white-space: pre-wrap;
	}
	.compact {
		line-height: 1.5;
		font-size: var(--note-size, 15px);
	}
	.compact .loading,
	.compact .host :global([data-editor]) {
		padding: 12px 0 0;
	}
	.compact :global(.tb-wrap) {
		padding: 0;
		background: none;
	}
	.host :global([data-editor] > :first-child) {
		margin-top: 0;
	}
	.host :global([data-editor] p) {
		margin: 0;
	}
	.host :global([data-editor] h1),
	.host :global([data-editor] h2),
	.host :global([data-editor] h3) {
		margin: 0.9em 0 0.3em;
		line-height: 1.25;
	}
	.host :global([data-editor] h1) {
		font-size: 1.6em;
	}
	.host :global([data-editor] h2) {
		font-size: 1.3em;
	}
	.host :global([data-editor] h3) {
		font-size: 1.1em;
	}
	.host :global([data-editor] ul),
	.host :global([data-editor] ol) {
		margin: 0.3em 0;
		padding-left: 1.5em;
	}
	.host :global([data-editor] blockquote) {
		margin: 0.4em 0;
		padding-left: 12px;
		border-left: 3px solid var(--line);
		color: var(--soft);
	}
	.host :global([data-editor] code) {
		font-family: var(--font-mono);
		font-size: 0.9em;
		background: var(--hover);
		border-radius: 4px;
		padding: 1px 4px;
	}
	.host :global([data-editor] pre) {
		font-family: var(--font-mono);
		background: var(--hover);
		border-radius: 8px;
		padding: 10px 12px;
		margin: 0.4em 0;
		white-space: pre-wrap;
	}
	.host :global([data-editor] [data-code]) {
		position: relative;
	}
	.host :global([data-editor] [data-code] > button) {
		position: absolute;
		top: 6px;
		right: 6px;
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--panel);
		padding: 2px 8px;
		font-family: var(--font-ui);
		font-size: 12px;
		color: var(--muted);
		opacity: 0;
		transition: opacity 0.12s;
	}
	.host :global([data-editor] [data-code]:hover > button),
	.host :global([data-editor] [data-code] > button:focus-visible) {
		opacity: 1;
	}
	.host :global([data-editor] [data-code] > button:hover) {
		color: var(--fg);
	}
	@media (hover: none) {
		.host :global([data-editor] [data-code] > button) {
			opacity: 1;
		}
	}
	.host :global([data-editor] [data-find-cur]) {
		scroll-margin-bottom: 40px;
	}
	.host :global([data-editor] :is(h1, h2, h3)) {
		scroll-margin-top: 56px;
	}
	.host :global([data-editor] pre code) {
		background: none;
		padding: 0;
	}
	.host :global([data-editor] hr) {
		border: 0;
		border-top: 1px solid var(--line);
		margin: 1em 0;
	}
	.host :global([data-editor] a) {
		color: inherit;
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	.host :global([data-editor] ul[data-type='taskList']) {
		list-style: none;
		padding-left: 0.2em;
	}
	.host :global([data-editor] ul[data-type='taskList'] li) {
		display: flex;
		gap: 8px;
	}
	.host :global([data-editor] sup[data-fn]) {
		color: var(--accent);
		cursor: pointer;
		padding: 0 1px;
	}
	.host :global([data-editor] ol[data-footnotes]) {
		margin: 1.5em 0 0;
		padding-top: 0.6em;
		border-top: 1px solid var(--line);
		font-size: 0.9em;
		color: var(--soft);
	}
	.host :global([data-editor] [data-image]) {
		position: relative;
		width: fit-content;
		max-width: 100%;
		margin: 0.4em 0;
		border-radius: 6px;
	}
	.host :global([data-editor] [data-image].ProseMirror-selectednode) {
		outline: 2px solid var(--accent);
	}
	.host :global([data-editor] img) {
		display: block;
		max-width: 100%;
		height: auto;
		border-radius: inherit;
	}
	/* from the left: over a small image it spills into the note, not the list */
	.host :global([data-editor] [data-image-text]) {
		position: absolute;
		top: 6px;
		left: 6px;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 4px;
		font-family: var(--font-ui);
		font-size: 12px;
		opacity: 0;
		transition: opacity 0.12s;
	}
	.host :global([data-editor] [data-image-text] button) {
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--panel);
		padding: 2px 8px;
		color: var(--muted);
		font: inherit;
	}
	.host :global([data-editor] [data-image-text] button:hover) {
		color: var(--fg);
	}
	.host :global([data-editor] [data-image-text] > div) {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 2px;
		padding: 4px;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--panel);
		box-shadow: 0 8px 28px rgba(0, 0, 0, 0.14);
	}
	.host :global([data-editor] [data-image-text] > div[hidden]) {
		display: none;
	}
	.host :global([data-editor] [data-image-text] > div > button) {
		border: 0;
		text-align: left;
		white-space: nowrap;
		color: var(--fg);
	}
	.host :global([data-editor] [data-image-text] > div > button:hover) {
		background: var(--hover);
	}
	.host :global([data-editor] [data-image]:hover > [data-image-text]),
	.host :global([data-editor] [data-image-text]:focus-within),
	.host :global([data-editor] [data-image-text][data-open]) {
		opacity: 1;
	}
	@media (hover: none) {
		/* on the phone, once the image is tapped */
		.host :global([data-editor] [data-image-text]) {
			visibility: hidden;
		}
		.host :global([data-editor] [data-image].ProseMirror-selectednode > [data-image-text]),
		.host :global([data-editor] [data-image-text][data-open]) {
			opacity: 1;
			visibility: visible;
		}
	}
	.host :global([data-editor] [data-image-missing]) {
		width: min(100%, 320px);
		aspect-ratio: 4 / 3;
		background: var(--hover);
	}
	@media (max-width: 700px) {
		.compact {
			font-size: 17px;
		}
	}
</style>
