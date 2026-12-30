<script lang="ts">
	import { app } from '../state/app.svelte';
	import { ICON } from './icons';
	import { popover } from './popover';
	import {
		copyImage,
		copyText,
		counts,
		leaveCurrent,
		openHistory,
		readImages,
		snoozeAt,
		shareFile,
		snoozePresets
	} from './noteActions';
	import { placeOf } from '../model/lifecycle';
	import { parseDoc, toMarkdown } from '../model/rich';
	import { noteImages, textOf } from '../model/text';
	import { CLEANUPS, type Cleanup } from '../model/cleanups';
	import { getEditor } from './editorHandle';
	import { openFind } from '../keys';
	import type { Note } from '../model/types';
	import { snippet } from '../model/search';
	import { isDesktop } from '../desktop';
	import { openUrl } from '../links';

	let {
		note,
		anchor,
		onclose,
		onoutline
	}: { note: Note; anchor: HTMLElement; onclose: () => void; onoutline?: () => void } = $props();

	// what the stored doc says; the Outline reads the headings themselves when it opens
	const hasHeadings = $derived(note.type === 'rich' && note.content.includes('"type":"heading"'));

	let menu: HTMLElement;
	let snoozing = $state(false);
	let cleaning = $state(false);
	// this note's open editor, as the menu opened: its selection is still the one made before
	const opened = getEditor();
	const editor = $derived(opened?.noteId === note.id ? opened : null);
	const counted = $derived(editor?.selectionText() || textOf(note));
	const place = $derived(placeOf(note));
	const images = $derived(noteImages(note));
	const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
	const presets = snoozePresets(Date.now());
	const tomorrow = new Date(presets[0].at - new Date().getTimezoneOffset() * 60_000)
		.toISOString()
		.slice(0, 10);

	$effect(() => popover(menu, anchor, onclose));

	function snooze(at: number) {
		onclose();
		app.snoozeUntil(note.id, at);
	}

	function pickDate(v: string) {
		const at = snoozeAt(v, Date.now());
		if (at) snooze(at);
	}

	const board = $derived(editor?.kind === 'board' ? editor : null);
	const exported = () =>
		note.type === 'rich'
			? toMarkdown(parseDoc(note.content))
			: note.type === 'whiteboard'
				? textOf(note)
				: note.content;

	// a board's picture starts rendering as the menu opens, so the tap that follows is not spent
	// waiting; it is rendered again whenever the board changes, never reused once the menu closes
	let render: Promise<Blob | null> | null = null;
	$effect(() => {
		void note.content;
		const r = board?.exportPng?.() ?? null;
		r?.catch(() => {});
		render = r;
	});

	function copy() {
		onclose();
		const r = render;
		if (!r) return void copyText(app, exported());
		let empty = false;
		void copyImage(
			app,
			r.then((b) => {
				if (!b) {
					empty = true;
					throw new Error('empty');
				}
				return b;
			})
		).then(() => {
			if (empty) app.toast = { text: 'Empty board' };
		});
	}

	function copyImagesText() {
		onclose();
		void readImages(app, images, (text) => copyText(app, text));
	}

	function shareText() {
		const text = exported();
		if (!text.trim()) {
			app.toast = { text: 'Empty board' };
			return;
		}
		void navigator.share({ title: note.title || undefined, text }).catch(() => {});
	}

	async function share() {
		onclose();
		const r = render;
		if (!r)
			return void navigator
				.share({ title: note.title || undefined, text: exported() })
				.catch(() => {});
		try {
			const blob = await r;
			if (!blob || !(await shareFile(blob, 'board.png'))) shareText();
		} catch {
			app.toast = { text: 'Could not share' };
			shareText();
		}
	}

	function cleanUp(c: Cleanup) {
		onclose();
		editor?.transform(c);
	}

	function findAndReplace() {
		onclose();
		openFind(true);
	}

	function history() {
		onclose();
		openHistory(note.id);
	}

	function outline() {
		onclose();
		onoutline?.();
	}

	function pin() {
		onclose();
		app.setPinned(note.id, !note.pinned);
	}

	function forClaude() {
		onclose();
		app.setForClaude(note.id, !note.forClaude);
	}

	function askClaude() {
		onclose();
		const q = encodeURIComponent(`Take care of my note “${note.title.trim() || snippet(note)}”`);
		void openUrl(`claude://claude.ai/new?q=${q}`);
	}

	const desktop = isDesktop();

	function leave(a: 'letGo' | 'restore' | 'trash' | 'untrash' | 'deleteForGood') {
		onclose();
		leaveCurrent(app, note.id, () => app.answer(note.id, a));
	}
</script>

