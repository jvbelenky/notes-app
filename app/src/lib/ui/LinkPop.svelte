<script lang="ts">
	import { onMount } from 'svelte';
	import { popover } from './popover';

	let {
		anchor,
		value,
		onapply,
		onclose
	}: {
		anchor: HTMLElement;
		value: string;
		onapply: (url: string) => void;
		onclose: () => void;
	} = $props();

	let pop: HTMLElement;
	let field: HTMLInputElement;

	onMount(() => {
		const off = popover(pop, anchor, onclose);
		field.focus();
		field.select();
		return off;
	});

	function key(e: KeyboardEvent) {
		if (e.key !== 'Enter') return;
		e.preventDefault();
		onapply(field.value);
	}
</script>

<div class="pop" bind:this={pop}>
	<input
		bind:this={field}
		type="url"
		aria-label="Link"
		autocomplete="off"
		spellcheck="false"
		{value}
		onkeydown={key}
	/>
</div>

<style>
	.pop {
		position: fixed;
		z-index: 40;
		background: var(--panel);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: 0 8px 28px rgba(0, 0, 0, 0.14);
		padding: 6px;
	}
	input {
		width: min(280px, calc(100vw - 40px));
		box-sizing: border-box;
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 6px 8px;
		font-size: 13px;
		background: var(--bg);
		color: var(--fg);
		outline: none;
	}
</style>
