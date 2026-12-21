<script lang="ts">
	import type { NoteType } from '../model/types';
	import { ICON } from './icons';

	let {
		type,
		onpick
	}: {
		type: NoteType;
		/** `byKey`: picked with the arrow keys, so the keyboard stays on the switch. */
		onpick: (to: NoteType, byKey: boolean) => void;
	} = $props();

	const TYPES = [
		{ type: 'plain', label: 'Plain text', icon: ICON.plain },
		{ type: 'rich', label: 'Rich text', icon: ICON.rich },
		{ type: 'whiteboard', label: 'Board', icon: ICON.board }
	] as const;

	let group: HTMLElement;

	function key(e: KeyboardEvent, i: number) {
		const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
		const next = TYPES[i + step];
		if (!step || !next) return;
		e.preventDefault();
		group.querySelectorAll('button')[i + step]?.focus();
		onpick(next.type, true);
	}
</script>

<span class="switch" data-type-switch bind:this={group}>
	{#each TYPES as t, i (t.type)}
		<button
			class="icon-btn"
			class:on={type === t.type}
			aria-label={t.label}
			title={t.label}
			aria-pressed={type === t.type}
			tabindex={type === t.type ? 0 : -1}
			onclick={() => onpick(t.type, false)}
			onkeydown={(e) => key(e, i)}
		>
			{@html t.icon}
		</button>
	{/each}
</span>

<style>
	.switch {
		display: inline-flex;
		gap: 2px;
		border: 1px solid var(--line);
		border-radius: 7px;
		padding: 1px;
	}
	.switch .icon-btn {
		width: 26px;
		height: 24px;
		border-radius: 5px;
		color: var(--muted);
	}
	.switch .on {
		background: var(--hover);
		color: var(--fg);
	}
</style>
