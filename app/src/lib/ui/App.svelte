<script lang="ts">
	import { onMount } from 'svelte';
	import { app } from '../state/app.svelte';
	import { openRepo } from '../db/idb';
	import { installShortcuts } from '../keys';
	import { ICON } from './icons';
	import Rail from './Rail.svelte';
	import SettingsPop from './SettingsPop.svelte';
	import TabBar from './TabBar.svelte';
	import Toast from './Toast.svelte';

	let ready = $state(false);
	let settingsOpen = $state(false);

	onMount(() => {
		const off = installShortcuts(app);
		const hide = () => {
			if (document.visibilityState === 'hidden') void app.flush();
		};
		const flush = () => void app.flush();
		addEventListener('pagehide', flush);
		document.addEventListener('visibilitychange', hide);
		void openRepo()
			.then((repo) => app.init(repo))
			.then(() => (ready = true));
		return () => {
			off();
			removeEventListener('pagehide', flush);
			document.removeEventListener('visibilitychange', hide);
		};
	});

	$effect(() => {
		const root = document.documentElement;
		if (app.ui.theme === 'system') root.removeAttribute('data-theme');
		else root.setAttribute('data-theme', app.ui.theme);
		root.style.setProperty('--note-size', app.ui.textSize + 'px');
	});

	const toggleSettings = () => (settingsOpen = !settingsOpen);
	const title = $derived(app.ui.screen === 'triage' ? 'Triage' : 'Tags');
</script>

{#if ready}
	<div
		class="app"
		class:rail-hidden={app.ui.railHidden}
		class:show-main={app.ui.screen !== 'list'}
		style:--rail-w="{app.ui.railWidth}px"
	>
		<Rail onsettings={toggleSettings} />
		<main class="main" data-main>
			{#if app.ui.railHidden}
				<div class="bar">
					<button class="icon-btn" aria-label="Show list" title="Show list (Ctrl+\)" onclick={() => app.setUi('railHidden', false)}>
						{@html ICON.panel}
					</button>
				</div>
			{/if}
			{#if app.ui.screen === 'list' || app.ui.screen === 'note'}
				<textarea aria-label="Note"></textarea>
			{:else}
				<div class="bar"><b>{title}</b></div>
			{/if}
		</main>
		<TabBar onsettings={toggleSettings} />
	</div>
	{#if settingsOpen}
		<SettingsPop onclose={() => (settingsOpen = false)} />
	{/if}
	<Toast />
{/if}

<style>
	:global(html, body) {
		height: 100%;
		margin: 0;
	}
	:global(body) {
		background: var(--bg);
		color: var(--fg);
		font-family: var(--font-ui);
		overflow: hidden;
	}
	:global(button, input, select) {
		font: inherit;
		color: inherit;
	}
	:global(button) {
		cursor: pointer;
	}
	:global(:focus-visible) {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}
	:global(svg.i) {
		width: 15px;
		height: 15px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
		display: block;
		flex: none;
	}
	:global(.icon-btn) {
		background: transparent;
		border: 0;
		border-radius: 6px;
		padding: 6px;
		color: var(--muted);
		display: inline-flex;
	}
	:global(.icon-btn:hover) {
		background: var(--hover);
		color: var(--fg);
	}
	.app {
		display: grid;
		grid-template-columns: var(--rail-w) minmax(0, 1fr);
		height: 100%;
	}
	.app.rail-hidden {
		grid-template-columns: minmax(0, 1fr);
	}
	.app.rail-hidden :global([data-rail]) {
		display: none;
	}
	.main {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
	}
	.bar {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 8px 14px 8px 10px;
		border-bottom: 1px solid var(--line);
	}
	textarea {
		flex: 1;
		border: 0;
		resize: none;
		background: transparent;
		padding: 16px;
		font-size: var(--note-size);
	}
	@media (max-width: 700px) {
		.app,
		.app.rail-hidden {
			grid-template-columns: 100%;
		}
		.app.rail-hidden :global([data-rail]) {
			display: flex;
		}
		.main {
			display: none;
		}
		.app.show-main :global([data-rail]) {
			display: none;
		}
		.app.show-main .main {
			display: flex;
		}
	}
</style>
