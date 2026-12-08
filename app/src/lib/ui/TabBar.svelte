<script lang="ts">
	import { app } from '../state/app.svelte';
	import { isDue } from '../model/lifecycle';
	import { ICON } from './icons';
	import SyncDot from './SyncDot.svelte';
	import { MediaQuery } from 'svelte/reactivity';

	let { onsettings }: { onsettings: () => void } = $props();

	const ui = $derived(app.ui);
	// the phone's note screen keeps the tab it was opened from
	const notesOn = $derived((ui.screen === 'list' || ui.screen === 'note') && ui.view === 'notes');
	const triageOn = $derived(ui.screen === 'triage');
	const archiveOn = $derived(
		(ui.screen === 'list' && ui.view === 'archive') || (ui.screen === 'note' && ui.view !== 'notes')
	);
	const tagsOn = $derived(ui.screen === 'tags');

	const toNotes = $derived(ui.view !== 'notes');
	const phone = new MediaQuery('max-width: 700px');

	let tick = $state(Date.now());
	$effect(() => {
		const id = setInterval(() => (tick = Date.now()), 60_000);
		return () => clearInterval(id);
	});
	const due = $derived(app.notes.some((n) => isDue(n, Math.max(tick, Date.now()))));

	function archive() {
		if (toNotes && !matchMedia('(max-width: 700px)').matches) go('list', 'notes');
		else go('list', 'archive');
	}

	function go(screen: 'list' | 'triage' | 'tags', view?: 'notes' | 'archive') {
		if (view) app.setUi('view', view);
		app.setUi('screen', screen);
	}
</script>

<nav class="tabbar" data-tabbar aria-label="Sections">
	<button class="tab m-tab" aria-pressed={notesOn} onclick={() => go('list', 'notes')}>
		{@html ICON.plain}<span>Notes</span>
	</button>
	<button class="tab" aria-pressed={triageOn} onclick={() => go('triage')}>
		{@html ICON.cards}<span>Triage</span>{#if due}<span class="dot"></span>{/if}
	</button>
	<button
		class="tab"
		data-archive-tab
		aria-pressed={archiveOn || (!phone.current && toNotes && ui.screen !== 'list')}
		onclick={archive}
	>
		{#if toNotes}
			<span class="desk-only">{@html ICON.restore}</span><span class="desk-only">Notes</span>
			<span class="m-only">{@html ICON.archive}</span><span class="m-only">Archive</span>
		{:else}
			{@html ICON.archive}<span>Archive</span>
		{/if}
	</button>
	<button class="tab tags" aria-pressed={tagsOn} onclick={() => go('tags')}>
		{@html ICON.tag}<span>Tags</span>
	</button>
	<button class="icon-btn gear" aria-label="Settings" data-settings-btn onclick={onsettings}>
		{@html ICON.gear}
	</button>
	<SyncDot only="desktop" />
</nav>

<style>
	:global(:root) {
		--tabh: 45px;
	}
	.tabbar {
		position: fixed;
		left: 0;
		bottom: 0;
		width: var(--rail-w);
		z-index: 36;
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
	.tab {
		flex: 1;
		min-width: 0;
		white-space: nowrap;
		text-align: left;
		border: 0;
		background: transparent;
		padding: 6px 8px;
		border-radius: 5px;
		color: var(--muted);
		font-size: 12.5px;
		display: flex;
		gap: 7px;
		align-items: center;
	}
	.tab.tags {
		flex: none;
	}
	.dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--t-red);
		flex: none;
	}
	.tab:hover,
	.tab[aria-pressed='true'] {
		background: var(--hover);
		color: var(--fg);
	}
	.tab:global(.drop-target) {
		background: var(--arch-bg);
		color: var(--arch-fg);
		outline: 2px dashed var(--arch-fg);
		outline-offset: -2px;
	}
	.m-tab,
	.m-only {
		display: none;
	}
	.desk-only {
		display: contents;
	}
	:global(.rail-hidden) .tabbar,
	:global(.full) .tabbar {
		display: none;
	}
	@media (max-width: 700px) {
		:global(:root) {
			--tabh: calc(68px + env(safe-area-inset-bottom, 0px));
		}
		:global(.rail-hidden) .tabbar,
		:global(.full) .tabbar {
			display: flex;
		}
		.tabbar {
			width: auto;
			right: 0;
			padding: 4px 6px calc(8px + env(safe-area-inset-bottom, 0px));
			background: var(--rail);
		}
		.m-tab {
			display: flex;
		}
		.m-only {
			display: contents;
		}
		.desk-only {
			display: none;
		}
		.tab,
		.tab.tags {
			min-height: 0;
			height: 100%;
			flex: 1 1 0;
			flex-direction: column;
			justify-content: center;
			gap: 3px;
			padding: 6px 2px;
			border-radius: 14px;
			font-size: 11.5px;
			font-weight: 600;
			text-align: center;
		}
		.tab :global(svg.i) {
			width: 23px;
			height: 23px;
		}
		.tab[aria-pressed='true'] {
			color: var(--accent);
			background: transparent;
		}
		.tab[aria-pressed='true'] :global(svg.i) {
			background: var(--hover);
			border-radius: 999px;
			padding: 3px 14px;
			box-sizing: content-box;
			margin: -3px 0;
		}
		.tab:active {
			background: var(--hover);
		}
		.gear {
			display: none;
		}
		.tab {
			position: relative;
		}
		.dot {
			position: absolute;
			top: 6px;
			left: calc(50% + 14px);
		}
	}
</style>
