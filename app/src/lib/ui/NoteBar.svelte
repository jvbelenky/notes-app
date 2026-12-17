<script lang="ts">
	import { app } from '../state/app.svelte';
	import TagPill from './TagPill.svelte';
	import { ICON } from './icons';
	import TagMenu from './TagMenu.svelte';
	import NoteMenu from './NoteMenu.svelte';
	import TypeSwitch from './TypeSwitch.svelte';
	import LossBanner from './LossBanner.svelte';
	import { convertContent } from '../model/convert';
	import type { Loss } from '../model/rich';
	import { goneText, inText } from './noteActions';
	import { formatDate } from '../model/date';
	import { goneInDays, placeOf } from '../model/lifecycle';

	import type { Note, NoteType } from '../model/types';

	let { note, onoutline }: { note: Note; onoutline: () => void } = $props();

	let open = $state<'tags' | 'note' | null>(null);
	let tagBtn = $state<HTMLElement>();
	let moreBtn = $state<HTMLElement>();

	const place = $derived(placeOf(note));
	const meta = $derived.by(() => {
		let m = formatDate(note.editedAt, app.ui.dateFormat);
		if (place !== 'live') return m;
		if (note.triage === 'now') m += ' · in Now';
		else if (note.triage === 'on' && note.triageDue > Date.now())
			m += ` · snoozed, back ${inText(note.triageDue - Date.now())}`;
		return m;
	});
	const pills = $derived(
		note.tags.map((id) => app.tags.find((t) => t.id === id)).filter((t) => t !== undefined)
	);
	// what the stored doc says; the Outline reads the headings themselves when it opens
	const hasHeadings = $derived(note.type === 'rich' && note.content.includes('"type":"heading"'));
	const toggle = (m: 'tags' | 'note') => (open = open === m ? null : m);

	// a downgrade that drops something waits for the banner's Convert
	let asked = $state<{ id: string; to: NoteType; losses: Loss[] } | null>(null);
	const pending = $derived(asked && asked.id === note.id && asked.to !== note.type ? asked : null);

	function pick(to: NoteType) {
		asked = null;
		if (to === note.type) return;
		const { losses } = convertContent(note, to);
		if (losses.length) asked = { id: note.id, to, losses };
		else app.convert(note.id, to);
	}
</script>

<div class="bar">
	<button class="back" aria-label="Back to notes" onclick={() => app.setUi('screen', 'list')}>
		{@html ICON.chevL}<span>Notes</span>
	</button>
	{#if app.ui.railHidden}
		<button
			class="icon-btn show"
			aria-label="Show list"
			title="Show list (Ctrl+\)"
			onclick={() => app.setUi('railHidden', false)}
		>
			{@html ICON.chevR}
		</button>
	{/if}
	<button
		class="icon-btn"
		aria-label="Outline"
		title="Outline"
		disabled={!hasHeadings}
		onclick={onoutline}
	>
		{@html ICON.outline}
	</button>
	{#key note.id}
		<input
			class="title"
			data-title
			aria-label="Title"
			autocomplete="off"
			value={note.title}
			oninput={(e) => app.editContent(note.id, { title: e.currentTarget.value })}
		/>
	{/key}
	<span class="meta" data-meta>{meta}</span>
	{#if note.type === 'plain' || note.type === 'rich'}
		<TypeSwitch type={note.type} onpick={pick} />
	{/if}
	<button
		class="tagbtn"
		bind:this={tagBtn}
		aria-haspopup="menu"
		aria-expanded={open === 'tags'}
		aria-label="Note tags"
		onclick={() => toggle('tags')}
	>
		<span class="pills">
			{#if place === 'archived'}<span class="tag arch">Archived</span>
			{:else if place === 'trashed'}<span class="tag arch"
					>Trash · {goneText(goneInDays(note, Date.now()))}</span
				>{/if}
			{#each pills as t (t.id)}<TagPill tag={t} />{/each}
			{#if pills.length === 0}<span class="tag">Stream</span>{/if}
		</span>
		<span class="chev">&#9662;</span>
	</button>
	<button
		class="icon-btn"
		bind:this={moreBtn}
		aria-haspopup="menu"
		aria-expanded={open === 'note'}
		aria-label="Note menu"
		onclick={() => toggle('note')}
	>
		<svg class="i" viewBox="0 0 24 24"
			><circle cx="5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle
				cx="19"
				cy="12"
				r="1.2"
			/></svg
		>
	</button>
</div>
{#if pending}
	<LossBanner
		losses={pending.losses}
		onconvert={() => {
			app.convert(note.id, pending.to);
			asked = null;
		}}
		oncancel={() => (asked = null)}
	/>
{/if}
{#if open === 'tags' && tagBtn}
	<TagMenu {note} anchor={tagBtn} onclose={() => (open = null)} />
{:else if open === 'note' && moreBtn}
	<NoteMenu {note} anchor={moreBtn} onclose={() => (open = null)} />
{/if}

<style>
	.bar {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 8px max(14px, env(safe-area-inset-right, 0px)) 8px 10px;
		border-bottom: 1px solid var(--line);
		flex-wrap: wrap;
	}
	.back {
		display: none;
		align-items: center;
		gap: 2px;
		border: 0;
		background: var(--panel);
		border-radius: 9px;
		padding: 7px 12px 7px 6px;
		font-weight: 600;
	}
	.title {
		flex: 1 1 160px;
		min-width: 80px;
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--bg);
		padding: 4px 8px;
		font-size: 15px;
		font-weight: 600;
		outline: none;
	}
	.title:focus {
		border-color: var(--accent);
	}
	.meta {
		color: var(--muted);
		font-size: 12px;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
	.tagbtn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		border: 1px solid var(--line);
		background: var(--bg);
		border-radius: 7px;
		padding: 0 6px 0 5px;
		height: 28px;
		min-width: 0;
		max-width: 40%;
		overflow: hidden;
		color: var(--muted);
	}
	.tagbtn:hover {
		background: var(--hover);
	}
	.pills {
		display: flex;
		gap: 4px;
		overflow: hidden;
		align-items: center;
	}
	.chev {
		font-size: 9px;
	}
	@media (max-width: 700px) {
		.back {
			display: inline-flex;
		}
		.show,
		.meta {
			display: none;
		}
		.bar {
			padding-top: calc(8px + env(safe-area-inset-top, 0px));
		}
	}
</style>
