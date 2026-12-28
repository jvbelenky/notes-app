<script lang="ts">
	import { app } from '../state/app.svelte';
	import { ICON } from './icons';
	import NoteMenu from './NoteMenu.svelte';
	import TypeSwitch from './TypeSwitch.svelte';
	import LossBanner from './LossBanner.svelte';
	import { convertContent } from '../model/convert';
	import { parseBoard } from '../model/board';
	import { imagesOf, parseDoc } from '../model/rich';
	import { naturalSizes, type Sizes } from '../images/size';
	import { getEditor, setPendingFocus } from './editorHandle';
	import { leaveCurrent } from './noteActions';
	import { placeOf } from '../model/lifecycle';
	import type { Answer } from '../state/app.svelte';
	import type { Loss } from '../model/rich';

	import type { Note, NoteType } from '../model/types';

	let { note, onoutline }: { note: Note; onoutline: () => void } = $props();

	let open = $state(false);
	let moreBtn = $state<HTMLElement>();

	const place = $derived(placeOf(note));

	/** Archive, Trash and the like: the open note leaves for its neighbour when it leaves the list. */
	function leave(a: Answer) {
		const id = note.id;
		leaveCurrent(app, id, () => app.answer(id, a));
	}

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
	{#if note.type !== 'whiteboard' || parseBoard(note.content).form !== 'bad'}
		<TypeSwitch type={note.type} onpick={pick} />
	{/if}
	<span class="grow"></span>
	{#if place === 'live'}
		<button
			class="act snooze"
			aria-label="Snooze"
			title="Snooze"
			onclick={() => app.answer(note.id, 'snooze')}
		>
			{@html ICON.clock}<span class="word">Snooze</span>
		</button>
		<button
			class="icon-btn desk"
			aria-label={note.pinned ? 'Unpin' : 'Pin'}
			title={note.pinned ? 'Unpin' : 'Pin'}
			aria-pressed={note.pinned}
			onclick={() => app.setPinned(note.id, !note.pinned)}
		>
			{@html ICON.pin}
		</button>
		<button
			class="icon-btn desk"
			aria-label="Archive"
			title="Archive (Ctrl+E)"
			onclick={() => leave('letGo')}
		>
			{@html ICON.archive}
		</button>
		<button class="icon-btn desk" aria-label="Trash" title="Trash" onclick={() => leave('trash')}>
			{@html ICON.trash}
		</button>
	{:else if place === 'archived'}
		<button
			class="icon-btn desk"
			aria-label="Restore"
			title="Restore (Ctrl+E)"
			onclick={() => leave('restore')}
		>
			{@html ICON.restore}
		</button>
		<button
			class="icon-btn desk"
			aria-label="Trash"
			title="Trash (Ctrl+D)"
			onclick={() => leave('trash')}
		>
			{@html ICON.trash}
		</button>
	{:else}
		<button
			class="icon-btn desk"
			aria-label="Restore"
			title="Restore (Ctrl+E)"
			onclick={() => leave('untrash')}
		>
			{@html ICON.restore}
		</button>
		<button
			class="icon-btn desk"
			aria-label="Delete for good"
			title="Delete for good"
			onclick={() => leave('deleteForGood')}
		>
			{@html ICON.x}
		</button>
	{/if}
	<button
		class="icon-btn"
		bind:this={moreBtn}
		aria-haspopup="menu"
		aria-expanded={open}
		aria-label="Note menu"
		onclick={() => (open = !open)}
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
{#if open && moreBtn}
	<NoteMenu {note} anchor={moreBtn} onclose={() => (open = false)} {onoutline} />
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
	.act {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		border: 1px solid var(--line);
		background: var(--bg);
		border-radius: 7px;
		padding: 0 9px 0 7px;
		height: 28px;
		font-size: 13px;
		color: var(--fg);
	}
	.act:hover {
		background: var(--hover);
	}
	.act :global(svg.i) {
		width: 15px;
		height: 15px;
		color: var(--muted);
	}
	.icon-btn[aria-pressed='true'] {
		background: var(--hover);
		color: var(--fg);
	}
	@media (max-width: 700px) {
		.back {
			display: inline-flex;
		}
		.show,
		.desk,
		.word {
			display: none;
		}
		.snooze {
			padding: 0 7px;
		}
		.bar {
			padding-top: calc(8px + env(safe-area-inset-top, 0px));
		}
	}
</style>
