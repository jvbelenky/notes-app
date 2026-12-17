<script lang="ts">
	import { app } from '../state/app.svelte';
	import TagPill from './TagPill.svelte';
	import { goneText } from './noteActions';
	import { clock } from './clock.svelte';
	import { formatDate } from '../model/date';
	import { backLabel, goneInDays, placeOf, snoozedUntil } from '../model/lifecycle';
	import type { Note } from '../model/types';

	let { note }: { note: Note } = $props();

	const place = $derived(placeOf(note));
	const now = $derived(Math.max(clock.now, Date.now()));
	const meta = $derived.by(() => {
		let m = formatDate(note.editedAt, app.ui.dateFormat);
		if (place !== 'live') return m;
		const back = snoozedUntil(note, now);
		if (back !== null) m += ` · back ${backLabel(back, now)}`;
		return m;
	});
	const pills = $derived(
		note.tags.map((id) => app.tags.find((t) => t.id === id)).filter((t) => t !== undefined)
	);
</script>

<div class="line" data-meta-line>
	<span class="pills">
		{#if place === 'archived'}<span class="tag arch">Archived</span>
		{:else if place === 'trashed'}<span class="tag arch"
				>Trash · {goneText(goneInDays(note, now))}</span
			>{/if}
		{#each pills as t (t.id)}<TagPill tag={t} />{/each}
		{#if pills.length === 0}<span class="tag">Stream</span>{/if}
	</span>
	<span class="meta" data-meta>{meta}</span>
</div>

<style>
	.line {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 10px;
		padding: 2px max(16px, env(safe-area-inset-right, 0px)) 0 16px;
		color: var(--muted);
		font-size: 12px;
	}
	.pills {
		display: flex;
		gap: 4px;
		align-items: center;
		flex-wrap: wrap;
	}
	.meta {
		font-variant-numeric: tabular-nums;
	}
</style>
