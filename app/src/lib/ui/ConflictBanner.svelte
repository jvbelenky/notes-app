<script lang="ts">
	import { app } from '../state/app.svelte';
	import type { Note } from '../model/types';
	import { openHistory } from './noteActions';

	let { note }: { note: Note } = $props();
</script>

<div class="banner" data-conflict>
	<span>Edited on two devices</span>
	<span class="spacer"></span>
	<button onclick={() => openHistory(note.id, note.conflict)}>Compare</button>
	<button onclick={() => void app.dismissConflict(note.id)}>Dismiss</button>
</div>

<style>
	.banner {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px max(14px, env(safe-area-inset-right, 0px)) 6px 16px;
		border-bottom: 1px solid var(--line);
		background: color-mix(in srgb, var(--accent) 10%, var(--bg));
		font-size: 13px;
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
