<script lang="ts">
	import { onMount } from 'svelte';
	import { parseBoard, readingOrder, type BoardItem } from '../model/board';
	import { toPlain } from '../model/rich';
	import { imageUrl, onImageArrived } from '../images/store';

	let { content }: { content: string } = $props();

	const uid = Math.random().toString(36).slice(2, 8);
	const PAD = 24;
	const MIN = 17;
	const MAX = 64;
	const TARGET = 12;
	const DRAWN = new Set(['text', 'note', 'image']);

	function linesOf(i: BoardItem): string[] {
		if (!i.doc) return [];
		try {
			return toPlain(i.doc).split('\n').slice(0, 4);
		} catch {
			return [];
		}
	}

	const bounds = (xs: BoardItem[]) => {
		const x0 = Math.min(...xs.map((i) => i.x));
		const y0 = Math.min(...xs.map((i) => i.y));
		const x1 = Math.max(...xs.map((i) => i.x + Math.max(i.w, 1)));
		const y1 = Math.max(...xs.map((i) => i.y + Math.max(i.h, 1)));
		return { x: x0 - PAD, y: y0 - PAD, w: x1 - x0 + 2 * PAD, h: y1 - y0 + 2 * PAD };
	};

	const raw = $derived(
		readingOrder(
			parseBoard(content).items.filter(
				(i) => DRAWN.has(i.kind) || (i.kind === 'shape' && i.type === 'geo')
			)
		)
	);
	// text is sized so it reads about TARGET px on a card's thumbnail (about 400 x 260 px)
	const fs = $derived.by(() => {
		if (!raw.length) return MIN;
		const b = bounds(raw);
		return Math.min(MAX, Math.max(MIN, TARGET / Math.min(400 / b.w, 260 / b.h)));
	});
	// a card is at least tall enough for the lines it shows
	const items = $derived(
		raw.map((i) =>
			i.kind === 'image' ? i : { ...i, h: Math.max(i.h, linesOf(i).length * fs * 1.5 + fs) }
		)
	);
	const box = $derived(items.length ? bounds(items) : null);

	const idOf = (i: BoardItem) => (i.src?.startsWith('img:') ? i.src.slice(4) : null);

	let urls = $state<Record<string, string>>({});
	async function load(id: string) {
		if (urls[id]) return;
		const u = await imageUrl(id);
		if (u) urls[id] = u;
	}
	$effect(() => {
		for (const i of items) {
			const id = idOf(i);
			if (id) void load(id);
		}
	});
	onMount(() => onImageArrived((id) => void load(id)));
</script>

<svg
	role="img"
	aria-label="Board"
	viewBox={box ? `${box.x} ${box.y} ${box.w} ${box.h}` : '0 0 100 40'}
	preserveAspectRatio="xMidYMid meet"
>
	{#if !box}
		<text class="empty" x="50" y="20" text-anchor="middle" dominant-baseline="middle">Empty</text>
	{:else}
		{#each items as i, n (i.id)}
			{#if i.kind === 'image'}
				{@const id = idOf(i)}
				{#if id && urls[id]}
					<image
						data-image
						href={urls[id]}
						x={i.x}
						y={i.y}
						width={i.w}
						height={i.h}
						preserveAspectRatio="xMidYMid slice"
					/>
				{:else}
					<rect data-image class="grey" x={i.x} y={i.y} width={i.w} height={i.h} rx="8" />
				{/if}
			{:else}
				<clipPath id="bt-{uid}-{n}"
					><rect x={i.x} y={i.y} width={i.w} height={i.h} rx="10" /></clipPath
				>
				<rect
					data-card
					class="card"
					class:note={i.kind === 'note'}
					x={i.x}
					y={i.y}
					width={i.w}
					height={i.h}
					rx="10"
				/>
				<g clip-path="url(#bt-{uid}-{n})">
					{#each linesOf(i) as l, k (k)}
						<text x={i.x + fs * 0.8} y={i.y + fs * 0.5 + fs + k * fs * 1.5} font-size={fs}>{l}</text
						>
					{/each}
				</g>
			{/if}
		{/each}
	{/if}
</svg>

<style>
	svg {
		display: block;
		width: 100%;
		height: 100%;
	}
	.card {
		fill: var(--panel);
		stroke: var(--line);
		stroke-width: 1.5;
		vector-effect: non-scaling-stroke;
	}
	.card.note {
		fill: color-mix(in srgb, #f5d547 35%, var(--panel));
	}
	.grey {
		fill: var(--line);
	}
	text {
		fill: var(--fg);
		font-family: var(--font-note, sans-serif);
		white-space: pre;
	}
	.empty {
		fill: var(--muted);
		font-size: 12px;
	}
</style>
