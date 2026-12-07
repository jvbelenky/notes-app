<script lang="ts">
	import { ICON } from './icons';
	import NoteRow from './NoteRow.svelte';
	import type { Note } from '../model/types';

	let {
		notes,
		renamingId,
		onrename,
		onrenamed
	}: {
		notes: Note[];
		renamingId: string | null;
		onrename: (id: string) => void;
		onrenamed: (id: string, title: string | null) => void;
	} = $props();
</script>

{#if notes.length}
	<div class="now-box">
		<div class="now-head">{@html ICON.bolt}<span>Now</span></div>
		{#each notes as n (n.id)}
			<NoteRow
				note={n}
				now
				renaming={renamingId === n.id}
				onrename={() => onrename(n.id)}
				onrenamed={(t) => onrenamed(n.id, t)}
			/>
		{/each}
	</div>
{/if}

<style>
	.now-box {
		margin: 6px 0 8px;
		border-radius: 12px;
		padding: 2px 4px 4px;
		background: color-mix(in srgb, var(--t-orange) 14%, var(--bg));
		border: 1.5px solid color-mix(in srgb, var(--t-orange) 70%, transparent);
	}
	.now-head {
		display: flex;
		align-items: center;
		gap: 5px;
		padding: 7px 6px 4px;
		font-size: 12px;
		font-weight: 800;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: color-mix(in srgb, var(--t-orange) 80%, var(--tag-ink-base));
	}
	.now-head :global(svg.i) {
		width: 15px;
		height: 15px;
		fill: currentColor;
	}
</style>
