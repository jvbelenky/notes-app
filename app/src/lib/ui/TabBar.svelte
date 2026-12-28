<script lang="ts">
	import { clock } from './clock.svelte';
	import { app } from '../state/app.svelte';
	import { isDue } from '../model/lifecycle';
	import { ICON } from './icons';
	import SyncDot from './SyncDot.svelte';

	let { onsettings }: { onsettings: () => void } = $props();

	const ui = $derived(app.ui);
	// the phone's note screen keeps the tab it was opened from
	const notesOn = $derived((ui.screen === 'list' || ui.screen === 'note') && ui.view === 'notes');
	const triageOn = $derived(ui.screen === 'triage');
	const archiveOn = $derived(
		(ui.screen === 'list' && ui.view === 'archive') || (ui.screen === 'note' && ui.view !== 'notes')
	);
	const tagsOn = $derived(ui.screen === 'tags');

	const due = $derived(app.notes.some((n) => isDue(n, Math.max(clock.now, Date.now()))));

	function go(screen: 'list' | 'triage' | 'tags', view?: 'notes' | 'archive') {
		if (view) app.setUi('view', view);
		app.setUi('screen', screen);
	}
</script>

<nav class="tabbar" data-tabbar aria-label="Sections">
	<button class="tab" aria-pressed={notesOn} onclick={() => go('list', 'notes')}>
		{@html ICON.plain}<span>Notes</span>
	</button>
	<button class="tab" aria-pressed={triageOn} onclick={() => go('triage')}>
		{@html ICON.cards}<span>Triage</span>{#if due}<span class="dot"></span>{/if}
	</button>
	<button
		class="tab"
		data-archive-tab
		aria-pressed={archiveOn}
		onclick={() => go('list', 'archive')}
	>
		{@html ICON.archive}<span>Archive</span>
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
		flex: 1 1 0;
		min-width: 0;
		white-space: nowrap;
		border: 0;
		background: transparent;
		padding: 3px 2px;
		border-radius: 6px;
		color: var(--muted);
		font-size: 11px;
		display: flex;
		flex-direction: column;
		gap: 1px;
		align-items: center;
		justify-content: center;
		position: relative;
	}
	.tab :global(svg.i) {
		width: 17px;
		height: 17px;
	}
	.dot {
		position: absolute;
		top: 3px;
		left: calc(50% + 9px);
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
