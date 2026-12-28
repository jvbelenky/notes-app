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
		{ type: 'plain', label: 'Plain text', word: 'Plain', icon: ICON.plain },
		{ type: 'rich', label: 'Rich text', word: 'Rich', icon: ICON.rich },
		{ type: 'whiteboard', label: 'Board', word: 'Board', icon: ICON.board }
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
			class="seg"
			class:on={type === t.type}
			aria-label={t.label}
			title={t.label}
			aria-pressed={type === t.type}
			tabindex={type === t.type ? 0 : -1}
			onclick={() => onpick(t.type, false)}
			onkeydown={(e) => key(e, i)}
		>
			{@html t.icon}<span class="word">{t.word}</span>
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
	.seg {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 24px;
		padding: 0 9px 0 7px;
		border: 0;
		background: transparent;
		border-radius: 5px;
		color: var(--muted);
		font-size: 13px;
	}
	.seg:hover {
		color: var(--fg);
	}
	.seg :global(svg.i) {
		width: 15px;
		height: 15px;
	}
	@media (max-width: 700px) {
		.seg {
			width: 28px;
			padding: 0;
			justify-content: center;
		}
		.word {
			display: none;
		}
	}
	.switch .on {
		background: var(--hover);
		color: var(--fg);
	}
</style>
