<script lang="ts">
	import { onMount } from 'svelte';
	import { app } from '../state/app.svelte';
	import { openRepo } from '../db/idb';
	import { installShortcuts, pushKeyLayer } from '../keys';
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
			.catch((err: unknown) => {
				app.toast = { text: 'Not saved: ' + (err instanceof Error ? err.message : 'storage unavailable') };
			})
			.then(() => {
				app.ui.railWidth = Math.max(180, Math.min(560, app.ui.railWidth));
				ready = true;
			});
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

	$effect(() => {
		if (!ready || app.ui.screen === 'list' || app.ui.screen === 'note') return;
		return pushKeyLayer((e) => {
			if (e.key !== 'Escape') return false;
			app.setUi('screen', 'list');
			return true;
		});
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
			{#if app.ui.railHidden || app.ui.screen !== 'list'}
				<div class="bar">
					{#if app.ui.screen === 'triage' || app.ui.screen === 'tags'}
						<button class="leave" aria-label="Back to notes" onclick={() => app.setUi('screen', 'list')}>
							&lsaquo; Notes <kbd>Esc</kbd>
						</button>
						<b>{title}</b>
					{/if}
					{#if app.ui.railHidden}
						<button class="icon-btn show" aria-label="Show list" title="Show list (Ctrl+\)" onclick={() => app.setUi('railHidden', false)}>
							{@html ICON.panel}
						</button>
					{/if}
					<span class="spacer"></span>
					<button class="icon-btn m-gear" aria-label="Settings" data-settings-btn onclick={toggleSettings}>
						{@html ICON.gear}
					</button>
				</div>
			{/if}
			{#if app.ui.screen === 'list' || app.ui.screen === 'note'}
				<textarea aria-label="Note"></textarea>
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
	.spacer {
		flex: 1;
	}
	.m-gear {
		display: none;
	}
	.leave {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 7px 12px 7px 10px;
		border: 0;
		border-radius: 9px;
		font-size: 14px;
		font-weight: 600;
		background: var(--panel);
		color: var(--fg);
		margin-right: 6px;
	}
	.leave:hover {
		background: var(--hover);
	}
	.leave kbd {
		font: inherit;
		font-size: 11px;
		font-weight: 500;
		color: var(--muted);
		border: 1px solid var(--line);
		border-radius: 4px;
		padding: 0 5px;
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
			padding-bottom: var(--tabh);
		}
		.leave,
		.show {
			display: none;
		}
		.m-gear {
			display: inline-flex;
		}
		.bar {
			padding-top: calc(8px + env(safe-area-inset-top, 0px));
		}
		.app.show-main :global([data-rail]) {
			display: none;
		}
		.app.show-main .main {
			display: flex;
		}
	}
</style>
