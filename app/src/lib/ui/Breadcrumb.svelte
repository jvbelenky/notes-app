<script lang="ts">
	import { app } from '../state/app.svelte';
	import { ancestors } from '../model/tree';

	let { level, onpick }: { level: string; onpick: (id: string | null) => void } = $props();

	const trail = $derived([
		...ancestors(app.tags, level),
		...app.tags.filter((t) => t.id === level)
	]);
</script>

<nav class="crumbs" aria-label="Breadcrumb">
	<button onclick={() => onpick(null)}>All tags</button>
	{#each trail as t (t.id)}
		<span class="sep" aria-hidden="true">›</span>
		<button class:here={t.id === level} onclick={() => onpick(t.id)}>{t.name || ' '}</button>
	{/each}
</nav>

<style>
	.crumbs {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 2px;
		font-size: 13px;
	}
	button {
		border: 0;
		background: transparent;
		border-radius: 6px;
		padding: 3px 7px;
		font-size: 13px;
		color: var(--muted, inherit);
	}
	button:hover {
		background: var(--hover);
	}
	.here {
		font-weight: 600;
		color: var(--fg);
	}
	.sep {
		color: var(--muted, inherit);
		opacity: 0.6;
	}
</style>
