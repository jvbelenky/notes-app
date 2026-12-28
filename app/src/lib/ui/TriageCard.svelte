<script lang="ts">
	import { app } from '../state/app.svelte';
	import { shownColor } from '../model/tree';
	import { textOf } from '../model/text';
	import BoardThumb from './BoardThumb.svelte';

	import type { Note } from '../model/types';
	import { chip, openTagSpace, vibrate } from '../gestures/drops';
	import {
		COMMIT_PX,
		dirOf,
		EXIT,
		FATE,
		stampStrength,
		TAP_PX,
		type Dir
	} from '../gestures/cardDrag';
	import { ICON } from './icons';

	let {
		note,
		place,
		locked = false,
		onswipe,
		ontap,
		onfate
	}: {
		note: Note;
		place: 'front' | 'back1' | 'back2';
		locked?: boolean;
		onswipe?: (d: Dir) => void;
		ontap?: () => void;
		/** The answer the card is heading for (lights its button), or null. */
		onfate?: (d: Dir | null) => void;
	} = $props();

	const DAY = 24 * 3600_000;
	/** The exit transition; the card has left once it ends. */
	const LEAVE_MS = 210;
	function agoText(t: number): string {
		const d = Math.floor((Date.now() - t) / DAY);
		if (d < 1) return 'today';
		if (d === 1) return 'yesterday';
		if (d < 14) return d + ' days ago';
		if (d < 60) return Math.round(d / 7) + ' weeks ago';
		return Math.round(d / 30) + ' months ago';
	}

	const tags = $derived(
		note.tags.map((id) => app.tags.find((t) => t.id === id)).filter((t) => !!t)
	);
	const color = $derived(tags[0] ? shownColor(app.tags, tags[0].id) : 'var(--t-gray)');
	const title = $derived(note.title.trim());

	let dx = $state(0);
	let dy = $state(0);
	let fate = $state<Dir | null>(null);
	let str = $state(0);
	let leaving = $state<Dir | null>(null);
	let carried = $state(false);
	let press: {
		id: number;
		x0: number;
		y0: number;
		far: number;
		over: boolean;
		tagging: boolean;
	} | null = $state(null);

	const transform = $derived(
		leaving
			? EXIT[leaving]
			: dx || dy
				? `translate(${dx}px, ${dy}px) rotate(${dx / 18}deg)`
				: undefined
	);

	function show(d: Dir | null, s: number) {
		fate = d && s > 0 ? d : null;
		str = fate ? s : 0;
		onfate?.(fate && s > 0.15 ? fate : null);
	}

	let timers: ReturnType<typeof setTimeout>[] = [];
	$effect(() => () => {
		timers.forEach(clearTimeout);
		// destroyed mid-carry: the bubbles lose their chip
		if (press?.tagging) chip(0, 0, 'cancel');
	});

	/** Shows the stamp, then sends the card off; resolves once it has left (~370 ms from a key). */
	export function fly(d: Dir, dragged: boolean): Promise<void> {
		show(d, 1);
		return new Promise((done) => {
			const exit = () => {
				leaving = d;
				timers.push(setTimeout(done, LEAVE_MS));
			};
			timers.push(setTimeout(exit, dragged ? 0 : 160));
		});
	}

	function down(e: PointerEvent) {
		if (place !== 'front' || locked || press || e.button !== 0) return;
		(e.currentTarget as Element).setPointerCapture(e.pointerId);
		press = { id: e.pointerId, x0: e.clientX, y0: e.clientY, far: 0, over: false, tagging: false };
	}

	function move(e: PointerEvent) {
		const p = press;
		if (!p || e.pointerId !== p.id) return;
		if (p.tagging) {
			chip(e.clientX, e.clientY, 'move');
			return;
		}
		if (locked) return; // a key or button answered while the card was held
		dx = e.clientX - p.x0;
		dy = e.clientY - p.y0;
		const dist = Math.hypot(dx, dy);
		p.far = Math.max(p.far, dist);
		const d = dirOf(dx, dy);
		const s = stampStrength(dist);
		if (s >= 1 !== p.over) {
			p.over = s >= 1;
			if (p.over) vibrate(8);
		}
		if (d === 'u' && p.over) {
			// into the bubbles: the card becomes the chip under the same finger
			p.tagging = true;
			carried = true;
			dx = dy = 0;
			show(null, 0);
			openTagSpace(note.id, 'drag');
			chip(e.clientX, e.clientY, 'move');
			return;
		}
		show(d, s);
	}

	function up(e: PointerEvent) {
		const p = press;
		if (!p || e.pointerId !== p.id) return;
		press = null;
		const cancel = e.type === 'pointercancel';
		if (p.tagging) {
			carried = false;
			chip(e.clientX, e.clientY, cancel ? 'cancel' : 'drop');
			return;
		}
		const d = dirOf(dx, dy);
		if (locked) return;
		if (!cancel && p.far < TAP_PX) {
			dx = dy = 0;
			ontap?.();
		} else if (!cancel && Math.hypot(dx, dy) >= COMMIT_PX && d !== 'u') {
			onswipe?.(d);
		} else {
			dx = dy = 0;
			show(null, 0);
		}
	}
