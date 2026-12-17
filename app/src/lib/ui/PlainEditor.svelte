<script lang="ts">
	import type { Snippet } from 'svelte';
	import { app } from '../state/app.svelte';
	import type { Note } from '../model/types';
	import { convertContent, promotesAt } from '../model/convert';
	import { imageNode, parseDoc } from '../model/rich';
	import { imageFiles, storeImages } from '../images/store';
	import { looksLikeCode } from '../model/code';
	import {
		findMatches,
		firstFrom,
		mapThroughEdit,
		replaceAllText,
		type FindOptions,
		type Match
	} from '../model/find';
	import { continueList, toggleCheck, type Edit } from '../model/lists';
	import { openUrl, urlAt } from '../links';
	import { isPhone } from './noteActions';
	import LinkChip from './LinkChip.svelte';
	import {
		getEditor,
		setEditor,
		setPendingCaret,
		takePendingCaret,
		type EditorHandle
	} from './editorHandle';

	/** `top`: shown above the text. */
	let {
		note,
		compact = false,
		top,
		lead
	}: { note: Note; compact?: boolean; top?: Snippet; lead?: Snippet } = $props();

	const MAX_DRAWN = 1000;

	const code = $derived(note.type === 'plain' && looksLikeCode(note.content));
	let chip = $state<{ id: string; url: string; x: number; y: number } | null>(null);

	// find: the matches are drawn on a copy of the text behind the (transparent) textarea
	let query = $state<{ q: string; o: FindOptions } | null>(null);
	// where the current match is (or the first after it, once the text has changed)
	let curAt = $state<number | null>(null);
	// hears how many matches there are, as they are drawn
	let counted: ((n: number) => void) | null = null;
	let focused = $state(false);
	// a replace is not typing: it never turns the note rich
	let replacing = false;
	const hits = $derived(query ? findMatches(note.content, query.q, query.o) : []);
	const cur = $derived(curAt === null ? -1 : firstFrom(hits, curAt));
	let area: HTMLTextAreaElement | undefined;
	let backdrop = $state<HTMLDivElement>();
	let box = $state({ top: 0, left: 0, width: 0, height: 0 });
	let frame = 0;
	let reveal = false;

	function measure() {
		if (!area) return;
		const { offsetTop: top, offsetLeft: left, clientWidth: width, clientHeight: height } = area;
		box = { top, left, width, height };
	}

	function syncScroll() {
		if (!area || !backdrop) return;
		backdrop.scrollTop = area.scrollTop;
		backdrop.scrollLeft = area.scrollLeft;
	}

	/** Draws the matches at the next frame, once however many edits come before it. */
	function schedule() {
		frame ||= requestAnimationFrame(() => {
			frame = 0;
			draw();
		});
	}

	$effect(() => {
		void [note.content, query, curAt, focused];
		if (query) schedule();
	});

	$effect(() => () => cancelAnimationFrame(frame));

	function draw() {
		if (!query || !backdrop) return;
		const text = note.content;
		counted?.(hits.length);
		// while typing, too many matches to draw at every keystroke are not drawn at all
		if (!hits.length || (focused && hits.length > MAX_DRAWN)) {
			backdrop.replaceChildren();
			return;
		}
		const nodes: Node[] = [];
		let at = 0;
		hits.forEach((h, i) => {
			const m = document.createElement('mark');
			m.dataset.findHit = '';
			if (i === cur) m.dataset.findCur = '';
			m.textContent = text.slice(h.from, h.to);
			nodes.push(document.createTextNode(text.slice(at, h.from)), m);
			at = h.to;
		});
		// a last empty line is a line in a textarea, but not in a div
		nodes.push(document.createTextNode(text.slice(at) + ' '));
		backdrop.replaceChildren(...nodes);
		syncScroll();
		if (reveal) scrollToCurrent();
		reveal = false;
	}

	function scrollToCurrent() {
		const m = backdrop?.querySelector<HTMLElement>('[data-find-cur]');
		if (!area || !m) return;
		if (compact) {
			const { scrollTop, clientHeight } = area;
			if (m.offsetTop >= scrollTop && m.offsetTop + m.offsetHeight <= scrollTop + clientHeight)
				return;
			area.scrollTop = m.offsetTop - clientHeight / 3;
			syncScroll();
			return;
		}
		// the page scrolls, under the find bar
		const page = area.closest<HTMLElement>('.plain');
		if (!page) return;
		const r = m.getBoundingClientRect();
		const p = page.getBoundingClientRect();
		const head = page.querySelector<HTMLElement>('.head')?.offsetHeight ?? 0;
		if (r.top >= p.top + head && r.bottom <= p.bottom) return;
		page.scrollTop += r.top - p.top - p.height / 3;
	}

	/** Selects match `i` and scrolls the page (or, in the compact editor, the textarea) to it, leaving the focus where it is. */
	function select(i: number) {
		const h: Match | undefined = hits[i];
		if (!area || !h) return;
		curAt = h.from;
		area.setSelectionRange(h.from, h.to);
		reveal = true;
		schedule();
	}

	/** A replace or a cleanup, as one undo step. */
	function replace(el: HTMLTextAreaElement, e: Edit) {
		replacing = true;
		try {
			apply(el, e);
		} finally {
			replacing = false;
		}
	}

	/** A page-scrolled textarea is as tall as its text. */
	function fit() {
		if (!area || compact) return;
		// measuring collapses the page for a moment: keep the view where it was
		const page = area.closest<HTMLElement>('.plain');
		const at = page?.scrollTop ?? 0;
		area.style.height = 'auto';
		area.style.height = `${area.scrollHeight}px`;
		if (page && page.scrollTop !== at) page.scrollTop = at;
		measure();
	}

	$effect(() => {
		void note.content;
		fit();
	});

	function register(el: HTMLTextAreaElement, noteId: string) {
		area = el;
		query = null;
		curAt = null;
		measure();
		const resized = new ResizeObserver(() => {
			fit();
			measure();
		});
		resized.observe(el);
		const handle: EditorHandle = {
			noteId,
			kind: 'plain',
			focus: () => el.focus(),
			selectionText: () => el.value.slice(el.selectionStart, el.selectionEnd),
			scrollToHeading: () => {},
			transform: ({ fn }) => {
				const all = el.selectionStart === el.selectionEnd;
				const from = all ? 0 : el.selectionStart;
				const to = all ? el.value.length : el.selectionEnd;
				const text = el.value.slice(from, to);
				const insert = fn(text);
				// a cleanup is not typing either
				if (insert !== text) replace(el, { from, to, insert });
				else el.focus();
			},
			find: (q, o, onCount, sel = true) => {
				query = { q, o };
				curAt = null;
				counted = onCount ?? null;
				const found = findMatches(el.value, q, o);
				const i = firstFrom(found, el.selectionStart);
				if (i >= 0 && sel) select(i);
				else if (i >= 0) curAt = found[i].from;
				return found.length > 0;
			},
			findStep: (dir) => {
				const n = hits.length;
				if (n) select(cur < 0 ? (dir > 0 ? 0 : n - 1) : (cur + dir + n) % n);
			},
			replaceOne: (r) => {
				const h = hits[cur];
				if (!h) return;
				replace(el, { from: h.from, to: h.to, insert: r });
				curAt = h.from + r.length;
				select(cur);
			},
			replaceAll: (r) => {
				if (!query || !hits.length) return;
				const from = hits[0].from;
				const to = hits[hits.length - 1].to;
				const { q, o } = query;
				// the view stays where it was
				const page = compact ? el : (el.closest<HTMLElement>('.plain') ?? el);
				const { scrollTop } = page;
				replace(el, { from, to, insert: replaceAllText(el.value.slice(from, to), q, r, o) });
				page.scrollTop = scrollTop;
				syncScroll();
				curAt = null;
			},
			endFind: () => {
				query = null;
				curAt = null;
				counted = null;
			},
			insertBelowImage: () => {}
		};
		setEditor(handle);
		const line = takePendingCaret(noteId);
		if (line !== null) {
			// back from a promotion: the caret goes to the end of the line it was on
			const lines = el.value.split('\n').slice(0, line + 1);
			const end = lines.join('\n').length;
			el.focus();
			el.setSelectionRange(end, end);
		} else if (compact) {
			el.focus();
			el.setSelectionRange(el.value.length, el.value.length);
		}
		return {
			destroy: () => {
				resized.disconnect();
				if (area === el) area = undefined;
				if (getEditor() === handle) setEditor(null);
			}
		};
	}

	function input(e: Event & { currentTarget: HTMLTextAreaElement }) {
		chip = null;
		if (note.type !== 'plain') return;
		const el = e.currentTarget;
		const prev = note.content;
		app.editContent(note.id, { content: el.value });
		if (curAt !== null) curAt = mapThroughEdit(curAt, prev, el.value);
		// one space from turning rich: fetch the rich editor now, so it is there when it does
		if (/(^|\n)#{1,3}$/.test(el.value.slice(0, el.selectionStart)))
			import('../rich/editor').catch(() => {});
		if (replacing || !(e instanceof InputEvent)) return;
		const line = promotesAt(el.value, el.selectionStart, e.inputType, e.data);
		if (line === null) return;
		setPendingCaret(note.id, line);
		app.convert(note.id, 'rich');
	}

	/** Applies an edit as one undo step; where the browser will not, the text is set directly. */
	function apply(el: HTMLTextAreaElement, e: Edit) {
		el.focus();
		el.setSelectionRange(e.from, e.to);
		const done = e.insert
			? document.execCommand('insertText', false, e.insert)
			: document.execCommand('delete');
		if (done) return;
		el.setRangeText(e.insert, e.from, e.to, 'end');
		el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
	}

	/** Enter continues a list; Ctrl+Enter ticks the caret's line. */
	function keydown(e: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) {
		const el = e.currentTarget;
		if (e.key !== 'Enter' || e.isComposing || el.readOnly || note.type !== 'plain') return;
		if (e.ctrlKey || e.metaKey) {
			if (e.altKey || e.shiftKey) return;
			e.preventDefault();
			apply(el, toggleCheck(el.value, el.selectionStart));
			return;
		}
		if (e.altKey || e.shiftKey || el.selectionStart !== el.selectionEnd) return;
		const edit = continueList(el.value, el.selectionStart);
		if (!edit) return;
		e.preventDefault();
		apply(el, edit);
	}

	/** Ctrl+click follows the link under the caret; on the phone, a tap on one offers to. */
	function click(e: MouseEvent & { currentTarget: HTMLTextAreaElement }) {
		const el = e.currentTarget;
		if (el.selectionStart !== el.selectionEnd) return;
		const url = urlAt(el.value, el.selectionStart);
		if (!url) return;
		if (e.ctrlKey || e.metaKey) {
			e.preventDefault();
			void openUrl(url);
		} else if (isPhone()) chip = { id: note.id, url, x: e.clientX, y: e.clientY };
	}

	/** A pasted image makes the note rich, with the image after the caret's line. */
	async function paste(e: ClipboardEvent & { currentTarget: HTMLTextAreaElement }) {
		if (note.type !== 'plain') return;
		const files = imageFiles(e.clipboardData);
		if (!files.length) return;
		e.preventDefault();
		const id = note.id;
		const el = e.currentTarget;
		const line = el.value.slice(0, el.selectionStart).split('\n').length - 1;
		const { ids, saved } = await storeImages(files);
		const n = app.noteSnapshot(id);
		if (ids.length && n?.type === 'plain') {
			const doc = parseDoc(convertContent(n, 'rich').content);
			doc.content?.splice(line + 1, 0, ...ids.map(imageNode));
			setPendingCaret(id, line);
			app.convert(id, 'rich', { content: JSON.stringify(doc) });
		}
		// after the conversion's own toast: this one matters more
		if (!saved) app.toast = { text: 'Not saved' };
	}
</script>

{#key note.id}
	<div class="plain" class:compact class:flow={!compact}>
		{#if top}<div class="head">{@render top()}</div>{/if}
		{@render lead?.()}
		<div class="field">
			{#if query}
				<div
					class="text backdrop"
					class:compact
					class:code
					aria-hidden="true"
					bind:this={backdrop}
					style:top="{box.top}px"
					style:left="{box.left}px"
					style:width="{box.width}px"
					style:height="{box.height}px"
				></div>
			{/if}
			<textarea
				data-editor
				class="text"
				class:compact
				class:code
				class:flow={!compact}
				aria-label="Note"
				spellcheck="true"
				value={note.content}
				readonly={note.type !== 'plain'}
				use:register={note.id}
				oninput={input}
				onpaste={paste}
				onclick={click}
				onkeydown={keydown}
				onscroll={syncScroll}
				onfocus={() => (focused = true)}
				onblur={() => (focused = false)}
			></textarea>
		</div>
	</div>
	{#if chip && chip.id === note.id}
		<LinkChip url={chip.url} x={chip.x} y={chip.y} onclose={() => (chip = null)} />
	{/if}
{/key}

<style>
	.plain,
	.field {
		flex: 1;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.field {
		position: relative;
	}
	/* the page scrolls as one, title first; the textarea is as tall as its text */
	.plain.flow {
		overflow: auto;
	}
	.head {
		position: sticky;
		top: 0;
		z-index: 2;
		flex: none;
	}
	.field {
		flex: 1 0 auto;
	}
	textarea.flow {
		flex: 1 0 auto;
		overflow: hidden;
	}
	/* the textarea and the copy behind it lay the text out alike */
	.text {
		margin: 0;
		border: 0;
		padding: 16px max(16px, env(safe-area-inset-right, 0px)) 16px 16px;
		font-family: var(--font-note);
		font-size: var(--note-size);
		font-weight: normal;
		font-style: normal;
		line-height: 1.55;
		letter-spacing: normal;
		word-spacing: normal;
		text-indent: 0;
		text-transform: none;
		text-align: start;
		tab-size: 8;
		white-space: pre-wrap;
		overflow-wrap: break-word;
	}
	textarea {
		position: relative;
		z-index: 1;
		flex: 1;
		min-height: 0;
		outline: none;
		resize: none;
		background: transparent;
	}
	.backdrop {
		position: absolute;
		box-sizing: border-box;
		overflow: hidden;
		color: transparent;
		pointer-events: none;
	}
	.code {
		font-family: var(--font-mono);
	}
	.text.compact {
		font-size: var(--note-size, 15px);
		line-height: 1.5;
		color: var(--fg);
		overflow: auto;
		padding: 0;
	}
	@media (max-width: 700px) {
		.text.compact {
			font-size: 17px;
		}
	}
	/* after .text.compact, which would show the copy's text and scroll it */
	.backdrop.compact {
		color: transparent;
		overflow: hidden;
	}
</style>
