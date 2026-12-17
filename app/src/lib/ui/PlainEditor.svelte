<script lang="ts">
	import { app } from '../state/app.svelte';
	import type { Note } from '../model/types';
	import { convertContent, promotesAt } from '../model/convert';
	import { imageNode, parseDoc } from '../model/rich';
	import { imageFiles, storeImages } from '../images/store';
	import { looksLikeCode } from '../model/code';
	import { continueList, toggleCheck, type Edit } from '../model/lists';
	import { openUrl, urlAt } from '../links';
	import { isPhone } from './noteActions';
	import LinkChip from './LinkChip.svelte';
	import {
		getEditor,
		setEditor,
		setPendingCaret,
		takePendingCaret,
		type EditorHandle
	} from './editorHandle';

	let { note, compact = false }: { note: Note; compact?: boolean } = $props();

	const code = $derived(note.type === 'plain' && looksLikeCode(note.content));
	let chip = $state<{ id: string; url: string; x: number; y: number } | null>(null);

	function register(el: HTMLTextAreaElement, noteId: string) {
		const handle: EditorHandle = {
			noteId,
			kind: 'plain',
			focus: () => el.focus(),
			selectionText: () => el.value.slice(el.selectionStart, el.selectionEnd),
			scrollToHeading: () => {},
			transform: ({ fn }) => {
				const all = el.selectionStart === el.selectionEnd;
				const from = all ? 0 : el.selectionStart;
				const to = all ? el.value.length : el.selectionEnd;
				const text = el.value.slice(from, to);
				const insert = fn(text);
				if (insert !== text) apply(el, { from, to, insert });
				else el.focus();
			}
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
		chip = null;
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

	/** Applies an edit as one undo step; where the browser will not, the text is set directly. */
	function apply(el: HTMLTextAreaElement, e: Edit) {
		el.focus();
		el.setSelectionRange(e.from, e.to);
		const done = e.insert
			? document.execCommand('insertText', false, e.insert)
			: document.execCommand('delete');
		if (done) return;
		el.setRangeText(e.insert, e.from, e.to, 'end');
		el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
	}

	/** Enter continues a list; Ctrl+Enter ticks the caret's line. */
	function keydown(e: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) {
		const el = e.currentTarget;
		if (e.key !== 'Enter' || e.isComposing || el.readOnly || note.type !== 'plain') return;
		if (e.ctrlKey || e.metaKey) {
			if (e.altKey || e.shiftKey) return;
			e.preventDefault();
			apply(el, toggleCheck(el.value, el.selectionStart));
			return;
		}
		if (e.altKey || e.shiftKey || el.selectionStart !== el.selectionEnd) return;
		const edit = continueList(el.value, el.selectionStart);
		if (!edit) return;
		e.preventDefault();
		apply(el, edit);
	}

	/** Ctrl+click follows the link under the caret; on the phone, a tap on one offers to. */
	function click(e: MouseEvent & { currentTarget: HTMLTextAreaElement }) {
		const el = e.currentTarget;
		if (el.selectionStart !== el.selectionEnd) return;
		const url = urlAt(el.value, el.selectionStart);
		if (!url) return;
		if (e.ctrlKey || e.metaKey) {
			e.preventDefault();
			void openUrl(url);
		} else if (isPhone()) chip = { id: note.id, url, x: e.clientX, y: e.clientY };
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
		class:code
		aria-label="Note"
		spellcheck="true"
		value={note.content}
		readonly={note.type !== 'plain'}
		use:register={note.id}
		oninput={input}
		onpaste={paste}
		onclick={click}
		onkeydown={keydown}
	></textarea>
	{#if chip && chip.id === note.id}
		<LinkChip url={chip.url} x={chip.x} y={chip.y} onclose={() => (chip = null)} />
	{/if}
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
	.code {
		font-family: var(--font-mono);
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