</script>

<div
	class="tri-card {place}"
	class:dragging={!!press}
	class:carried
	class:leaving={!!leaving}
	data-id={note.id}
	style:--c={color}
	style:--fate={fate ? FATE[fate].color : undefined}
	style:--str={str}
	style:transform
	onpointerdown={down}
	onpointermove={move}
	onpointerup={up}
	onpointercancel={up}
	role="presentation"
>
	<div class="tc-top">
		{#each tags as t (t.id)}<span class="tag" style:--c={shownColor(app.tags, t.id)}>{t.name}</span
			>{/each}
		{#if tags.length === 0}<span class="tag">Stream</span>{/if}
		<span>edited {agoText(note.editedAt)}</span>
		{#if note.triage === 'new'}<span>· new</span>{/if}
	</div>
	{#if title}<div class="tc-title">{title}</div>{/if}
	{#if note.type === 'whiteboard'}
		<div class="tc-body tc-board"><BoardThumb content={note.content} /></div>
	{:else}
		<div class="tc-body">{textOf(note).slice(0, 600) || 'Empty note'}</div>
	{/if}
	<div class="tc-tint"></div>
	<div class="tc-fate" class:go={str >= 1}>
		{#if fate}
			<span class="fi">{@html ICON[FATE[fate].icon as keyof typeof ICON]}</span>
			<span class="fl">{FATE[fate].label}</span>
			{#if fate === 'l'}<span class="fs">· {app.snoozeName(note.id)}</span>{/if}
		{/if}
	</div>
</div>

<style>
	.tri-card {
		--c: var(--t-gray);
		--str: 0;
		--fate: var(--c);
		position: absolute;
		inset: 0;
		box-sizing: border-box;
		border-radius: 16px;
		padding: 18px 20px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		cursor: grab;
		touch-action: none;
		user-select: none;
		overscroll-behavior: none;
		background: color-mix(in srgb, var(--c) 13%, var(--panel));
		border: 1px solid color-mix(in srgb, var(--fate) calc(35% + var(--str) * 65%), var(--line));
		box-shadow: 0 8px 26px rgba(0, 0, 0, 0.12);
		transition:
			transform 0.22s,
			opacity 0.22s;
	}
	.tri-card.back1 {
		transform: translateY(10px) scale(0.96);
		pointer-events: none;
	}
	.tri-card.back2 {
		transform: translateY(20px) scale(0.92);
		pointer-events: none;
	}
	.tri-card.back2 > * {
		visibility: hidden;
	}
	.tri-card.dragging {
		transition: none;
		cursor: grabbing;
	}
	.tri-card.carried {
		opacity: 0;
	}
	.tri-card.leaving {
		transition:
			transform 0.21s ease-in,
			opacity 0.21s ease-in;
		opacity: 0;
	}
	.tc-top,
	.tc-title,
	.tc-body {
		opacity: calc(1 - var(--str) * 0.55);
	}
	.tc-top {
		display: flex;
		gap: 6px;
		align-items: center;
		flex-wrap: wrap;
		font-size: 12px;
		color: var(--muted);
	}
	.tc-title {
		font-size: 17px;
		font-weight: 650;
	}
	.tc-body {
		flex: 1;
		min-height: 0;
		overflow: hidden;
		font-size: 14px;
		line-height: 1.45;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		color: var(--soft, var(--fg));
		-webkit-mask-image: linear-gradient(#000 70%, transparent);
		mask-image: linear-gradient(#000 70%, transparent);
	}
	.tc-body.tc-board {
		flex: 0 1 260px;
		max-height: 260px;
		-webkit-mask-image: none;
		mask-image: none;
	}
	.tc-tint {
		position: absolute;
		inset: 0;
		border-radius: inherit;
		background: var(--fate);
		opacity: calc(var(--str) * 0.28);
		pointer-events: none;
	}
	.tc-fate {
		position: absolute;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%) scale(calc(0.55 + var(--str) * 0.45));
		opacity: var(--str);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		pointer-events: none;
		color: color-mix(in srgb, var(--fate) 80%, var(--tag-ink-base));
		transition: transform 0.08s;
	}
	.fi {
		width: 76px;
		height: 76px;
		border-radius: 50%;
		border: 3px solid currentColor;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		background: var(--panel);
		transition:
			background 0.12s,
			color 0.12s;
	}
	.fi :global(svg.i) {
		width: 36px;
		height: 36px;
		stroke-width: 2.2;
	}
	.go .fi {
		background: var(--fate);
		color: #fff;
		border-color: var(--fate);
	}
	.fl {
		font-size: 22px;
		font-weight: 750;
		letter-spacing: 0.01em;
	}
	.fs {
		font-size: 13px;
		font-weight: 600;
		opacity: 0.85;
	}
	@media (max-width: 700px) {
		.tri-card {
			padding: 18px;
			border-radius: 20px;
		}
		.tc-title {
			font-size: 19px;
		}
		.tc-body {
			font-size: 16px;
			line-height: 1.5;
		}
	}
</style>
