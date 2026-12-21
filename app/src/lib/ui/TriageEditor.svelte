<script lang="ts">
	import { app } from '../state/app.svelte';
	import { shownColor } from '../model/tree';
	import { pushKeyLayer } from '../keys';
	import { getEditor } from './editorHandle';
	import { boardChrome } from './boardChrome.svelte';

	import type { Note } from '../model/types';
	import { ICON } from './icons';
	import NoteEditor from './NoteEditor.svelte';
	import NoteTitle from './NoteTitle.svelte';

	let { note, ondone }: { note: Note; ondone: () => void } = $props();

	// the ✓ sits in the card, not at the board's bottom: lift it above tldraw's chrome by its own offset
	let doneBtn: HTMLButtonElement;
	let lift = $state(0);
	$effect(() => {
		const top = boardChrome.top;
		const parent = doneBtn?.offsetParent;
		if (top === null || !parent) {
			lift = 0;
			return;
		}
		const measure = () => {
			lift = Math.max(0, Math.round(parent.getBoundingClientRect().bottom - top + 12 - 16));
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(parent);
		return () => ro.disconnect();
	});

	const tags = $derived(
		note.tags.map((id) => app.tags.find((t) => t.id === id)).filter((t) => !!t)
	);

	// Esc and Ctrl+S put you back on the stack; other keys belong to the note
	$effect(() =>
		pushKeyLayer((e) => {
			const save = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's';
			if (e.key !== 'Escape' && !save) return false;
			// a board keeps Esc while something is selected or being edited (tldraw has seen it;
			// returning false would let the app's own Esc leave triage)
			if (e.key === 'Escape' && getEditor()?.escapes?.()) return true;
			ondone();
			return true;
		})
	);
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
	<NoteTitle {note} compact />
	<NoteEditor {note} compact />
</div>
<button
	class="te-done"
	bind:this={doneBtn}
	style:--chrome="{lift}px"
	aria-label="Done"
	onclick={ondone}>{@html ICON.check}</button
>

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
	.te-done {
		position: absolute;
		right: max(16px, env(safe-area-inset-right, 0px));
		bottom: calc(16px + env(safe-area-inset-bottom, 0px) + var(--chrome, 0px));
		z-index: 3;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 54px;
		height: 54px;
		border: 0;
		border-radius: 50%;
		padding: 0;
		background: var(--accent);
		color: var(--accent-fg);
		box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
	}
	.te-done :global(svg.i) {
		width: 22px;
		height: 22px;
		stroke-width: 2.2;
	}
	@media (max-width: 700px) {
		.tri-edit {
			width: 100%;
			margin-bottom: 14px;
			border-radius: 18px;
		}
	}
</style>
