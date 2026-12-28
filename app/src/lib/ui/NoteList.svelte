<script lang="ts">
	import { app } from '../state/app.svelte';
	import { ICON } from './icons';
	import { newNote } from './noteActions';
	import NoteRow from './NoteRow.svelte';
	import { clock } from './clock.svelte';
	import ProjectBlob from './ProjectBlob.svelte';
	import TagZone from './TagZone.svelte';
	import SelectBar from './SelectBar.svelte';
	import { noteSelection } from './selection.svelte';
	import { pushKeyLayer } from '../keys';
	import { untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { installListDrag, type ZonePlace } from '../gestures/pointer';
	import { byEdited, listNotes, search } from '../model/search';
	import { isDue, pinFirst, splitLater, splitSnoozed } from '../model/lifecycle';
	import SnoozedGroup from './SnoozedGroup.svelte';

	import { ancestors, childrenOf, walk, within } from '../model/tree';
	import TagPill from './TagPill.svelte';
	import type { Note, Tag } from '../model/types';

	const STREAM: Tag = {
		id: 'stream',
		name: 'Stream',
		color: 'gray',
		parent: null,
		group: false,
		order: 0,
		x: null,
		y: null,
		changedAt: 0
	};

	let query = $state('');
	let focused = $state(false);
	let pressing = false;
	let searchEl = $state<HTMLInputElement>();
	$effect(() => {
		const down = () => (pressing = true);
		const up = () => (pressing = false);
		window.addEventListener('pointerdown', down, true);
		window.addEventListener('pointerup', up, true);
		window.addEventListener('pointercancel', up, true);
		return () => {
			window.removeEventListener('pointerdown', down, true);
			window.removeEventListener('pointerup', up, true);
			window.removeEventListener('pointercancel', up, true);
		};
	});
	/**
	 * A press or tap that takes focus from search keeps the chips until its click
	 * has landed, so the rows don't jump from under it. (A tap blurs after its pointerup.)
	 */
	function blurred() {
		const hide = () =>
			setTimeout(() => {
				if (document.activeElement !== searchEl) focused = false;
			});
		if (!pressing) return hide();
		window.addEventListener('pointerup', hide, { once: true });
		window.addEventListener('pointercancel', hide, { once: true });
	}
	let filterTag = $state<string | null>(null);
	let renamingId = $state<string | null>(null);
	let renamingTag = $state<string | null>(null);
	let freshTag: string | null = null;
	let root: HTMLElement;
	let zone = $state<ZonePlace | false>(false);
	let zoneHot = $state(false);

	$effect(() => {
		if (filterTag && !app.tags.some((t) => t.id === filterTag)) filterTag = null;
	});

	const view = $derived(app.ui.view);
	const archive = $derived(view === 'archive');
	const trash = $derived(view === 'trash');
	const place = $derived(archive ? 'archived' : trash ? 'trashed' : 'live');
	const tagFilter = $derived(
		!trash && filterTag && app.tags.some((t) => t.id === filterTag) ? filterTag : null
	);
	const filtering = $derived(!trash && (query.trim() !== '' || tagFilter !== null));
	const flat = $derived(trash || filtering || app.ui.listView === 'recent');
	const tagIds = $derived(tagFilter ? [...within(app.tags, tagFilter)] : undefined);
	const pool = $derived(listNotes(app.notes, { place }));
	const found = $derived(search(app.notes, app.tags, query));
	// rechecked on the minute tick and whenever a note changes (a restored note is due at once)
	const due = $derived.by(() => {
		const now = Math.max(clock.now, Date.now());
		return view === 'notes' && !filtering && app.notes.some((n) => isDue(n, now));
	});

	const shown = $derived.by(() => {
		let list = listNotes(app.notes, { place, tagIds });
		if (query.trim() && !trash) {
			const ids = new Set((archive ? found.archived : found.live).map((n) => n.id));
			list = list.filter((n) => ids.has(n.id));
		}
		return list.sort(byEdited);
	});
	// unfiltered Recent in Notes puts pinned notes first, then sinks snoozes that return later
	// than a week into a Later group, or, tucking snoozes away, every snooze into a closed
	// Snoozed group (a pinned note's snooze tucks it too, till it comes back on top)
	const tuck = $derived(app.ui.snoozedNotes === 'tuck');
	const split = $derived.by(() => {
		const none = [] as Note[];
		if (view !== 'notes' || filtering || !flat)
			return { pinned: none, main: shown, later: none, snoozed: none };
		const now = Math.max(clock.now, Date.now());
		if (tuck) {
			const { main, snoozed } = splitSnoozed(shown, now);
			const { pinned, rest } = pinFirst(main);
			return { pinned, main: rest, later: none, snoozed };
		}
		const { pinned, rest } = pinFirst(shown);
		return { pinned, ...splitLater(rest, now), snoozed: none };
	});
	const archiveHits = $derived(
		view === 'notes' && query.trim()
			? listNotes(app.notes, { place: 'archived', tagIds })
					.filter((n) => found.archived.some((f) => f.id === n.id))
					.sort(byEdited)
			: []
	);
	const streamHas = $derived(
		pool.some((n) => !n.tags.some((id) => app.tags.some((t) => t.id === id)))
	);
	const filterName = $derived(app.tags.find((t) => t.id === tagFilter));
	const empty = $derived(
		trash
			? 'Trash is empty'
			: archive && !filtering
				? 'Archive is empty'
				: filtering
					? 'No matches'
					: 'No notes'
	);

	// a new screen, view or filter starts with nothing selected
	$effect(() => {
		void [app.ui.screen, view, app.ui.listView, query.trim(), tagFilter];
		untrack(() => {
			noteSelection.clear();
			noteSelection.mode = false;
		});
	});
	// a note that leaves the list (archived, untagged out of the filter, gone by sync) leaves the selection
	// and so does one in a project closed over it
	const inOpenBlob = (n: Note): boolean => {
		const open = app.ui.expanded;
		const tags = n.tags.filter((id) => app.tags.some((t) => t.id === id));
		if (!tags.length) return open.includes(STREAM.id);
		return tags.some(
			(id) => open.includes(id) && ancestors(app.tags, id).every((t) => open.includes(t.id))
		);
	};
	$effect(() => {
		const rows = flat ? shown : shown.filter(inOpenBlob);
		const listed = new Set([...rows, ...archiveHits].map((n) => n.id));
		untrack(() => noteSelection.keep(listed));
	});
	// select mode is the phone's: the desktop has no Done to leave it by
	const phone = new MediaQuery('max-width: 700px');
	$effect(() => {
		if (!phone.current) untrack(() => (noteSelection.mode = false));
	});
	const selecting = $derived(noteSelection.mode || noteSelection.ids.size > 0);
	$effect(() => {
		if (!selecting) return;
		return pushKeyLayer((e) => {
			const t = e.target as HTMLElement | null;
			if (
				e.key !== 'Escape' ||
				t?.closest?.('input, textarea, select, [contenteditable], [data-editor]')
			)
				return false;
			noteSelection.clear();
			noteSelection.mode = false;
			return true;
		});
	});

	const onrename = (id: string) => (renamingId = id);
	function onrenamed(id: string, title: string | null) {
		renamingId = null;
		const n = app.notes.find((x) => x.id === id);
		if (n && title !== null && title !== n.title) app.editContent(id, { title });
	}

	function newProject() {
		const t = app.addTag({ name: '' });
		freshTag = renamingTag = t.id;
	}
	function ontagrenamed(id: string, name: string | null) {
		const fresh = id === freshTag;
		renamingTag = freshTag = null;
		const t = app.tags.find((x) => x.id === id);
		if (!t) return;
		if (fresh && !name) app.discardNewTag(id);
		else if (name && name !== t.name) app.renameTag(id, name);
	}

	$effect(() => {
		const ask = (e: Event) => {
			const d = (e as CustomEvent<{ id: string | null; handled: boolean }>).detail;
			if (!d.id || !root.offsetParent || !root.querySelector(`[data-id="${d.id}"]`)) return;
			renamingId = d.id;
			d.handled = true;
		};
		window.addEventListener('notes:rename', ask);
		return () => window.removeEventListener('notes:rename', ask);
	});

	$effect(() =>
		installListDrag(root, {
			rename: (id) => (renamingId = id),
			renameTag: (id) => (renamingTag = id),
			zone: (p) => {
				zone = p;
				zoneHot = false;
			},
			zoneHot: (h) => (zoneHot = h)
		})
	);
</script>

{#snippet row(n: Note, hit = false, later = false, pinned = false)}
	<NoteRow
		note={n}
		{hit}
		{later}
		{pinned}
		renaming={renamingId === n.id}
		onrename={() => onrename(n.id)}
		onrenamed={(t) => onrenamed(n.id, t)}
	/>
{/snippet}

{#snippet rowOf(n: Note)}{@render row(n)}{/snippet}

{#snippet hide()}
	<button
		class="icon-btn hide"
		aria-label="Hide list"
		title="Hide list (Ctrl+\)"
		onclick={() => app.setUi('railHidden', true)}
	>
		{@html ICON.chevL}
	</button>
{/snippet}

{#if !trash}
	<div class="ctl">
		<div class="row">
			<input
				class="search"
				type="search"
				placeholder="Search"
				aria-label="Search notes"
				autocomplete="off"
				bind:value={query}
				onfocus={() => (focused = true)}
				onblur={blurred}
				onkeydown={(e) => {
					if (e.key !== 'Escape') return;
					e.preventDefault();
					e.stopPropagation();
					focused = false;
					searchEl?.blur();
				}}
				bind:this={searchEl}
			/>
			<button
				class="icon-btn compose"
				aria-label="New note"
				title="New note (Ctrl+N)"
				onclick={() => newNote(app)}
			>
				{@html ICON.compose}
			</button>
			<button
				class="tool pick"
				aria-pressed={noteSelection.mode}
				onclick={() => {
					noteSelection.mode = !noteSelection.mode;
					if (!noteSelection.mode) noteSelection.clear();
				}}>{noteSelection.mode ? 'Done' : 'Select'}</button
			>
			{@render hide()}
		</div>
		<div class="row">
			<div class="viewseg seg" role="group" aria-label="List view">
				{#each ['recent', 'projects'] as const as v}
					<button aria-pressed={app.ui.listView === v} onclick={() => app.setUi('listView', v)}>
						{v === 'recent' ? 'Recent' : 'Projects'}
					</button>
				{/each}
			</div>
			<div class="viewseg dens" role="group" aria-label="Row density">
				<button
					aria-label="Expanded rows"
					title="Expanded rows"
					aria-pressed={!app.ui.compact}
					onclick={() => app.setUi('compact', false)}
				>
					{@html ICON.expanded}
				</button>
				<button
					aria-label="Compact rows"
					title="Compact rows"
					aria-pressed={app.ui.compact}
					onclick={() => app.setUi('compact', true)}
				>
					{@html ICON.rows}
				</button>
			</div>
		</div>
		{#if filterName}
			<div class="active-filter" data-filter>
				<TagPill tag={filterName} />
				<button aria-label="Clear filter" onclick={() => (filterTag = null)}>&times;</button>
			</div>
		{/if}
		{#if focused}
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<div
				class="chip-panel"
				role="group"
				aria-label="Filter by tag"
				onmousedown={(e) => e.preventDefault()}
			>
				{#each childrenOf(app.tags, null) as t (t.id)}
					<div class="chip-line">
						{#each [{ tag: t }, ...walk(app.tags, t.id)] as { tag: c } (c.id)}
							<button class="chip" onclick={() => (filterTag = c.id)}><TagPill tag={c} /></button>
						{/each}
					</div>
				{/each}
			</div>
		{/if}
	</div>
{/if}

<div class="list" class:compact={app.ui.compact} bind:this={root}>
	{#if trash}
		<div class="trash-head">
			<button class="tool" onclick={() => app.setUi('view', 'archive')}>&lsaquo; Archive</button>
			<span class="grow"></span>
			{#if pool.length}<button class="tool" onclick={() => app.emptyTrash()}>Empty</button>{/if}
			{@render hide()}
		</div>
	{/if}
	{#if due}
		<button class="tri-banner" onclick={() => app.setUi('screen', 'triage')}>
			{@html ICON.cards}<span><b>Notes are waiting for you</b></span>
			<span class="go">{@html ICON.chevR}</span>
		</button>
	{/if}
	{#if flat}
		{#if split.pinned.length}
			<div class="shelf" data-pinned>
				{#each split.pinned as n (n.id)}{@render row(n, false, false, true)}{/each}
			</div>
		{/if}
		{#each split.main as n (n.id)}{@render row(n)}{/each}
		{#if split.later.length}
			<div class="sec">Later</div>
			{#each split.later as n (n.id)}{@render row(n, false, true)}{/each}
		{/if}
		<SnoozedGroup key="recent" notes={split.snoozed}>
			{#snippet row(n: Note)}{@render rowOf(n)}{/snippet}
		</SnoozedGroup>
		{#if archiveHits.length}
			<div class="sec">In the Archive</div>
			{#each archiveHits as n (n.id)}{@render row(n, true)}{/each}
		{:else if !shown.length}
			<div class="empty">{empty}</div>
		{/if}
	{:else}
		{#if !archive || streamHas}
			<ProjectBlob tag={STREAM} stream notes={pool} {archive} {renamingId} {onrename} {onrenamed} />
		{/if}
		<div class="sec">
			Projects
			{#if !archive}
				<span class="sec-acts">
					<button
						class="icon-btn"
						title="Edit tags"
						aria-label="Edit tags"
						onclick={() => app.setUi('screen', 'tags')}>{@html ICON.shapes}</button
					>
					<button class="icon-btn" title="New project" aria-label="New project" onclick={newProject}
						>{@html ICON.plus}</button
					>
				</span>
			{/if}
		</div>
		{#each childrenOf(app.tags, null) as t (t.id)}
			<ProjectBlob
				tag={t}
				notes={pool}
				{archive}
				{renamingId}
				{onrename}
				{onrenamed}
				{renamingTag}
				{ontagrenamed}
				onrenametag={(id) => (renamingTag = id)}
			/>
		{/each}
	{/if}
	{#if archive && !filtering}
		<button class="trash-link" onclick={() => app.setUi('view', 'trash')}>
			{@html ICON.trash}<span>Trash</span>
		</button>
	{/if}
</div>
{#if zone !== false}
	<TagZone place={zone} hot={zoneHot} />
{/if}
{#if noteSelection.ids.size > 0 && !trash}
	<SelectBar {archive} />
{/if}

<style>
	/* Recent's pinned notes: a raised shelf at the top of the list */
	.shelf {
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: 8px;
		padding: 2px;
		margin-bottom: 6px;
	}
	.ctl {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 10px 8px 6px max(8px, env(safe-area-inset-left, 0px));
	}
	.row {
		display: flex;
		gap: 4px;
		align-items: center;
	}
	.search {
		flex: 1;
		min-width: 0;
		box-sizing: border-box;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 5px 9px;
		font-size: 13px;
	}
	.viewseg {
		display: flex;
		background: var(--hover);
		border-radius: 7px;
		padding: 2px;
		gap: 2px;
	}
	.viewseg button {
		flex: 1;
		border: 0;
		background: transparent;
		border-radius: 5px;
		padding: 3px 6px;
		font-size: 12px;
		color: var(--soft);
	}
	.viewseg button:hover {
		color: var(--fg);
	}
	.viewseg button[aria-pressed='true'] {
		background: var(--bg);
		color: var(--fg);
		font-weight: 500;
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
	}
	.seg {
		flex: 1;
	}
	.dens button {
		flex: none;
		width: 28px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 3px 0;
	}
	.dens :global(svg.i) {
		width: 14px;
		height: 14px;
	}
	.active-filter {
		display: flex;
		gap: 4px;
		align-items: center;
	}
	.active-filter button {
		border: 0;
		background: transparent;
		color: var(--muted);
		padding: 0 4px;
		font-size: 14px;
		line-height: 1;
	}
	.chip-panel {
		display: flex;
		flex-direction: column;
		gap: 5px;
		padding: 6px;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: 8px;
	}
	.chip-line {
		display: flex;
		gap: 4px;
		flex-wrap: wrap;
		align-items: center;
	}
	.chip {
		border: 0;
		padding: 0;
		background: transparent;
		border-radius: 6px;
		cursor: pointer;
	}
	.chip :global(.tag) {
		height: 22px;
		font-size: 11.5px;
	}
	.chip:hover :global(.tag) {
		box-shadow: inset 0 0 0 1.5px var(--c);
	}
	.list {
		flex: 1;
		padding: 0 4px calc(var(--tabh) + 8px) max(4px, env(safe-area-inset-left, 0px));
		min-height: 0;
		overflow-x: hidden;
		overflow-y: auto;
	}
	.sec {
		display: flex;
		align-items: center;
		padding: 12px 8px 4px;
		min-height: 18px;
		font-size: 11px;
		text-transform: uppercase;
		letter-spacing: 0.07em;
		color: var(--muted);
		font-weight: 600;
		user-select: none;
	}
	.sec-acts {
		margin-left: auto;
		display: flex;
	}
	.sec-acts :global(.icon-btn) {
		padding: 3px;
	}
	.sec-acts :global(svg.i) {
		width: 14px;
		height: 14px;
	}
	.empty {
		color: var(--muted);
		font-size: 13px;
		padding: 14px 10px;
	}
	.tri-banner {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		box-sizing: border-box;
		text-align: left;
		margin: 6px 0 8px;
		padding: 10px 12px;
		border: 0;
		border-radius: 12px;
		background: var(--accent);
		color: var(--accent-fg);
		font-size: 13px;
		line-height: 1.3;
	}
	.tri-banner span:nth-child(2) {
		flex: 1;
		min-width: 0;
	}
	.tri-banner :global(svg.i) {
		width: 20px;
		height: 20px;
	}
	.tri-banner .go :global(svg.i) {
		width: 16px;
		height: 16px;
	}
	.trash-link {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		margin: 14px 0 6px;
		padding: 9px 10px;
		border: 0;
		border-radius: 10px;
		background: transparent;
		color: var(--muted);
		font-size: 13px;
		text-align: left;
	}
	.trash-link:hover {
		background: var(--hover);
		color: var(--fg);
	}
	.trash-link :global(svg.i) {
		width: 16px;
		height: 16px;
	}
	.trash-head {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 2px 8px;
		font-size: 12px;
		color: var(--muted);
	}
	.grow {
		flex: 1;
	}
	.tool {
		border: 0;
		background: var(--hover);
		border-radius: 6px;
		padding: 3px 9px;
		font-size: 12px;
	}
	.pick {
		display: none;
	}
	@media (max-width: 700px) {
		/* the phone keeps its round + */
		.compose {
			display: none;
		}
		.ctl {
			padding-top: 0;
		}
		.pick {
			display: inline-flex;
			padding: 5px 10px;
			font-size: 13px;
		}
		.pick[aria-pressed='true'] {
			background: var(--accent);
			color: var(--accent-fg);
		}
		.trash-head {
			padding-top: 4px;
		}
		.hide {
			display: none;
		}
	}
	:global(.compact) .sec {
		padding-top: 7px;
	}
	:global(.touch-ghost) {
		position: fixed !important;
		z-index: 60;
		margin: 0 !important;
		pointer-events: none;
		box-sizing: border-box;
		border-radius: 9px;
		background: color-mix(in srgb, var(--c, var(--t-gray)) 16%, var(--panel)) !important;
		box-shadow: 0 10px 28px rgba(0, 0, 0, 0.22);
		transform: scale(1.03);
		opacity: 1 !important;
	}
</style>
