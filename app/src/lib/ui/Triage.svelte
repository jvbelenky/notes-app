<script lang="ts">
	import { SvelteMap } from 'svelte/reactivity';
	import { app } from '../state/app.svelte';
	import { pushKeyLayer } from '../keys';
	import { stackOrder } from '../model/lifecycle';
	import { chip, openTagSpace } from '../gestures/drops';
	import { FATE, type Dir } from '../gestures/cardDrag';
	import { ICON } from './icons';
	import { clock } from './clock.svelte';
	import { pushBackLayer } from './backLayers';
	import { presetAt, type SnoozeKey } from './noteActions';
	import TriageCard from './TriageCard.svelte';
	import TriageEditor from './TriageEditor.svelte';
	import SnoozePicker from './SnoozePicker.svelte';

	// skipped this sitting: to the back, still due (not saved)
	const skipped = new SvelteMap<string, number>();
	let skipSeq = 0;
	// a new note stepped into here keeps its place, though editing restarts its wait
	const held = new SvelteMap<string, number>();

	const stack = $derived.by(() => {
		const now = Math.max(clock.now, Date.now());
		const byId = new Map(app.notes.map((n) => [n.id, n]));
		const notes = app.notes.map((n) =>
			n.triage === 'new' && held.has(n.id) ? { ...n, editedAt: held.get(n.id)! } : n
		);
		return stackOrder(notes, now, skipped).map((n) => byId.get(n.id)!);
	});
	const top = $derived(stack[0]);

	let editing = $state<string | null>(null);
	const edited = $derived(editing ? app.notes.find((n) => n.id === editing) : undefined);
	$effect(() => {
		if (editing && !edited) editing = null;
	});
	// Android back leaves the editor for the stack, not triage
	$effect(() => {
		if (editing) return pushBackLayer(() => (editing = null));
	});
	// one answer at a time, until the card has left
	let busy = $state(false);
	let hot = $state<Dir | null>(null);
	let card = $state<{ fly(d: Dir, dragged: boolean): Promise<void> }>();

	const home = () => app.setUi('screen', 'list');
	const tagOpen = () => !!document.querySelector('[data-tagspace]');

	let pending: { id: string; d: Dir } | null = null;

	function answer(d: Dir, dragged = false) {
		const n = top;
		if (busy || !n || !card || d === 'u') return;
		busy = true;
		pending = { id: n.id, d };
		void card.fly(d, dragged).then(commit);
	}

	function commit() {
		if (!pending) return;
		const { id, d } = pending;
		pending = null;
		skipped.delete(id);
		app.answer(id, FATE[d].answer as 'keep' | 'snooze' | 'letGo');
		hot = null;
		busy = false;
	}
	// leaving triage while a card is in flight answers it at once, so it can't be answered twice
	$effect(() => commit);

	// the snooze-length list, opened from the ▾ (desktop) or the control beside Skip (phone)
	let picking = $state(false);
	let pickFrom = $state<HTMLElement>();
	function openPicker(e: MouseEvent) {
		if (picking) {
			picking = false;
			return;
		}
		pickFrom = e.currentTarget as HTMLElement;
		picking = true;
	}
	// a length or date from the list snoozes this note once; the ladder still climbs
	function pickLength(key: SnoozeKey) {
		pickDate(presetAt(key, Date.now()));
	}
	function pickDate(at: number) {
		picking = false;
		if (busy || !top) return;
		skipped.delete(top.id);
		app.snoozeUntil(top.id, at);
	}
	$effect(() => {
		if (!top || edited) picking = false;
	});

	function skip() {
		if (busy || !top) return;
		skipped.set(top.id, ++skipSeq);
	}

	function tag() {
		if (busy || !top) return;
		openTagSpace(top.id, 'tap');
	}

	function edit() {
		if (busy || !top) return;
		if (top.triage === 'new' && !held.has(top.id)) held.set(top.id, top.editedAt);
		editing = top.id;
	}

	const KEYS: Record<string, () => void> = {
		ArrowLeft: () => answer('l'),
		ArrowDown: () => answer('d'),
		ArrowRight: () => answer('r'),
		ArrowUp: tag,
		' ': skip,
		Enter: edit
	};

	$effect(() =>
		pushKeyLayer((e) => {
			if (edited || picking || e.ctrlKey || e.metaKey || e.altKey) return false;
			const t = e.target as HTMLElement | null;
			if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)))
				return false;
			const k = e.key;
			if (!(k in KEYS)) return false;
			// Enter and Space press a focused button on this screen (‹ Notes, Undo, Skip) as usual
			if (
				(k === 'Enter' || k === ' ') &&
				t?.closest('[data-main] button') &&
				(!t.closest('.tri-acts') || t.closest('.len'))
			)
				return false;
			if (tagOpen()) {
				if (k !== 'ArrowUp' && k !== 'Enter') return false;
				chip(0, 0, 'cancel'); // closes the bubbles
			} else if (!top) home();
			else KEYS[k]();
			return true;
		})
	);

	// any swipe on the finished stack goes back to the notes
	let endFrom: { x: number; y: number } | null = null;
	function endUp(e: PointerEvent) {
		if (endFrom && Math.hypot(e.clientX - endFrom.x, e.clientY - endFrom.y) > 40) home();
		endFrom = null;
	}

	const BUTTONS: { a: string; key: string; label: string; run: () => void; dir?: Dir }[] = [
		{ a: 'snooze', key: '←', label: 'Snooze', run: () => answer('l'), dir: 'l' },
		{ a: 'letGo', key: '↓', label: 'Let go', run: () => answer('d'), dir: 'd' },
		{ a: 'skip', key: 'Space', label: 'Skip', run: skip },
		{ a: 'tag', key: '↑', label: 'Tag', run: tag, dir: 'u' },
		{ a: 'keep', key: '→', label: 'Keep', run: () => answer('r'), dir: 'r' }
	];