<div class="pop menu" role="menu" aria-label="Note" bind:this={menu}>
	{#if snoozing}
		{#each presets as p}
			<button class="opt" role="menuitem" onclick={() => snooze(p.at)}>{p.label}</button>
		{/each}
		<input
			type="date"
			aria-label="Snooze date"
			min={tomorrow}
			onchange={(e) => pickDate(e.currentTarget.value)}
		/>
	{:else if cleaning}
		{#each CLEANUPS as c}
			<button class="opt" role="menuitem" onclick={() => cleanUp(c)}>{c.label}</button>
		{/each}
	{:else}
		<button class="opt" role="menuitem" onclick={() => (snoozing = true)}>
			<span class="ic">{@html ICON.clock}</span>Snooze until…
		</button>
		{#if editor && !board}
			<button class="opt" role="menuitem" onclick={() => (cleaning = true)}>
				<span class="ic">{@html ICON.wand}</span>Clean up…
			</button>
			<button class="opt" role="menuitem" onclick={findAndReplace}>
				<span class="ic">{@html ICON.search}</span>Find and replace
			</button>
		{/if}
		<button class="opt" role="menuitem" onclick={copy}
			><span class="ic">{@html ICON.copy}</span>Copy all</button
		>
		{#if images.length}
			<button class="opt" role="menuitem" onclick={copyImagesText}
				><span class="ic">{@html ICON.image}</span>Copy text from images</button
			>
		{/if}
		<button class="opt" role="menuitem" onclick={history}
			><span class="ic">{@html ICON.history}</span>History</button
		>
		{#if canShare}
			<button class="opt" role="menuitem" onclick={share}
				><span class="ic">{@html ICON.share}</span>Share</button
			>
		{/if}
		{#if onoutline}
			<button class="opt" role="menuitem" disabled={!hasHeadings} onclick={outline}
				><span class="ic">{@html ICON.outline}</span>Outline</button
			>
		{/if}
		{#if place === 'live'}
			<button class="opt" role="menuitem" onclick={forClaude}>
				<span class="ic">{@html ICON.claude}</span>{note.forClaude
					? 'Not for Claude'
					: 'For Claude'}
			</button>
			{#if desktop && note.forClaude}
				<button class="opt" role="menuitem" onclick={askClaude}>
					<span class="ic">{@html ICON.claude}</span>Ask Claude
				</button>
			{/if}
		{/if}
		<!-- the desktop bar has these as buttons; the phone's has no room -->
		<div class="phone">
			<div class="sep"></div>
			{#if place === 'live'}
				<button class="opt" role="menuitem" onclick={pin}>
					<span class="ic">{@html ICON.pin}</span>{note.pinned ? 'Unpin' : 'Pin'}
				</button>
				<button class="opt" role="menuitem" onclick={() => leave('letGo')}>
					<span class="ic">{@html ICON.archive}</span>Move to Archive
				</button>
				<button class="opt" role="menuitem" onclick={() => leave('trash')}>
					<span class="ic">{@html ICON.trash}</span>Move to Trash
				</button>
			{:else if place === 'archived'}
				<button class="opt" role="menuitem" onclick={() => leave('restore')}>
					<span class="ic">{@html ICON.restore}</span>Restore
				</button>
				<button class="opt" role="menuitem" onclick={() => leave('trash')}>
					<span class="ic">{@html ICON.trash}</span>Move to Trash
				</button>
			{:else}
				<button class="opt" role="menuitem" onclick={() => leave('untrash')}>
					<span class="ic">{@html ICON.restore}</span>Restore
				</button>
				<button class="opt" role="menuitem" onclick={() => leave('deleteForGood')}>
					<span class="ic">{@html ICON.x}</span>Delete for good
				</button>
			{/if}
		</div>
		<div class="sep"></div>
		<div class="count">{counts(counted)}</div>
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
		width: 220px;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
	}
	.opt {
		display: flex;
		align-items: center;
		gap: 8px;
		border: 0;
		background: transparent;
		text-align: left;
		padding: 6px;
		border-radius: 5px;
	}
	.opt:hover:not(:disabled) {
		background: var(--hover);
	}
	.opt:disabled {
		color: var(--muted);
		opacity: 0.6;
	}
	.phone {
		display: none;
		flex-direction: column;
	}
	@media (max-width: 700px) {
		.phone {
			display: flex;
		}
	}
	.ic {
		width: 15px;
		display: inline-flex;
		color: var(--muted);
	}
	.sep {
		height: 1px;
		background: var(--line);
		margin: 4px 0;
	}
	.count {
		color: var(--muted);
		font-size: 11.5px;
		padding: 4px 6px 2px;
		font-variant-numeric: tabular-nums;
	}
	input[type='date'] {
		margin: 4px 2px 2px;
		border: 1px solid var(--line);
		border-radius: 5px;
		padding: 5px 7px;
		background: var(--bg);
	}
</style>
