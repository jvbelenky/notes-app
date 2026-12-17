<script lang="ts">
	import { app } from '../state/app.svelte';
	import type { Note } from '../model/types';
	import { convertContent, promotesAt } from '../model/convert';
	import { imageNode, parseDoc } from '../model/rich';
	import { imageFiles, storeImages } from '../images/store';
	import {
		getEditor,
		setEditor,
		setPendingCaret,
		takePendingCaret,
		type EditorHandle
	} from './editorHandle';

	let { note, compact = false }: { note: Note; compact?: boolean } = $props();

	function register(el: HTMLTextAreaElement, noteId: string) {
		const handle: EditorHandle = {
			noteId,
			kind: 'plain',
			focus: () => el.focus(),
			selectionText: () => el.value.slice(el.selectionStart, el.selectionEnd)
		};
		setEditor(handle);
		const line = takePendingCaret(noteId);
		if (line !== null) {
			// back from a promotion: the caret goes to the end of the line it was on
			const lines = el.value.split('\n').slice(0, line + 1);
			const end = lines.join('\n').length;
			el.focus();
			el.setSelectionRange(end, end);
		} else if (compact) {
			el.focus();
			el.setSelectionRange(el.value.length, el.value.length);
		}
		return {
			destroy: () => {
				if (getEditor() === handle) setEditor(null);
			}
		};
	}

	function input(e: Event & { currentTarget: HTMLTextAreaElement }) {
		if (note.type !== 'plain') return;
		const el = e.currentTarget;
		app.editContent(note.id, { content: el.value });
		// one space from turning rich: fetch the rich editor now, so it is there when it does
		if (/(^|\n)#{1,3}$/.test(el.value.slice(0, el.selectionStart)))
			import('../rich/editor').catch(() => {});
		if (!(e instanceof InputEvent)) return;
		const line = promotesAt(el.value, el.selectionStart, e.inputType, e.data);
		if (line === null) return;
		setPendingCaret(note.id, line);
		app.convert(note.id, 'rich');
	}

	/** A pasted image makes the note rich, with the image after the caret's line. */
	async function paste(e: ClipboardEvent & { currentTarget: HTMLTextAreaElement }) {
		if (note.type !== 'plain') return;
		const files = imageFiles(e.clipboardData);
		if (!files.length) return;
		e.preventDefault();
		const id = note.id;
		const el = e.currentTarget;
		const line = el.value.slice(0, el.selectionStart).split('\n').length - 1;
		const { ids, saved } = await storeImages(files);
		const n = app.noteSnapshot(id);
		if (ids.length && n?.type === 'plain') {
			const doc = parseDoc(convertContent(n, 'rich').content);
			doc.content?.splice(line + 1, 0, ...ids.map(imageNode));
			setPendingCaret(id, line);
			app.convert(id, 'rich', { content: JSON.stringify(doc) });
		}
		// after the conversion's own toast: this one matters more
		if (!saved) app.toast = { text: 'Not saved' };
	}
</script>

{#key note.id}
	<textarea
		data-editor
		class:compact
		aria-label="Note"
		spellcheck="true"
		value={note.content}
		readonly={note.type !== 'plain'}
		use:register={note.id}
		oninput={input}
		onpaste={paste}
	></textarea>
{/key}

<style>
	textarea {
		flex: 1;
		min-height: 0;
		border: 0;
		outline: none;
		resize: none;
		background: transparent;
		padding: 16px max(16px, env(safe-area-inset-right, 0px)) 16px 16px;
		font-family: var(--font-note);
		font-size: var(--note-size);
		line-height: 1.55;
	}
	.compact {
		font-size: var(--note-size, 15px);
		line-height: 1.5;
		color: var(--fg);
		overflow: auto;
		padding: 0;
	}
	@media (max-width: 700px) {
		.compact {
			font-size: 17px;
		}
	}
</style>
