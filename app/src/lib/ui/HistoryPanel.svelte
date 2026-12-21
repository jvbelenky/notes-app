<script lang="ts">
	import { onMount } from 'svelte';
	import { app } from '../state/app.svelte';
	import { pushKeyLayer } from '../keys';
	import { formatDate } from '../model/date';
	import { textOf } from '../model/text';
	import type { Note, Version } from '../model/types';
	import { mergeVersions } from '../sync/versions';
	import { ICON } from './icons';
	import BoardThumb from './BoardThumb.svelte';
	import { parseBoard } from '../model/board';

	let {
		note,
		selected,
		onselect,
		onclose
	}: {
		note: Note;
		selected: string | null;
		onselect: (id: string) => void;
		onclose: () => void;
	} = $props();

	// local versions show as soon as they are read; the server's join them when they come
	let local = $state.raw<Version[] | null>(null);
	let remote = $state.raw<Version[]>([]);
	const versions = $derived(local ? mergeVersions(local, remote) : []);
	const chosen = $derived(versions.find((v) => v.id === selected));

	async function loadLocal() {
		local = await app.localVersions(note.id);
	}

	onMount(() => {
		let gone = false;
		void loadLocal();
		void app.serverVersions(note.id).then((vs) => {
			if (!gone) remote = vs;
		});
		return () => (gone = true);
	});

	$effect(() =>
		pushKeyLayer((e) => {
			if (e.key !== 'Escape') return false;
			onclose();
			return true;
		})
	);

	const firstLine = (v: Version) =>
		v.title.trim() ||
		textOf(v)
			.split('\n')
			.find((l) => l.trim())
			?.trim() ||
		'';

	async function restore() {
		if (!chosen) return;
		await app.restoreVersion(chosen);
		await loadLocal();
	}
</script>

<aside class="history" aria-label="History">
	<div class="head">
		<button class="icon-btn close" aria-label="Close" onclick={onclose}>
			<span class="phone">{@html ICON.chevL}</span><span class="desk">{@html ICON.x}</span>
		</button>
		<b>History</b>
	</div>
	{#if local && versions.length === 0}
		<p class="empty">No history</p>
	{:else}
		<div class="list">
			{#each versions as v (v.id)}
				<button
					class="item"
					data-version
					aria-pressed={v.id === selected}
					onclick={() => onselect(v.id)}
				>
					<span class="date">{formatDate(v.createdAt, app.ui.dateFormat)}</span>
					<span class="line">{firstLine(v)}</span>
				</button>
			{/each}
		</div>
	{/if}
	{#if chosen}
		<div class="preview" data-preview>
			{#if chosen.title}<b class="title">{chosen.title}</b>{/if}
			{#if chosen.type === 'whiteboard' && parseBoard(chosen.content).form !== 'bad'}
				<div class="thumb"><BoardThumb content={chosen.content} /></div>
			{/if}
			<div class="text">{textOf(chosen)}</div>
		</div>
		<div class="foot">
			<button class="restore" onclick={restore}>Restore</button>
		</div>
	{/if}
</aside>

<style>
	.history {
		width: 320px;
		flex: none;
		display: flex;
		flex-direction: column;
		min-height: 0;
		border-left: 1px solid var(--line);
		background: var(--bg);
	}
	.head {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 8px 12px 8px 8px;
		border-bottom: 1px solid var(--line);
	}
	.head b {
		font-size: 14px;
	}
	.phone {
		display: none;
	}
	.empty {
		margin: 0;
		padding: 16px;
		color: var(--muted);
	}
	.list {
		flex: 0 1 auto;
		max-height: 45%;
		overflow: auto;
		padding: 6px;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.item {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 1px;
		text-align: left;
		border: 0;
		border-radius: 6px;
		background: transparent;
		padding: 6px 8px;
		min-width: 0;
	}
	.item:hover {
		background: var(--hover);
	}
	.item[aria-pressed='true'] {
		background: color-mix(in srgb, var(--accent) 14%, var(--bg));
	}
	.date {
		font-size: 12px;
		color: var(--muted);
		font-variant-numeric: tabular-nums;
	}
	.line {
		font-size: 13px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.preview {
		flex: 1;
		min-height: 0;
		overflow: auto;
		padding: 12px 16px;
		border-top: 1px solid var(--line);
		font-family: var(--font-note);
		font-size: var(--note-size);
		line-height: 1.55;
	}
	.title {
		display: block;
		margin-bottom: 6px;
	}
	.thumb {
		height: 240px;
		margin-bottom: 10px;
	}
	.text {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.foot {
		display: flex;
		justify-content: flex-end;
		padding: 8px 12px calc(8px + env(safe-area-inset-bottom, 0px));
		border-top: 1px solid var(--line);
	}
	.restore {
		border: 0;
		border-radius: 7px;
		padding: 6px 14px;
		background: var(--accent);
		color: var(--accent-fg);
		font-weight: 600;
	}
	@media (max-width: 700px) {
		.history {
			position: fixed;
			inset: 0;
			z-index: 38;
			width: auto;
			border-left: 0;
		}
		.head {
			padding-top: calc(8px + env(safe-area-inset-top, 0px));
		}
		.close {
			background: var(--panel);
			border-radius: 9px;
			padding: 7px 8px;
			color: var(--fg);
		}
		.phone {
			display: inline-flex;
		}
		.desk {
			display: none;
		}
		.list {
			max-height: 40%;
		}
	}
</style>
