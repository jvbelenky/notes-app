<script lang="ts">
	import { app } from '../state/app.svelte';
	import { ancestors, shownColor } from '../model/tree';
	import TagPill from './TagPill.svelte';
	import { ICON } from './icons';
	import { goneText, leaveCurrent, openNote, toggleArchive } from './noteActions';
	import { formatDate } from '../model/date';
	import { backLabel, goneInDays, placeOf, snoozedUntil } from '../model/lifecycle';
	import { clock } from './clock.svelte';
	import { snippet } from '../model/search';

	import { mouseDraggable } from '../gestures/pointer';
	import { noteSelection } from './selection.svelte';
	import type { Note } from '../model/types';

	let {
		note,
		inBlob = false,
		later = false,
		pinned = false,
		pinEnd = false,
		hit = false,
		renaming = false,
		onrename,
		onrenamed
	}: {
		note: Note;
		inBlob?: boolean;
		later?: boolean;
		/** Shown among Recent's pinned rows. */
		pinned?: boolean;
		/** The last of them: the divider goes under it. */
		pinEnd?: boolean;
		hit?: boolean;
		renaming?: boolean;
		onrename: () => void;
		onrenamed: (title: string | null) => void;
	} = $props();

	const place = $derived(placeOf(note));
	const back = $derived.by(() => {
		const now = Math.max(clock.now, Date.now());
		const at = snoozedUntil(note, now);
		return at === null ? null : backLabel(at, now);
	});
	const gone = $derived(goneInDays(note, Date.now()));
	const first = $derived(inBlob ? undefined : app.tags.find((t) => t.id === note.tags[0]));
	const stripes = $derived(first ? [...ancestors(app.tags, first.id), first] : []);
	const bubbles = $derived(
		inBlob ? [] : note.tags.flatMap((id) => app.tags.filter((t) => t.id === id))
	);
	const name = $derived(note.title.trim());
	const kind = $derived(
		app.ui.showTypeIcon && note.type !== 'plain'
			? {
					icon: note.type === 'rich' ? ICON.rich : ICON.board,
					label: note.type === 'rich' ? 'Rich text' : 'Board'
				}
			: null
	);

	let done = false;
	function field(el: HTMLInputElement) {
		done = false;
		el.focus();
		el.select();
	}
	function finish(el: HTMLInputElement, save: boolean) {
		if (done) return;
		done = true;
		onrenamed(save ? el.value.trim() : null);
	}

	const selected = $derived(noteSelection.has(note.id));

	/** The list's rows as shown, top to bottom. */
	function shownOrder(el: HTMLElement): string[] {
		return [...(el.closest('.list') ?? el).querySelectorAll<HTMLElement>('.item[data-id]')].map(
			(x) => x.dataset.id!
		);
	}

	function click(e: MouseEvent) {
		if (renaming) return;
		const pick = place !== 'trashed';
		if (pick && (e.ctrlKey || e.metaKey)) noteSelection.toggle(note.id);
		else if (pick && e.shiftKey)
			noteSelection.range(shownOrder(e.currentTarget as HTMLElement), note.id);
		else if (pick && noteSelection.mode) noteSelection.toggle(note.id);
		else open();
	}
	/** Enter opens; Space picks the row (Shift+Space, the range up to it). */
	function key(e: KeyboardEvent) {
		if (e.target !== e.currentTarget) return;
		if (e.key === 'Enter') open();
		else if (e.key === ' ' && place !== 'trashed') {
			e.preventDefault();
			if (e.shiftKey) noteSelection.range(shownOrder(e.currentTarget as HTMLElement), note.id);
			else noteSelection.toggle(note.id);
		}
	}
	function open() {
		noteSelection.clear();
		openNote(app, note.id);
	}

	const stop = (f: () => void) => (e: Event) => {
		e.stopPropagation();
		f();
	};
</script>

<!-- aria-selected marks a picked row; the row stays a button, which opens the note -->
<!-- svelte-ignore a11y_role_supports_aria_props -->
<div
	class="item"
	class:tinted={!!first}
	class:in-blob={inBlob}
	class:arch-hit={hit}
	class:selected
	class:pinned
	class:pin-end={pinEnd}
	role="button"
	tabindex="0"
	data-id={note.id}
	data-snoozed={back !== null ? '' : null}
	data-later={later ? '' : null}
	draggable={!renaming && place !== 'trashed' && mouseDraggable()}
	aria-current={note.id === app.ui.currentId}
	aria-selected={selected}
	style:--c={first ? shownColor(app.tags, first.id) : null}
	style:--edge="{stripes.length * 4}px"
	onclick={click}
	onmousedown={(e) => e.shiftKey && e.preventDefault()}
	onkeydown={key}
	ondblclick={(e) => !(e.target as HTMLElement).closest('input, .acts') && onrename()}
