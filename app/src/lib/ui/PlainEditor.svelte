<script lang="ts">
	import { app } from '../state/app.svelte';
	import type { Note } from '../model/types';

	let { note }: { note: Note } = $props();
</script>

{#key note.id}
	<textarea
		data-editor
		aria-label="Note"
		spellcheck="true"
		value={note.content}
		readonly={note.type !== 'plain'}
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
</style>
