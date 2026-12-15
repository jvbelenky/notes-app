<script lang="ts">
	import { onDestroy } from 'svelte';
	import { app } from '../state/app.svelte';
	import { PALETTE } from '../model/tags';
	import { settledPlaces, shareOf } from '../model/canvasView';
	import { LEAF_R, spotInside, unplacedPlaces } from '../model/membranes';
	import { canFile, childrenOf, parentOf, shownColor, walk, within } from '../model/tree';
	import type { Tag } from '../model/types';
	import Breadcrumb from './Breadcrumb.svelte';
	import TagPill from './TagPill.svelte';
	import { ICON } from './icons';

	// The phone's tag editor: bubbles inside bubbles, still, one level at a time (`level` is the
	// tag zoomed into, null for all tags). Tap a bubble with tags inside to zoom into it, any
	// other to edit it in a sheet; long-press any bubble for its sheet. Drag a bubble into
	// another to file it there, or into open space to file it at the level in view. A tap
	// outside the bubble in view steps out.

	const HOLD = 500;
	const SLOP = 8;

	let cloud = $state<HTMLDivElement>();
	let level = $state<string | null>(null);
	let selId = $state<string | null>(null);
	let draft = $state('');
	let drag = $state<{ id: string; x: number; y: number; hot: string | null } | null>(null);
	let fresh: string | null = null;
	let stopPress = () => {};

	const tagOf = (id: string) => app.tags.find((t) => t.id === id);
	/** The level in view; one that is gone (deleted, undone) falls back to all tags. */
	const lv = $derived(level !== null && app.tags.some((t) => t.id === level) ? level : null);
	const shown = $derived(childrenOf(app.tags, lv));
	const cur = $derived(selId ? tagOf(selId) : undefined);
	const curParent = $derived(cur ? parentOf(app.tags, cur.id) : null);
	/** Where the tag in the sheet could go: every tag but itself and what is inside it. */
	const places = $derived.by(() => {
		if (!cur) return [];
		const own = within(app.tags, cur.id);
		return walk(app.tags)
			.map((w) => w.tag)
			.filter((t) => !own.has(t.id));
	});

	function go(next: string | null) {
		level = next;
		cloud?.scrollTo(0, 0);
	}

	function open(id: string) {
		commit();
		selId = id;
		draft = tagOf(id)?.name ?? '';
	}

	/** A new unnamed tag at the level in view. */
	function create() {
		commit();
		const inside = lv;
		let id = '';
		if (inside === null) id = app.addTag({ name: '' }).id;
		else {
			const spot = spotInside(app.tags, inside, { px: 0, py: 0 }, LEAF_R);
			const siblings = unplacedPlaces(app.tags, inside);
			app.editTags(null, () => {
				app.placeInside(siblings);
				id = app.addTag({ name: '', parent: inside, ...spot }).id;
			});
		}
		fresh = id;
		selId = id;
		draft = '';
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

	onDestroy(() => {
		stopPress();
		commit();
	});

	function recolor(id: string, c: string) {
		app.editTags('Recolored', () => app.recolorTag(id, c));
	}

	const movedText = (into: string | null) =>
		into === null ? 'Moved out' : 'Moved to ' + (tagOf(into)?.name ?? '');

	function file(id: string, into: string | null) {
		if (parentOf(app.tags, id) === into || !canFile(app.tags, id, into)) return;
		app.editTags(movedText(into), () => app.fileTag(id, into));
	}

	function remove(id: string) {
		selId = null;
		fresh = null;
		app.deleteTags([id]);
	}

	/** A tap: a bubble with tags inside zooms in, any other opens its sheet; outside the bubble in view steps out. */
	function tap(target: HTMLElement) {
		const id = target.closest<HTMLElement>('[data-tp]')?.dataset.tp;
		if (id === '@new') create();
		else if (id && childrenOf(app.tags, id).length) {
			commit();
			go(id);
		} else if (id && id !== selId) open(id);
		else {
			commit();
			if (!id && lv !== null && !target.closest('[data-here]')) go(parentOf(app.tags, lv));
		}
	}

	// taps are read from the pointer (a touch's click can be lost); a click without one is a key
	const click = (e: MouseEvent) => e.detail === 0 && tap(e.target as HTMLElement);

	const bubbleEl = (id: string) =>
		cloud?.querySelector<HTMLElement>(`.bub[data-tp="${CSS.escape(id)}"]`) ?? null;

	/** The innermost bubble under (x, y), never the dragged one or one inside it; else the level. */
	function targetAt(x: number, y: number, id: string): string | null {
		const held = bubbleEl(id);
		let best: string | null = lv;
		let deepest = -1;
		for (const el of cloud?.querySelectorAll<HTMLElement>('.bub[data-tp]:not(.new)') ?? []) {
			if (held?.contains(el)) continue;
			const r = el.getBoundingClientRect();
			if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
			let depth = 0;
			for (let p = el.parentElement?.closest('.bub'); p; p = p.parentElement?.closest('.bub'))
				depth++;
			if (depth > deepest) {
				deepest = depth;
				best = el.dataset.tp!;
			}
		}
		return best;
	}

	/** Where (x, y) sits in a bubble as drawn, as a share of its radius. */
	function shareIn(el: Element | null | undefined, x: number, y: number) {
		if (!el) return { px: 0, py: 0 };
		const r = el.getBoundingClientRect();
		const c = {
			cx: r.left + r.width / 2,
			cy: r.top + r.height / 2,
			r: Math.max(r.width, r.height) / 2
		};
		return c.r > 0 ? shareOf({ x, y }, c) : { px: 0, py: 0 };
	}

	/** Files the tag in what is under (x, y), or at the level in view, at the spot nearest the drop. */
	function drop(id: string, x: number, y: number) {
		const into = targetAt(x, y, id);
		const el =
			into === null ? null : into === lv ? cloud?.querySelector('[data-here]') : bubbleEl(into);
		const want = shareIn(el, x, y);
		const settle = () => {
			if (into !== null) app.placeInside(settledPlaces(app.tags, id, into, want));
		};
		if (parentOf(app.tags, id) === into) app.editTags(null, settle);
		else if (canFile(app.tags, id, into))
			app.editTags(movedText(into), () => {
				app.fileTag(id, into);
				settle();
			});
	}

	/**
	 * A press: let go at once it taps; on a bubble, held still it opens the sheet, and moved
	 * first it drags the bubble.
	 */
	function down(e: PointerEvent) {
		stopPress();
		// no mouse events follow, so nothing tapped takes the focus from a new tag's name
		e.preventDefault();
		const target = e.target as HTMLElement;
		const hit = target.closest<HTMLElement>('.bub[data-tp]')?.dataset.tp;
		const id = hit && hit !== '@new' && tagOf(hit) ? hit : null;
		let held = false;
		let moved = false;
		const timer = id
			? setTimeout(() => {
					held = true;
					open(id);
				}, HOLD)
			: undefined;
		const move = (m: PointerEvent) => {
			if (held || (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < SLOP))
				return;
			moved = true;
			clearTimeout(timer);
			if (!id) return;
			const into = targetAt(m.clientX, m.clientY, id);
			drag = { id, x: m.clientX, y: m.clientY, hot: into === lv ? null : into };
		};
		const end = (u: PointerEvent) => {
			stopPress();
			const d = drag;
			drag = null;
			if (u.type !== 'pointerup' || held) return;
			if (d) drop(d.id, u.clientX, u.clientY);
			else if (!moved) tap(target);
		};
		stopPress = () => {
			clearTimeout(timer);
			removeEventListener('pointermove', move);
			removeEventListener('pointerup', end);
			removeEventListener('pointercancel', end);
			stopPress = () => {};
		};
		addEventListener('pointermove', move);
		addEventListener('pointerup', end);
		addEventListener('pointercancel', end);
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
	{@const kids = childrenOf(app.tags, t.id)}
	{#if kids.length}
		<div
			class="bub grp still"
			class:kid
			class:sel={selId === t.id}
			class:hot={drag?.hot === t.id}
			class:lifted={drag?.id === t.id}
			data-tp={t.id}
			role="button"
			tabindex="0"
			style:--c={shownColor(app.tags, t.id)}
		>
			<span class="gname">{@render label(t)}</span>
			<div class="kids">
				{#each kids as k (k.id)}{@render bubble(k, true)}{/each}
			</div>
		</div>
	{:else}
		<button
			class="bub still"
			class:kid
			class:sel={selId === t.id}
			class:hot={drag?.hot === t.id}
			class:lifted={drag?.id === t.id}
			data-tp={t.id}
			style:--c={shownColor(app.tags, t.id)}
		>
			{@render label(t)}
		</button>
	{/if}
{/snippet}

{#snippet plus()}
	<button class="bub new still" data-tp="@new">{@html ICON.plus}<span>Tag</span></button>
{/snippet}

<div class="tp" data-tagsheet>
	{#if lv !== null}
		<div class="tp-crumbs">
			<Breadcrumb
				level={lv}
				onpick={(id) => {
					commit();
					go(id);
				}}
			/>
		</div>
	{/if}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="tp-cloud"
		bind:this={cloud}
		onclick={click}
		onpointerdown={down}
		oncontextmenu={(e) => e.preventDefault()}
	>
		{#if lv === null}
			{#each shown as t (t.id)}{@render bubble(t, false)}{/each}
			{@render plus()}
		{:else}
			<div class="tp-here" data-here style:--c={shownColor(app.tags, lv)}>
				{#each shown as t (t.id)}{@render bubble(t, false)}{/each}
				{@render plus()}
			</div>
		{/if}
	</div>
	{#if cur}
		{#key cur.id}
			<div class="tp-sheet" data-sheet>
				<input
					class="tp-name"
					aria-label="Name"
					placeholder="Tag name"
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
				{#if places.length}
					<div class="tp-row">
						<span class="lbl">Inside</span>
						<div class="tp-chips">
							<button
								class="tag top"
								aria-pressed={curParent === null}
								onclick={() => file(cur.id, null)}>Top</button
							>
							{#each places as g (g.id)}
								<button
									class="chip"
									aria-pressed={curParent === g.id}
									onclick={() => file(cur.id, g.id)}><TagPill tag={g} /></button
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
	.tp-crumbs {
		padding: 8px 10px 0;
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
	.tp-here {
		--c: var(--t-gray);
		flex: 0 0 100%;
		box-sizing: border-box;
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		align-items: center;
		gap: 14px 10px;
		padding: 22px 12px;
		border-radius: 34px;
		background: color-mix(in srgb, var(--c) 7%, var(--bg));
		border: 2px solid color-mix(in srgb, var(--c) 30%, var(--line));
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
	.bub:not(.new) {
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
	.tp-chips .chip {
		border: 0;
		padding: 0;
		background: none;
		border-radius: 999px;
	}
	.tp-chips .top,
	.tp-chips .chip :global(.tag) {
		height: 36px;
		padding: 0 14px;
		font-size: 14px;
		border: 0;
		border-radius: 999px;
	}
	.tp-chips .top[aria-pressed='true'],
	.tp-chips .chip[aria-pressed='true'] :global(.tag) {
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
