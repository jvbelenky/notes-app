<script lang="ts">
	import { app } from '../state/app.svelte';
	import TagPill from './TagPill.svelte';
	import TagMenu from './TagMenu.svelte';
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

	/** The chip the tag menu hangs from, while it is open. */
	let anchor = $state<HTMLElement | null>(null);
	const openFrom = (e: MouseEvent) => {
		const el = e.currentTarget as HTMLElement;
		anchor = anchor === el ? null : el;
	};
</script>

<div class="line" data-meta-line>
	<span class="pills" data-note-tags>
		{#if place === 'archived'}<span class="tag arch">Archived</span>
		{:else if place === 'trashed'}<span class="tag arch"
				>Trash · {goneText(goneInDays(note, now))}</span
			>{/if}
		{#each pills as t (t.id)}
			<button class="chip" aria-haspopup="menu" aria-expanded={!!anchor} onclick={openFrom}
				><TagPill tag={t} /></button
			>
		{/each}
		<button
			class="chip add"
			aria-haspopup="menu"
			aria-expanded={!!anchor}
			aria-label="Note tags"
			onclick={openFrom}><span class="tag">+ Tag</span></button
		>
	</span>
	<span class="meta" data-meta>{meta}</span>
</div>
{#if anchor}
	<TagMenu {note} {anchor} align="start" onclose={() => (anchor = null)} />
{/if}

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
	.chip {
		border: 0;
		background: transparent;
		padding: 0;
		border-radius: 6px;
		display: inline-flex;
		cursor: pointer;
	}
	.chip:hover :global(.tag) {
		filter: brightness(0.96);
	}
	.add .tag {
		background: transparent;
		box-shadow: inset 0 0 0 1px var(--line);
		color: var(--muted);
		font-weight: 500;
	}
	.add:hover .tag {
		color: var(--fg);
		background: var(--hover);
	}
	.meta {
		font-variant-numeric: tabular-nums;
	}
</style>
