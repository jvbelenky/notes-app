<script lang="ts">
	import { flushSync, onMount } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { app } from '../state/app.svelte';
	import { bootApp } from '../db/boot';
	import { connectTabs } from '../sync/tabs';
	import { startSync, type SyncSetup } from '../sync/setup';
	import { registerWorker } from '../pwa/register';
	import { takeShare } from '../pwa/share';
	import { createSnapshotter } from '../sync/versions';
	import { installShortcuts, pushKeyLayer } from '../keys';
	import { placeOf, isBlank, isDue } from '../model/lifecycle';
	import { byEdited } from '../model/search';
	import type { Note, Tag, Version } from '../model/types';
	import type { ChipPhase } from '../gestures/pointer';
	import type { TagSpaceOpen, TagSpaceOpts } from '../gestures/drops';
	import { isPhone, newNote } from './noteActions';
	import ConflictBanner from './ConflictBanner.svelte';
	import { getEditor } from './editorHandle';
	import FindBar, { type FindState } from './FindBar.svelte';
	import HistoryPanel from './HistoryPanel.svelte';
	import NoteBar from './NoteBar.svelte';
	import NoteEditor from './NoteEditor.svelte';
	import { ICON } from './icons';
	import { edgeBack } from '../gestures/edgeBack';
	import Rail from './Rail.svelte';
	import SettingsPop from './SettingsPop.svelte';
	import SyncDot from './SyncDot.svelte';
	import TabBar from './TabBar.svelte';
	import TagCanvas from './TagCanvas.svelte';
	import TagSheet from './TagSheet.svelte';
	import { closeBackLayer } from './backLayers';
	import { boardChrome } from './boardChrome.svelte';
	import TagSpace from './TagSpace.svelte';
	import Toast from './Toast.svelte';
	import Triage from './Triage.svelte';

	const SYNC_URL = import.meta.env.PUBLIC_SYNC_URL ?? '';

	let ready = $state(false);
	let sync = $state.raw<SyncSetup | null>(null);
	let settingsOpen = $state(false);
	let history = $state<{ noteId: string; versionId: string | null } | null>(null);
	let tagSpace = $state<TagSpaceOpen | null>(null);
	let tagSpaceRef = $state<{
		moveChip(x: number, y: number): void;
		drop(x: number, y: number): boolean;
	}>();
	// the open note's headings in place of the list (not kept across launches)
	let outline = $state(false);
	let tagEditor = $state<{ newTag?(): void; tidy?(): void }>();
	const phone = new MediaQuery('max-width: 700px');
	const onNote = $derived(phone.current && app.ui.screen === 'note');
	// how much of the bottom the soft keyboard covers (0 when it resizes the page itself)
	let kb = $state(0);
	let mainEl = $state<HTMLElement>();

	async function done() {
		await app.flush();
		app.setUi('screen', 'list');
	}

	// Android's back gesture: one history entry while the phone is off the list
	let pushed = false;
	$effect(() => {
		if (!phone.current) return;
		const away = app.ui.screen !== 'list';
		if (away && !pushed) {
			window.history.pushState({ screen: true }, '');
			pushed = true;
		} else if (!away && pushed) {
			pushed = false;
			window.history.back();
		}
	});
	onMount(() => {
		const pop = () => {
			if (!pushed) return;
			// an editor or sheet open on the screen closes first; the screen keeps its entry
			if (app.ui.screen !== 'list' && closeBackLayer()) {
				window.history.pushState({ screen: true }, '');
				return;
			}
			pushed = false;
			if (app.ui.screen !== 'list') app.setUi('screen', 'list');
		};
		window.addEventListener('popstate', pop);
		return () => window.removeEventListener('popstate', pop);
	});

	$effect(() => {
		const vv = window.visualViewport;
		if (!onNote || !vv) return;
		const sync = () =>
			(kb =
				vv.scale !== 1
					? 0
					: Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
		sync();
		vv.addEventListener('resize', sync);
		vv.addEventListener('scroll', sync);
		return () => {
			vv.removeEventListener('resize', sync);
			vv.removeEventListener('scroll', sync);
			kb = 0;
		};
	});

	$effect(() => {
		if (!onNote || !mainEl) return;
		return edgeBack(mainEl, () => app.setUi('screen', 'list'));
	});

	onMount(() => {
		registerWorker(() => app.flush());
		if (import.meta.env.DEV) {
			const w = window as unknown as Record<string, unknown>;
			w.__seed = (n: Note[], t: Tag[]) => app.seed(n, t);
			w.__tags = () => $state.snapshot(app.tags);
			w.__openTagSpace = (noteId: string, mode: 'drag' | 'tap', opts: TagSpaceOpts = {}) =>
				(tagSpace = { noteId, mode, ...opts });
			w.__tagSpace = {
				moveChip: (x: number, y: number) => tagSpaceRef?.moveChip(x, y),
				drop: (x: number, y: number) => tagSpaceRef?.drop(x, y)
			};
			w.__syncNow = () => sync?.syncNow();
		}
		const off = installShortcuts(app);
		const hide = () => {
			if (document.visibilityState === 'hidden') void app.flush();
			else toStack();
		};
		const flush = () => void app.flush();
		addEventListener('pagehide', flush);
		document.addEventListener('visibilitychange', hide);
		let offTabs = () => {};
		let offSnapshots = () => {};
		let gone = false;
		void bootApp(app).then((repo) => {
			if (gone) return;
			if (repo) offTabs = connectTabs(app, repo);
			if (repo) offSnapshots = createSnapshotter(app, repo).stop;
			if (repo && import.meta.env.DEV)
				(window as unknown as Record<string, unknown>).__seedVersions = (vs: Version[]) =>
					Promise.all(vs.map((v) => repo.putVersion(v)));
			if (repo && SYNC_URL) {
				sync = startSync(app, repo, SYNC_URL);
				app.versionServer = sync;
			}
			const w = Math.max(180, Math.min(560, app.ui.railWidth));
			if (w !== app.ui.railWidth) app.setUi('railWidth', w);
			if (!isPhone()) resume();
			else if (!toStack() && app.ui.screen === 'triage') app.setUi('screen', 'list');
			ready = true;
			takeShare(app, location, window.history);
		});
		return () => {
			off();
			gone = true;
			offTabs();
			offSnapshots();
			sync?.close();
			app.versionServer = null;
			removeEventListener('pagehide', flush);
			document.removeEventListener('visibilitychange', hide);
		};
	});

	$effect(() => {
		const root = document.documentElement;
		if (app.ui.theme === 'system') root.removeAttribute('data-theme');
		else root.setAttribute('data-theme', app.ui.theme);
		root.style.setProperty('--note-size', app.ui.textSize + 'px');
	});

	$effect(() => {
		if (!ready || app.ui.screen === 'list' || app.ui.screen === 'note') return;
		return pushKeyLayer((e) => {
			if (e.key !== 'Escape') return false;
			app.setUi('screen', 'list');
			return true;
		});
	});

	/** The phone opens on the stack while anything is due; the desktop never jumps there. */
	function toStack(): boolean {
		if (!isPhone() || !app.notes.some((n) => isDue(n, Date.now()))) return false;
		app.setUi('screen', 'triage');
		return true;
	}

	/** Desktop comes back to the note it was on; if that is gone or blank, the newest live one. */
	function resume() {
		const cur = app.notes.find((n) => n.id === app.ui.currentId);
		if (cur && placeOf(cur) !== 'gone' && !isBlank(cur)) return;
		const newest = app.notes.filter((n) => placeOf(n) === 'live' && !isBlank(n)).sort(byEdited)[0];
		if (newest) app.setUi('currentId', newest.id);
		else app.setUi('currentId', app.createNote().id);
	}

	const current = $derived(
		app.notes.find((n) => n.id === app.ui.currentId && placeOf(n) !== 'gone')
	);
	// the outline belongs to the note it was opened on
	let outlineFor: string | undefined;
	$effect(() => {
		const id = current?.id;
		if (id !== outlineFor) outline = false;
	});
	function openOutline() {
		outlineFor = current?.id;
		outline = true;
		if (app.ui.railHidden) app.setUi('railHidden', false);
		if (isPhone()) app.setUi('screen', 'list');
	}

	// History belongs to the open note: it closes when another opens
	const historyOpen = $derived(
		!!history &&
			history.noteId === current?.id &&
			(app.ui.screen === 'list' || app.ui.screen === 'note')
	);
	$effect(() => {
		if (history && history.noteId !== current?.id) history = null;
	});
	$effect(() => {
		const open = (e: Event) => {
			history = (e as CustomEvent<{ noteId: string; versionId: string | null }>).detail;
		};
		window.addEventListener('notes:history', open);
		return () => window.removeEventListener('notes:history', open);
	});
	// the list opens the bubbles, and a finger carried into them drives the chip
	$effect(() => {
		const open = (e: Event) => {
			tagSpace = (e as CustomEvent<TagSpaceOpen>).detail;
			flushSync();
		};
		const drive = (e: Event) => {
			const { x, y, phase } = (e as CustomEvent<{ x: number; y: number; phase: ChipPhase }>).detail;
			if (phase === 'move') tagSpaceRef?.moveChip(x, y);
			else if (phase === 'drop') tagSpaceRef?.drop(x, y);
			else tagSpace = null;
		};
		window.addEventListener('notes:tagspace', open);
		window.addEventListener('notes:chip', drive);
		return () => {
			window.removeEventListener('notes:tagspace', open);
			window.removeEventListener('notes:chip', drive);
		};
	});
	$effect(() => {
		const close = () => {
			settingsOpen = false;
			tagSpace = null;
		};
		window.addEventListener('notes:closepops', close);
		return () => window.removeEventListener('notes:closepops', close);
	});

	// find and replace belongs to the note it was opened on; the query is kept for next time
	let findFor = $state<string | null>(null);
	let find = $state<FindState>({
		q: '',
		r: '',
		matchCase: false,
		wholeWord: false,
		replace: false,
		focus: 0
	});
	$effect(() => {
		if (findFor && findFor !== current?.id) findFor = null;
	});
	$effect(() => {
		const open = (e: Event) => {
			const { replace } = (e as CustomEvent<{ replace: boolean }>).detail;
			if (!current) return;
			find.replace = (findFor === current.id && find.replace) || replace;
			find.focus++;
			findFor = current.id;
		};
		window.addEventListener('notes:find', open);
		return () => window.removeEventListener('notes:find', open);
	});
	function closeFind() {
		findFor = null;
		getEditor()?.focus();
	}

	const toggleSettings = () => (settingsOpen = !settingsOpen);
</script>

{#snippet findBar()}
	<FindBar bind:find onclose={closeFind} />
{/snippet}

{#if ready}
	<div
		class="app"
		class:rail-hidden={app.ui.railHidden}
		class:show-main={app.ui.screen !== 'list'}
		class:full={app.ui.screen === 'triage' || app.ui.screen === 'tags'}
		style:--rail-w="{app.ui.railWidth}px"
	>
		<Rail
			onsettings={toggleSettings}
			outline={outline && app.ui.screen !== 'triage' && app.ui.screen !== 'tags' ? current : null}
			onoutlineclose={() => (outline = false)}
		/>
		<main class="main" data-main bind:this={mainEl}>
			{#if app.ui.screen === 'triage' || app.ui.screen === 'tags'}
				<div class="bar">
					<button
						class="leave"
						aria-label="Back to notes"
						onclick={() => app.setUi('screen', 'list')}
					>
						&lsaquo; Notes <kbd>Esc</kbd>
					</button>
					{#if app.ui.screen === 'triage'}
						<span class="tri-title">{@html ICON.cards}<b>Triage</b></span>
					{:else}
						<b>Tags</b>
					{/if}
					{#if app.ui.screen === 'tags' && !phone.current}
						<button class="tool" onclick={() => tagEditor?.newTag?.()}>+ Tag</button>
						<button class="tool" onclick={() => tagEditor?.tidy?.()}>Tidy</button>
					{/if}
					<span class="spacer"></span>
					{#if app.ui.screen === 'triage' || app.ui.screen === 'tags'}
						<button
							class="icon-btn undo"
							aria-label="Undo"
							title="Undo (Ctrl+Z)"
							disabled={!app.canUndo}
							onclick={() => app.undo()}
						>
							{@html ICON.undo}
						</button>
					{/if}
					{#if app.ui.screen === 'tags'}
						<button
							class="icon-btn"
							aria-label="Redo"
							title="Redo (Ctrl+Shift+Z)"
							disabled={!app.canRedo}
							onclick={() => app.redo()}
						>
							{@html ICON.redo}
						</button>
					{/if}
					<button
						class="icon-btn m-gear"
						aria-label="Settings"
						data-settings-btn
						onclick={toggleSettings}
					>
						{@html ICON.gear}
					</button>
					<SyncDot only="phone" />
				</div>
			{/if}
			{#if app.ui.screen === 'triage'}
				<Triage />
			{:else if app.ui.screen === 'tags'}
				{#if phone.current}
					<TagSheet />
				{:else}
					<TagCanvas bind:this={tagEditor} />
				{/if}
			{/if}
			{#if app.ui.screen === 'list' || app.ui.screen === 'note'}
				{#if current}
					<NoteBar note={current} onoutline={openOutline} />
					{#if current.conflict}<ConflictBanner note={current} />{/if}
					<div class="pane">
						<NoteEditor note={current} top={findFor === current.id ? findBar : undefined} />
						{#if historyOpen && history}
							{#key history.noteId}
								<HistoryPanel
									note={current}
									selected={history.versionId}
									onselect={(id) => history && (history = { ...history, versionId: id })}
									onclose={() => (history = null)}
								/>
							{/key}
						{/if}
					</div>
				{:else}
					<p class="empty">Nothing open</p>
				{/if}
			{/if}
		</main>
		{#if app.ui.screen === 'list' || app.ui.screen === 'note'}
			{#if onNote}
				<button
					class="fab"
					class:typing={kb > 0}
					style:--kb="{kb}px"
					style:--chrome="{boardChrome.bottom ? boardChrome.bottom + 12 : 0}px"
					aria-label="Done"
					onclick={done}
				>
					{@html ICON.check}
				</button>
			{:else if phone.current}
				<!-- on the phone; the desktop's New note sits beside Search -->
				<button
					class="fab"
					style:--chrome="{boardChrome.bottom ? boardChrome.bottom + 12 : 0}px"
					aria-label="New note"
					title="New note (Ctrl+N)"
					onclick={() => newNote(app)}
				>
					{@html ICON.plus}
				</button>
			{/if}
		{/if}
		<TabBar onsettings={toggleSettings} />
	</div>
	{#if settingsOpen}
		<SettingsPop {sync} syncUrl={SYNC_URL} onclose={() => (settingsOpen = false)} />
	{/if}
	{#if tagSpace}
		{#key tagSpace}
			<TagSpace bind:this={tagSpaceRef} {...tagSpace} floating onclose={() => (tagSpace = null)} />
		{/key}
	{/if}
	<Toast />
{/if}

<style>
	:global(html, body) {
		height: 100%;
		margin: 0;
	}
	:global(body) {
		background: var(--bg);
		color: var(--fg);
		font-family: var(--font-ui);
		overflow: hidden;
	}
	:global(button, input, select) {
		font: inherit;
		color: inherit;
	}
	:global(button) {
		cursor: pointer;
	}
	:global(:focus-visible) {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}
	:global(svg.i) {
		width: 15px;
		height: 15px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
		display: block;
		flex: none;
	}
	:global(.icon-btn) {
		background: transparent;
		border: 0;
		border-radius: 6px;
		padding: 6px;
		color: var(--muted);
		display: inline-flex;
	}
	:global(.icon-btn:disabled) {
		opacity: 0.4;
		pointer-events: none;
	}
	:global(.icon-btn:hover) {
		background: var(--hover);
		color: var(--fg);
	}
	.app {
		display: grid;
		grid-template-columns: var(--rail-w) minmax(0, 1fr);
		height: 100%;
	}
	.app.rail-hidden {
		grid-template-columns: minmax(0, 1fr);
	}
	.app.rail-hidden :global([data-rail]),
	.app.full :global([data-rail]) {
		display: none;
	}
	.app.full {
		grid-template-columns: minmax(0, 1fr);
	}
	.main {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
	}
	.spacer {
		flex: 1;
	}
	.pane {
		flex: 1;
		min-height: 0;
		display: flex;
	}
	.m-gear {
		display: none;
	}
	.leave {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 7px 12px 7px 10px;
		border: 1px solid var(--line);
		border-radius: 9px;
		font-size: 14px;
		font-weight: 600;
		background: var(--panel);
		color: var(--fg);
		margin-right: 6px;
	}
	.tool {
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 4px 10px;
		font-size: 13px;
		font-weight: 600;
		background: transparent;
		white-space: nowrap;
	}
	.tool:hover {
		background: var(--hover);
	}
	.leave:hover {
		background: var(--hover);
	}
	.leave kbd {
		font: inherit;
		font-size: 11px;
		font-weight: 500;
		color: var(--muted);
		border: 1px solid var(--line);
		border-radius: 4px;
		padding: 0 5px;
	}
	.bar {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px max(16px, env(safe-area-inset-right, 0px)) 10px
			max(16px, env(safe-area-inset-left, 0px));
		border-bottom: 1px solid var(--line);
	}
	.bar b {
		font-size: 15px;
		margin-right: 8px;
	}
	.tri-title {
		display: inline-flex;
		align-items: center;
		gap: 9px;
	}
	.tri-title :global(svg.i) {
		width: 20px;
		height: 20px;
	}
	/* the note stepped into from triage has its own Done; Undo waits for the stack */
	.main:has(:global([data-triage-editor])) .undo {
		visibility: hidden;
	}
	.empty {
		margin: 0;
		padding: 24px;
		color: var(--muted);
	}
	.fab {
		position: fixed;
		right: max(20px, calc(env(safe-area-inset-right, 0px) + 12px));
		bottom: calc(20px + env(safe-area-inset-bottom, 0px) + var(--chrome, 0px));
		width: 44px;
		height: 44px;
		border-radius: 50%;
		border: 0;
		background: var(--accent);
		color: var(--accent-fg);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
		z-index: 15;
	}
	.fab :global(svg.i) {
		width: 20px;
		height: 20px;
		stroke-width: 2.2;
	}
	@media (max-width: 700px) {
		.app,
		.app.rail-hidden,
		.app.full {
			grid-template-columns: 100%;
		}
		.app.rail-hidden :global([data-rail]) {
			display: flex;
		}
		.main {
			display: none;
			padding-bottom: var(--tabh);
		}
		.leave {
			display: none;
		}
		.m-gear {
			display: inline-flex;
		}
		.fab {
			bottom: calc(var(--tabh) + 16px + var(--chrome, 0px));
			width: 54px;
			height: 54px;
		}
		.fab.typing {
			bottom: calc(var(--kb) + 16px + var(--chrome, 0px));
		}
		/* room so the round ✓ never covers the last line */
		.pane :global(.plain.flow),
		.pane :global(.rich),
		.pane :global(.readonly) {
			padding-bottom: 84px;
			scroll-padding-bottom: 120px;
		}
		.bar {
			padding-top: calc(8px + env(safe-area-inset-top, 0px));
		}
		.app.show-main :global([data-rail]) {
			display: none;
		}
		.app.show-main .main {
			display: flex;
		}
	}
</style>
