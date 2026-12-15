<script lang="ts">
	import { app } from '../state/app.svelte';
	import { shownColor } from '../model/tree';
	import { pushKeyLayer } from '../keys';

	import type { Note } from '../model/types';
	import { ICON } from './icons';

	let { note, ondone }: { note: Note; ondone: () => void } = $props();

	const tags = $derived(
		note.tags.map((id) => app.tags.find((t) => t.id === id)).filter((t) => !!t)
	);

	// Esc and Ctrl+S put you back on the stack; other keys belong to the note
	$effect(() =>
		pushKeyLayer((e) => {
			const save = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's';
			if (e.key !== 'Escape' && !save) return false;
			ondone();
			return true;
		})
	);

	function focusEnd(el: HTMLTextAreaElement) {
		el.focus();
		el.setSelectionRange(el.value.length, el.value.length);
	}
</script>

<div
	class="tri-edit"
	data-triage-editor
	style:--c={tags[0] ? shownColor(app.tags, tags[0].id) : 'var(--t-gray)'}
>
	<div class="te-top">
		{#each tags as t (t.id)}<span class="tag" style:--c={shownColor(app.tags, t.id)}>{t.name}</span
			>{/each}
		{#if tags.length === 0}<span class="tag">Stream</span>{/if}
	</div>
	<input
		class="te-title"
		aria-label="Title"
		autocomplete="off"
		value={note.title}
		oninput={(e) => app.editContent(note.id, { title: e.currentTarget.value })}
	/>
	<textarea
		class="te-text"
		aria-label="Note"
		spellcheck="true"
		value={note.content}
		readonly={note.type !== 'plain'}
		use:focusEnd
		oninput={(e) =>
			note.type === 'plain' && app.editContent(note.id, { content: e.currentTarget.value })}
	></textarea>
</div>
<button class="te-done" onclick={ondone}>{@html ICON.check}<span>Done</span></button>

<style>
	.tri-edit {
		--c: var(--t-gray);
		flex: 1;
		min-height: 0;
		width: min(640px, 100%);
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		gap: 8px;
		border-radius: 16px;
		padding: 16px 18px 70px;
		background: color-mix(in srgb, var(--c) 8%, var(--panel));
		border: 1px solid color-mix(in srgb, var(--c) 30%, var(--line));
		animation: te-in 0.22s ease-out;
	}
	@keyframes te-in {
		from {
			transform: scale(0.93);
			opacity: 0.4;
			border-radius: 22px;
		}
		to {
			transform: none;
			opacity: 1;
		}
	}
	.te-top {
		display: flex;
		gap: 6px;
		align-items: center;
		flex-wrap: wrap;
		font-size: 12px;
		color: var(--muted);
	}
	.te-title {
		border: 0;
		background: transparent;
		font-size: 19px;
		font-weight: 650;
		color: var(--fg);
		padding: 2px 0;
		outline: none;
	}
	.te-text {
		flex: 1;
		min-height: 0;
		border: 0;
		background: transparent;
		resize: none;
		outline: none;
		font-family: var(--font-note);
		font-size: var(--note-size, 15px);
		line-height: 1.5;
		color: var(--fg);
		overflow: auto;
		padding: 0;
	}
	.te-done {
		position: absolute;
		right: max(16px, env(safe-area-inset-right, 0px));
		bottom: calc(16px + env(safe-area-inset-bottom, 0px));
		z-index: 3;
		display: inline-flex;
		align-items: center;
		gap: 7px;
		border: 0;
		border-radius: 999px;
		padding: 12px 20px 12px 16px;
		background: var(--accent);
		color: var(--accent-fg);
		font-size: 15px;
		font-weight: 650;
		box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
	}
	.te-done :global(svg.i) {
		width: 18px;
		height: 18px;
	}
	@media (max-width: 700px) {
		.tri-edit {
			width: 100%;
			margin-bottom: 14px;
			border-radius: 18px;
		}
		.te-text {
			font-size: 17px;
		}
	}
</style>
