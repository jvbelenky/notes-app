<script lang="ts">
	import { app } from '../state/app.svelte';

	const toast = $derived(app.toast);

	$effect(() => {
		const t = toast;
		if (!t || t.stay) return;
		const id = setTimeout(() => {
			if (app.toast === t) app.toast = null;
		}, 6000);
		return () => clearTimeout(id);
	});

	function undo() {
		toast?.undo?.();
		app.toast = null;
	}
</script>

{#if toast}
	<div class="toast" role="status">
		<span>{toast.text}</span>
		{#if toast.undo}<button onclick={undo}>Undo</button>{/if}
	</div>
{/if}

<style>
	.toast {
		position: fixed;
		bottom: calc(18px + env(safe-area-inset-bottom, 0px));
		left: 50%;
		transform: translateX(-50%);
		background: var(--fg);
		color: var(--bg);
		padding: 7px 14px;
		border-radius: 6px;
		font-size: 13px;
		z-index: 40;
		width: max-content;
		box-sizing: border-box;
		display: flex;
		gap: 12px;
		align-items: center;
	}
	.toast button {
		background: transparent;
		border: 0;
		color: var(--bg);
		text-decoration: underline;
		font-size: 13px;
		padding: 0;
	}
	@media (max-width: 700px) {
		.toast {
			bottom: calc(var(--tabh) + 14px);
			max-width: calc(100% - 120px);
		}
	}
</style>
