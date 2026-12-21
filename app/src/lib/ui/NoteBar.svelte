<script lang="ts">
	import { app } from '../state/app.svelte';
	import { ICON } from './icons';
	import TagMenu from './TagMenu.svelte';
	import NoteMenu from './NoteMenu.svelte';
	import TypeSwitch from './TypeSwitch.svelte';
	import LossBanner from './LossBanner.svelte';
	import { convertContent } from '../model/convert';
	import { parseBoard } from '../model/board';
	import { imagesOf, parseDoc } from '../model/rich';
	import { naturalSizes, type Sizes } from '../images/size';
	import { getEditor, setPendingFocus } from './editorHandle';
	import type { Loss } from '../model/rich';

	import type { Note, NoteType } from '../model/types';

	let { note, onoutline }: { note: Note; onoutline: () => void } = $props();

	let open = $state<'tags' | 'note' | null>(null);
	let tagBtn = $state<HTMLElement>();
	let moreBtn = $state<HTMLElement>();

	// what the stored doc says; the Outline reads the headings themselves when it opens
	const hasHeadings = $derived(note.type === 'rich' && note.content.includes('"type":"heading"'));
	const toggle = (m: 'tags' | 'note') => (open = open === m ? null : m);

	// a downgrade that drops something waits for the banner's Convert
	let asked = $state<{ id: string; to: NoteType; losses: Loss[] } | null>(null);
	const pending = $derived(asked && asked.id === note.id && asked.to !== note.type ? asked : null);

	/** An open board's unsaved change lands in the note first (it can be 500 ms behind). */
	function flushBoard() {
		const e = getEditor();
		if (e?.kind === 'board' && e.noteId === note.id) e.flush?.();
	}

	/** A rich note's images on this device, by shape, for the board they are about to become. */
	async function sizesFor(): Promise<Sizes | undefined> {
		if (note.type !== 'rich') return undefined;
		return naturalSizes(imagesOf(parseDoc(note.content)));
	}

	async function pick(to: NoteType, byKey = false) {
		asked = null;
		if (to === note.type) return;
		flushBoard();
		const id = note.id;
		const before = note.content;
		const sizes = to === 'whiteboard' ? await sizesFor() : undefined;
		// something changed while the sizes were read: the choice is made again
		if (note.id !== id || note.content !== before || note.type === to) return;
		const { losses, content } = convertContent(note, to, { sizes });
		if (losses.length) asked = { id: note.id, to, losses };
		else {
			// clicked: the new board takes the keyboard, so Ctrl+Z right after undoes the switch
			if (to === 'whiteboard' && !byKey) setPendingFocus(note.id);
			app.convert(note.id, to, { content });
		}
	}
</script>

<div class="bar">
	<button class="back" aria-label="Back to notes" onclick={() => app.setUi('screen', 'list')}>
		{@html ICON.chevL}<span>Notes</span>
	</button>
	{#if app.ui.railHidden}
		<button
			class="icon-btn show"
			aria-label="Show list"
			title="Show list (Ctrl+\)"
			onclick={() => app.setUi('railHidden', false)}
		>
			{@html ICON.chevR}
		</button>
	{/if}
	<button
		class="icon-btn"
		aria-label="Outline"
		title="Outline"
		disabled={!hasHeadings}
		onclick={onoutline}
	>
		{@html ICON.outline}
	</button>
	<span class="grow"></span>
	{#if note.type !== 'whiteboard' || parseBoard(note.content).form !== 'bad'}
		<TypeSwitch type={note.type} onpick={pick} />
	{/if}
	<button
		class="tagbtn"
		bind:this={tagBtn}
		aria-haspopup="menu"
		aria-expanded={open === 'tags'}
		aria-label="Note tags"
		onclick={() => toggle('tags')}
	>
		{@html ICON.tag}
		<span class="chev">&#9662;</span>
	</button>
	<button
		class="icon-btn"
		bind:this={moreBtn}
		aria-haspopup="menu"
		aria-expanded={open === 'note'}
		aria-label="Note menu"
		onclick={() => toggle('note')}
	>
		<svg class="i" viewBox="0 0 24 24"
			><circle cx="5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle
				cx="19"
				cy="12"
				r="1.2"
			/></svg
		>
	</button>
</div>
{#if pending}
	<LossBanner
		to={pending.to}
		losses={pending.losses}
		onconvert={() => {
			flushBoard();
			app.convert(note.id, pending.to);
			asked = null;
		}}
		oncancel={() => (asked = null)}
	/>
{/if}
{#if open === 'tags' && tagBtn}
	<TagMenu {note} anchor={tagBtn} onclose={() => (open = null)} />
{:else if open === 'note' && moreBtn}
	<NoteMenu {note} anchor={moreBtn} onclose={() => (open = null)} />
{/if}

<style>
	.bar {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 8px max(14px, env(safe-area-inset-right, 0px)) 8px 10px;
		border-bottom: 1px solid var(--line);
		flex-wrap: wrap;
	}
	.back {
		display: none;
		align-items: center;
		gap: 2px;
		border: 0;
		background: var(--panel);
		border-radius: 12px;
		min-height: 44px;
		padding: 0 16px 0 8px;
		font-size: 16px;
		font-weight: 650;
	}
	.back :global(svg.i) {
		width: 22px;
		height: 22px;
	}
	.grow {
		flex: 1;
	}
	.tagbtn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		border: 1px solid var(--line);
		background: var(--bg);
		border-radius: 7px;
		padding: 0 6px 0 5px;
		height: 28px;
		min-width: 0;
		max-width: 40%;
		overflow: hidden;
		color: var(--muted);
	}
	.tagbtn:hover {
		background: var(--hover);
	}
	.chev {
		font-size: 9px;
	}
	@media (max-width: 700px) {
		.back {
			display: inline-flex;
		}
		.show {
			display: none;
		}
		.bar {
			padding-top: calc(8px + env(safe-area-inset-top, 0px));
		}
	}
</style>
