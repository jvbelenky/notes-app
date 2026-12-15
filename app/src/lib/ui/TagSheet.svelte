<script lang="ts">
	import { onDestroy } from 'svelte';
	import { app } from '../state/app.svelte';
	import { PALETTE } from '../model/tags';
	import { childrenOf, shownColor } from '../model/tree';
	import type { Tag } from '../model/types';
	import { ICON } from './icons';

	// The phone's tag editor: the same bubbles as triage, still. Tap one to edit it in a
	// sheet; drag a tag into a group's bubble to file it, or into open space to unfile it.

	let cloud = $state<HTMLDivElement>();
	let selId = $state<string | null>(null);
	let draft = $state('');
	let drag = $state<{ id: string; x: number; y: number; hot: string | null } | null>(null);
	let fresh: string | null = null;
	let dragged = false;

	const tops = $derived(childrenOf(app.tags, null));
	const tagOf = (id: string) => app.tags.find((t) => t.id === id);
	const cur = $derived(selId ? tagOf(selId) : undefined);
	const groups = $derived(app.tags.filter((g) => g.group && g.id !== selId));

	function open(id: string) {
		commit();
		selId = id;
		draft = tagOf(id)?.name ?? '';
	}

	function create(group: boolean) {
		commit();
		const t = app.addTag({ name: '', group });
		fresh = t.id;
		selId = t.id;
		draft = '';
	}

	export function newGroup() {
		create(true);
	}

	/** Closing the sheet keeps the name; a brand-new tag left without one is taken back. */
	function commit() {
		const id = selId;
		if (!id) return;
		selId = null;
		const t = tagOf(id);
		const v = draft.trim();
		if (t && id === fresh && !v) app.discardNewTag(id);
		else if (t && v && v !== t.name) {
			if (id === fresh) app.renameTag(id, v);
			else app.editTags('Renamed', () => app.renameTag(id, v));
		}
		fresh = null;
	}

	onDestroy(commit);

	function recolor(id: string, c: string) {
		app.editTags('Recolored', () => app.recolorTag(id, c));
	}

	function file(id: string, gid: string | null) {
		if ((tagOf(id)?.parent ?? null) === gid) return;
		const text = gid ? 'Filed under ' + (tagOf(gid)?.name ?? '') : 'Out of its group';
		app.editTags(text, () => app.fileTag(id, gid));
	}

	function remove(id: string) {
		selId = null;
		fresh = null;
		app.deleteTags([id]);
	}

	function click(e: MouseEvent) {
		if (dragged) return;
		const id = (e.target as HTMLElement).closest<HTMLElement>('[data-tp]')?.dataset.tp;
		if (id === '@new') create(false);
		else if (!id || id === selId) commit();
		else open(id);
	}

	const groupUnder = (x: number, y: number) =>
		[...cloud!.querySelectorAll<HTMLElement>('.bub.grp')].find((g) => {
			const r = g.getBoundingClientRect();
			return x > r.left - 8 && x < r.right + 8 && y > r.top - 8 && y < r.bottom + 8;
		})?.dataset.tp ?? null;

	// groups stay put; tags travel
	function down(e: PointerEvent) {
		dragged = false;
		const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tp]');
		const t = b && tagOf(b.dataset.tp!);
		if (!t || t.group) return;
		const move = (m: PointerEvent) => {
			if (!drag && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 8) return;
			drag = { id: t.id, x: m.clientX, y: m.clientY, hot: groupUnder(m.clientX, m.clientY) };
		};
		const up = (u: PointerEvent) => {
			removeEventListener('pointermove', move);
			removeEventListener('pointerup', up);
			removeEventListener('pointercancel', up);
			const d = drag;
			drag = null;
			if (!d) return;
			dragged = true;
			if (u.type === 'pointerup') file(t.id, d.hot);
		};
		addEventListener('pointermove', move);
		addEventListener('pointerup', up);
		addEventListener('pointercancel', up);
	}

	function focusIfNew(el: HTMLInputElement, id: string) {
		if (id === fresh) el.focus();
	}
