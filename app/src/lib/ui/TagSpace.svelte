<script lang="ts">
	import { flushSync } from 'svelte';
	import { app } from '../state/app.svelte';
	import { hitBubble } from '../gestures/bubbleHit';
	import { HOLD_ZOOM, vibrate } from '../gestures/drops';
	import { pushKeyLayer } from '../keys';
	import { nextColor } from '../model/tags';
	import { childrenOf, parentOf, shownColor } from '../model/tree';
	import { snippet } from '../model/search';
	import type { Tag } from '../model/types';
	import { ICON } from './icons';

	let {
		noteId,
		mode,
		floating,
		onclose,
		still = false
	}: {
		noteId: string;
		mode: 'drag' | 'tap';
		floating: boolean;
		onclose: () => void;
		still?: boolean;
	} = $props();

	const note = $derived(app.notes.find((n) => n.id === noteId));
	const has = (id: string) => !!note && note.tags.includes(id);
	const hasKids = (id: string) => childrenOf(app.tags, id).length > 0;

	/** The membrane zoomed into, filling the space; null is the top layer. */
	let level = $state<string | null>(null);
	// a level deleted meanwhile falls back to the top
	const here = $derived(app.tags.find((t) => t.id === level) ?? null);
	const shown = $derived(childrenOf(app.tags, here?.id ?? null));
	const zoom = (id: string | null) => {
		level = id;
		naming = false;
		name = '';
		flushSync();
	};
	const stepOut = () => here && zoom(parentOf(app.tags, here.id));

	// a chip that wanders this far has not stopped on a bubble
	const STILL_PX = 12;
	// how long a tap mode press on a bubble with tags inside takes to tag the note with it
	const LONG_PRESS = 500;

	let root: HTMLDivElement;
	let hot = $state<string | null>(null);
	let chip = $state<{ x: number; y: number } | null>(null);
	let naming = $state(false);
	let name = $state('');
	let closing = $state<string | null>(null);

	const chipText = $derived(note ? note.title.trim() || snippet(note).slice(0, 60) : '');
	const chipColor = $derived.by(() => {
		const t = app.tags.find((x) => x.id === note?.tags[0]);
		return t ? shownColor(app.tags, t.id) : 'var(--t-gray)';
	});

	// bubbles drift at slightly different phases
	const delay = (t: Tag) => -(((t.id.charCodeAt(0) * 7 + t.name.length * 13) % 30) / 10);

	$effect(() => {
		return pushKeyLayer((e) => {
			if (e.key !== 'Escape') return false;
			if (naming) naming = false;
			else if (here) stepOut();
			else onclose();
			return true;
		});
	});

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
	});

	export function moveChip(x: number, y: number): void {
		chip = { x, y };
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

	/** Returns true if the drop tagged the note. */
	export function drop(x: number, y: number): boolean {
		if (dropped) return false;
		dropped = true;
		chip = null;
		stopHold();
		const id = hitAt(x, y);
		hot = null;
		if (id === '@new') {
			naming = true;
			return false;
		}
		if (!id) {
			onclose();
			return false;
		}
		if (has(id)) {
			onclose();
			app.toast = { text: 'Already in ' + (app.tags.find((t) => t.id === id)?.name ?? '') };
			return false;
		}
		app.toggleTag(noteId, id);
		closing = id;
		closeTimer = setTimeout(onclose, 260);
		return true;
	}

	// a press on a bubble with tags inside: held long enough, it tags the note instead of zooming
	let press: { x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
	let longPressed = false;

	function endPress() {
		if (press) clearTimeout(press.timer);
		press = null;
	}

	function pointerDown(e: PointerEvent) {
		endPress();
		longPressed = false;
		if (e.button !== 0) return;
		const id = (e.target as HTMLElement).closest<HTMLElement>('[data-bub]')?.dataset.bub;
		if (!id || id === '@new' || !hasKids(id)) return;
		press = {
			x: e.clientX,
			y: e.clientY,
			timer: setTimeout(() => {
				press = null;
				longPressed = true;
				app.toggleTag(noteId, id);
				vibrate(8);
			}, LONG_PRESS)
		};
	}

	function pointerMove(e: PointerEvent) {
		if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= STILL_PX) endPress();
	}

	function click(e: MouseEvent) {
		if (longPressed) {
			longPressed = false;
			return;
		}
		const target = e.target as HTMLElement;
		const el = target.closest<HTMLElement>('[data-bub]');
		const id = el?.dataset.bub;
		if (id === '@new') {
			naming = true;
			return;
		}
		// inside the zoomed membrane, off its bubbles
		if (el?.classList.contains('ts-level')) return;
		if (id) {
			if (hasKids(id)) zoom(id);
			else app.toggleTag(noteId, id);
			return;
		}
		if (target.closest('.naming, .ts-note')) return;
		if (here && !target.closest('.ts-done')) stepOut();
		else onclose();
	}

	/** Enter or Space on a bubble with tags inside zooms in, as a tap does. */
	function groupKey(e: KeyboardEvent, id: string) {
		if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
		e.preventDefault();
		zoom(id);
	}

	function focus(el: HTMLInputElement) {
		el.focus();
	}

	function nameKey(e: KeyboardEvent) {
		if (e.key !== 'Enter') return;
		e.preventDefault();
		const v = name.trim();
		if (!v) return;
		const t =
			app.tags.find((x) => x.name.toLowerCase() === v.toLowerCase()) ?? app.addTag({ name: v });
		if (!has(t.id)) app.toggleTag(noteId, t.id);
		naming = false;
		name = '';
		if (mode === 'drag') onclose();
	}

	function onBlur() {
		if (!name.trim()) naming = false;
	}
</script>

{#snippet bubble(t: Tag, kid: boolean)}
	{@const kids = childrenOf(app.tags, t.id)}
	{@const on = has(t.id)}
	{#if kids.length}
		<div
			class="bub grp"
			class:kid
			class:on
			class:hot={hot === t.id}
			class:gulp={closing === t.id}
			data-bub={t.id}
			role="button"
			tabindex="0"
			aria-pressed={on}
			style:--c={shownColor(app.tags, t.id)}
			style:--dl="{delay(t)}s"
			onkeydown={(e) => groupKey(e, t.id)}
		>
			<span class="gname"
				>{#if on}{@html ICON.check}{/if}{t.name}</span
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
			class:hot={hot === t.id}
			class:gulp={closing === t.id}
			data-bub={t.id}
			aria-pressed={on}
			style:--c={shownColor(app.tags, t.id)}
			style:--dl="{delay(t)}s"
		>
			{#if on}{@html ICON.check}{/if}<span>{t.name}</span>
		</button>
	{/if}
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
	class="tag-space"
	class:float={floating}
	class:drag={mode === 'drag'}
	class:still
	data-tagspace
	data-level={here?.id ?? ''}
	bind:this={root}
	onclick={click}
	onpointerdown={pointerDown}
	onpointermove={pointerMove}
	onpointerup={endPress}
	onpointercancel={endPress}
	oncontextmenu={(e) => e.preventDefault()}
>
	{#key here?.id}
		{#if here}
			<div
				class="ts-level"
				class:on={has(here.id)}
				class:hot={hot === here.id}
				class:gulp={closing === here.id}
				data-bub={here.id}
				style:--c={shownColor(app.tags, here.id)}
			>
				<span class="gname lname"
					>{#if has(here.id)}{@html ICON.check}{/if}{here.name}</span
				>
				<div class="ts-cloud">
					{#each shown as t (t.id)}{@render bubble(t, false)}{/each}
				</div>
			</div>
		{:else}
			<div class="ts-cloud">
				{#each shown as t (t.id)}{@render bubble(t, false)}{/each}
				{#if naming}
					<div class="bub new naming" style:--c="var(--t-{nextColor(app.tags)})">
						<input
							placeholder="New project"
							aria-label="New project name"
							autocomplete="off"
							bind:value={name}
							use:focus
							onkeydown={nameKey}
							onblur={onBlur}
						/>
					</div>
				{:else}
					<button class="bub new" class:hot={hot === '@new'} data-bub="@new" style:--dl="-1.3s">
						{@html ICON.plus}<span>New</span>
					</button>
				{/if}
			</div>
		{/if}
	{/key}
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
{#if chip}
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
	.bub.new.naming {
		padding: 8px 10px;
		animation: none;
		border-style: solid;
		border-color: var(--c);
	}
	.bub.new input {
		border: 0;
		outline: none;
		background: transparent;
		font-size: 15px;
		width: 150px;
		color: var(--fg);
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
