<script lang="ts" module>
	let warned = false;
	function warnMissing() {
		if (warned) return;
		warned = true;
		console.error('tldraw license key missing');
	}
</script>

<script lang="ts">
	import { onMount, tick, type Snippet } from 'svelte';
	import { app } from '../state/app.svelte';
	import { parseBoard } from '../model/board';
	import { textOf } from '../model/text';
	import BoardThumb from './BoardThumb.svelte';
	import type { Note } from '../model/types';
	import { licenseFor } from '../board/license';
	import type { BoardMount } from '../board/editor';
	import { getEditor, setEditor, takePendingFocus, type EditorHandle } from './editorHandle';
	import { boardChrome } from './boardChrome.svelte';
	import { EDGE } from '../gestures/edgeBack';

	let { note, compact = false, lead }: { note: Note; compact?: boolean; lead?: Snippet } = $props();

	const KEY = import.meta.env.PUBLIC_TLDRAW_LICENSE_KEY || undefined;

	let host: HTMLDivElement;
	let board = $state.raw<BoardMount | null>(null);
	// the content this board last showed or wrote: anything else came from elsewhere
	let last = '';
	let handle: EditorHandle | null = null;

	function release() {
		const b = board;
		board = null;
		if (handle && getEditor() === handle) setEditor(null);
		handle = null;
		if (import.meta.env.DEV) {
			const w = window as unknown as Record<string, unknown>;
			if (b && w.__board === b.editor) delete w.__board;
		}
		b?.destroy();
	}

	onMount(() => {
		let gone = false;
		// a mount still under way when the note is left is called off
		const leaving = new AbortController();
		const id = note.id;
		const focusIt = takePendingFocus(id);
		const { state: lic, key } = licenseFor(KEY, window.location);
		if (lic === 'missing') warnMissing();
		if (parseBoard(note.content).form !== 'bad' && lic !== 'missing') {
			void import('../board/editor')
				.then(async (m) => {
					if (gone) return;
					last = note.content;
					let b: BoardMount;
					try {
						b = await m.mountBoard(host, {
							content: last,
							// the one key that fits this page; '' rather than undefined, which would
							// have tldraw look for a key itself
							licenseKey: key,
							colorScheme: app.ui.theme,
							onChange: (content) => {
								// a board that is no longer this note's board writes nothing
								if (note.type !== 'whiteboard' || note.id !== id) return;
								last = content;
								app.editContent(id, { content });
							},
							undoPast: () => app.undoConversion(id),
							onError: () => queueMicrotask(release),
							signal: leaving.signal
						});
					} catch {
						return; // a board this build can't read (or one left first) stays read-only
					}
					if (gone) {
						b.destroy();
						return;
					}
					board = b;
					handle = {
						noteId: id,
						kind: 'board',
						focus: () => b.focus(),
						selectionText: () => '',
						scrollToHeading: () => {},
						transform: () => {},
						find: () => false,
						findStep: () => {},
						replaceOne: () => {},
						replaceAll: () => {},
						endFind: () => {},
						insertBelowImage: () => {},
						flush: () => b.flush(),
						exportPng: (maxSide) => b.exportPng(maxSide),
						escapes: () => b.escapes()
					};
					setEditor(handle);
					// once the host is shown (a hidden one can't take focus), unless the person went on
					// elsewhere while tldraw loaded
					if (focusIt)
						void tick().then(() => {
							const at = document.activeElement;
							if (gone || board !== b) return;
							if (!at || at === document.body || at.closest('[data-type-switch]')) b.focus();
						});
					if (import.meta.env.DEV)
						(window as unknown as Record<string, unknown>).__board = b.editor;
				})
				.catch((e) => {
					// the editor's chunk didn't load (offline, or replaced by a deploy): read-only it stays
					console.error(e);
				});
		}
		const flush = () => board?.flush();
		const onHide = () => {
			if (document.visibilityState === 'hidden') flush();
		};
		// in the capture phase: before the app's own handlers write what is unsaved
		window.addEventListener('pagehide', flush, true);
		document.addEventListener('visibilitychange', onHide, true);
		return () => {
			gone = true;
			leaving.abort();
			window.removeEventListener('pagehide', flush, true);
			document.removeEventListener('visibilitychange', onHide, true);
			release();
		};
	});

	$effect(() => {
		const content = note.content;
		if (!board || content === last) return;
		last = content;
		board.setContent(content);
	});

	// the floating buttons rise above tldraw's toolbar and watermark: measured, never covered
	$effect(() => {
		if (!board) return;
		const measure = () => {
			const bottom = host.getBoundingClientRect().bottom;
			let top = Infinity;
			// the bottom toolbar (not the style panel's rows, which are also .tlui-toolbar) and the watermark
			for (const el of host.querySelectorAll('.tlui-main-toolbar, [class*="tl-watermark"]')) {
				const r = el.getBoundingClientRect();
				if (r.height > 0) top = Math.min(top, r.top);
			}
			boardChrome.bottom = top === Infinity ? 0 : Math.max(0, Math.round(bottom - top));
			boardChrome.top = top === Infinity ? null : Math.round(top);
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(host);
		// at most one layout read a frame, however many class toggles tldraw makes
		let frame = 0;
		const soon = () => {
			if (frame) return;
			frame = requestAnimationFrame(() => {
				frame = 0;
				measure();
			});
		};
		const mo = new MutationObserver(soon);
		mo.observe(host, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ['class']
		});
		window.addEventListener('resize', measure);
		return () => {
			ro.disconnect();
			mo.disconnect();
			if (frame) cancelAnimationFrame(frame);
			window.removeEventListener('resize', measure);
			boardChrome.bottom = 0;
			boardChrome.top = null;
		};
	});

	$effect(() => {
		const colorScheme = app.ui.theme;
		board?.editor.user.updateUserPreferences({ colorScheme });
	});
