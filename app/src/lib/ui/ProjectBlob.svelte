<script lang="ts">
	import { app } from '../state/app.svelte';
	import { byEdited, byOrder } from '../model/search';

	import { childrenOf, shownColor, within } from '../model/tree';
	import { mouseDraggable } from '../gestures/pointer';
	import { ICON } from './icons';
	import type { Note, Tag } from '../model/types';
	import NoteRow from './NoteRow.svelte';
	import ProjectBlob from './ProjectBlob.svelte';
	import SnoozedGroup from './SnoozedGroup.svelte';
	import { clock } from './clock.svelte';
	import { splitSnoozed } from '../model/lifecycle';

	let {
		tag,
		depth = 0,
		stream = false,
		notes,
		archive,
		renamingId,
		onrename,
		onrenamed,
		renamingTag = null,
		ontagrenamed = () => {},
		onrenametag = () => {}
	}: {
		tag: Tag;
		depth?: number;
		stream?: boolean;
		notes: Note[];
		archive: boolean;
		renamingId: string | null;
		onrename: (id: string) => void;
		onrenamed: (id: string, title: string | null) => void;
		renamingTag?: string | null;
		ontagrenamed?: (id: string, name: string | null) => void;
		onrenametag?: (id: string) => void;
	} = $props();

	const renaming = $derived(renamingTag === tag.id);
	const arranged = $derived(!stream && !archive);
	const act = (f: () => void) => (e: Event) => {
		e.stopPropagation();
		f();
	};

	let done = false;
	function field(el: HTMLInputElement) {
		done = false;
		el.focus();
		el.select();
	}
	function finish(el: HTMLInputElement, save: boolean) {
		if (done) return;
		done = true;
		ontagrenamed(tag.id, save ? el.value.trim() : null);
	}

	const has = (t: Tag): boolean => {
		const set = within(app.tags, t.id);
		return notes.some((n) => n.tags.some((id) => set.has(id)));
	};
	// the indent grows for four levels, then every deeper blob lines up with the fourth
	const step = $derived(depth > 0 && depth <= 4 ? 1 : 0);

	const open = $derived(app.ui.expanded.includes(tag.id));
	const tagged = (n: Note) => n.tags.some((id) => app.tags.some((t) => t.id === id));
	const own = $derived(
		notes
			.filter((n) => (stream ? !tagged(n) : n.tags.includes(tag.id)))
			.sort(archive ? byEdited : byOrder)
	);

	// tucking snoozes away, this blob's snoozed rows wait in a closed group at its bottom
	const rows = $derived(
		app.ui.snoozedNotes === 'tuck' && !archive
			? splitSnoozed(own, Math.max(clock.now, Date.now()))
			: { main: own, snoozed: [] as Note[] }
	);

	function toggle() {
		const on = app.ui.expanded;
		app.setUi('expanded', open ? on.filter((x) => x !== tag.id) : [...on, tag.id]);
	}
</script>

{#snippet row(n: Note)}
	<NoteRow
		note={n}
		inBlob
		renaming={renamingId === n.id}
		onrename={() => onrename(n.id)}
		onrenamed={(t) => onrenamed(n.id, t)}
	/>
{/snippet}

{#if stream || !archive || has(tag)}
	<div class="blob" class:open style:--c={shownColor(app.tags, tag.id)} style:--step={step}>
		<div
			class="proj"
			data-tag={stream ? null : tag.id}
			data-stream={stream ? '1' : null}
			role="button"
			tabindex="0"
			aria-expanded={open}
			draggable={arranged && !renaming && mouseDraggable()}
			onclick={toggle}
			ondblclick={(e) =>
				arranged && !(e.target as HTMLElement).closest('input, button') && onrenametag(tag.id)}
			onkeydown={(e) => e.target === e.currentTarget && e.key === 'Enter' && toggle()}
		>
			{#if renaming}
				<input
					aria-label="Project name"
					value={tag.name}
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
				<span class="pname">{tag.name}</span>
				{#if arranged}
					<span class="pacts">
						<button
							class="act"
							title="Rename"
							aria-label="Rename"
							onclick={act(() => onrenametag(tag.id))}>{@html ICON.pencil}</button
						>
						<button
							class="act"
							title="Delete"
							aria-label="Delete"
							onclick={act(() => app.deleteTags([tag.id]))}>{@html ICON.trash}</button
						>
					</span>
				{/if}
			{/if}
		</div>
		{#if open}
			{#each rows.main as n (n.id)}{@render row(n)}{/each}
			<SnoozedGroup key={tag.id} notes={rows.snoozed} inBlob {row} />
			{#each stream ? [] : childrenOf(app.tags, tag.id) as c (c.id)}
				<ProjectBlob
					tag={c}
					depth={depth + 1}
					{notes}
					{archive}
					{renamingId}
					{onrename}
					{onrenamed}
					{renamingTag}
					{ontagrenamed}
					{onrenametag}
				/>
			{/each}
		{/if}
	</div>
{/if}

<style>
	.blob {
		--c: var(--t-gray);
		background: color-mix(in srgb, var(--c) var(--tag-tint), transparent);
		border-radius: 11px;
		margin: 4px 0;
		--indent: 8px;
	}
	.blob :global(.blob) {
		margin: 3px 5px 3px calc(var(--indent) * var(--step, 1));
	}
	.blob.open {
		padding-bottom: 4px;
	}
	.proj {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 6px 10px;
		border-radius: 11px;
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
		user-select: none;
		min-width: 0;
		color: color-mix(in srgb, var(--c) var(--tag-ink), var(--tag-ink-base));
	}
	.proj:hover {
		background: color-mix(in srgb, var(--c) 12%, transparent);
	}
	.proj {
		position: relative;
		touch-action: pan-y;
		-webkit-touch-callout: none;
	}
	.proj:global(.drop-into) {
		box-shadow: inset 0 0 0 2px var(--c);
	}
	.proj:global(.drop-before) {
		box-shadow: inset 0 2px 0 var(--c);
	}
	.proj:global(.drop-after) {
		box-shadow: inset 0 -2px 0 var(--c);
	}
	.proj:global(.dragging) {
		opacity: 0.4;
	}
	.pacts {
		display: none;
		gap: 1px;
		margin: -3px -4px -3px 0;
	}
	.proj:hover .pacts {
		display: flex;
	}
	.act {
		border: 0;
		background: transparent;
		color: inherit;
		opacity: 0.7;
		border-radius: 4px;
		padding: 4px;
		display: inline-flex;
	}
	.act:hover {
		opacity: 1;
		background: color-mix(in srgb, var(--c) 18%, var(--bg));
	}
	.act :global(svg.i) {
		width: 14px;
		height: 14px;
	}
	@media (max-width: 700px) {
		.pacts {
			display: none !important;
		}
	}
	.pname {
		flex: 1;
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.proj input {
		user-select: text;
		-webkit-user-select: text;
		flex: 1;
		min-width: 0;
		font-size: 13px;
		font-weight: 600;
		border: 1px solid var(--c);
		border-radius: 5px;
		padding: 0 5px;
		background: var(--bg);
	}
	:global(.compact) .proj {
		padding-top: 2px;
		padding-bottom: 2px;
	}
</style>