>
	{#if stripes.length}
		<span class="edge" aria-hidden="true">
			{#each stripes as s (s.id)}<span style:background={shownColor(app.tags, s.id)}></span>{/each}
		</span>
	{/if}
	{#if renaming}
		<input
			class="rename"
			aria-label="Note title"
			value={name}
			use:field
			onclick={(e) => e.stopPropagation()}
			onkeydown={(e) => {
				e.stopPropagation();
				if (e.key === 'Enter') finish(e.currentTarget, true);
				if (e.key === 'Escape') finish(e.currentTarget, false);
			}}
			onblur={(e) => finish(e.currentTarget, true)}
		/>
	{:else}
		<div class="s" class:named={!!name}>
			<span class="t">{name || snippet(note) || 'Empty note'}</span>
			{#if back}<span class="back cb">{@html ICON.clock}back {back}</span>{/if}
			{#if kind}<span class="kind-i" role="img" aria-label={kind.label} title={kind.label}
					>{@html kind.icon}</span
				>{/if}
		</div>
	{/if}
	<div class="m">
		<span>{formatDate(note.editedAt, app.ui.dateFormat)}</span>
		{#each bubbles as t (t.id)}<TagPill tag={t} />{/each}
		{#if back}<span class="back">{@html ICON.clock}back {back}</span>{/if}
		{#if place === 'trashed'}<span class="exp">{goneText(gone)}</span>{/if}
	</div>
	{#if !renaming}
		<span class="acts">
			<button class="act" title="Rename (F2)" aria-label="Rename" onclick={stop(onrename)}
				>{@html ICON.pencil}</button
			>
			{#if place === 'trashed'}
				<button
					class="act"
					title="Back to the Archive"
					aria-label="Back to the Archive"
					onclick={stop(() => toggleArchive(app, note.id))}
				>
					{@html ICON.restore}
				</button>
				<button
					class="act"
					title="Delete for good"
					aria-label="Delete for good"
					onclick={stop(() =>
						leaveCurrent(app, note.id, () => app.answer(note.id, 'deleteForGood'))
					)}
				>
					{@html ICON.trash}
				</button>
			{:else}
				{#if place === 'live'}
					<button
						class="act"
						title={note.pinned ? 'Unpin' : 'Pin'}
						aria-label={note.pinned ? 'Unpin' : 'Pin'}
						aria-pressed={note.pinned}
						onclick={stop(() => app.setPinned(note.id, !note.pinned))}
					>
						{@html ICON.pin}
					</button>
				{/if}
				<button
					class="act"
					title={place === 'archived' ? 'Restore' : 'Archive (Ctrl+E)'}
					aria-label={place === 'archived' ? 'Restore' : 'Archive'}
					onclick={stop(() => toggleArchive(app, note.id))}
				>
					{@html place === 'archived' ? ICON.restore : ICON.archive}
				</button>
				{#if place === 'archived' || place === 'live'}
					<button
						class="act"
						title={place === 'archived' ? 'Move to Trash (Ctrl+D)' : 'Move to Trash'}
						aria-label="Move to Trash"
						onclick={stop(() => leaveCurrent(app, note.id, () => app.answer(note.id, 'trash')))}
					>
						{@html ICON.trash}
					</button>
				{/if}
			{/if}
		</span>
	{/if}
</div>

<style>
	.item {
		position: relative;
		display: block;
		box-sizing: border-box;
		text-align: left;
		border-radius: 7px;
		margin: 1px 0;
		padding: 6px 8px 6px max(8px, calc(var(--edge, 0px) + 4px));
		cursor: pointer;
		min-width: 0;
	}
	.item {
		touch-action: pan-y;
		-webkit-touch-callout: none;
	}
	.item:hover {
		background: var(--hover);
	}
	.item:global(.dragging) {
		opacity: 0.4;
	}
	/* swiping (swipe.ts): the row fills with the answer's color and its content slides away */
	.item:global(.swiping) {
		overflow: hidden;
		background: color-mix(
			in srgb,
			var(--fate, var(--t-gray)) calc(var(--str, 0) * 30% + 8%),
			var(--bg)
		) !important;
	}
	.item:global(.swiping.go) {
		background: var(--fate) !important;
	}
	.item:global(.swiping) > .s,
	.item:global(.swiping) > .m {
		transform: translateX(var(--sx));
	}
	.item:global(.swiping.settle) > .s,
	.item:global(.swiping.settle) > .m {
		transition: transform 0.17s ease-in;
	}
	.item:global(.swiping) .acts {
		display: none !important;
	}
	.item :global(.sw-lbl) {
		position: absolute;
		top: 50%;
		transform: translateY(-50%);
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		font-weight: 700;
		color: color-mix(in srgb, var(--fate) 80%, var(--tag-ink-base));
		pointer-events: none;
	}
	.item :global(.sw-lbl[data-d='l']) {
		right: 14px;
	}
	.item :global(.sw-lbl[data-d='r']) {
		left: 14px;
	}
	.item :global(.sw-lbl svg.i) {
		width: 18px;
		height: 18px;
	}
	.item:global(.swiping.go) :global(.sw-lbl) {
		color: #fff;
	}
	.item:global(.drop-before) {
		box-shadow: inset 0 2px 0 var(--accent);
	}
	.item:global(.drop-after) {
		box-shadow: inset 0 -2px 0 var(--accent);
	}
	.item[aria-current='true'] {
		background: var(--sel);
	}
	.item.tinted {
		background: color-mix(in srgb, var(--c) 11%, transparent);
	}
	.in-blob {
		padding-left: 12px;
	}
	.item.tinted:hover,
	.in-blob:hover {
		background: color-mix(in srgb, var(--c) 18%, transparent);
	}
	.item.tinted[aria-current='true'],
	.in-blob[aria-current='true'] {
		background: color-mix(in srgb, var(--c) 30%, transparent);
	}
	.item.selected,
	.item.selected:hover,
	.item.selected[aria-current='true'] {
		background: color-mix(in srgb, var(--accent) 20%, transparent);
		box-shadow: inset 0 0 0 1.5px var(--accent);
	}
	.s {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		white-space: nowrap;
		overflow: hidden;
	}
	.s.named {
		font-weight: 600;
	}
	.t {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.kind-i {
		flex: none;
		display: inline-flex;
		margin-left: auto;
		color: var(--muted);
	}
	.kind-i :global(svg.i) {
		width: 14px;
		height: 14px;
	}
	.arch-hit .s,
	.arch-hit .m {
		opacity: 0.55;
	}
	.arch-hit:hover .s,
	.arch-hit:hover .m,
	.arch-hit[aria-current='true'] .s {
		opacity: 1;
	}
	.m {
		font-size: 11px;
		color: var(--muted);
		display: flex;
		gap: 5px;
		align-items: center;
		margin-top: 3px;
		font-variant-numeric: tabular-nums;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
	}
	.m .exp {
		color: var(--warn);
	}
	.m :global(.tag) {
		height: 16px;
		font-size: 10px;
		padding: 0 6px;
		border-radius: 5px;
	}
	.edge {
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		display: flex;
		border-radius: 7px 0 0 7px;
		overflow: hidden;
		pointer-events: none;
	}
	.edge > span {
		width: 4px;
		flex: none;
	}
	.rename {
		user-select: text;
		-webkit-user-select: text;
		width: 100%;
		box-sizing: border-box;
		font-size: 13px;
		font-weight: 600;
		border: 1px solid var(--accent);
		border-radius: 4px;
		padding: 1px 5px;
		background: var(--bg);
	}
	.acts {
		position: absolute;
		right: 5px;
		top: 50%;
		transform: translateY(-50%);
		gap: 1px;
		background: var(--hover);
		border-radius: 6px;
		padding: 1px;
	}
	.acts {
		display: none;
	}
	.item[aria-current='true'] .acts {
		background: var(--sel);
	}
	.in-blob .acts {
		background: color-mix(in srgb, var(--c) 22%, var(--bg));
	}
	.item:hover .acts {
		display: flex;
	}
	.item:hover .s,
	.item:hover .m {
		padding-right: 100px;
	}
	.act {
		border: 0;
		background: transparent;
		color: var(--muted);
		border-radius: 4px;
		padding: 4px;
		display: inline-flex;
	}
	.act:hover {
		color: var(--fg);
		background: var(--bg);
	}
	.act :global(svg.i) {
		width: 14px;
		height: 14px;
	}
	.back {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		flex: none;
	}
	.back :global(svg.i) {
		width: 11px;
		height: 11px;
	}
	.cb {
		display: none;
		margin-left: auto;
		font-size: 11px;
		color: var(--muted);
	}
	:global(.compact) .cb {
		display: inline-flex;
	}
	:global(.compact) .m .back {
		display: none;
	}
	.item[data-snoozed] > .s,
	.item[data-snoozed] > .m {
		opacity: 0.5;
	}
	.item[data-later] > .s,
	.item[data-later] > .m {
		opacity: 0.45;
	}
	/* pinned rows: a placeholder look, all of it here, to be swapped for the real one */
	.item.pin-end {
		margin-bottom: 9px;
	}
	.item.pin-end::after {
		content: '';
		position: absolute;
		left: 4px;
		right: 4px;
		bottom: -5px;
		height: 1px;
		background: var(--line);
		pointer-events: none;
	}
	:global(.compact) .item {
		padding-top: 3px;
		padding-bottom: 3px;
	}
	:global(.compact) .m {
		display: none;
	}
	:global(.compact) .s {
		font-size: 12.5px;
	}
	@media (pointer: coarse) {
		.item {
			user-select: none;
		}
	}
	@media (max-width: 700px) {
		.acts {
			display: none !important;
		}
		.item:hover .s,
		.item:hover .m {
			padding-right: 0;
		}
	}
</style>
