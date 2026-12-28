<script lang="ts">
	import type { Snippet } from 'svelte';
	import { app } from '../state/app.svelte';
	import { ICON } from './icons';
	import type { Note } from '../model/types';

	/** The closed "Snoozed" group under a list or a project (the "Tuck away" setting). */
	let {
		key,
		notes,
		inBlob = false,
		row
	}: { key: string; notes: Note[]; inBlob?: boolean; row: Snippet<[Note]> } = $props();

	const open = $derived(app.ui.snoozedOpen.includes(key));

	function toggle() {
		const on = app.ui.snoozedOpen;
		app.setUi('snoozedOpen', open ? on.filter((x) => x !== key) : [...on, key]);
	}
</script>

{#if notes.length}
	<div class="snoozed" class:in-blob={inBlob} data-snoozed-group={key}>
		<button class="head" aria-expanded={open} onclick={toggle}>
			<span class="chev" class:open>{@html ICON.chevR}</span>Snoozed
		</button>
		{#if open}
			{#each notes as n (n.id)}{@render row(n)}{/each}
		{/if}
	</div>
{/if}

<style>
	.head {
		display: flex;
		align-items: center;
		gap: 4px;
		width: 100%;
		border: 0;
		background: transparent;
		text-align: left;
		padding: 12px 8px 4px 4px;
		min-height: 18px;
		font-size: 11px;
		text-transform: uppercase;
		letter-spacing: 0.07em;
		color: var(--muted);
		font-weight: 600;
		user-select: none;
	}
	.head:hover {
		color: var(--fg);
	}
	.in-blob .head {
		padding: 6px 8px 4px 10px;
	}
	.chev {
		display: inline-flex;
		transition: transform 0.12s;
	}
	.chev.open {
		transform: rotate(90deg);
	}
	.chev :global(svg.i) {
		width: 12px;
		height: 12px;
	}
	:global(.compact) .head {
		padding-top: 7px;
	}
</style>
