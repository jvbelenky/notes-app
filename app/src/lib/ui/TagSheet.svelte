<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { app } from '../state/app.svelte';
	import { PALETTE } from '../model/tags';
	import { freeSpot, type Point, type Rect } from '../model/canvasLayout';
	import {
		drawn,
		dropTarget,
		dropWish,
		fitWidth,
		fromScreen,
		RIM_STEP,
		settledPlaces,
		shareOf,
		toScreen,
		zoomFrame,
		type Fit
	} from '../model/canvasView';
	import { LEAF_R, radii, spotInside, unplacedPlaces } from '../model/membranes';
	import {
		ancestors,
		canFile,
		childrenOf,
		parentOf,
		shownColor,
		walk,
		within
	} from '../model/tree';
	import type { Tag } from '../model/types';
	import Breadcrumb from './Breadcrumb.svelte';
	import TagPill from './TagPill.svelte';
	import { ICON } from './icons';

	// The phone's tag editor: the desktop canvas's circles, still, scaled toward the phone's width,
	// one level at a time (`level` is the tag zoomed into, null for all tags). Tap a bubble with
	// tags inside to zoom into it, any other to edit it in a sheet; long-press any bubble for its
	// sheet. Drag a tag (or a membrane by its name) into another to file it there, or into open
	// space to move it at the level in view. A tap outside the bubble in view steps out.

	const HOLD = 500;
	const SLOP = 8;
	/** Room around the top level on the phone, in screen px. */
	const PAD = 14;
	/** The top level shrinks no further than this, so a leaf stays a fingertip wide (68 x 0.65 = 44 px); wider, it pans. */
	const LEAST = 0.65;
	/** Top-level tags without a place are laid out at least this wide (canvas px). */
	const MIN_ROW = 400;

	let cloud = $state<HTMLDivElement>();
	let stage = $state<HTMLDivElement>();
	let vw = $state(0);
	let vh = $state(0);
	let level = $state<string | null>(null);
	let selId = $state<string | null>(null);
	let draft = $state('');
	/** The tag being dragged, how far the finger has moved (screen px), and what it is over. */
	let drag = $state<{ id: string; sx: number; sy: number; over: string | null } | null>(null);
	let fresh: string | null = null;
	let stopPress = () => {};

	const tagOf = (id: string) => app.tags.find((t) => t.id === id);
	const sizes = $derived(radii(app.tags));
	/** The level in view; one that is gone (deleted, undone) falls back to all tags. */
	const lv = $derived(level !== null && app.tags.some((t) => t.id === level) ? level : null);
	/** The tags the level in view sits in, parent first. */
	const outer = $derived(lv === null ? [] : ancestors(app.tags, lv).reverse());
	const frame = $derived(lv === null ? null : zoomFrame(app.tags, lv, vw, vh, sizes, outer.length));
	const scale = $derived(frame?.scale ?? 1);
	const nodes = $derived(drawn(app.tags, lv, frame, sizes));
	const byId = $derived(new Map(nodes.map((n) => [n.id, n])));
	/** Zoomed, the frame already fits the phone; the top level shrinks as one toward the width, then pans. */
	const fit: Fit = $derived(
		lv === null ? fitWidth(nodes, vw, PAD, LEAST) : { k: 1, ox: 0, oy: 0, w: vw, h: vh }
	);
	const faded = $derived(drag ? within(app.tags, drag.id) : new Set<string>());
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
	const snap = (v: number) => Math.round(v / 10) * 10;

	/** The zoomed membrane as drawn. */
	const levelCircle = () =>
		frame && lv !== null
			? { cx: frame.cx, cy: frame.cy, r: (sizes.get(lv) ?? LEAF_R) * frame.scale }
			: null;
	const zoomOf = () => {
		const c = levelCircle();
		return c ? { ...c, outer: outer.map((t) => t.id) } : undefined;
	};

	// top-level tags without a place are laid out in free space, membranes first, as on the desktop
	$effect(() => {
		if (lv !== null) return;
		const todo = childrenOf(app.tags, null).filter((t) => t.x === null || t.y === null);
		if (todo.length) untrack(() => app.placeTags(layout(todo)));
	});

	function layout(todo: Tag[]): Record<string, Point> {
		const side = (id: string) => 2 * (sizes.get(id) ?? LEAF_R);
		const isMem = (id: string) => childrenOf(app.tags, id).length > 0;
		const skip = new Set(todo.map((t) => t.id));
		const rects: Rect[] = childrenOf(app.tags, null)
			.filter((t) => !skip.has(t.id) && t.x !== null && t.y !== null)
			.map((t) => ({ x: t.x!, y: t.y!, w: side(t.id), h: side(t.id) }));
		const view = { x: 0, y: 0, w: Math.max(MIN_ROW, ...rects.map((r) => r.x + r.w)), h: 0 };
		const at: Record<string, Point> = {};
		for (const t of [...todo.filter((t) => isMem(t.id)), ...todo.filter((t) => !isMem(t.id))]) {
			const s = side(t.id);
			at[t.id] = freeSpot(rects, s, s, view);
			rects.push({ ...at[t.id], w: s, h: s });
		}
		return at;
	}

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
		const id = target.closest<HTMLElement>('[data-t]')?.dataset.t;
		if (id && byId.get(id)?.mem) {
			commit();
			go(id);
		} else if (id && id !== selId) open(id);
		else {
			commit();
			if (!id && lv !== null && !target.closest('[data-level]')) go(parentOf(app.tags, lv));
		}
	}

	function key(e: KeyboardEvent) {
		if (e.key !== 'Enter' && e.key !== ' ') return;
		const target = e.target as HTMLElement;
		if (!target.closest('[data-t]')) return;
		e.preventDefault();
		tap(target);
	}

	/** A pointer on the stage, in canvas px. */
	function toCanvas(e: { clientX: number; clientY: number }): Point {
		const r = stage!.getBoundingClientRect();
		return fromScreen({ x: e.clientX - r.left, y: e.clientY - r.top }, fit);
	}

	/** Where a drop at `p` (canvas px) files the tag, never into itself or what it holds. */
	const targetAt = (p: Point, id: string) =>
		dropTarget(app.tags, lv, p, nodes, [id], scale, sizes, zoomOf());

	/**
	 * Drops the tag at `p`, moved by `d` (canvas px): into what is under it, at the spot nearest
	 * the drop, as the desktop does; within its own membrane (or the top level) it just moves.
	 */
	function drop(id: string, p: Point, d: { dx: number; dy: number }) {
		const into = targetAt(p, id);
		const n = byId.get(id);
		const circleOf = (x: string) => (x === lv ? (levelCircle() ?? undefined) : byId.get(x));
		if (into === parentOf(app.tags, id)) {
			const t = tagOf(id);
			if (!n || !t) return;
			if (into === null) {
				if (t.x === null || t.y === null) return;
				const x = Math.max(0, snap(t.x + d.dx));
				const y = Math.max(0, snap(t.y + d.dy));
				app.editTags(null, () => app.moveTagOnCanvas(id, x, y));
			} else {
				const c = circleOf(into);
				const want = c && shareOf({ x: n.cx + d.dx, y: n.cy + d.dy }, c);
				if (want)
					app.editTags(null, () => app.placeInside(settledPlaces(app.tags, id, into, want)));
			}
			return;
		}
		if (!canFile(app.tags, id, into)) return;
		const want = into === null ? null : dropWish(p, circleOf(into), levelCircle());
		const r = sizes.get(id) ?? LEAF_R;
		app.editTags(movedText(into), () => {
			app.fileTag(id, into);
			if (into !== null && want) app.placeInside(settledPlaces(app.tags, id, into, want));
			else if (lv === null && n)
				app.moveTagOnCanvas(
					id,
					Math.max(0, snap(n.cx + d.dx - r)),
					Math.max(0, snap(n.cy + d.dy - r))
				);
		});
	}

	/**
	 * A press: let go at once it taps; held still on a bubble it opens the sheet. Moved first
	 * from a tag or a membrane's name, it drags; anywhere else the tab scrolls.
	 */
	function down(e: PointerEvent) {
		if (!e.isPrimary) return;
		stopPress();
		// no mouse events follow, so nothing tapped takes the focus from a new tag's name
		e.preventDefault();
		const target = e.target as HTMLElement;
		const hit = target.closest<HTMLElement>('[data-t]')?.dataset.t;
		const node = hit ? byId.get(hit) : undefined;
		const id = node && tagOf(node.id) ? node.id : null;
		const handle = !!node && (!node.mem || !!target.closest('.cv-label'));
		const p0 = toCanvas(e);
		let held = false;
		let moved = false;
		const timer = id
			? setTimeout(() => {
					held = true;
					open(id);
				}, HOLD)
			: undefined;
		const move = (m: PointerEvent) => {
			if (m.pointerId !== e.pointerId || held) return;
			if (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < SLOP) return;
			moved = true;
			clearTimeout(timer);
			if (!id || !handle) return;
			const over = targetAt(toCanvas(m), id);
			drag = {
				id,
				sx: m.clientX - e.clientX,
				sy: m.clientY - e.clientY,
				over: over === parentOf(app.tags, id) ? null : over
			};
		};
		const end = (u: PointerEvent) => {
			if (u.pointerId !== e.pointerId) return;
			stopPress();
			const d = drag;
			drag = null;
			if (u.type !== 'pointerup' || held) return;
			if (d) {
				const p = toCanvas(u);
				drop(d.id, p, { dx: p.x - p0.x, dy: p.y - p0.y });
			} else if (!moved) tap(target);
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

	const fontOf = (mem: boolean) =>
		Math.round(Math.min(mem ? 16 : 20, Math.max(12, 12 * scale * fit.k)));
</script>

{#snippet label(t: Tag)}
	{@const name = t.id === selId ? draft.trim() : t.name}
	{#if name}{name}{:else}<i>Unnamed</i>{/if}
{/snippet}

<div class="tp" data-tagsheet>
	<div class="tp-top">
		{#if lv !== null}
			<Breadcrumb
				level={lv}
				onpick={(id) => {
					commit();
					go(id);
				}}
			/>
		{/if}
		<span class="spacer"></span>
		<button class="tp-new" data-new onclick={create}>{@html ICON.plus}<span>Tag</span></button>
	</div>
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="tp-cloud"
		bind:this={cloud}
		bind:clientWidth={vw}
		bind:clientHeight={vh}
		onpointerdown={down}
		onkeydown={key}
		oncontextmenu={(e) => e.preventDefault()}
	>
		<div
			class="tp-stage"
			bind:this={stage}
			style:width="{Math.max(fit.w, vw)}px"
			style:height="{Math.max(fit.h, vh)}px"
		>
			{#if lv !== null && frame}
				{@const R = (sizes.get(lv) ?? LEAF_R) * frame.scale}
				{#each outer as a, i (a.id)}
					{@const r = R + (i + 1) * RIM_STEP}
					<div
						class="cv-rim"
						style:--c={shownColor(app.tags, a.id)}
						style:left="{frame.cx - r}px"
						style:top="{frame.cy - r}px"
						style:width="{2 * r}px"
						style:height="{2 * r}px"
					></div>
				{/each}
				<div
					class="cv-level"
					data-level
					style:--c={shownColor(app.tags, lv)}
					style:left="{frame.cx - R}px"
					style:top="{frame.cy - R}px"
					style:width="{2 * R}px"
					style:height="{2 * R}px"
				></div>
			{/if}
			{#each nodes as n (n.id)}
				{@const t = tagOf(n.id)}
				{#if t}
					{@const s = toScreen({ x: n.cx, y: n.cy }, fit)}
					{@const r = n.r * fit.k}
					<div
						class="cv-b"
						class:mem={n.mem}
						class:unplaced={!n.placed}
						class:sel={selId === n.id}
						class:lifted={faded.has(n.id)}
						class:drop={drag?.over === n.id}
						data-t={n.id}
						data-in={n.parent ?? ''}
						role="button"
						tabindex={n.placed ? 0 : -1}
						style:--c={shownColor(app.tags, n.id)}
						style:left="{s.x - r}px"
						style:top="{s.y - r}px"
						style:width="{2 * r}px"
						style:height="{2 * r}px"
						style:font-size="{fontOf(n.mem)}px"
					>
						<span class="cv-label">{@render label(t)}</span>
					</div>
				{/if}
			{/each}
			{#if drag}
				{@const n = byId.get(drag.id)}
				{#if n}
					{@const s = toScreen({ x: n.cx, y: n.cy }, fit)}
					{@const r = n.r * fit.k}
					<div
						class="cv-ghost"
						class:mem={n.mem}
						style:--c={shownColor(app.tags, n.id)}
						style:left="{s.x - r + drag.sx}px"
						style:top="{s.y - r + drag.sy}px"
						style:width="{2 * r}px"
						style:height="{2 * r}px"
						style:font-size="{fontOf(n.mem)}px"
					>
						<span class="cv-label">{tagOf(n.id)?.name ?? ''}</span>
					</div>
				{/if}
			{/if}
		</div>
	</div>
	{#if cur}
		{#key cur.id}
			<div class="tp-sheet" data-sheet>
				<div class="tp-namerow">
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
					<button class="tp-ok" aria-label="Done" onclick={commit}>{@html ICON.check}</button>
				</div>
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

<style>
	.tp {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.tp-top {
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 40px;
		padding: 6px 10px 0;
	}
	.tp-new {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 34px;
		padding: 0 14px;
		border-radius: 999px;
		border: 1.5px dashed var(--line);
		background: var(--panel);
		color: var(--muted);
		font-size: 14px;
		font-weight: 600;
	}
	.tp-new :global(svg.i) {
		width: 15px;
		height: 15px;
		stroke-width: 2.6;
	}
	.tp-cloud {
		flex: 1;
		min-height: 0;
		overflow: auto;
		touch-action: pan-x pan-y;
	}
	.tp-stage {
		position: relative;
	}
	/* a tag, or a membrane by its name, drags; anywhere else a touch scrolls */
	.cv-b:not(.mem),
	.mem > .cv-label {
		touch-action: none;
	}
	.cv-b,
	.cv-ghost,
	.cv-level,
	.cv-rim {
		--c: var(--t-gray);
		position: absolute;
		box-sizing: border-box;
		border-radius: 50%;
	}
	.cv-b {
		display: flex;
		align-items: center;
		justify-content: center;
		font-weight: 600;
		line-height: 1.1;
		-webkit-user-select: none;
		user-select: none;
		-webkit-touch-callout: none;
		background: color-mix(in srgb, var(--c) var(--tag-tint), var(--bg));
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) var(--tag-edge), transparent);
		color: color-mix(in srgb, var(--c) var(--tag-ink), var(--tag-ink-base));
	}
	.cv-b.mem {
		align-items: flex-start;
		background: color-mix(in srgb, var(--c) 7%, transparent);
		box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--c) 40%, transparent);
	}
	.cv-label {
		max-width: 88%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		text-align: center;
	}
	.cv-label i {
		font-weight: 500;
		opacity: 0.7;
	}
	.mem > .cv-label {
		max-width: none;
		overflow: visible;
		margin-top: 0.35em;
		padding: 0.2em 0.4em;
	}
	.cv-b.sel {
		box-shadow:
			inset 0 0 0 2px var(--c),
			0 0 0 3px color-mix(in srgb, var(--c) 25%, transparent);
	}
	.cv-b.lifted {
		opacity: 0.35;
	}
	.cv-b.drop {
		box-shadow:
			inset 0 0 0 2px var(--c),
			0 0 0 5px color-mix(in srgb, var(--c) 30%, transparent);
		background: color-mix(in srgb, var(--c) 20%, var(--bg));
	}
	.unplaced {
		opacity: 0;
		pointer-events: none;
	}
	.cv-level {
		background: color-mix(in srgb, var(--c) 6%, var(--bg));
		box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--c) 45%, transparent);
	}
	.cv-rim {
		pointer-events: none;
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 22%, transparent);
	}
	.cv-ghost {
		pointer-events: none;
		z-index: 4;
		display: flex;
		align-items: center;
		justify-content: center;
		font-weight: 600;
		border: 1.5px dashed var(--c);
		color: color-mix(in srgb, var(--c) var(--tag-ink), var(--tag-ink-base));
	}
	.cv-ghost.mem {
		align-items: flex-start;
	}
	.spacer {
		flex: 1;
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
	.tp-namerow {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.tp-ok {
		flex: none;
		width: 44px;
		height: 44px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: var(--accent);
		color: var(--accent-fg);
	}
	.tp-ok :global(svg.i) {
		width: 20px;
		height: 20px;
	}
	.tp-name {
		flex: 1;
		min-width: 0;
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
</style>
