<script lang="ts">
	import type { Snippet } from 'svelte';
	import { textOf } from '../model/rich';
	import type { Note } from '../model/types';
	import PlainEditor from './PlainEditor.svelte';
	import RichEditor from './RichEditor.svelte';
	import NoteTitle from './NoteTitle.svelte';

	/**
	 * `compact`: the triage card's in-place editor, which also takes the caret at the end.
	 * `top`: shown at the top of an editable note, under any toolbar.
	 */
	let { note, compact = false, top }: { note: Note; compact?: boolean; top?: Snippet } = $props();
</script>

{#snippet editor()}
	{#if note.type === 'plain'}
		<PlainEditor {note} {compact} {top} />
	{:else if note.type === 'rich'}
		{#key note.id}
			<RichEditor {note} {compact} {top} />
		{/key}
	{:else}
		<div class="readonly" class:compact>{textOf(note)}</div>
	{/if}
{/snippet}

{#if compact}
	{@render editor()}
{:else}
	<div class="page">
		<NoteTitle {note} />
		{@render editor()}
	</div>
{/if}

<style>
	.page {
		flex: 1;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.readonly {
		flex: 1;
		min-width: 0;
		min-height: 0;
		overflow: auto;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		padding: 16px max(16px, env(safe-area-inset-right, 0px)) 16px 16px;
		font-family: var(--font-note);
		font-size: var(--note-size);
		line-height: 1.55;
	}
	.compact {
		padding: 0;
		line-height: 1.5;
	}
</style>