</script>

{#snippet label(t: Tag)}
	{@const name = t.id === selId ? draft.trim() : t.name}
	{#if name}{name}{:else}<i>Unnamed</i>{/if}
{/snippet}

{#snippet bubble(t: Tag, kid: boolean)}
	{#if t.group}
		<div
			class="bub grp still"
			class:sel={selId === t.id}
			class:hot={drag?.hot === t.id}
			data-tp={t.id}
			role="button"
			tabindex="0"
			style:--c={shownColor(app.tags, t.id)}
		>
			<span class="gname">{@render label(t)}</span>
			<div class="kids">
				{#each childrenOf(app.tags, t.id) as k (k.id)}{@render bubble(k, true)}{/each}
			</div>
		</div>
	{:else}
		<button
			class="bub still"
			class:kid
			class:sel={selId === t.id}
			class:lifted={drag?.id === t.id}
			data-tp={t.id}
			style:--c={shownColor(app.tags, t.id)}
		>
			{@render label(t)}
		</button>
	{/if}
{/snippet}

<div class="tp" data-tagsheet>
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="tp-cloud"
		bind:this={cloud}
		onclick={click}
		onpointerdown={down}
		oncontextmenu={(e) => e.preventDefault()}
	>
		{#each tops as t (t.id)}{@render bubble(t, false)}{/each}
		<button class="bub new still" data-tp="@new">{@html ICON.plus}<span>Tag</span></button>
	</div>
	{#if cur}
		{#key cur.id}
			<div class="tp-sheet" data-sheet>
				<input
					class="tp-name"
					aria-label="Name"
					placeholder={cur.group ? 'Group name' : 'Tag name'}
					autocomplete="off"
					enterkeyhint="done"
					bind:value={draft}
					use:focusIfNew={cur.id}
					onkeydown={(e) => {
						if (e.key === 'Enter') {
							e.preventDefault();
							commit();
						}
					}}
				/>
				<div class="tp-sw">
					{#each PALETTE as c (c)}
						<button
							style:--c="var(--t-{c})"
							aria-label={c}
							aria-pressed={cur.color === c}
							onclick={() => recolor(cur.id, c)}
						></button>
					{/each}
				</div>
				{#if !cur.group && groups.length}
					<div class="tp-row">
						<span class="lbl">In group</span>
						<div class="tp-chips">
							<button class="tag" aria-pressed={!cur.parent} onclick={() => file(cur.id, null)}
								>None</button
							>
							{#each groups as g (g.id)}
								<button
									class="tag"
									style:--c={shownColor(app.tags, g.id)}
									aria-pressed={cur.parent === g.id}
									onclick={() => file(cur.id, g.id)}>{g.name || 'Unnamed'}</button
								>
							{/each}
						</div>
					</div>
				{/if}
				<div class="tp-acts">
					<button class="tp-del" onclick={() => remove(cur.id)}
						>{@html ICON.trash}<span>Delete</span></button
					>
					<span class="spacer"></span>
					<button class="tp-done" onclick={commit}>{@html ICON.check}<span>Done</span></button>
				</div>
			</div>
		{/key}
	{/if}
</div>
{#if drag}
	{@const t = tagOf(drag.id)}
	<div
		class="tp-chip"
		style:left="{drag.x}px"
		style:top="{drag.y}px"
		style:--c={t ? shownColor(app.tags, t.id) : 'var(--t-gray)'}
	>
		<b>{t?.name || 'Unnamed'}</b>
	</div>
{/if}

<style>
	.tp {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.tp-cloud {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		align-items: center;
		align-content: flex-start;
		gap: 14px 10px;
		padding: 18px 14px 24px;
	}
	.bub {
		--c: var(--t-gray);
		display: inline-flex;
		align-items: center;
		gap: 5px;
		border-radius: 999px;
		padding: 15px 20px;
		font-size: 15px;
		font-weight: 650;
		cursor: pointer;
		background: color-mix(in srgb, var(--c) 16%, var(--panel));
		border: 2px solid color-mix(in srgb, var(--c) 50%, var(--line));
		color: color-mix(in srgb, var(--c) var(--tag-ink), var(--tag-ink-base));
		box-shadow: 0 4px 14px color-mix(in srgb, var(--c) 18%, transparent);
		transition:
			transform 0.14s,
			background 0.14s;
		-webkit-user-select: none;
		user-select: none;
	}
	.bub:not(.grp):not(.new) {
		touch-action: none;
	}
	.bub :global(svg.i) {
		width: 15px;
		height: 15px;
		stroke-width: 2.6;
	}
	.bub i {
		font-weight: 500;
		opacity: 0.7;
	}
	.bub.grp {
		flex-direction: column;
		border-radius: 30px;
		padding: 10px 12px 12px;
		gap: 8px;
	}
	.gname {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}
	.kids {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px;
	}
	.bub.kid {
		padding: 11px 15px;
		font-size: 13.5px;
		box-shadow: none;
	}
	.bub.sel {
		outline: 3px solid var(--c);
		outline-offset: 3px;
	}
	.bub.lifted {
		opacity: 0.35;
	}
	.bub.hot {
		transform: scale(1.06);
		background: color-mix(in srgb, var(--c) 42%, var(--panel));
		border-color: var(--c);
	}
	.bub.new {
		border-style: dashed;
		color: var(--muted);
		background: var(--panel);
		box-shadow: none;
	}
	.tp-sheet {
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 16px 16px 14px;
		background: var(--panel);
		border-top: 1px solid var(--line);
		border-radius: 20px 20px 0 0;
		box-shadow: 0 -10px 30px rgba(0, 0, 0, 0.08);
		animation: sheet-in 0.18s ease-out;
	}
	@keyframes sheet-in {
		from {
			transform: translateY(30px);
			opacity: 0;
		}
	}
	.tp-name {
		font-size: 18px;
		font-weight: 600;
		padding: 11px 13px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
		outline: none;
	}
	.tp-name:focus {
		border-color: var(--accent);
	}
	.tp-sw {
		display: flex;
		gap: 6px;
	}
	.tp-sw button {
		flex: none;
		width: 32px;
		height: 32px;
		border-radius: 50%;
		background: var(--c);
		border: 3px solid var(--panel);
		box-shadow: 0 0 0 1px var(--line);
		padding: 0;
	}
	.tp-sw button[aria-pressed='true'] {
		box-shadow: 0 0 0 2.5px var(--fg);
	}
	.tp-row {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.lbl {
		font-size: 12px;
		font-weight: 600;
		color: var(--muted);
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}
	.tp-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.tp-chips .tag {
		height: 36px;
		padding: 0 14px;
		font-size: 14px;
		border: 0;
		border-radius: 999px;
	}
	.tp-chips .tag[aria-pressed='true'] {
		box-shadow: inset 0 0 0 2px var(--c, var(--fg));
		font-weight: 700;
	}
	.tp-acts {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.spacer {
		flex: 1;
	}
	.tp-del,
	.tp-done {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		border: 0;
		font-size: 14px;
		font-weight: 600;
	}
	.tp-del {
		color: var(--t-red);
		background: transparent;
		padding: 10px 12px;
	}
	.tp-done {
		padding: 10px 18px;
		border-radius: 12px;
		background: var(--accent);
		color: var(--accent-fg);
	}
	.tp-del :global(svg.i),
	.tp-done :global(svg.i) {
		width: 17px;
		height: 17px;
	}
	.tp-chip {
		--c: var(--t-gray);
		position: fixed;
		z-index: 40;
		transform: translate(-50%, calc(-100% - 26px)) rotate(-3deg);
		max-width: 170px;
		padding: 9px 12px;
		border-radius: 12px;
		pointer-events: none;
		background: color-mix(in srgb, var(--c) 16%, var(--panel));
		border: 1px solid color-mix(in srgb, var(--c) 45%, var(--line));
		box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
		font-size: 13px;
	}
	.tp-chip b {
		font-weight: 600;
	}
</style>
