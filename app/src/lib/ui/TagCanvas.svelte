<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { app } from '../state/app.svelte';
	import { pushKeyLayer } from '../keys';
	import { freeSpot, type Point, type Rect } from '../model/canvasLayout';
	import { cssColor } from '../model/tags';
	import { childrenOf } from '../model/tree';
	import type { Tag } from '../model/types';
	import TagInspector from './TagInspector.svelte';

	// Groups are boxes, tags are bubbles. New things land in empty space; names edit in place.
	// Drag a tag into a box to file it, onto another loose tag to group the two, onto empty
	// canvas to unfile it; drag on empty canvas to box-select; double-click it for a new tag.

	let cv = $state<HTMLDivElement>();
	let sel = $state<string[]>([]);
	let editing = $state<string | null>(null);
	let nameEl = $state<HTMLInputElement>();
	let busy = $state(false);
	let ghost = $state<{ x: number; y: number; ids: string[] } | null>(null);
	let dropOn = $state<string | null>(null);
	let groupAt = $state<{ id: string; x: number; y: number } | null>(null);
	let marq = $state<Rect | null>(null);
	let tick = $state(0);
	let fresh: string | null = null;
	// where an unplaced item would like to land
	const near = new Map<string, Point>();

	const tops = $derived(childrenOf(app.tags, null));
	const picked = $derived(sel.filter((id) => app.tags.some((t) => t.id === id)));
	const tagOf = (id: string) => app.tags.find((t) => t.id === id);
	const snap = (v: number) => Math.round(v / 10) * 10;

	function toCanvas(e: { clientX: number; clientY: number }): Point {
		const r = cv!.getBoundingClientRect();
		return { x: e.clientX - r.left + cv!.scrollLeft, y: e.clientY - r.top + cv!.scrollTop };
	}

	const itemEl = (id: string) =>
		cv!.querySelector<HTMLElement>(`[data-top][data-g="${id}"], [data-top][data-t="${id}"]`);
	const rectOf = (el: HTMLElement): Rect => ({
		x: el.offsetLeft,
		y: el.offsetTop,
		w: el.offsetWidth,
		h: el.offsetHeight
	});

	const groupsFirst = (ts: Tag[]) => [...ts.filter((t) => t.group), ...ts.filter((t) => !t.group)];

	// anything without a place is laid out in free space: groups first, then tags
	$effect(() => {
		const todo = groupsFirst(tops).filter((t) => t.x === null || t.y === null);
		if (todo.length) untrack(() => app.placeTags(layout(todo, true)));
	});

	/** Free spots for `todo`, measured as drawn, clear of every other item (or of nothing). */
	function layout(todo: Tag[], aroundOthers: boolean): Record<string, Point> {
		if (!cv) return {};
		const skip = new Set(todo.map((t) => t.id));
		const rects = aroundOthers
			? [...cv.querySelectorAll<HTMLElement>('[data-top]')]
					.filter((el) => !skip.has(el.dataset.g ?? el.dataset.t ?? ''))
					.map(rectOf)
			: [];
		const view = { x: cv.scrollLeft, y: cv.scrollTop, w: cv.clientWidth, h: cv.clientHeight };
		const at: Record<string, Point> = {};
		for (const t of todo) {
			const el = itemEl(t.id);
			if (!el) continue;
			const w = el.offsetWidth;
			const h = el.offsetHeight;
			at[t.id] = freeSpot(rects, w, h, view, near.get(t.id));
			near.delete(t.id);
			rects.push({ ...at[t.id], w, h });
		}
		return at;
	}

	// ── creating and naming ───────────────────────────────────────

	function create(group: boolean, at?: Point) {
		nameEl?.blur();
		const t = app.addTag({ name: '', group });
		if (at) near.set(t.id, at);
		sel = [t.id];
		fresh = t.id;
		editing = t.id;
	}

	export function newTag() {
		create(false);
	}
	export function newGroup() {
		create(true);
	}
	/** One step that re-lays everything out; already tidy, it is no step at all. */
	export function tidy() {
		const at = layout(groupsFirst(tops), false);
		app.editTags(null, () => {
			for (const [id, p] of Object.entries(at)) app.moveTagOnCanvas(id, p.x, p.y);
		});
		sel = [];
	}

	function rename(id: string) {
		nameEl?.blur();
		editing = id;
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

	/** The tags become a new group near the first, named on the spot. */
	function group(ids: string[]) {
		const first = tagOf(ids[0]);
		let id = '';
		app.editTags(null, () => {
			id = app.nestTags(ids).id;
			app.moveTagOnCanvas(id, null, null);
		});
		if (first && first.x !== null && first.y !== null) near.set(id, { x: first.x, y: first.y });
		sel = [id];
		fresh = id;
		editing = id;
	}

	/** A tag leaves its group; a group lets all its tags go. They land beside the group. */
	function ungroup(id: string) {
		const t = tagOf(id);
		if (!t) return;
		const g = t.group ? t : tagOf(t.parent ?? '');
		const ids = t.group ? childrenOf(app.tags, id).map((k) => k.id) : [id];
		app.editTags(null, () => {
			app.takeOut(ids);
			ids.forEach((k) => app.moveTagOnCanvas(k, null, null));
		});
		if (g && g.x !== null && g.y !== null)
			for (const k of ids) near.set(k, { x: g.x + 250, y: g.y });
	}

	function remove(ids: string[]) {
		app.deleteTags(ids);
		sel = [];
	}

	$effect(() =>
		pushKeyLayer((e) => {
			const el = e.target as HTMLElement | null;
			if (el?.closest?.('input, textarea, select, [contenteditable]')) return false;
			if (e.ctrlKey || e.metaKey || e.altKey || !picked.length) return false;
			if (e.key === 'Delete' || e.key === 'Backspace') remove(picked);
			else if (e.key === 'F2' && picked.length === 1) rename(picked[0]);
			// Enter on a button presses the button
			else if (e.key === 'Enter' && !el?.closest?.('button') && picked.length === 1)
				rename(picked[0]);
			else return false;
			return true;
		})
	);

	// ── pointer ───────────────────────────────────────────────────

	const hit = (el: Element, e: PointerEvent) => {
		const r = el.getBoundingClientRect();
		return (
			e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
		);
	};
	const groupUnder = (e: PointerEvent) =>
		[...cv!.querySelectorAll<HTMLElement>('[data-g]:not(.unplaced)')].find((el) => hit(el, e));
	const looseUnder = (e: PointerEvent, skip: string[]) =>
		[...cv!.querySelectorAll<HTMLElement>('.cv-loose:not(.unplaced)')].find(
			(el) => !skip.includes(el.dataset.t!) && hit(el, e)
		);

	let stopTracking = () => {};

	/** Follows a press to its release; a cancelled press (or leaving the canvas) just cleans up. */
	function track(
		move: (e: PointerEvent) => void,
		up: (e: PointerEvent, box: Rect | null, at: typeof groupAt) => void
	) {
		const guarded = (e: PointerEvent) => cv && move(e);
		const stop = () => {
			document.removeEventListener('pointermove', guarded);
			document.removeEventListener('pointerup', end);
			document.removeEventListener('pointercancel', stop);
			stopTracking = () => {};
			busy = false;
			ghost = null;
			dropOn = null;
			groupAt = null;
			marq = null;
		};
		const end = (e: PointerEvent) => {
			const m = marq;
			const g = groupAt;
			stop();
			if (cv) up(e, m, g);
		};
		document.addEventListener('pointermove', guarded);
		document.addEventListener('pointerup', end);
		document.addEventListener('pointercancel', stop);
		stopTracking = stop;
	}

	function down(e: PointerEvent) {
		if (e.button !== 0) return;
		const target = e.target as HTMLElement;
		if (target.closest('input')) return;
		if (editing) nameEl?.blur();
		const tg = target.closest<HTMLElement>('[data-t]');
		const grp = target.closest<HTMLElement>('[data-g]');
		const multi = e.shiftKey || e.ctrlKey || e.metaKey;
		const id = tg?.dataset.t ?? grp?.dataset.g;
		if (id) {
			e.preventDefault();
			if (multi) {
				sel = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id];
				return;
			}
			if (tg) {
				if (!picked.includes(id)) sel = [id];
				dragTags(
					e,
					sel.filter((x) => !tagOf(x)?.group)
				);
			} else {
				sel = [id];
				dragGroup(e, id);
			}
		} else if (target === cv) marquee(e, multi);
	}

	function dragTags(e: PointerEvent, ids: string[]) {
		let moved = false;
		track(
			(m) => {
				if (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 4) return;
				moved = true;
				busy = true;
				ghost = { x: m.clientX + 10, y: m.clientY + 10, ids };
				dropOn = groupUnder(m)?.dataset.g ?? looseUnder(m, ids)?.dataset.t ?? null;
			},
			(u) => {
				if (moved) dropTags(ids, u);
			}
		);
	}

	function dropTags(ids: string[], u: PointerEvent) {
		const gid = groupUnder(u)?.dataset.g;
		if (gid) {
			const moving = ids.filter((id) => tagOf(id)?.parent !== gid);
			if (moving.length)
				app.editTags('Moved to ' + (tagOf(gid)?.name ?? ''), () =>
					moving.forEach((id) => app.fileTag(id, gid))
				);
			return;
		}
		const onto = looseUnder(u, ids)?.dataset.t;
		if (onto) return group([onto, ...ids]);
		const p = toCanvas(u);
		app.editTags(null, () =>
			ids.forEach((id, i) => {
				app.fileTag(id, null);
				app.moveTagOnCanvas(id, Math.max(0, snap(p.x - 20)), Math.max(0, snap(p.y - 10 + i * 34)));
			})
		);
	}

	function dragGroup(e: PointerEvent, id: string) {
		const t = tagOf(id);
		if (!t || t.x === null || t.y === null) return;
		const dx = e.clientX - t.x;
		const dy = e.clientY - t.y;
		let moved = false;
		track(
			(m) => {
				if (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 3) return;
				moved = true;
				busy = true;
				groupAt = {
					id,
					x: snap(Math.max(0, m.clientX - dx)),
					y: snap(Math.max(0, m.clientY - dy))
				};
			},
			(_, __, at) => {
				if (moved && at) app.moveTagOnCanvas(id, at.x, at.y);
			}
		);
	}

	function marquee(e: PointerEvent, multi: boolean) {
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
				for (const el of cv!.querySelectorAll<HTMLElement>('[data-t]:not(.unplaced)')) {
					const r = el.getBoundingClientRect();
					if (r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top)
						next.add(el.dataset.t!);
				}
				for (const el of cv!.querySelectorAll<HTMLElement>('[data-g]:not(.unplaced)')) {
					const r = el.getBoundingClientRect();
					if (r.left >= b.left && r.right <= b.right && r.top >= b.top && r.bottom <= b.bottom)
						next.add(el.dataset.g!);
				}
				sel = [...next];
			},
			(_, box) => {
				if (!box) sel = base;
			}
		);
	}

	function dblclick(e: MouseEvent) {
		const target = e.target as HTMLElement;
		if (target.closest('input')) return;
		const id =
			target.closest<HTMLElement>('[data-t]')?.dataset.t ??
			target.closest<HTMLElement>('[data-g]')?.dataset.g;
		if (id) rename(id);
		else if (target === cv) {
			const p = toCanvas(e);
			create(false, { x: snap(p.x - 20), y: snap(p.y - 12) });
		}
	}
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
			onblur={(e) => finish(t.id, e.currentTarget.value, true)}
		/>
	{:else}
		{t.name || ' '}
	{/if}
{/snippet}

