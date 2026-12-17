<script lang="ts">
	import { onMount } from 'svelte';
	import { pushKeyLayer } from '../keys';
	import { openUrl } from '../links';

	/** The phone's way to follow a tapped link: a button just under where it was tapped. */
	let { url, x, y, onclose }: { url: string; x: number; y: number; onclose: () => void } = $props();

	let chip: HTMLButtonElement;

	onMount(() => {
		chip.style.top = Math.min(y + 8, innerHeight - chip.offsetHeight - 8) + 'px';
		chip.style.left =
			Math.max(8, Math.min(x - chip.offsetWidth / 2, innerWidth - chip.offsetWidth - 8)) + 'px';
		const off = pushKeyLayer((e) => {
			if (e.key !== 'Escape') return false;
			onclose();
			return true;
		});
		const away = (e: PointerEvent) => {
			if (!chip.contains(e.target as Node)) onclose();
		};
		window.addEventListener('pointerdown', away);
		window.addEventListener('notes:closepops', onclose);
		return () => {
			off();
			window.removeEventListener('pointerdown', away);
			window.removeEventListener('notes:closepops', onclose);
		};
	});

	function open() {
		void openUrl(url);
		onclose();
	}
</script>

<button class="chip" bind:this={chip} onclick={open}>Open</button>

<style>
	.chip {
		position: fixed;
		z-index: 40;
		border: 1px solid var(--line);
		border-radius: 999px;
		background: var(--panel);
		box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
		padding: 7px 16px;
		font-size: 14px;
		font-weight: 600;
	}
</style>
