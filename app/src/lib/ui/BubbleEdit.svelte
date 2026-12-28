<script lang="ts">
	import { app } from '../state/app.svelte';
	import { PALETTE } from '../model/tags';
	import { canFile, parentOf, walk, within } from '../model/tree';
	import TagPill from './TagPill.svelte';
	import { ICON } from './icons';

	// Edits one tag in place inside the tag bubbles: its name (kept by the bubbles until Done),
	// its color and what it sits inside. Color and place change at once, each one step of history.
	let {
		id,
		draft = $bindable(),
		ondone
	}: { id: string; draft: string; ondone: () => void } = $props();

	const tag = $derived(app.tags.find((t) => t.id === id));
	const parent = $derived(parentOf(app.tags, id));
	const hex = $derived(tag?.color.startsWith('#') ? tag.color : '#8a90a0');
	/** Everywhere it could go: every tag but itself and what it holds. */
	const places = $derived.by(() => {
		const own = within(app.tags, id);
		return walk(app.tags)
			.map((w) => w.tag)
			.filter((t) => !own.has(t.id));
	});

	function recolor(c: string) {
		app.editTags(null, () => app.recolorTag(id, c));
	}

	function file(into: string | null) {
		if (parent === into || !canFile(app.tags, id, into)) return;
		app.editTags(null, () => (into === null ? app.fileTag(id, null) : app.fileProject(id, into)));
	}

	function focus(el: HTMLInputElement) {
		el.focus();
	}
</script>

{#if tag}
	<!-- a press on the panel keeps the focus in the name field, so Enter still means Done; the
		native colour input needs its own press -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="be"
		data-bubedit
		onmousedown={(e) => {
			if (!(e.target as HTMLElement).closest('input')) e.preventDefault();
		}}
	>
		<div class="be-row">
			<input
				class="be-name"
				aria-label="Tag name"
				placeholder="Tag name"
				autocomplete="off"
				enterkeyhint="done"
				bind:value={draft}
				use:focus
				onkeydown={(e) => {
					if (e.key !== 'Enter') return;
					e.preventDefault();
					ondone();
				}}
			/>
			<button class="be-ok" aria-label="Done" onclick={ondone}>{@html ICON.check}</button>
		</div>
		<div class="be-sw">
			{#each PALETTE as c (c)}
				<button
					style:--c="var(--t-{c})"
					aria-label={c}
					aria-pressed={tag.color === c}
					onclick={() => recolor(c)}
				></button>
			{/each}
			<label class="custom" class:on={tag.color.startsWith('#')} title="Custom">
				<input
					type="color"
					aria-label="Custom color"
					value={hex}
					onchange={(e) => recolor(e.currentTarget.value)}
				/>
			</label>
		</div>
		<div class="be-in" data-inside>
			<span class="lbl">Inside</span>
			<button class="tag top" aria-pressed={parent === null} onclick={() => file(null)}>Top</button>
			{#each places as g (g.id)}
				<button class="chip" aria-pressed={parent === g.id} onclick={() => file(g.id)}
					><TagPill tag={g} /></button
				>
			{/each}
		</div>
	</div>
{/if}

<style>
	.be {
		position: sticky;
		bottom: 0;
		z-index: 3;
		width: min(560px, 100%);
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 14px;
		border-radius: 18px;
		border: 1px solid var(--line);
		background: var(--panel);
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.16);
		animation: be-in 0.16s ease-out;
		user-select: text;
		-webkit-user-select: text;
	}
	@keyframes be-in {
		from {
			transform: translateY(16px);
			opacity: 0;
		}
	}
	.be-row {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.be-name {
		flex: 1;
		min-width: 0;
		font-size: 16px;
		font-weight: 600;
		padding: 9px 12px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--bg);
		color: var(--fg);
		outline: none;
	}
	.be-name:focus {
		border-color: var(--accent);
	}
	.be-ok {
		flex: none;
		width: 40px;
		height: 40px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: var(--accent);
		color: var(--accent-fg);
	}
	.be-ok :global(svg.i) {
		width: 19px;
		height: 19px;
	}
	.be-sw {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.be-sw button,
	.custom {
		flex: none;
		width: 28px;
		height: 28px;
		border-radius: 50%;
		background: var(--c);
		border: 3px solid var(--panel);
		box-shadow: 0 0 0 1px var(--line);
		padding: 0;
		box-sizing: border-box;
	}
	.be-sw button[aria-pressed='true'],
	.custom.on {
		box-shadow: 0 0 0 2.5px var(--fg);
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
	.be-in {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		max-height: 96px;
		overflow-y: auto;
	}
	.lbl {
		font-size: 11px;
		font-weight: 600;
		color: var(--muted);
		text-transform: uppercase;
		letter-spacing: 0.06em;
		margin-right: 2px;
	}
	.be-in .chip {
		border: 0;
		padding: 0;
		background: none;
		border-radius: 999px;
	}
	.be-in .top,
	.be-in .chip :global(.tag) {
		height: 28px;
		padding: 0 11px;
		font-size: 13px;
		border: 0;
		border-radius: 999px;
	}
	.be-in .top[aria-pressed='true'],
	.be-in .chip[aria-pressed='true'] :global(.tag) {
		box-shadow: inset 0 0 0 2px var(--c, var(--fg));
		font-weight: 700;
	}
</style>
