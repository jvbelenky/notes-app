<script lang="ts">
	import { lossText } from '../model/convert';
	import type { Loss } from '../model/rich';
	import type { NoteType } from '../model/types';

	let {
		to,
		losses,
		onconvert,
		oncancel
	}: { to: NoteType; losses: Loss[]; onconvert: () => void; oncancel: () => void } = $props();
</script>

{#if losses.length}
	<div class="banner" data-loss>
		<span>{lossText(to, losses)}</span>
		<span class="spacer"></span>
		<button onclick={onconvert}>Convert</button>
		<button onclick={oncancel}>Cancel</button>
	</div>
{/if}

<style>
	.banner {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px max(14px, env(safe-area-inset-right, 0px)) 6px 16px;
		border-bottom: 1px solid var(--line);
		background: color-mix(in srgb, var(--accent) 10%, var(--bg));
		font-size: 13px;
		white-space: nowrap;
	}
	.banner > span:first-child {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.spacer {
		flex: 1;
	}
	button {
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 3px 10px;
		background: var(--bg);
		font-size: 13px;
		font-weight: 600;
	}
	button:hover {
		background: var(--hover);
	}
</style>
