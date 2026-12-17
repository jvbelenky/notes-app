<script lang="ts">
	import type { Editor } from '@tiptap/core';
	import { popover } from './popover';
	import { ICON } from './icons';
	import { app } from '../state/app.svelte';
	import LinkPop from './LinkPop.svelte';
	import { linkHref } from '../links';

	let {
		editor,
		tick,
		linking = $bindable(false)
	}: { editor: Editor; tick: number; linking?: boolean } = $props();

	type Style = { label: string; active: () => boolean; run: () => void };
	const chain = () => editor.chain().focus();
	const STYLES: Style[] = [
		{
			label: 'Normal',
			active: () => editor.isActive('paragraph'),
			run: () => chain().setParagraph().run()
		},
		...([1, 2, 3] as const).map((level): Style => ({
			label: `Heading ${level}`,
			active: () => editor.isActive('heading', { level }),
			run: () => chain().setHeading({ level }).run()
		})),
		{
			label: 'Code block',
			active: () => editor.isActive('codeBlock'),
			run: () => chain().setCodeBlock().run()
		}
	];

	type Btn = { name: string; icon: string; active?: () => boolean; run: () => void };
	const MARKS: Btn[] = [
		{
			name: 'Bold',
			icon: ICON.bold,
			active: () => editor.isActive('bold'),
			run: () => chain().toggleBold().run()
		},
		{
			name: 'Italic',
			icon: ICON.italic,
			active: () => editor.isActive('italic'),
			run: () => chain().toggleItalic().run()
		},
		{
			name: 'Strikethrough',
			icon: ICON.strike,
			active: () => editor.isActive('strike'),
			run: () => chain().toggleStrike().run()
		},
		{
			name: 'Code',
			icon: ICON.code,
			active: () => editor.isActive('code'),
			run: () => chain().toggleCode().run()
		}
	];
	const BLOCKS: Btn[] = [
		{
			name: 'Quote',
			icon: ICON.quote,
			active: () => editor.isActive('blockquote'),
			run: () => chain().toggleBlockquote().run()
		},
		{
			name: 'Bulleted list',
			icon: ICON.bullets,
			active: () => editor.isActive('bulletList'),
			run: () => chain().toggleBulletList().run()
		},
		{
			name: 'Numbered list',
			icon: ICON.numbers,
			active: () => editor.isActive('orderedList'),
			run: () => chain().toggleOrderedList().run()
		},
		{ name: 'Divider', icon: ICON.divider, run: () => chain().setHorizontalRule().run() }
	];

	// every transaction bumps `tick`, so these re-read the selection
	const on = $derived.by(() => {
		void tick;
		return {
			style: STYLES.map((s) => s.active()),
			marks: MARKS.map((b) => b.active!()),
			blocks: BLOCKS.map((b) => b.active?.() ?? false),
			link: editor.isActive('link'),
			footnote: editor.can().insertFootnote(),
			undo: editor.can().undo(),
			redo: editor.can().redo()
		};
	});
	const styleLabel = $derived(STYLES[on.style.indexOf(true)]?.label ?? 'Normal');

	let menuOpen = $state(false);
	let styleBtn = $state<HTMLElement>();
	let linkBtn = $state<HTMLElement>();
	let picker = $state<HTMLInputElement>();

	async function pickImages(e: Event & { currentTarget: HTMLInputElement }) {
		const input = e.currentTarget;
		const files = [...(input.files ?? [])];
		input.value = '';
		const { insertImages } = await import('../rich/editor');
		if (!(await insertImages(editor, files))) app.toast = { text: 'Not saved' };
	}

	function menu(el: HTMLElement) {
		const off = popover(el, styleBtn!, () => (menuOpen = false));
		// the menu opens rightward from the style button, which sits at the bar's left end
		const r = styleBtn!.getBoundingClientRect();
		el.style.left = Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8)) + 'px';
		return { destroy: off };
	}

	function pick(s: Style) {
		menuOpen = false;
		s.run();
	}

	function applyLink(url: string) {
		linking = false;
		const href = linkHref(url);
		if (!href) chain().extendMarkRange('link').unsetLink().run();
		else if (editor.state.selection.empty && !editor.isActive('link'))
			chain()
				.insertContent({
					type: 'text',
					text: url.trim(),
					marks: [{ type: 'link', attrs: { href } }]
				})
				.run();
		else chain().extendMarkRange('link').setLink({ href }).run();
	}

	function closeLink() {
		linking = false;
		editor.commands.focus();
	}
</script>

<!-- pressing a button keeps the caret (and selection) in the note; the strip around the bar is
     solid, so text never scrolls through above it -->
