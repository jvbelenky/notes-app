<script lang="ts">
	import { flushSync } from 'svelte';
	import { app } from '../state/app.svelte';
	import { bubbleZone, hitBubble, planBubbleDrop, type BubbleZone } from '../gestures/bubbleHit';
	import { HOLD_ZOOM, vibrate } from '../gestures/drops';
	import { pushKeyLayer } from '../keys';
	import { childrenOf, parentOf, shownColor } from '../model/tree';
	import { snippet } from '../model/search';
	import type { Tag } from '../model/types';
	import BubbleEdit from './BubbleEdit.svelte';
	import { actsFor, type ActKey } from './bubbleActs';
	import { ICON } from './icons';

	let {
		noteId,
		mode,
		floating,
		onclose,
		still = false,
		ids,
		acts = false,
		area,
		chip: showChip = true
	}: {
		noteId: string;
		mode: 'drag' | 'tap';
		floating: boolean;
		onclose: () => void;
		still?: boolean;
		/** Every note carried in (a picked group); the note alone when absent. */
		ids?: string[];
		/** Drop targets along the bottom: Unsnooze, Archive, Trash. */
		acts?: boolean;
		area?: { left: number; top: number; width: number; height: number };
		/** Draws the chip under the pointer; the mouse brings its own drag image. */
		chip?: boolean;
	} = $props();

	const note = $derived(app.notes.find((n) => n.id === noteId));
	const noteIds = $derived(ids?.length ? ids : [noteId]);
	const notes = $derived(app.notes.filter((n) => noteIds.includes(n.id)));
	/** Every note carried in has it. */
	const has = (id: string) => notes.length > 0 && notes.every((n) => n.tags.includes(id));
	const hasKids = (id: string) => childrenOf(app.tags, id).length > 0;
	/** Tags them all, or takes it off all when each has it already. */
	const toggle = (id: string) =>
		noteIds.length > 1 ? app.tagMany(noteIds, id) : app.toggleTag(noteId, id);

	/** The membrane zoomed into, filling the space; null is the top layer. */
	let level = $state<string | null>(null);
	// a level deleted meanwhile falls back to the top
	const here = $derived(app.tags.find((t) => t.id === level) ?? null);
	const shown = $derived(childrenOf(app.tags, here?.id ?? null));
	const zoom = (id: string | null) => {
		commitEdit();
		level = id;
		flushSync();
	};
	const stepOut = () => here && zoom(parentOf(app.tags, here.id));

	// a chip that wanders this far has not stopped on a bubble
	const STILL_PX = 12;
	// how long a tap mode press on a bubble with tags inside takes to tag the note with it
	const LONG_PRESS = 500;

	let root: HTMLDivElement;
	let hot = $state<string | null>(null);
	let hotAct = $state<ActKey | null>(null);
	let chip = $state<{ x: number; y: number } | null>(null);
	let closing = $state<string | null>(null);

	/** The tag being edited in place; a fresh one goes if left without a name. */
	let edit = $state<{ id: string; fresh: boolean; close: boolean } | null>(null);
	let draft = $state('');

	const targets = $derived(acts && mode === 'drag' && !edit ? actsFor(notes, Date.now()) : []);

	const chipText = $derived(note ? note.title.trim() || snippet(note).slice(0, 60) : '');
	const chipColor = $derived.by(() => {
		const t = app.tags.find((x) => x.id === note?.tags[0]);
		return t ? shownColor(app.tags, t.id) : 'var(--t-gray)';
	});
	/** A bubble's name, as typed while it is being edited. */
	const nameOf = (t: Tag) => (edit?.id === t.id ? draft.trim() : t.name);

	// bubbles drift at slightly different phases
	const delay = (t: Tag) => -(((t.id.charCodeAt(0) * 7 + t.name.length * 13) % 30) / 10);

	$effect(() => {
		return pushKeyLayer((e) => {
			if (e.key !== 'Escape') return false;
			if (edit) commitEdit();
			else if (here) stepOut();
			else onclose();
			return true;
		});
	});

	// ── editing in place ──────────────────────────────────────────

	function openEdit(id: string) {
		commitEdit();
		const t = app.tags.find((x) => x.id === id);
		if (!t) return;
		edit = { id, fresh: false, close: false };
		draft = t.name;
	}

	/** + New: a tag with the notes on it, named on the spot; `close` closes the bubbles after. */
	function newTag(close: boolean) {
		commitEdit();
		let id = '';
		// one step of history, so leaving it unnamed takes back the tagging too
		app.editTags(() => {
			id = app.addTag({ name: '' }).id;
			toggle(id);
		});
		edit = { id, fresh: true, close };
		draft = '';
	}

	/** Keeps the name typed. A new tag left unnamed is taken back; named like another, that one is used. */
	function commitEdit() {
		const e = edit;
		if (!e) return;
		edit = null;
		const t = app.tags.find((x) => x.id === e.id);
		const v = draft.trim();
		draft = '';
		if (t) {
			const same = app.tags.find((x) => x.id !== e.id && x.name.toLowerCase() === v.toLowerCase());
			if (e.fresh && !v) app.discardNewTag(e.id);
			else if (e.fresh && same) {
				app.discardNewTag(e.id);
				if (!has(same.id)) toggle(same.id);
			} else if (v && v !== t.name) app.renameTag(e.id, v);
		}
		if (e.close) onclose();
	}

	// ── a note carried in ─────────────────────────────────────────

	function rects() {
		// zoomed, only the parts of bubbles showing in the membrane's scroll box can be hit
		const box = root.querySelector('.ts-level .ts-cloud')?.getBoundingClientRect();
		return [...root.querySelectorAll<HTMLElement>('[data-bub]:not(.ts-level)')].flatMap((b) => {
			let r = b.getBoundingClientRect();
			if (box) {
				const left = Math.max(r.left, box.left);
				const top = Math.max(r.top, box.top);
				const w = Math.min(r.right, box.right) - left;
				const h = Math.min(r.bottom, box.bottom) - top;
				if (w <= 0 || h <= 0) return [];
				r = new DOMRect(left, top, w, h);
			}
			return [{ id: b.dataset.bub!, r }];
		});
	}

	/** Whether the point is inside the zoomed membrane's rim. */
	function inRim(x: number, y: number): boolean {
		const r = root.querySelector('.ts-level')?.getBoundingClientRect();
		return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
	}

	/** The innermost bubble under the point: inside the zoomed membrane, off its bubbles, the membrane. */
	function hitAt(x: number, y: number): string | null {
		return hitBubble(rects(), x, y) ?? (here && inRim(x, y) ? here.id : null);
	}

	/** The drop target under the point, if any. */
	function actAt(x: number, y: number): ActKey | null {
		for (const el of root.querySelectorAll<HTMLElement>('[data-act]')) {
			const r = el.getBoundingClientRect();
			if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
				return el.dataset.act as ActKey;
		}
		return null;
	}

	// the chip resting on a bubble with tags inside, zooming in once it has rested long enough
	let hold: { id: string; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null =
		null;
	// the chip left the rim and stepped out once; it must come back in before it steps out again
	let out = false;

	function stopHold() {
		if (hold) clearTimeout(hold.timer);
		hold = null;
	}

	function startHold(id: string, x: number, y: number) {
		stopHold();
		hold = {
			id,
			x,
			y,
			timer: setTimeout(() => {
				hold = null;
				zoom(id);
				// a chip resting outside the new rim must come inside before leaving it counts
				out = !!chip && !inRim(chip.x, chip.y);
				vibrate(8);
				// a finger still resting there may now be on a membrane inside: keep going
				if (chip) aim(chip.x, chip.y);
			}, HOLD_ZOOM)
		};
	}

	let closeTimer: ReturnType<typeof setTimeout> | undefined;
	// a drag ends once: later drops (a stray second finger lift) do nothing
	let dropped = false;
	$effect(() => () => {
		clearTimeout(closeTimer);
		stopHold();
		endPress();
		commitEdit();
	});

	export function moveChip(x: number, y: number): void {
		chip = { x, y };
		const a = actAt(x, y);
		if (a) {
			if (a !== hotAct) vibrate(5);
			hotAct = a;
			hot = null;
			stopHold();
			return;
		}
		hotAct = null;
		if (here) {
			const inside = inRim(x, y);
			if (!inside && !out) {
				out = true;
				stopHold();
				stepOut();
				vibrate(8);
			} else if (inside) out = false;
		}
		aim(x, y);
	}

	/** Lights the bubble under the chip, and starts it zooming in if it has tags inside. */
	function aim(x: number, y: number) {
		const was = hot;
		hot = hitAt(x, y);
		if (hot && hot !== was && navigator.vibrate) navigator.vibrate(5);
		if (hot && hot !== here?.id && hasKids(hot)) {
			if (!hold || hold.id !== hot || Math.hypot(x - hold.x, y - hold.y) >= STILL_PX)
				startHold(hot, x, y);
		} else stopHold();
	}

	/** Returns true if the drop tagged the notes or sent them to a target. */
	export function drop(x: number, y: number): boolean {
		if (dropped) return false;
		dropped = true;
		chip = null;
		stopHold();
		const a = actAt(x, y);
		hotAct = null;
		if (a) {
			hot = null;
			app.sendMany(noteIds, a);
			onclose();
			return true;
		}
		const id = hitAt(x, y);
		hot = null;
		if (id === '@new') {
			newTag(true);
			return false;
		}
		if (!id) {
			onclose();
			return false;
		}
		if (has(id)) {
			onclose();
			return false;
		}
		toggle(id);
		closing = id;
		closeTimer = setTimeout(onclose, 260);
		return true;
	}

	// ── pressing and dragging the bubbles themselves ──────────────

	/**
	 * A press on a bubble. With a mouse, moving drags it, and holding a bubble with tags inside
	 * tags the note with it. With a finger, a long-press lifts it: let go still to edit it, or
	 * move to drag it.
	 */
	let press: {
		id: string;
		pointer: number;
		touch: boolean;
		x: number;
		y: number;
		lifted: boolean;
		timer: ReturnType<typeof setTimeout>;
	} | null = null;
	/** The bubble being dragged, how far it has moved, and where it would land. */
	let moving = $state<{
		id: string;
		dx: number;
		dy: number;
		over: { id: string | null; zone: BubbleZone } | null;
	} | null>(null);
	// a press that held, edited or dragged is not also a tap
	let swallow = false;
	let lastTouch = false;

	function endPress() {
		if (press) clearTimeout(press.timer);
		press = null;
		moving = null;
		removeEventListener('pointermove', pointerMove);
		removeEventListener('pointerup', pointerUp);
		removeEventListener('pointercancel', pointerCancel);
		removeEventListener('touchmove', holdTouch);
	}

	function pointerDown(e: PointerEvent) {
		endPress();
		swallow = false;
		lastTouch = e.pointerType !== 'mouse';
		if (e.button !== 0 || chip) return;
		const target = e.target as HTMLElement;
		if (target.closest('[data-bubedit]')) return;
		const el = target.closest<HTMLElement>('[data-bub]');
		const id = el?.dataset.bub;
		if (!el || !id || id === '@new' || el.classList.contains('ts-level')) return;
		const touch = lastTouch;
		press = {
			id,
			pointer: e.pointerId,
			touch,
			x: e.clientX,
			y: e.clientY,
			lifted: false,
			timer: setTimeout(() => {
				if (!press) return;
				if (touch) {
					press.lifted = true;
					vibrate(8);
				} else if (hasKids(id)) {
					swallow = true;
					toggle(id);
					vibrate(8);
					endPress();
				}
			}, LONG_PRESS)
		};
		addEventListener('pointermove', pointerMove);
		addEventListener('pointerup', pointerUp);
		addEventListener('pointercancel', pointerCancel);
		// a lifted bubble moves with the finger, not the page
		addEventListener('touchmove', holdTouch, { passive: false });
	}

	function holdTouch(e: TouchEvent) {
		if (press?.lifted) e.preventDefault();
	}

	function pointerMove(e: PointerEvent) {
		const p = press;
		if (!p || e.pointerId !== p.pointer) return;
		const dx = e.clientX - p.x;
		const dy = e.clientY - p.y;
		if (!moving) {
			if (Math.hypot(dx, dy) < STILL_PX) return;
			// a finger that moves before the long-press is scrolling
			if (p.touch && !p.lifted) return endPress();
			clearTimeout(p.timer);
			commitEdit();
		}
		moving = { id: p.id, dx, dy, over: landing(p.id, e.clientX, e.clientY) };
	}

	function pointerUp(e: PointerEvent) {
		const p = press;
		if (!p || e.pointerId !== p.pointer) return;
		const m = moving;
		endPress();
		if (m) {
			swallow = true;
			if (m.over) place(m.id, m.over.id, m.over.zone);
		} else if (p.lifted) {
			swallow = true;
			openEdit(p.id);
		}
	}

	function pointerCancel(e: PointerEvent) {
		if (press && e.pointerId === press.pointer) endPress();
	}

	/** Where a bubble dragged to the point would go, or null where it changes nothing. */
	function landing(id: string, x: number, y: number) {
		// the dragged bubble lets the pointer through to what is under it
		const under = document.elementFromPoint(x, y);
		if (!under || !root.contains(under)) return null;
		if (under.closest('[data-bubedit], .ts-foot, .ts-acts')) return null;
		const el = under.closest<HTMLElement>('[data-bub]');
		let over: string | null;
		let zone: BubbleZone = 'into';
		if (!el) {
			// open space at the top layer takes it to the top; zoomed, outside the rim, nowhere
			if (here) return null;
			over = null;
		} else if (el.dataset.bub === '@new') return null;
		else if (el.classList.contains('ts-level')) over = here?.id ?? null;
		else {
			over = el.dataset.bub!;
			const r = el.getBoundingClientRect();
			zone = bubbleZone((x - r.left) / r.width, el.classList.contains('grp'));
		}
		return planBubbleDrop(app.tags, id, over, zone) ? { id: over, zone } : null;
	}

	/** Files or reorders a dragged bubble: one step of history. */
	function place(id: string, over: string | null, zone: BubbleZone) {
		const plan = planBubbleDrop(app.tags, id, over, zone);
		if (!plan) return;
		app.editTags(() => {
			if (plan.parent !== parentOf(app.tags, id)) {
				if (plan.parent === null) app.fileTag(id, null);
				else app.fileProject(id, plan.parent);
			}
			if (plan.between) app.reorderTag(id, plan.between.above, plan.between.below);
		});
	}

	/** Right-click edits a bubble (a long-press does on a phone). */
	function contextMenu(e: MouseEvent) {
		e.preventDefault();
		if (lastTouch || chip) return;
		const id = (e.target as HTMLElement).closest<HTMLElement>('[data-bub]')?.dataset.bub;
		if (id && id !== '@new') openEdit(id);
	}

	function click(e: MouseEvent) {
		if (swallow) {
			swallow = false;
			return;
		}
		const target = e.target as HTMLElement;
		if (target.closest('[data-bubedit]')) return;
		const el = target.closest<HTMLElement>('[data-bub]');
		const id = el?.dataset.bub;
		// a press away from the tag being edited puts it away first
		if (edit) {
			const close = edit.close;
			commitEdit();
			if (close || (!id && !target.closest('.ts-done'))) return;
		}
		if (id === '@new') {
			newTag(false);
			return;
		}
		// inside the zoomed membrane: its name tags the note with it, the rest of it does nothing
		if (el?.classList.contains('ts-level')) {
			if (here && target.closest('.lname')) toggle(here.id);
			return;
		}
		if (id) {
			if (hasKids(id)) zoom(id);
			else toggle(id);
			return;
		}
		if (target.closest('.ts-note')) return;
		if (here && !target.closest('.ts-done')) stepOut();
		else onclose();
	}

	/** Enter or Space on a bubble with tags inside zooms in, as a tap does. */
	function groupKey(e: KeyboardEvent, id: string) {
		if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
		e.preventDefault();
		zoom(id);
	}
</script>

{#snippet bubble(t: Tag, kid: boolean)}
	{@const kids = childrenOf(app.tags, t.id)}
	{@const on = has(t.id)}
	{@const lifted = moving?.id === t.id}
	{@const over = moving?.over?.id === t.id ? moving.over.zone : null}
	{#if kids.length}
		<div
			class="bub grp"
			class:kid
			class:on
			class:hot={hot === t.id || over === 'into'}
			class:gulp={closing === t.id}
			class:lifted
			class:editing={edit?.id === t.id}
			class:before={over === 'before'}
			class:after={over === 'after'}
			data-bub={t.id}
			role="button"
			tabindex="0"
			aria-pressed={on}
			style:--c={shownColor(app.tags, t.id)}
			style:--dl="{delay(t)}s"
			style:translate={lifted ? `${moving!.dx}px ${moving!.dy}px` : null}
			onkeydown={(e) => groupKey(e, t.id)}
		>
			<span class="gname"
				>{#if on}{@html ICON.check}{/if}{nameOf(t)}</span
			>
			<div class="kids">
				{#each kids as k (k.id)}{@render bubble(k, true)}{/each}
			</div>
		</div>
	{:else}
		<button
			class="bub"
			class:kid
			class:on
			class:still
			class:hot={hot === t.id || over === 'into'}
			class:gulp={closing === t.id}
			class:lifted
			class:editing={edit?.id === t.id}
			class:before={over === 'before'}
			class:after={over === 'after'}
			data-bub={t.id}
			aria-pressed={on}
			style:--c={shownColor(app.tags, t.id)}
			style:--dl="{delay(t)}s"
			style:translate={lifted ? `${moving!.dx}px ${moving!.dy}px` : null}
		>
			{#if on}{@html ICON.check}{/if}<span>{nameOf(t)}</span>
		</button>
	{/if}
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class="tag-space"
	class:float={floating}
	class:drag={mode === 'drag'}
	class:acts={targets.length > 0}
	class:still
	data-tagspace
	data-level={here?.id ?? ''}
	bind:this={root}
	style:left={area ? area.left + 'px' : null}
	style:top={area ? area.top + 'px' : null}
	style:width={area ? area.width + 'px' : null}
	style:height={area ? area.height + 'px' : null}
	onclick={click}
	onpointerdown={pointerDown}
	oncontextmenu={contextMenu}
>
	{#key here?.id}
		{#if here}
			<div
				class="ts-level"
				class:on={has(here.id)}
				class:hot={hot === here.id || (!!moving?.over && moving.over.id === here.id)}
				class:gulp={closing === here.id}
				data-bub={here.id}
				style:--c={shownColor(app.tags, here.id)}
			>
				<span class="gname lname"
					>{#if has(here.id)}{@html ICON.check}{/if}{nameOf(here)}</span
				>
				<div class="ts-cloud">
					{#each shown as t (t.id)}{@render bubble(t, false)}{/each}
				</div>
			</div>
		{:else}
			<div class="ts-cloud">
				{#each shown as t (t.id)}{@render bubble(t, false)}{/each}
				<button class="bub new" class:hot={hot === '@new'} data-bub="@new" style:--dl="-1.3s">
					{@html ICON.plus}<span>New</span>
				</button>
			</div>
		{/if}
	{/key}
	{#if edit}
		{#key edit.id}
			<BubbleEdit id={edit.id} bind:draft ondone={commitEdit} />
		{/key}
	{/if}
	{#if targets.length}
		<div class="ts-acts">
			{#each targets as a (a.key)}
				<div class="ts-act {a.key}" class:hot={hotAct === a.key} data-act={a.key}>
					{@html a.icon}<span>{a.label}</span>
				</div>
			{/each}
		</div>
	{/if}
	{#if mode === 'tap' && note}
		<div class="ts-foot">
			<div class="ts-note">
				{#each note.tags as id (id)}
					{@const t = app.tags.find((x) => x.id === id)}
					{#if t}<span class="tag" style:--c={shownColor(app.tags, t.id)}>{t.name}</span>{/if}
				{:else}
					<span class="tag">Stream</span>
				{/each}
				<span class="ts-name">{chipText}</span>
			</div>
			<button class="ts-done">{@html ICON.check}<span>Done</span></button>
		</div>
	{/if}
</div>
{#if chip && showChip}
	<div class="ts-chip" style:left="{chip.x}px" style:top="{chip.y}px" style:--c={chipColor}>
		<b>{chipText}</b>
	</div>
{/if}

<style>
	.tag-space {
		position: absolute;
		inset: 0;
		z-index: 5;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 14px;
		padding: 18px 14px 16px;
		box-sizing: border-box;
		background: color-mix(in srgb, var(--bg) 84%, transparent);
		backdrop-filter: blur(4px);
		overflow-y: auto;
		animation: ts-in 0.18s ease-out;
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
	}
	.tag-space.float {
		position: fixed;
		z-index: 34;
	}
	@keyframes ts-in {
		from {
			opacity: 0;
		}
	}
	.ts-cloud {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		align-items: center;
		align-content: flex-start;
		gap: 16px 12px;
		width: min(560px, 100%);
	}
	/* inset well clear of every edge, so leaving the rim is an easy, deliberate move */
	.ts-level {
		--c: var(--t-gray);
		--clear: 48px;
		position: absolute;
		top: calc(var(--clear) + env(safe-area-inset-top, 0px));
		bottom: calc(var(--clear) + env(safe-area-inset-bottom, 0px));
		left: max(var(--clear) + env(safe-area-inset-left, 0px), 50% - 320px);
		right: max(var(--clear) + env(safe-area-inset-right, 0px), 50% - 320px);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 16px;
		padding: 14px 12px 22px;
		box-sizing: border-box;
		border-radius: 40px;
		background: color-mix(in srgb, var(--c) 8%, var(--panel));
		border: 2px solid color-mix(in srgb, var(--c) 50%, var(--line));
		/* fades only: a scaled rim would read a chip near it as outside */
		animation: ts-in 0.22s ease-out;
		transition:
			background 0.14s,
			border-color 0.14s;
	}
	/* tap mode keeps room for the note and Done below */
	.tag-space:not(.drag) .ts-level {
		bottom: calc(var(--clear) + 62px + env(safe-area-inset-bottom, 0px));
	}
	.ts-level.on {
		border-color: var(--c);
	}
	.ts-level.hot,
	.ts-level.gulp {
		background: color-mix(in srgb, var(--c) 20%, var(--panel));
		border-color: var(--c);
	}
	.lname {
		font-size: 15px;
		font-weight: 650;
		color: color-mix(in srgb, var(--c) var(--tag-ink), var(--tag-ink-base));
	}
	.lname :global(svg.i) {
		width: 15px;
		height: 15px;
		stroke-width: 2.6;
	}
	.ts-level .ts-cloud {
		flex: 1;
		min-height: 0;
		width: 100%;
		overflow-y: auto;
		padding: 6px 0;
	}
	/* fades only: scaling would move the bubbles out from under a resting chip */
	.ts-level .ts-cloud,
	.tag-space > .ts-cloud {
		animation: ts-in 0.22s ease-out;
	}
	.ts-foot {
		margin-top: auto;
		width: min(560px, 100%);
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.ts-note {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
		padding: 10px 12px;
		border-radius: 12px;
		border: 1px solid var(--line);
		background: var(--panel);
		font-size: 13px;
	}
	.ts-name {
		color: var(--muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		min-width: 0;
		flex: 1;
	}
	.ts-done {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		border: 0;
		border-radius: 999px;
		padding: 12px 20px 12px 16px;
		background: var(--accent);
		color: var(--accent-fg);
		font-size: 15px;
		font-weight: 650;
		box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
	}
	.ts-done :global(svg.i) {
		width: 18px;
		height: 18px;
	}
	.drag .ts-cloud {
		margin-bottom: auto;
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
		animation: bob 3s ease-in-out var(--dl, 0s) infinite alternate;
		transition:
			transform 0.14s,
			background 0.14s;
	}
	.bub.still {
		animation: none;
	}
	@keyframes bob {
		from {
			translate: 0 -4px;
		}
		to {
			translate: 0 4px;
		}
	}
	.bub :global(svg.i) {
		width: 15px;
		height: 15px;
		stroke-width: 2.6;
	}
	.bub.grp {
		flex-direction: column;
		border-radius: 30px;
		padding: 10px 12px 12px;
		gap: 8px;
	}
	.still .bub.grp {
		animation: none;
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
		align-items: center;
		gap: 8px;
	}
	.bub.kid {
		padding: 11px 15px;
		font-size: 13.5px;
		animation: none;
		box-shadow: none;
	}
	.bub.grp.kid {
		padding: 8px 10px 10px;
		border-radius: 24px;
		gap: 6px;
	}
	.bub.on {
		background: color-mix(in srgb, var(--c) 34%, var(--panel));
		border-color: var(--c);
	}
	.bub.grp.on .kids .bub:not(.on) {
		background: color-mix(in srgb, var(--c) 16%, var(--panel));
	}
	.bub.hot {
		transform: scale(1.16);
		background: color-mix(in srgb, var(--c) 42%, var(--panel));
		border-color: var(--c);
	}
	.bub.grp.hot {
		transform: scale(1.06);
	}
	.bub.gulp {
		transform: scale(1.3);
		background: var(--c);
		color: #fff;
		transition:
			transform 0.2s cubic-bezier(0.3, 1.8, 0.5, 1),
			background 0.1s;
	}
	.bub.new {
		border-style: dashed;
		color: var(--muted);
		background: var(--panel);
		box-shadow: none;
	}
	/* a bubble being dragged: the pointer goes through it to what is under it */
	.bub.lifted {
		animation: none;
		pointer-events: none;
		z-index: 6;
		opacity: 0.85;
		box-shadow: 0 10px 28px rgba(0, 0, 0, 0.24);
		transition: none;
	}
	.bub.editing {
		outline: 2px solid var(--c);
		outline-offset: 3px;
	}
	/* where a dragged bubble would land beside this one */
	.bub.before {
		box-shadow: -6px 0 0 -1px var(--accent);
	}
	.bub.after {
		box-shadow: 6px 0 0 -1px var(--accent);
	}
	/* the drop targets for a note carried in, along the bottom */
	.ts-acts {
		position: sticky;
		bottom: 0;
		z-index: 2;
		margin-top: auto;
		display: flex;
		justify-content: center;
		gap: 10px;
		width: min(560px, 100%);
	}
	.ts-act {
		--h: var(--muted);
		flex: 1;
		max-width: 120px;
		height: 68px;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4px;
		border-radius: 16px;
		border: 2px dashed color-mix(in srgb, var(--h) 55%, var(--line));
		background: var(--panel);
		color: var(--h);
		font-size: 13px;
		font-weight: 650;
		transition:
			transform 0.14s,
			background 0.14s;
	}
	.ts-act > :global(*) {
		pointer-events: none;
	}
	.ts-act :global(svg.i) {
		width: 22px;
		height: 22px;
	}
	.ts-act.unsnooze {
		--h: var(--t-purple);
	}
	.ts-act.pin,
	.ts-act.unpin {
		--h: var(--fg);
	}
	.ts-act.claude,
	.ts-act.unclaude {
		--h: var(--accent);
	}
	.ts-act.archive {
		--h: var(--arch-fg);
	}
	.ts-act.trash {
		--h: var(--t-red);
	}
	.ts-act.hot {
		transform: scale(1.06);
		border-style: solid;
		border-color: var(--h);
		background: color-mix(in srgb, var(--h) 16%, var(--panel));
	}
	.ts-act.archive.hot {
		background: var(--arch-bg);
	}
	/* zoomed, the rim keeps clear of the targets */
	.tag-space.acts .ts-level {
		bottom: calc(var(--clear) + 80px + env(safe-area-inset-bottom, 0px));
	}
	.ts-chip {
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
		line-height: 1.3;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.ts-chip b {
		font-weight: 600;
	}
	@media (max-width: 700px) {
		.tag-space {
			padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px));
		}
		.tag-space.float {
			bottom: var(--tabh);
		}
	}
</style>
