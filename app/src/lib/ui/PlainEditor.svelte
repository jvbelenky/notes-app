<script lang="ts">
	import { app } from '../state/app.svelte';
	import type { Note } from '../model/types';
	import { getEditor, setEditor, type EditorHandle } from './editorHandle';

	let { note, compact = false }: { note: Note; compact?: boolean } = $props();

	function register(el: HTMLTextAreaElement, noteId: string) {
		const handle: EditorHandle = {
			noteId,
			kind: 'plain',
			focus: () => el.focus(),
			selectionText: () => el.value.slice(el.selectionStart, el.selectionEnd)
		};
		setEditor(handle);
		if (compact) {
			el.focus();
			el.setSelectionRange(el.value.length, el.value.length);
		}
		return {
			destroy: () => {
				if (getEditor() === handle) setEditor(null);
			}
		};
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
		oninput={(e) =>
			note.type === 'plain' && app.editContent(note.id, { content: e.currentTarget.value })}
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
