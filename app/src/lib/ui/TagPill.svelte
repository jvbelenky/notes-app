<script lang="ts">
	import { app } from '../state/app.svelte';
	import { ancestors, shownColor } from '../model/tree';
	import type { Tag } from '../model/types';

	let { tag }: { tag: Tag } = $props();

	const outer = $derived(ancestors(app.tags, tag.id));
</script>

<span class="tag" style:--c={shownColor(app.tags, tag.id)}
	>{#each outer as a (a.id)}<span class="dot" style:--c={shownColor(app.tags, a.id)}
		></span>{/each}{tag.name}</span
>

<style>
	.dot {
		flex: none;
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--c);
	}
</style>
