<script lang="ts">
	import { onDestroy, tick as settled, untrack } from 'svelte';
	import { app } from '../state/app.svelte';
	import { pushKeyLayer } from '../keys';
	import { freeSpot, type Point, type Rect } from '../model/canvasLayout';
	import {
		drawn,
		dropTarget,
		dropWish,
		RIM_STEP,
		settledPlaces,
		shareOf,
		zoomFrame,
		type Drawn
	} from '../model/canvasView';
	import { LEAF_R, radii, spotInside, unplacedPlaces } from '../model/membranes';
	import { ancestors, canFile, childrenOf, parentOf, shownColor } from '../model/tree';
	import type { Tag } from '../model/types';
	import Breadcrumb from './Breadcrumb.svelte';
	import TagInspector from './TagInspector.svelte';

	// Every tag is a bubble; one with tags inside is a membrane drawn around them. The view is
	// one level at a time: `level` is the membrane zoomed into, null for all tags. Drop a bubble
	// inside another to file it there; drag on empty space to box-select; double-click a
	// membrane to zoom in, empty space for a new tag; click outside the membrane (or Esc) to step out.

	let cv = $state<HTMLDivElement>();
	let vw = $state(0);
	let vh = $state(0);
	let level = $state<string | null>(null);
	let sel = $state<string[]>([]);
	let editing = $state<string | null>(null);
	let nameEl = $state<HTMLInputElement>();
	let busy = $state(false);
	let drag = $state<{ ids: string[]; dx: number; dy: number; over: string | null } | null>(null);
	let marq = $state<Rect | null>(null);
	let tick = $state(0);
	let fresh = $state<string | null>(null);
	let steppedAt = -Infinity;
	let saved = { x: 0, y: 0 };
	// where an unplaced top-level tag would like to land
	const near = new Map<string, Point>();

	const sizes = $derived(radii(app.tags));
	/** The level in view; one that is gone (deleted, undone) falls back to all tags. */
	const lv = $derived(level !== null && app.tags.some((t) => t.id === level) ? level : null);
	const outer = $derived(lv === null ? [] : ancestors(app.tags, lv).reverse());
	const frame = $derived(lv === null ? null : zoomFrame(app.tags, lv, vw, vh, sizes, outer.length));
	const scale = $derived(frame?.scale ?? 1);
	const nodes = $derived(drawn(app.tags, lv, frame, sizes));
	const byId = $derived(new Map(nodes.map((n) => [n.id, n])));
	const current = $derived(childrenOf(app.tags, lv));
	const picked = $derived(sel.filter((id) => current.some((t) => t.id === id)));
	const tagOf = (id: string) => app.tags.find((t) => t.id === id);
	const isMem = (id: string) => childrenOf(app.tags, id).length > 0;
	const snap = (v: number) => Math.round(v / 10) * 10;
	/** The zoomed membrane as drawn. */
	const levelCircle = () =>
		frame && lv !== null
			? { cx: frame.cx, cy: frame.cy, r: (sizes.get(lv) ?? LEAF_R) * frame.scale }
			: null;

	function toCanvas(e: { clientX: number; clientY: number }): Point {
		const r = cv!.getBoundingClientRect();
		return { x: e.clientX - r.left + cv!.scrollLeft, y: e.clientY - r.top + cv!.scrollTop };
	}

	// top-level tags without a place are laid out in free space: membranes first
	$effect(() => {
		if (lv !== null) return;
		const todo = current.filter((t) => t.x === null || t.y === null);
		if (todo.length) untrack(() => app.placeTags(layout(todo, true)));
	});

	/** Free spots for top-level `todo`, clear of every other top-level tag (or of nothing). */
	function layout(todo: Tag[], aroundOthers: boolean): Record<string, Point> {
		if (!cv) return {};
		const side = (id: string) => 2 * (sizes.get(id) ?? LEAF_R);
		const skip = new Set(todo.map((t) => t.id));
		const rects: Rect[] = aroundOthers
			? childrenOf(app.tags, null)
					.filter((t) => !skip.has(t.id) && t.x !== null && t.y !== null)
					.map((t) => ({ x: t.x!, y: t.y!, w: side(t.id), h: side(t.id) }))
			: [];
		const view = { x: cv.scrollLeft, y: cv.scrollTop, w: cv.clientWidth, h: cv.clientHeight };
		const at: Record<string, Point> = {};
		for (const t of [...todo.filter((t) => isMem(t.id)), ...todo.filter((t) => !isMem(t.id))]) {
			const s = side(t.id);
			at[t.id] = freeSpot(rects, s, s, view, near.get(t.id));
			near.delete(t.id);
			rects.push({ ...at[t.id], w: s, h: s });
		}
		return at;
	}

	// ── levels ────────────────────────────────────────────────────

	function go(next: string | null) {
		if (next === lv) return;
		settleName();
		if (lv === null && cv) saved = { x: cv.scrollLeft, y: cv.scrollTop };
		level = next;
		sel = [];
		const c = cv;
		if (c)
			void settled().then(() => (next === null ? c.scrollTo(saved.x, saved.y) : c.scrollTo(0, 0)));
	}

	function stepOut() {
		if (lv === null) return;
		steppedAt = performance.now();
		go(parentOf(app.tags, lv));
	}

	// ── creating and naming ───────────────────────────────────────

	/** A new unnamed tag at the level in view, near `at` (canvas px) if given. */
	function create(at?: Point) {
		settleName();
		const inside = lv;
		const circle = levelCircle();
		let id = '';
		if (inside === null || !circle) {
			id = app.addTag({ name: '' }).id;
			if (at) near.set(id, { x: snap(at.x - LEAF_R), y: snap(at.y - LEAF_R) });
		} else {
			const spot = spotInside(
				app.tags,
				inside,
				at ? shareOf(at, circle) : { px: 0, py: 0 },
				LEAF_R
			);
			const siblings = unplacedPlaces(app.tags, inside);
			app.editTags(null, () => {
				app.placeInside(siblings);
				id = app.addTag({ name: '', parent: inside, ...spot }).id;
			});
		}
		sel = [id];
		fresh = id;
		editing = id;
	}

	export function newTag() {
		create();
	}

	/** One step that re-lays the level out; already tidy, it is no step at all. */
	export function tidy() {
		if (lv === null) {
			const at = layout(current, false);
			app.editTags(null, () => {
				for (const [id, p] of Object.entries(at)) app.moveTagOnCanvas(id, p.x, p.y);
			});
		} else {
			const inside = lv;
			const kids = new Set(current.map((t) => t.id));
			const loose = app.tags.map((t) => (kids.has(t.id) ? { ...t, px: null, py: null } : t));
			app.editTags(null, () => app.placeInside(unplacedPlaces(loose, inside)));
		}
		sel = [];
	}

	function rename(id: string) {
		if (editing === id) {
			nameEl?.focus();
			return;
		}
		settleName();
		editing = id;
	}

	/** Leaves the name being typed, if any, as a click elsewhere does. */
	function settleName() {
		if (editing) finish(editing, nameEl?.value ?? '', true);
	}

	/** The name field lost focus: to a control in the tag's own panel (by Tab) it is still being named. */
	function nameBlur(e: FocusEvent & { currentTarget: HTMLInputElement }, id: string) {
		const to = e.relatedTarget as Element | null;
		if (to?.closest('[data-insp]')) return;
		finish(id, e.currentTarget.value, true);
	}

	/** Leaving a name: something made a moment ago and cancelled, or left blank, is taken back. */
	function finish(id: string, value: string, save: boolean) {
		if (editing !== id) return;
		editing = null;
		const v = value.trim();
		const t = tagOf(id);
		if (id === fresh && (!save || !v)) {
			app.discardNewTag(id);
			sel = [];
		} else if (save && v && t && v !== t.name) app.renameTag(id, v);
		fresh = null;
	}

	function nameKey(e: KeyboardEvent, id: string) {
		if (e.key !== 'Enter' && e.key !== 'Escape') return;
		e.preventDefault();
		e.stopPropagation();
		finish(id, (e.currentTarget as HTMLInputElement).value, e.key === 'Enter');
	}

	function focusName(el: HTMLInputElement) {
		el.focus();
		el.select();
	}

	onDestroy(() => {
		stopTracking();
		if (editing && nameEl) finish(editing, nameEl.value, true);
	});

	// ── grouping and filing ───────────────────────────────────────

	/**
	 * Stores a spot inside `into` for `id` (already filed there, or filed now), with the places
	 * of its siblings that had none, as the spot was found among them.
	 */
	function settle(id: string, into: string, want: { px: number; py: number }) {
		app.placeInside(settledPlaces(app.tags, id, into, want));
	}

	/** The tags become a new tag around them at this level, named on the spot. */
	function group(ids: string[]) {
		const inside = lv;
		const first = tagOf(ids[0]);
		const firstAt = byId.get(ids[0]);
		const circle = levelCircle();
		let id = '';
		app.editTags(null, () => {
			id = app.nestTags(ids).id;
			if (inside === null) app.moveTagOnCanvas(id, null, null);
			else if (firstAt && circle)
				settle(id, inside, shareOf({ x: firstAt.cx, y: firstAt.cy }, circle));
		});
		if (inside === null && first && first.x !== null && first.y !== null)
			near.set(id, { x: first.x, y: first.y });
		sel = [id];
		fresh = id;
		editing = id;
	}

	/** Tags that land at the top level from inside: placed beside the top-level tag holding the view. */
	function landBeside(ids: string[]) {
		if (lv === null) return;
		const host = tagOf(outer[outer.length - 1]?.id ?? lv);
		if (!host || host.x === null || host.y === null) return;
		const right = host.x + 2 * (sizes.get(host.id) ?? LEAF_R) + 20;
		for (const id of ids) near.set(id, { x: right, y: host.y });
	}

	/** The tags move up out of the membrane in view. */
	function takeOut(ids: string[]) {
		if (lv === null) return;
		if (parentOf(app.tags, lv) === null) landBeside(ids);
		app.takeOut(ids);
		sel = [];
	}

	function remove(ids: string[]) {
		if (editing && ids.includes(editing)) {
			editing = null;
			fresh = null;
		}
		app.deleteTags(ids);
		sel = [];
	}

	/** Zoomed, the membrane in view as drawn, with the tags it sits in (parent first). */
	const zoomOf = () => {
		const c = levelCircle();
		return c ? { ...c, outer: outer.map((t) => t.id) } : undefined;
	};

	/**
	 * Drops the dragged tags at `p`, moved by (dx, dy): into what is under it (or, outside the
	 * zoomed membrane, the tag whose rim is there, or the top level), else within the level.
	 */
	function drop(ids: string[], p: Point, d: { dx: number; dy: number }) {
		const before = byId;
		const circle = levelCircle();
		const into = dropTarget(app.tags, lv, p, nodes, ids, scale, sizes, zoomOf());
		if (into !== lv) {
			if (!ids.every((id) => canFile(app.tags, id, into))) return;
			if (into === null) {
				landBeside(ids);
				app.editTags('Moved out', () => ids.forEach((id) => app.fileTag(id, null)));
				return;
			}
			// on an ancestor's rim it lands on the side facing the drop
			const want = dropWish(p, before.get(into), circle);
			app.editTags('Moved to ' + (tagOf(into)?.name ?? ''), () => {
				for (const id of ids) {
					app.fileTag(id, into);
					settle(id, into, want);
				}
			});
		} else if (lv === null) {
			app.editTags(null, () => {
				for (const id of ids) {
					const t = tagOf(id);
					if (!t || t.x === null || t.y === null) continue;
					app.moveTagOnCanvas(id, Math.max(0, snap(t.x + d.dx)), Math.max(0, snap(t.y + d.dy)));
				}
			});
		} else if (circle) {
			const inside = lv;
			app.editTags(null, () => {
				for (const id of ids) {
					const n = before.get(id);
					if (n) settle(id, inside, shareOf({ x: n.cx + d.dx, y: n.cy + d.dy }, circle));
				}
			});
		}
	}

	// pushed again on each zoom, so it runs before the editor's own Esc
	$effect(() => {
		void lv;
		return pushKeyLayer((e) => {
			const el = e.target as HTMLElement | null;
			if (el?.closest?.('input, textarea, select, [contenteditable]')) return false;
			if (e.ctrlKey || e.metaKey || e.altKey) return false;
			if (e.key === 'Escape') {
				if (lv === null) return false;
				stopTracking();
				stepOut();
				return true;
			}
			if (!picked.length) return false;
			if (e.key === 'Delete' || e.key === 'Backspace') remove(picked);
			else if (e.key === 'F2' && picked.length === 1) rename(picked[0]);
			// Enter on a button presses the button
			else if (e.key === 'Enter' && !el?.closest?.('button') && picked.length === 1) {
				if (isMem(picked[0])) go(picked[0]);
				else rename(picked[0]);
			} else return false;
			return true;
		});
	});

	// ── pointer ───────────────────────────────────────────────────

	let stopTracking = () => {};

	/** Follows a press to its release; a cancelled press (or leaving the canvas) just cleans up. */
	function track(
		move: (e: PointerEvent) => void,
		up: (e: PointerEvent, box: Rect | null, d: typeof drag) => void
	) {
		const guarded = (e: PointerEvent) => cv && move(e);
		const stop = () => {
			document.removeEventListener('pointermove', guarded);
			document.removeEventListener('pointerup', end);
			document.removeEventListener('pointercancel', stop);
			stopTracking = () => {};
			busy = false;
			drag = null;
			marq = null;
		};
		const end = (e: PointerEvent) => {
			const m = marq;
			const d = drag;
			stop();
			if (cv) up(e, m, d);
		};
		document.addEventListener('pointermove', guarded);
		document.addEventListener('pointerup', end);
		document.addEventListener('pointercancel', stop);
		stopTracking = stop;
	}

	/** The tag at the level in view under a pointer target: a bubble inside one counts as it. */
	const topUnder = (target: HTMLElement) => {
		const id = target.closest<HTMLElement>('[data-t]')?.dataset.t;
		return id ? byId.get(id)?.top : undefined;
	};

	function down(e: PointerEvent) {
		if (e.button !== 0) return;
		const target = e.target as HTMLElement;
		if (target.closest('input')) return;
		settleName();
		const id = topUnder(target);
		const multi = e.shiftKey || e.ctrlKey || e.metaKey;
		if (id) {
			e.preventDefault();
			if (multi) {
				sel = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id];
				return;
			}
			if (!picked.includes(id)) sel = [id];
			dragTags(e, [...picked]);
		} else marquee(e, multi, target === cv);
	}

	function dragTags(e: PointerEvent, ids: string[]) {
		const p0 = toCanvas(e);
		let moved = false;
		track(
			(m) => {
				if (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 4) return;
				moved = true;
				busy = true;
				const p = toCanvas(m);
				const over = dropTarget(app.tags, lv, p, nodes, ids, scale, sizes, zoomOf());
				drag = { ids, dx: p.x - p0.x, dy: p.y - p0.y, over: over === lv ? null : over };
			},
			(u, _, d) => {
				if (moved && d) drop(ids, toCanvas(u), d);
			}
		);
	}

	/** Drag on empty space to box-select; a click outside the membrane in view steps out. */
	function marquee(e: PointerEvent, multi: boolean, outside: boolean) {
		const base = multi ? picked : [];
		const p0 = toCanvas(e);
		track(
			(m) => {
				const p = toCanvas(m);
				if (!marq && Math.hypot(p.x - p0.x, p.y - p0.y) < 4) return;
				busy = true;
				marq = {
					x: Math.min(p.x, p0.x),
					y: Math.min(p.y, p0.y),
					w: Math.abs(p.x - p0.x),
					h: Math.abs(p.y - p0.y)
				};
				const b = {
					left: Math.min(m.clientX, e.clientX),
					right: Math.max(m.clientX, e.clientX),
					top: Math.min(m.clientY, e.clientY),
					bottom: Math.max(m.clientY, e.clientY)
				};
				const next = new Set(base);
				for (const el of cv!.querySelectorAll<HTMLElement>('[data-top]:not(.unplaced)')) {
					const r = el.getBoundingClientRect();
					const touches =
						r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top;
					const within =
						r.left >= b.left && r.right <= b.right && r.top >= b.top && r.bottom <= b.bottom;
					if (el.classList.contains('mem') ? within : touches) next.add(el.dataset.t!);
				}
				sel = [...next];
			},
			(_, box) => {
				if (box) return;
				if (outside && lv !== null) stepOut();
				else sel = base;
			}
		);
	}

	function dblclick(e: MouseEvent) {
		const target = e.target as HTMLElement;
		if (target.closest('input')) return;
		// the first click of it stepped out
		if (performance.now() - steppedAt < 600) return;
		const id = topUnder(target);
		if (id) {
			if (isMem(id)) go(id);
			else rename(id);
		} else if ((target === cv && lv === null) || target.closest('[data-level]'))
			create(toCanvas(e));
	}

	const fontOf = (n: Drawn) => Math.round(Math.min(n.mem ? 16 : 20, Math.max(11, 12 * scale)));
