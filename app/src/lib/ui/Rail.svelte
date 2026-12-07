<script lang="ts">
	import { app } from '../state/app.svelte';
	import { ICON } from './icons';

	let { onsettings }: { onsettings: () => void } = $props();

	const MIN = 180;
	const MAX = 560;
	const DEFAULT = 280;

	let rail: HTMLElement;
	let dragging = $state(false);

	function down(e: PointerEvent) {
		e.preventDefault();
		const el = e.currentTarget as HTMLElement;
		el.setPointerCapture(e.pointerId);
		dragging = true;
		const left = rail.getBoundingClientRect().left;
		el.onpointermove = (m) => {
			app.ui.railWidth = Math.round(
				Math.max(MIN, Math.min(MAX, innerWidth * 0.6, m.clientX - left))
			);
		};
		const end = () => {
			if (!dragging) return;
			el.onpointermove = el.onpointerup = el.onpointercancel = el.onlostpointercapture = null;
			dragging = false;
			app.setUi('railWidth', app.ui.railWidth);
		};
		el.onpointerup = el.onpointercancel = el.onlostpointercapture = end;
	}

	const title = $derived(
		app.ui.screen === 'triage'
			? 'Triage'
			: app.ui.screen === 'tags'
				? 'Tags'
				: app.ui.view === 'archive'
					? 'Archive'
					: 'Notes'
	);
</script>

<aside class="rail" data-rail bind:this={rail}>
	<div class="top">
		<div class="row">
			<h1 class="title">{title}</h1>
			<button class="icon-btn m-gear" aria-label="Settings" data-settings-btn onclick={onsettings}>
				{@html ICON.gear}
			</button>
			<button
				class="icon-btn hide"
				aria-label="Hide list"
				title="Hide list (Ctrl+\)"
				onclick={() => app.setUi('railHidden', true)}
			>
				{@html ICON.panel}
			</button>
		</div>
	</div>
	<div class="list"></div>
	<div
		class="split"
		class:active={dragging}
		data-split
		role="separator"
		aria-orientation="vertical"
		onpointerdown={down}
		ondblclick={() => app.setUi('railWidth', DEFAULT)}
	></div>
</aside>

<style>
	.rail {
		position: relative;
		background: var(--rail);
		border-right: 1px solid var(--line);
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
	}
	.top {
		padding: 10px 8px 6px max(8px, env(safe-area-inset-left, 0px));
	}
	.row {
		display: flex;
		gap: 4px;
		align-items: center;
	}
	.title {
		flex: 1;
		margin: 0;
		font-weight: 600;
		font-size: 15px;
	}
	.list {
		flex: 1;
		padding-bottom: var(--tabh);
		min-height: 0;
		overflow: auto;
	}
	.m-gear {
		display: none;
	}
	.split {
		position: absolute;
		top: 0;
		bottom: 0;
		right: -4px;
		width: 8px;
		cursor: col-resize;
		z-index: 6;
		touch-action: none;
	}
	.split::after {
		content: '';
		position: absolute;
		top: 0;
		bottom: 0;
		left: 3px;
		width: 2px;
		background: transparent;
		transition: background 0.12s;
	}
	.split:hover::after,
	.split.active::after {
		background: var(--accent);
	}
	@media (max-width: 700px) {
		.rail {
			border-right: 0;
		}
		.split,
		.hide {
			display: none;
		}
		.m-gear {
			display: inline-flex;
		}
		.top {
			padding-right: max(8px, env(safe-area-inset-right, 0px));
		}
	}
</style>
