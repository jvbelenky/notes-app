<script lang="ts">
	import { app } from '../state/app.svelte';
	import { byEdited, byOrder } from '../model/search';
	import { childrenOf, cssColor } from '../model/tags';
	import type { Note, Tag } from '../model/types';
	import NoteRow from './NoteRow.svelte';
	import ProjectBlob from './ProjectBlob.svelte';

	let {
		tag,
		stream = false,
		notes,
		archive,
		renamingId,
		onrename,
		onrenamed,
		renamingTag = null,
		ontagrenamed = () => {}
	}: {
		tag: Tag;
		stream?: boolean;
		notes: Note[];
		archive: boolean;
		renamingId: string | null;
		onrename: (id: string) => void;
		onrenamed: (id: string, title: string | null) => void;
		renamingTag?: string | null;
		ontagrenamed?: (id: string, name: string | null) => void;
	} = $props();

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

	const has = (t: Tag): boolean =>
		notes.some((n) => n.tags.includes(t.id)) || childrenOf(app.tags, t.id).some(has);

	const open = $derived(app.ui.expanded.includes(tag.id));
	const tagged = (n: Note) => n.tags.some((id) => app.tags.some((t) => t.id === id));
	const own = $derived(
		notes
			.filter((n) => (stream ? !tagged(n) : n.tags.includes(tag.id)) && (archive || n.triage !== 'now'))
			.sort(archive ? byEdited : byOrder)
	);

	function toggle() {
		const on = app.ui.expanded;
		app.setUi('expanded', open ? on.filter((x) => x !== tag.id) : [...on, tag.id]);
	}
</script>

{#if stream || !archive || has(tag)}
	<div class="blob" class:open style:--c={cssColor(tag.color)}>
		<div
			class="proj"
			data-tag={stream ? null : tag.id}
			data-stream={stream ? '1' : null}
			role="button"
			tabindex="0"
			aria-expanded={open}
			onclick={toggle}
			onkeydown={(e) => e.key === 'Enter' && toggle()}
		>
			{#if renamingTag === tag.id}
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
			{/if}
		</div>
		{#if open}
			{#each stream ? [] : childrenOf(app.tags, tag.id) as c (c.id)}
				<ProjectBlob tag={c} {notes} {archive} {renamingId} {onrename} {onrenamed} {renamingTag} {ontagrenamed} />
			{/each}
			{#each own as n (n.id)}
				<NoteRow
					note={n}
					inBlob
					renaming={renamingId === n.id}
					onrename={() => onrename(n.id)}
					onrenamed={(t) => onrenamed(n.id, t)}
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
	}
	.blob :global(.blob) {
		margin: 3px 5px;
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
	.proj:global(.drop-into) {
		box-shadow: inset 0 0 0 2px var(--c);
	}
	.pname {
		flex: 1;
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.proj input {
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
