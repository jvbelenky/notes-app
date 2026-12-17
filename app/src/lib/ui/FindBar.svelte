<script lang="ts" module>
	export type FindState = {
		q: string;
		r: string;
		matchCase: boolean;
		wholeWord: boolean;
		replace: boolean;
		/** Bumped to put the focus back in the field. */
		focus: number;
	};

	// the last focus request served: a bar mounted again (the note's editor changed) leaves the
	// focus and the selection where they are
	let served = -1;
</script>

<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { pushKeyLayer } from '../keys';
	import { getEditor } from './editorHandle';
	import { ICON } from './icons';

	let { find = $bindable(), onclose }: { find: FindState; onclose: () => void } = $props();

	let bar: HTMLElement;
	let field: HTMLInputElement;
	let replaceField = $state<HTMLInputElement>();
	// how many matches the editor has; null until it says
	let count = $state<number | null>(null);

	const opts = () => ({ matchCase: find.matchCase, wholeWord: find.wholeWord });

	// opened, not just mounted again: the first search selects too
	let select = untrack(() => find.focus) !== served;

	function search() {
		count = null;
		const editor = getEditor();
		if (!editor) return;
		const any = editor.find(find.q, opts(), (n) => (count = n), select);
		select = true;
		count ??= any ? 1 : 0;
	}

	$effect(() => {
		void [find.q, find.matchCase, find.wholeWord];
		// the editor's handle is set as it mounts, which may be just after this bar
		void tick().then(search);
	});

	$effect(() => {
		if (find.focus === served) return;
		served = find.focus;
		field.focus();
		field.select();
	});

	onDestroy(() => getEditor()?.endFind());

	/** Runs `f`, keeping the focus in the bar (a plain note's replace focuses its text). */
	function keep(f: () => void) {
		const had = document.activeElement;
		f();
		if (had instanceof HTMLElement && bar.contains(had)) had.focus();
	}

	const step = (dir: 1 | -1) => getEditor()?.findStep(dir);
	const replaceOne = () => keep(() => getEditor()?.replaceOne(find.r));
	const replaceAll = () => keep(() => getEditor()?.replaceAll(find.r));

	$effect(() =>
		pushKeyLayer((e) => {
			const t = e.target as Element | null;
			const inBar = !!t && bar.contains(t);
			if (e.key === 'Escape' && (inBar || t?.closest?.('[data-editor]'))) {
				onclose();
				return true;
			}
			if (e.key !== 'Enter' || e.isComposing || !inBar || !(t instanceof HTMLInputElement))
				return false;
			if (t === replaceField) replaceOne();
			else step(e.shiftKey ? -1 : 1);
			return true;
		})
	);

	// the buttons leave the focus in the field
	const hold = (e: MouseEvent) => e.preventDefault();
</script>

<div class="find" data-findbar bind:this={bar}>
	<div class="row">
		<button
			class="ib more"
			class:open={find.replace}
			aria-label="Toggle replace"
			title="Toggle replace"
			aria-expanded={find.replace}
			onmousedown={hold}
			onclick={() => (find.replace = !find.replace)}
		>
			{@html ICON.chevR}
		</button>
		<input
			class="in"
			aria-label="Find"
			placeholder="Find"
			autocomplete="off"
			spellcheck="false"
			aria-invalid={find.q && count === 0 ? 'true' : undefined}
			bind:this={field}
			bind:value={find.q}
		/>
		<button
			class="ib txt"
			aria-label="Match case"
			title="Match case"
			aria-pressed={find.matchCase}
			onmousedown={hold}
			onclick={() => (find.matchCase = !find.matchCase)}>Aa</button
		>
		<button
			class="ib txt"
			aria-label="Whole word"
			title="Whole word"
			aria-pressed={find.wholeWord}
			onmousedown={hold}
			onclick={() => (find.wholeWord = !find.wholeWord)}>W</button
		>
		<button
			class="ib up"
			aria-label="Previous"
			title="Previous (Shift+Enter)"
			onmousedown={hold}
			onclick={() => step(-1)}
		>
			{@html ICON.chevR}
		</button>
		<button
			class="ib down"
			aria-label="Next"
			title="Next (Enter)"
			onmousedown={hold}
			onclick={() => step(1)}
		>
			{@html ICON.chevR}
		</button>
		<button class="ib" aria-label="Close" title="Close (Esc)" onmousedown={hold} onclick={onclose}>
			{@html ICON.x}
		</button>
	</div>
	{#if find.replace}
		<div class="row">
			<span class="ib gap"></span>
			<input
				class="in"
				aria-label="Replace with"
				placeholder="Replace"
				autocomplete="off"
				spellcheck="false"
				bind:this={replaceField}
				bind:value={find.r}
			/>
			<button class="tb" onmousedown={hold} onclick={replaceOne}>Replace</button>
			<button class="tb" onmousedown={hold} onclick={replaceAll}>All</button>
		</div>
	{/if}
</div>

<style>
	.find {
		flex: none;
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 8px 12px;
		border-bottom: 1px solid var(--line);
		background: var(--bg);
		font-family: var(--font-ui);
		font-size: 13px;
		line-height: normal;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
	}
	.in {
		flex: 1;
		min-width: 0;
		height: 30px;
		box-sizing: border-box;
		border: 1px solid var(--line);
		border-radius: 7px;
		padding: 0 8px;
		background: var(--panel);
		color: var(--fg);
		font: inherit;
		font-size: 14px;
		outline: none;
	}
	.in:focus {
		border-color: var(--muted);
	}
	.in[aria-invalid='true'] {
		border-color: var(--t-red);
	}
	.ib,
	.tb {
		flex: none;
		height: 30px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: 0;
		border-radius: 7px;
		background: transparent;
		color: var(--soft);
		padding: 0;
	}
	.ib {
		width: 30px;
	}
	.gap {
		visibility: hidden;
	}
	.tb {
		padding: 0 9px;
		border: 1px solid var(--line);
		background: var(--panel);
	}
	.txt {
		font-size: 12.5px;
		font-weight: 650;
	}
	.ib:hover,
	.tb:hover {
		background: var(--hover);
		color: var(--fg);
	}
	.ib[aria-pressed='true'] {
		background: var(--panel);
		color: var(--accent);
		box-shadow:
			0 1px 2px rgba(0, 0, 0, 0.12),
			0 0 0 1px var(--line);
	}
	.ib :global(svg.i) {
		width: 16px;
		height: 16px;
		transition: transform 0.12s;
	}
	.more.open :global(svg.i),
	.down :global(svg.i) {
		transform: rotate(90deg);
	}
	.up :global(svg.i) {
		transform: rotate(-90deg);
	}
	@media (max-width: 700px) {
		.find {
			padding: 8px max(12px, env(safe-area-inset-right, 0px)) 8px 12px;
		}
		.in {
			font-size: 16px;
		}
	}
</style>