</script>

<div class="tri-body">
	{#if edited}
		<TriageEditor note={edited} ondone={() => (editing = null)} />
	{:else if top}
		<div class="tri-stack">
			{#if stack[2]}<TriageCard note={stack[2]} place="back2" />{/if}
			{#if stack[1]}<TriageCard note={stack[1]} place="back1" />{/if}
			{#key top.id}
				<TriageCard
					bind:this={card}
					note={top}
					place="front"
					locked={busy}
					onswipe={(d) => answer(d, true)}
					ontap={edit}
					onfate={(d) => (hot = d)}
				/>
			{/key}
		</div>
		<div class="tri-mrow">
			<button class="tri-skip" onclick={skip}>{@html ICON.skip}<span>Skip</span></button>
			<button class="tri-skip tri-len" onclick={openPicker}>
				<span>Snooze · {app.snoozeName(top.id)}</span>{@html ICON.chevD}
			</button>
		</div>
		<div class="tri-acts">
			{#each BUTTONS as b (b.a)}
				{#if b.a === 'snooze'}
					<div class="snz">
						<button
							data-a="snooze"
							class:hot={hot === 'l'}
							style:--fate-hot={FATE.l.color}
							onclick={b.run}
						>
							<span class="key">{b.key}</span>
							<span class="lbl">{b.label}</span>
						</button>
						<button class="len" aria-label="Snooze length" onclick={openPicker}>
							{app.snoozeName(top.id)} ▾
						</button>
					</div>
				{:else}
					<button
						data-a={b.a}
						class:hot={!!b.dir && hot === b.dir}
						style:--fate-hot={b.dir ? FATE[b.dir].color : undefined}
						onclick={b.run}
					>
						<span class="key">{b.key}</span>
						<span class="lbl">{b.label}</span>
					</button>
				{/if}
			{/each}
		</div>
	{:else}
		<div
			class="tri-end"
			role="presentation"
			onpointerdown={(e) => (endFrom = { x: e.clientX, y: e.clientY })}
			onpointerup={endUp}
		>
			<span class="te-check">{@html ICON.check}</span>
			<b>All clear</b>
			<button class="tri-home" onclick={home}>
				{@html ICON.chevL}<span>Notes</span><span class="key">Enter</span>
			</button>
		</div>
	{/if}
	{#if picking && pickFrom}
		<SnoozePicker
			anchor={pickFrom}
			onpick={pickLength}
			ondate={pickDate}
			onclose={() => (picking = false)}
		/>
	{/if}
</div>

<style>
	.tri-body {
		position: relative;
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: 16px;
		gap: 18px;
		overflow: hidden;
		overscroll-behavior: none;
	}
	.tri-stack {
		position: relative;
		width: min(440px, 100%);
		height: min(330px, 52vh);
	}
	.tri-mrow {
		display: none;
		align-items: center;
		justify-content: center;
		width: 100%;
		margin-bottom: 12px;
	}
	.tri-skip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		border: 1px solid var(--line);
		background: var(--panel);
		color: var(--fg);
		border-radius: 999px;
		padding: 10px 18px;
		font-size: 14px;
		font-weight: 600;
	}
	.tri-skip :global(svg.i) {
		width: 18px;
		height: 18px;
	}
	.tri-len :global(svg.i) {
		width: 14px;
		height: 14px;
	}
	.tri-skip:active {
		background: var(--hover);
	}
	.tri-acts {
		position: relative;
		z-index: 2;
		display: grid;
		grid-template-columns: repeat(5, minmax(0, 1fr));
		gap: 6px;
		width: min(520px, 100%);
	}
	.tri-acts button {
		border: 1px solid var(--line);
		background: var(--panel);
		color: var(--fg);
		border-radius: 10px;
		padding: 8px 4px;
		font-size: 12.5px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		min-width: 0;
	}
	.tri-acts button:hover {
		background: var(--hover);
	}
	.snz {
		display: flex;
		flex-direction: column;
		min-width: 0;
		border: 1px solid var(--line);
		background: var(--panel);
		border-radius: 10px;
		overflow: hidden;
	}
	.tri-acts .snz button {
		border: 0;
		border-radius: 0;
		background: transparent;
	}
	.tri-acts .snz button:hover {
		background: var(--hover);
	}
	.tri-acts .snz > button:first-child {
		flex: 1;
		padding-bottom: 0;
	}
	.tri-acts .snz .len {
		padding: 2px 4px 7px;
		font-size: 11px;
		color: var(--muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		display: block;
	}
	.tri-acts .key {
		font-size: 11px;
		color: var(--muted);
		white-space: nowrap;
	}
	.tri-acts .lbl {
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 100%;
	}
	.tri-acts button.hot .lbl {
		color: var(--fate-hot);
	}
	.tri-end {
		margin: auto;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 14px;
		padding: 40px;
		touch-action: none;
		user-select: none;
	}
	.te-check {
		width: 64px;
		height: 64px;
		border-radius: 50%;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		background: color-mix(in srgb, var(--t-green) 18%, var(--panel));
		color: var(--t-green);
	}
	.te-check :global(svg.i) {
		width: 32px;
		height: 32px;
		stroke-width: 2.4;
	}
	.tri-end b {
		font-size: 18px;
	}
	.tri-home {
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
	}
	.tri-home :global(svg.i) {
		width: 18px;
		height: 18px;
	}
	.tri-home .key {
		font-size: 11px;
		opacity: 0.6;
		font-weight: 500;
		margin-left: 2px;
	}
	@media (max-width: 700px) {
		.tri-body {
			justify-content: flex-start;
			padding: 14px 14px 0;
			gap: 12px;
		}
		.tri-stack {
			flex: 1;
			width: 100%;
			height: auto;
			min-height: 0;
			margin-bottom: 18px;
		}
		.tri-mrow {
			display: flex;
			gap: 10px;
		}
		.tri-acts,
		.tri-home .key {
			display: none;
		}
	}
</style>
