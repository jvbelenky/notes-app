<script lang="ts">
	import { app } from '../state/app.svelte';

	/** Which layout its gear shows in. */
	let { only }: { only: 'desktop' | 'phone' } = $props();

	const LABEL = {
		idle: 'In sync',
		syncing: 'Syncing',
		offline: 'Offline',
		refused: 'Wrong passphrase'
	} as const;

	const status = $derived(app.sync.status);
</script>

{#if status !== 'off'}
	<span class="sync-dot {status} {only}" data-sync-dot role="img" aria-label={LABEL[status]}></span>
{/if}

<style>
	.sync-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		flex: none;
		align-self: flex-start;
		margin: 4px 0 0 -9px;
		pointer-events: none;
		background: var(--muted);
	}
	.idle {
		opacity: 0.45;
	}
	.syncing {
		background: var(--accent);
	}
	.offline {
		background: var(--t-orange);
	}
	.refused {
		background: var(--t-red);
	}
	.phone {
		display: none;
	}
	@media (max-width: 700px) {
		.phone {
			display: block;
		}
		.desktop {
			display: none;
		}
	}
</style>
