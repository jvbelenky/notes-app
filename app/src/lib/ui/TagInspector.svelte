<script lang="ts">
	import { app } from '../state/app.svelte';
	import { PALETTE } from '../model/tags';

	let {
		ids,
		canvas,
		tick,
		inside,
		onrename,
		ongroup,
		ontakeout,
		ondelete,
		onpick
	}: {
		ids: string[];
		canvas: HTMLElement;
		tick: number;
		/** Zoomed into a membrane, so there is somewhere to take tags out to. */
		inside: boolean;
		onrename: (id: string) => void;
		ongroup: (ids: string[]) => void;
		ontakeout: (ids: string[]) => void;
		ondelete: (ids: string[]) => void;
		/** A colour was chosen: the name field being typed in takes the focus back. */
		onpick: () => void;
	} = $props();

	let el = $state<HTMLDivElement>();
	let pos = $state({ left: 0, top: -9999 });

	const one = $derived(ids.length === 1 ? app.tags.find((t) => t.id === ids[0]) : undefined);
	const hex = $derived(one?.color.startsWith('#') ? one.color : '#8a90a0');

	// floats just under the selection, or above it when there is no room below
	$effect(() => {
		void tick;
		void app.tags;
		if (!el) return;
		const rs = ids
			.map(
				(id) => canvas.querySelector(`[data-g="${id}"]`) ?? canvas.querySelector(`[data-t="${id}"]`)
			)
			.filter((x): x is Element => !!x)
			.map((x) => x.getBoundingClientRect());
		if (!rs.length) return;
		const left = Math.min(...rs.map((r) => r.left));
		const top = Math.min(...rs.map((r) => r.top));
		const bottom = Math.max(...rs.map((r) => r.bottom));
		const w = el.offsetWidth;
		const h = el.offsetHeight;
		let y = bottom + 8;
		if (y + h > innerHeight - 8) y = top - h - 8;
		pos = { left: Math.max(8, Math.min(left, innerWidth - w - 8)), top: Math.max(60, y) };
	});
</script>

<!-- a press on the panel keeps the focus where it is (Safari gives a clicked button none), so a
	name being typed is not left; the native colour input needs its own press -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="insp"
	data-insp
	onmousedown={(e) => {
		if (!(e.target as HTMLElement).closest('input')) e.preventDefault();
	}}
	bind:this={el}
	style:left="{pos.left}px"
	style:top="{pos.top}px"
>
	{#if one}
		<div class="swrow">
			{#each PALETTE as c (c)}
				<button
					style:--c="var(--t-{c})"
					aria-label={c}
					aria-pressed={one.color === c}
					onclick={() => {
						app.recolorTag(one.id, c);
						onpick();
					}}
				></button>
			{/each}
			<label class="custom" class:on={one.color.startsWith('#')} title="Custom">
				<input
					type="color"
					aria-label="Custom color"
					value={hex}
					onchange={(e) => {
						app.recolorTag(one.id, e.currentTarget.value);
						onpick();
					}}
				/>
			</label>
		</div>
		<button class="tool" onclick={() => onrename(one.id)}>Rename</button>
	{:else}
		<button class="tool" onclick={() => ongroup(ids)}>Group them</button>
	{/if}
	{#if inside}<button class="tool" onclick={() => ontakeout(ids)}>Take out</button>{/if}
	<button class="tool" onclick={() => ondelete(ids)}>Delete</button>
</div>

<style>
	.insp {
		position: fixed;
		z-index: 30;
		display: flex;
		gap: 8px;
		align-items: center;
		flex-wrap: wrap;
		background: var(--panel);
		border: 1px solid var(--line);
		border-radius: 10px;
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
		padding: 6px 8px;
		font-size: 13px;
		max-width: calc(100% - 16px);
		box-sizing: border-box;
	}
	.swrow {
		display: flex;
		gap: 5px;
	}
	.swrow button,
	.custom {
		width: 18px;
		height: 18px;
		border-radius: 5px;
		border: 2px solid transparent;
		background: var(--c);
		padding: 0;
		box-sizing: border-box;
	}
	.swrow button[aria-pressed='true'],
	.custom.on {
		border-color: var(--fg);
	}
	.custom {
		position: relative;
		overflow: hidden;
		cursor: pointer;
		background: conic-gradient(
			#ff4d5e,
			#f5b000,
			#22b866,
			#00b3b0,
			#3d8bff,
			#9b5cff,
			#ff4fa3,
			#ff4d5e
		);
	}
	.custom input {
		position: absolute;
		inset: -4px;
		opacity: 0;
		cursor: pointer;
	}
	.tool {
		border: 0;
		background: transparent;
		border-radius: 6px;
		padding: 4px 8px;
		font-size: 13px;
	}
	.tool:hover {
		background: var(--hover);
	}
</style>