</script>

{#snippet name(t: Tag)}
	{#if editing === t.id}
		<input
			class="cv-name"
			aria-label="Name"
			autocomplete="off"
			value={t.name}
			size={Math.max(6, t.name.length + 1)}
			bind:this={nameEl}
			use:focusName
			oninput={(e) => (e.currentTarget.size = Math.max(6, e.currentTarget.value.length + 1))}
			onkeydown={(e) => nameKey(e, t.id)}
			onblur={(e) => nameBlur(e, t.id)}
		/>
	{:else}
		{t.name || ' '}
	{/if}
{/snippet}

<div class="cv-wrap">
	{#if lv !== null}
		<div class="cv-crumbs"><Breadcrumb level={lv} onpick={go} /></div>
	{/if}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="cv"
		data-canvas
		bind:this={cv}
		bind:clientWidth={vw}
		bind:clientHeight={vh}
		onpointerdown={down}
		ondblclick={dblclick}
		onscroll={() => tick++}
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
				<div
					class="cv-b"
					class:mem={n.mem}
					class:unplaced={!n.placed}
					class:sel={picked.includes(n.id)}
					class:lifted={drag?.ids.includes(n.top)}
					class:drop={drag?.over === n.id}
					data-t={n.id}
					data-in={n.parent ?? ''}
					data-top={n.top === n.id ? '' : undefined}
					style:--c={shownColor(app.tags, n.id)}
					style:left="{n.cx - n.r}px"
					style:top="{n.cy - n.r}px"
					style:width="{2 * n.r}px"
					style:height="{2 * n.r}px"
					style:font-size="{fontOf(n)}px"
				>
					<span class="cv-label">{@render name(t)}</span>
				</div>
			{/if}
		{/each}
		{#if drag}
			{#each drag.ids as id (id)}
				{@const n = byId.get(id)}
				{#if n}
					<div
						class="cv-ghost"
						class:mem={n.mem}
						style:--c={shownColor(app.tags, id)}
						style:left="{n.cx - n.r + drag.dx}px"
						style:top="{n.cy - n.r + drag.dy}px"
						style:width="{2 * n.r}px"
						style:height="{2 * n.r}px"
						style:font-size="{fontOf(n)}px"
					>
						<span class="cv-label">{tagOf(id)?.name ?? ''}</span>
					</div>
				{/if}
			{/each}
		{/if}
		{#if marq}
			<div
				class="cv-marquee"
				style:left="{marq.x}px"
				style:top="{marq.y}px"
				style:width="{marq.w}px"
				style:height="{marq.h}px"
			></div>
		{/if}
	</div>
</div>
{#if cv && picked.length && (!editing || editing === fresh) && !busy}
	<TagInspector
		ids={picked}
		canvas={cv}
		{tick}
		inside={lv !== null && !editing}
		onrename={rename}
		ongroup={group}
		ontakeout={takeOut}
		ondelete={remove}
		onpick={() => nameEl?.focus()}
	/>
{/if}

<style>
	.cv-wrap {
		position: relative;
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.cv-crumbs {
		position: absolute;
		z-index: 5;
		top: 8px;
		left: 10px;
		background: color-mix(in srgb, var(--bg) 85%, transparent);
		border-radius: 8px;
	}
	.cv {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow: auto;
		background-image: radial-gradient(var(--line) 1px, transparent 1px);
		background-size: 20px 20px;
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
		cursor: grab;
		user-select: none;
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
	.cv-label:has(input) {
		max-width: none;
		overflow: visible;
	}
	.mem > .cv-label {
		max-width: none;
		overflow: visible;
		margin-top: 0.35em;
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
	.cv-name {
		border: 0;
		padding: 0;
		margin: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		outline: none;
		box-shadow: 0 1.5px 0 currentColor;
		min-width: 3ch;
		text-align: center;
	}
	.cv-marquee {
		position: absolute;
		border: 1px solid var(--accent);
		background: color-mix(in srgb, var(--accent) 8%, transparent);
		border-radius: 3px;
		pointer-events: none;
	}
</style>