{#snippet bubble(t: Tag, loose: boolean)}
	<span
		class="tag cv-tag"
		class:cv-loose={loose}
		class:unplaced={loose && t.x === null}
		class:sel={picked.includes(t.id)}
		class:lifted={ghost?.ids.includes(t.id)}
		class:drop={dropOn === t.id}
		data-t={t.id}
		data-top={loose ? '' : undefined}
		style:--c={cssColor(t.color)}
		style:left={loose ? `${t.x ?? 0}px` : undefined}
		style:top={loose ? `${t.y ?? 0}px` : undefined}
	>
		{@render name(t)}
	</span>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="cv"
	data-canvas
	bind:this={cv}
	onpointerdown={down}
	ondblclick={dblclick}
	onscroll={() => tick++}
>
	{#each tops as t (t.id)}
		{#if t.group}
			{@const at = groupAt?.id === t.id ? groupAt : t}
			<div
				class="cv-group"
				class:unplaced={t.x === null}
				class:sel={picked.includes(t.id)}
				class:drop={dropOn === t.id}
				data-g={t.id}
				data-top=""
				style:left="{at.x ?? 0}px"
				style:top="{at.y ?? 0}px"
				style:--c={cssColor(t.color)}
			>
				<div class="cv-gh"><span class="sw"></span>{@render name(t)}</div>
				<div class="cv-kids">
					{#each childrenOf(app.tags, t.id) as k (k.id)}{@render bubble(k, false)}{/each}
				</div>
			</div>
		{:else}
			{@render bubble(t, true)}
		{/if}
	{/each}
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
{#if ghost}
	<div class="cv-ghost" style:left="{ghost.x}px" style:top="{ghost.y}px">
		{#each ghost.ids as id (id)}
			{@const t = tagOf(id)}
			{#if t}<span class="tag" style:--c={cssColor(t.color)}>{t.name}</span>{/if}
		{/each}
	</div>
{/if}
{#if cv && picked.length && !editing && !busy}
	<TagInspector
		ids={picked}
		canvas={cv}
		{tick}
		onrename={rename}
		ongroup={group}
		onungroup={ungroup}
		ondelete={remove}
	/>
{/if}

<style>
	.cv {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow: auto;
		background-image: radial-gradient(var(--line) 1px, transparent 1px);
		background-size: 20px 20px;
		touch-action: none;
	}
	.cv-group {
		--c: var(--t-gray);
		position: absolute;
		min-width: 200px;
		max-width: 340px;
		border-radius: 12px;
		background: color-mix(in srgb, var(--c) 8%, var(--bg));
		border: 1.5px solid color-mix(in srgb, var(--c) 35%, transparent);
		cursor: grab;
	}
	.cv-group.sel {
		border-color: var(--c);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--c) 20%, transparent);
	}
	.cv-group.drop {
		border-style: dashed;
		border-color: var(--c);
		background: color-mix(in srgb, var(--c) 16%, var(--bg));
	}
	.unplaced {
		opacity: 0;
		pointer-events: none;
	}
	.cv-gh {
		display: flex;
		gap: 7px;
		align-items: center;
		padding: 8px 10px 6px;
		font-weight: 600;
		font-size: 13px;
		user-select: none;
		color: color-mix(in srgb, var(--c) 60%, var(--fg));
	}
	.sw {
		width: 10px;
		height: 10px;
		border-radius: 3px;
		background: var(--c);
	}
	.cv-kids {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		padding: 4px 10px 12px;
		min-height: 26px;
	}
	.cv-tag {
		height: 24px;
		font-size: 12px;
		padding: 0 9px;
		cursor: grab;
		user-select: none;
	}
	.cv-loose {
		position: absolute;
	}
	.cv-tag.sel {
		box-shadow:
			inset 0 0 0 2px var(--c),
			0 0 0 2px color-mix(in srgb, var(--c) 25%, transparent);
	}
	.cv-tag.lifted {
		opacity: 0.3;
	}
	.cv-tag.drop {
		box-shadow:
			inset 0 0 0 2px var(--c),
			0 0 0 4px color-mix(in srgb, var(--c) 25%, transparent);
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
	}
	.cv-marquee {
		position: absolute;
		border: 1px solid var(--accent);
		background: color-mix(in srgb, var(--accent) 8%, transparent);
		border-radius: 3px;
		pointer-events: none;
	}
	.cv-ghost {
		position: fixed;
		z-index: 50;
		pointer-events: none;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.cv-ghost .tag {
		height: 24px;
		font-size: 12px;
		padding: 0 9px;
		box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
		background: var(--panel);
	}
</style>
