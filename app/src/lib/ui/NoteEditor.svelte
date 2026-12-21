<script lang="ts">
	import type { Snippet } from 'svelte';
	import { textOf } from '../model/text';
	import type { Note } from '../model/types';
	import PlainEditor from './PlainEditor.svelte';
	import RichEditor from './RichEditor.svelte';
	import BoardEditor from './BoardEditor.svelte';
	import NoteTitle from './NoteTitle.svelte';
	import NoteMeta from './NoteMeta.svelte';

	/**
	 * `compact`: the triage card's in-place editor, which also takes the caret at the end.
	 * `top`: shown at the top of an editable note, under any toolbar.
	 */
	let { note, compact = false, top }: { note: Note; compact?: boolean; top?: Snippet } = $props();
</script>

{#snippet lead()}
	<NoteTitle {note} />
	<NoteMeta {note} />
{/snippet}

{#if note.type === 'plain'}
	<PlainEditor {note} {compact} {top} lead={compact ? undefined : lead} />
{:else if note.type === 'rich'}
	{#key note.id}
		<RichEditor {note} {compact} {top} lead={compact ? undefined : lead} />
	{/key}
{:else if note.type === 'whiteboard'}
	{#key note.id}
		<BoardEditor {note} {compact} lead={compact ? undefined : lead} />
	{/key}
{:else}
	<div class="page">
		{#if !compact}{@render lead()}{/if}
		<div class="readonly" class:compact>{textOf(note)}</div>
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
