<script lang="ts">
	import { app } from '../state/app.svelte';
	import { ICON } from './icons';
	import { popover } from './popover';
	import { leaveCurrent } from './noteActions';
	import { nextColor, PALETTE } from '../model/tags';
	import { walk } from '../model/tree';
	import TagPill from './TagPill.svelte';
	import { placeOf } from '../model/lifecycle';
	import type { Note, Tag } from '../model/types';

	/** One note's tags, or (`many`) the tags of several selected notes at once. */
	let {
		note,
		many,
		anchor,
		onclose,
		align = 'end'
	}: {
		note?: Note;
		many?: string[];
		anchor: HTMLElement;
		onclose: () => void;
		align?: 'end' | 'start';
	} = $props();

	let menu: HTMLElement;
	let name = $state('');
	let picked = $state<string | null>(null);
	const color = $derived(picked ?? nextColor(app.tags));
	const place = $derived(note && placeOf(note));
	const notes = $derived(many ? app.notes.filter((n) => many.includes(n.id)) : note ? [note] : []);
	/** Every note carries the tag itself. */
	const carry = (id: string) => notes.length > 0 && notes.every((n) => n.tags.includes(id));
	const untagged = $derived(notes.every((n) => n.tags.length === 0));
	const toggle = (id: string) =>
		many ? app.tagMany(many, id) : note && app.toggleTag(note.id, id);
	const toStream = () => (many ? app.untagMany(many) : note && app.setTags(note.id, []));
	const hex = $derived(color.startsWith('#') ? color : '#8a90a0');

	// the tag under the mouse, else the one with keyboard focus: new tags go inside it
	let hover = $state<string | null>(null);
	let focus = $state<string | null>(null);
	const hot = $derived(hover ?? focus);

	$effect(() => popover(menu, anchor, onclose, align));

	function create() {
		const v = name.trim();
		if (!v) return;
		const t =
			app.tags.find((x) => x.name.toLowerCase() === v.toLowerCase()) ??
			app.addTag({ name: v, color, parent: hot });
		if (!carry(t.id)) toggle(t.id);
		name = '';
		picked = null;
		focus = null;
	}

	function leave(n: Note, a: 'letGo' | 'restore' | 'untrash') {
		onclose();
		leaveCurrent(app, n.id, () => app.answer(n.id, a));
	}
</script>

{#snippet opt(t: Tag, lvl: number)}
	{@const on = carry(t.id)}
	<button
		class="opt"
		role="menuitemcheckbox"
		aria-checked={on}
		style:--lvl={Math.min(lvl, 4)}
		onmouseenter={() => (hover = t.id)}
		onmouseleave={() => (hover = null)}
		onfocus={() => (focus = t.id)}
		onclick={() => toggle(t.id)}
	>
		<span class="check">{on ? '✓' : ''}</span>
		<TagPill tag={t} />
	</button>
{/snippet}

<div
	class="pop menu"
	role="menu"
	aria-label="Tags"
	bind:this={menu}
	onfocusout={(e) => {
		if (!menu.contains(e.relatedTarget as Node | null)) focus = null;
	}}
>
	<button class="opt" role="menuitemradio" aria-checked={untagged} onclick={toStream}>
		<span class="check">{untagged ? '✓' : ''}</span>
		<span class="tag">Stream</span>
	</button>
	<div class="sep"></div>
	{#each walk(app.tags) as { tag, depth } (tag.id)}
		{@render opt(tag, depth)}
	{/each}
	<input
		type="text"
		aria-label="New tag"
		placeholder="New tag"
		autocomplete="off"
		bind:value={name}
		onkeydown={(e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				create();
			}
		}}
	/>
	<div class="swrow">
		{#each PALETTE as c}
			<button
				class="sw"
				style:--c="var(--t-{c})"
				aria-label={c}
				aria-pressed={color === c}
				onclick={() => (picked = c)}
			></button>
		{/each}
		<label class="sw custom" class:on={color.startsWith('#')} title="Custom">
			<input
				type="color"
				aria-label="Custom color"
				value={hex}
				oninput={(e) => (picked = e.currentTarget.value)}
			/>
		</label>
	</div>
	<div class="sep"></div>
	<button
		class="opt"
		role="menuitem"
		onclick={() => {
			onclose();
			app.setUi('screen', 'tags');
		}}
	>
		<span class="check">{@html ICON.shapes}</span>Edit tags
	</button>
	{#if !note}
		<!-- the select bar has its own Archive -->
	{:else if place === 'live'}
		<button class="opt" role="menuitem" onclick={() => leave(note, 'letGo')}>
			<span class="check">{@html ICON.archive}</span>Move to Archive
		</button>
	{:else if place === 'archived'}
		<button class="opt" role="menuitem" onclick={() => leave(note, 'restore')}>
			<span class="check">{@html ICON.restore}</span>Restore from Archive
		</button>
	{:else}
		<button class="opt" role="menuitem" onclick={() => leave(note, 'untrash')}>
			<span class="check">{@html ICON.restore}</span>Back to the Archive
		</button>
	{/if}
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
		font-size: 13px;
	}
	.menu {
		width: min(300px, calc(100vw - 16px));
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		max-height: calc(100% - 80px);
		overflow: auto;
	}
	.opt {
		display: flex;
		align-items: center;
		gap: 8px;
		border: 0;
		background: transparent;
		text-align: left;
		padding: 4px 6px 4px calc(6px + var(--lvl, 0) * 16px);
		border-radius: 5px;
	}
	.opt:hover {
		background: var(--hover);
	}
	.check {
		width: 14px;
		color: var(--accent);
		flex: none;
		display: inline-flex;
	}
	.sep {
		height: 1px;
		background: var(--line);
		margin: 4px 0;
	}
	input[type='text'] {
		margin: 4px 2px 2px;
		border: 1px solid var(--line);
		border-radius: 5px;
		padding: 5px 7px;
		background: var(--bg);
	}
	.swrow {
		display: flex;
		gap: 5px;
		padding: 2px 6px 4px;
	}
	.sw {
		width: 16px;
		height: 16px;
		border-radius: 4px;
		border: 2px solid transparent;
		background: var(--c);
		padding: 0;
		box-sizing: border-box;
	}
	.sw[aria-pressed='true'],
	.custom.on {
		border-color: var(--fg);
	}
	.custom {
		position: relative;
		overflow: hidden;
		--c: conic-gradient(red, yellow, lime, cyan, blue, magenta, red);
	}
	.custom input {
		position: absolute;
		inset: -4px;
		opacity: 0;
		cursor: pointer;
	}
</style>