<div class="tb-wrap">
	<div
		class="tb"
		role="toolbar"
		aria-label="Formatting"
		tabindex="-1"
		onmousedown={(e) => e.preventDefault()}
	>
		<button
			class="style"
			bind:this={styleBtn}
			aria-label="Text style"
			aria-haspopup="menu"
			aria-expanded={menuOpen}
			onclick={() => (menuOpen = !menuOpen)}
		>
			<span>{styleLabel}</span><span class="chev">&#9662;</span>
		</button>
		<span class="sep"></span>
		{#each MARKS as b, i (b.name)}
			<button
				class="b"
				class:on={on.marks[i]}
				aria-label={b.name}
				aria-pressed={on.marks[i]}
				onclick={b.run}>{@html b.icon}</button
			>
		{/each}
		<span class="sep"></span>
		<button
			class="b"
			class:on={on.link}
			bind:this={linkBtn}
			aria-label="Link"
			title="Link (Ctrl+K)"
			aria-pressed={on.link}
			onclick={() => (linking = !linking)}>{@html ICON.link}</button
		>
		<button class="b" aria-label="Image" onclick={() => picker?.click()}>{@html ICON.image}</button>
		<input
			bind:this={picker}
			type="file"
			accept="image/*"
			multiple
			hidden
			tabindex="-1"
			onchange={pickImages}
		/>
		<button
			class="b fn"
			aria-label="Footnote"
			disabled={!on.footnote}
			onclick={() => chain().insertFootnote().run()}>&sup1;</button
		>
		<span class="sep"></span>
		{#each BLOCKS as b, i (b.name)}
			<button
				class="b"
				class:on={on.blocks[i]}
				aria-label={b.name}
				aria-pressed={b.active ? on.blocks[i] : undefined}
				onclick={b.run}>{@html b.icon}</button
			>
		{/each}
		<span class="spacer"></span>
		<button class="b" aria-label="Undo" disabled={!on.undo} onclick={() => chain().undo().run()}
			>{@html ICON.undo}</button
		>
		<button class="b" aria-label="Redo" disabled={!on.redo} onclick={() => chain().redo().run()}
			>{@html ICON.redo}</button
		>
	</div>
</div>

{#if menuOpen}
	<div class="pop" role="menu" aria-label="Text style" use:menu>
		{#each STYLES as s, i (s.label)}
			<button
				class="opt"
				class:on={on.style[i]}
				role="menuitemradio"
				aria-checked={on.style[i]}
				onclick={() => pick(s)}>{s.label}</button
			>
		{/each}
	</div>
{/if}

{#if linking && linkBtn}
	<LinkPop
		anchor={linkBtn}
		value={(editor.getAttributes('link').href as string | undefined) ?? ''}
		onapply={applyLink}
		onclose={closeLink}
	/>
{/if}

<style>
	.tb-wrap {
		position: sticky;
		top: 0;
		z-index: 2;
		flex: none;
		padding: 8px 12px 0;
		background: var(--bg);
	}
	.tb {
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 4px;
		border-radius: 10px;
		background: var(--rail);
		border: 1px solid var(--line);
		overflow-x: auto;
		scrollbar-width: none;
		flex: none;
	}
	.b,
	.style {
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		border: 0;
		border-radius: 7px;
		padding: 6px;
		background: transparent;
		color: var(--soft);
	}
	.style {
		padding: 5px 8px;
		font-size: 13px;
	}
	.chev {
		font-size: 10px;
		color: var(--muted);
	}
	.b:hover,
	.style:hover {
		background: var(--hover);
		color: var(--fg);
	}
	.b.on {
		background: var(--panel);
		color: var(--accent);
		box-shadow:
			0 1px 2px rgba(0, 0, 0, 0.12),
			0 0 0 1px var(--line);
	}
	.fn {
		width: 28px;
		justify-content: center;
		font-size: 15px;
		line-height: 16px;
	}
	.b:disabled {
		opacity: 0.4;
		pointer-events: none;
	}
	.sep {
		flex: none;
		width: 1px;
		height: 18px;
		margin: 0 4px;
		background: var(--line);
	}
	.spacer {
		flex: 1;
		min-width: 8px;
	}
	.pop {
		position: fixed;
		z-index: 40;
		display: flex;
		flex-direction: column;
		min-width: 150px;
		background: var(--panel);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: 0 8px 28px rgba(0, 0, 0, 0.14);
		padding: 6px;
		font-size: 13px;
	}
	.opt {
		border: 0;
		background: transparent;
		text-align: left;
		padding: 6px;
		border-radius: 5px;
		color: var(--fg);
	}
	.opt:hover {
		background: var(--hover);
	}
	.opt.on {
		font-weight: 650;
	}
</style>
