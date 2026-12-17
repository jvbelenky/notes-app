<script lang="ts">
	import { headingsOf, parseDoc } from '../model/rich';
	import type { Note } from '../model/types';
	import { getEditor } from './editorHandle';
	import { ICON } from './icons';
	import { isPhone } from './noteActions';
	import { app } from '../state/app.svelte';

	/** The open note's headings, in place of the list; a click scrolls the note to one. */
	let { note, onclose }: { note: Note; onclose: () => void } = $props();

	const headings = $derived.by(() => {
		if (note.type !== 'rich') return [];
		try {
			return headingsOf(parseDoc(note.content));
		} catch {
			return [];
		}
	});

	function go(index: number) {
		// on the phone the note is its own screen
		if (isPhone()) app.setUi('screen', 'note');
		requestAnimationFrame(() => {
			const ed = getEditor();
			if (ed?.noteId === note.id) ed.scrollToHeading(index);
		});
	}
</script>

<nav class="outline" data-outline>
	<div class="head">
		<b>Outline</b>
		<button class="icon-btn" aria-label="Close outline" onclick={onclose}>{@html ICON.x}</button>
	</div>
	<div class="items">
		{#each headings as h, i (i)}
			<button
				class="item"
				class:top={h.level === 1}
				data-heading
				style:--level={h.level}
				onclick={() => go(i)}>{h.text}</button
			>
		{/each}
	</div>
</nav>

<style>
	.outline {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.head {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 10px 8px 6px max(14px, env(safe-area-inset-left, 0px));
	}
	.head b {
		flex: 1;
		font-size: 15px;
	}
	.items {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 0 8px 16px max(8px, env(safe-area-inset-left, 0px));
	}
	.item {
		display: block;
		width: 100%;
		text-align: left;
		border: 0;
		background: transparent;
		border-radius: 6px;
		padding: 5px 8px 5px calc(8px + (var(--level) - 1) * 14px);
		font-size: 14px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-height: 1.8em;
	}
	.top {
		font-weight: 600;
	}
	.item:hover {
		background: var(--hover);
	}
</style>
