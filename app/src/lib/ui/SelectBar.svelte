<script lang="ts">
	import { app } from '../state/app.svelte';
	import { ICON } from './icons';
	import { leaveCurrent } from './noteActions';
	import { noteSelection } from './selection.svelte';
	import TagMenu from './TagMenu.svelte';

	/** Stands in for the tab bar while notes are selected. */
	let { archive }: { archive: boolean } = $props();

	let tagBtn = $state<HTMLButtonElement>();
	let tagging = $state(false);
	const ids = $derived([...noteSelection.ids]);

	function answer(a: 'letGo' | 'restore') {
		const cur = app.ui.currentId;
		if (cur && ids.includes(cur)) leaveCurrent(app, cur, () => app.answerMany(ids, a));
		else app.answerMany(ids, a);
		noteSelection.clear();
	}
</script>

<div class="selbar" data-selectbar role="toolbar" aria-label="Selected notes">
	{#if archive}
		<button class="icon-btn" aria-label="Restore" title="Restore" onclick={() => answer('restore')}>
			{@html ICON.restore}
		</button>
	{:else}
		<button class="icon-btn" aria-label="Archive" title="Archive" onclick={() => answer('letGo')}>
			{@html ICON.archive}
		</button>
	{/if}
	<button
		class="icon-btn"
		aria-label="Tag"
		title="Tag"
		aria-expanded={tagging}
		bind:this={tagBtn}
		onclick={() => (tagging = !tagging)}
	>
		{@html ICON.tag}
	</button>
	{#if !archive}
		<button
			class="icon-btn"
			aria-label="Move to Stream"
			title="Move to Stream"
			onclick={() => app.untagMany(ids)}
		>
			{@html ICON.plain}
		</button>
	{/if}
	<span class="grow"></span>
	<button
		class="icon-btn"
		aria-label="Clear selection"
		title="Clear selection (Esc)"
		onclick={() => noteSelection.clear()}
	>
		{@html ICON.x}
	</button>
</div>
{#if tagging && tagBtn}
	<TagMenu many={ids} anchor={tagBtn} onclose={() => (tagging = false)} />
{/if}

<style>
	.selbar {
		position: fixed;
		left: 0;
		bottom: 0;
		width: var(--rail-w);
		z-index: 37;
		box-sizing: border-box;
		height: var(--tabh);
		background: var(--rail);
		border-top: 1px solid var(--line);
		padding: 4px 4px calc(4px + env(safe-area-inset-bottom, 0px))
			max(4px, env(safe-area-inset-left, 0px));
		display: flex;
		gap: 2px;
		align-items: center;
	}
	.grow {
		flex: 1;
	}
	.icon-btn[aria-expanded='true'] {
		background: var(--hover);
		color: var(--fg);
	}
	@media (max-width: 700px) {
		.selbar {
			width: auto;
			right: 0;
			padding: 4px 10px calc(8px + env(safe-area-inset-bottom, 0px));
			gap: 8px;
		}
		.selbar :global(svg.i) {
			width: 23px;
			height: 23px;
		}
		.icon-btn {
			padding: 10px;
		}
	}
</style>