</script>

<div class="board" class:compact>
	{@render lead?.()}
	{#if !board}
		<div class="readonly">
			{#if parseBoard(note.content).form !== 'bad'}
				<div class="thumb"><BoardThumb content={note.content} /></div>
			{/if}
			<div class="text">{textOf(note)}</div>
		</div>
	{/if}
	<div class="stage">
		<div class="host" class:hidden={!board} data-board bind:this={host}></div>
		{#if board}
			<!-- the phone's edge swipe starts here: touches reach main, tldraw never sees them -->
			<div
				class="edge"
				data-edge-strip
				role="presentation"
				style:width="{EDGE + 1}px"
				onpointerdown={(e) => e.stopPropagation()}
			></div>
		{/if}
	</div>
</div>

<style>
	.board {
		position: relative;
		/* tldraw's high z-indexes stay inside, under the toast */
		isolation: isolate;
		flex: 1;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.stage {
		position: relative;
		flex: 1;
		/* room between the title and meta and the canvas */
		margin-top: 14px;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.edge {
		display: none;
	}
	@media (max-width: 700px) {
		.edge {
			display: block;
			position: absolute;
			z-index: 1000;
			left: 0;
			top: 0;
			bottom: 0;
			touch-action: none;
		}
	}
	.host {
		position: relative;
		flex: 1;
		min-height: 0;
		touch-action: none;
		overscroll-behavior: none;
	}
	.hidden {
		/* laid out while tldraw loads, so it measures its real size */
		position: absolute;
		visibility: hidden;
		inset: 0;
	}
	.readonly {
		flex: 1;
		min-width: 0;
		min-height: 0;
		overflow: auto;
		padding: 16px max(16px, env(safe-area-inset-right, 0px)) 16px 16px;
		font-family: var(--font-note);
		font-size: var(--note-size);
		line-height: 1.55;
	}
	.thumb {
		height: min(320px, 45vh);
	}
	.text {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		margin-top: 12px;
	}
	.compact .stage {
		margin-top: 0;
	}
	@media (max-width: 700px) {
		.stage {
			margin-top: 8px;
		}
	}
	.compact .readonly {
		padding: 12px 0 0;
		line-height: 1.5;
	}
</style>
