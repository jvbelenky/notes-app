<script lang="ts">
	import { app } from '../state/app.svelte';
	import { getEditor } from './editorHandle';
	import type { Note } from '../model/types';

	let {
		note,
		compact = false,
		onenter
	}: { note: Note; compact?: boolean; onenter?: () => void } = $props();

	function enter() {
		if (onenter) onenter();
		else getEditor()?.focus();
	}
</script>

{#key note.id}
	<input
		class="title"
		class:compact
		data-title
		aria-label="Title"
		placeholder="Untitled"
		autocomplete="off"
		value={note.title}
		oninput={(e) => app.editContent(note.id, { title: e.currentTarget.value })}
		onkeydown={(e) => {
			if (e.key !== 'Enter' || e.isComposing) return;
			e.preventDefault();
			enter();
		}}
	/>
{/key}

<style>
	.title {
		display: block;
		width: 100%;
		box-sizing: border-box;
		flex: none;
		border: 0;
		border-radius: 0;
		background: transparent;
		color: var(--fg);
		padding: 18px max(16px, env(safe-area-inset-right, 0px)) 2px 16px;
		font-size: 32px;
		font-weight: 700;
		line-height: 1.2;
		outline: none;
	}
	.title::placeholder {
		color: var(--muted);
		opacity: 0.55;
	}
	.title.compact {
		padding: 2px 0;
	}
	@media (max-width: 700px) {
		.title {
			font-size: 30px;
		}
	}
</style>
