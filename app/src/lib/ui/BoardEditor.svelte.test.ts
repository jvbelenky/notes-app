import { afterEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { AssetRecordType, type Editor } from 'tldraw';
import { app } from '../state/app.svelte';
import { fromPlain } from '../model/rich';
import { parseBoard, seedContent } from '../model/board';
import type { Note } from '../model/types';
import { setImageRepo } from '../images/store';
import { memoryRepo } from '../db/memory';
import BoardEditor from './BoardEditor.svelte';

const seed = (text: string) =>
	seedContent([{ kind: 'text', doc: fromPlain(text), x: 0, y: 0, w: 480 }]);

const boardNote = (content: string): Note => ({
	id: 'b1',
	type: 'whiteboard',
	content,
	title: '',
	createdAt: 0,
	editedAt: 0,
	tags: [],
	order: 1,
	archived: false,
	pinned: false,
	forClaude: false,
	trashedAt: null,
	triage: 'on',
	triageDue: 0,
	snoozeStep: 0,
	deleted: false,
	conflict: null,
	fieldTimes: {}
});

const board = () => (window as unknown as { __board?: Editor }).__board;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function opened(): Promise<Editor> {
	await expect
		.poll(() => board()?.getCurrentPageShapes().length ?? -1, { timeout: 15_000 })
		.toBeGreaterThan(-1);
	return board()!;
}

afterEach(() => {
	vi.restoreAllMocks();
	delete (window as unknown as { __board?: Editor }).__board;
});

it('seed opens without a write', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	render(BoardEditor, { note: boardNote(seed('hi')) });
	const ed = await opened();
	await expect.poll(() => ed.getCurrentPageShapes().map((s) => s.type)).toEqual(['text']);
	await sleep(700);
	expect(edit).not.toHaveBeenCalled();
});

it('a user change saves once after 500 ms', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	render(BoardEditor, { note: boardNote(seed('hi')) });
	const ed = await opened();
	ed.createShape({ type: 'geo', x: 600, y: 0, props: { w: 100, h: 80 } });
	await sleep(400);
	expect(edit).not.toHaveBeenCalled();
	// a loaded machine can be late; the wait above is what pins the 500 ms
	await expect.poll(() => edit.mock.calls.length, { timeout: 3000 }).toBe(1);
	await sleep(600);
	expect(edit).toHaveBeenCalledTimes(1);
	const [id, change] = edit.mock.calls[0];
	expect(id).toBe('b1');
	const b = parseBoard(change.content!);
	expect(b.form).toBe('doc');
	expect(b.items.map((i) => i.type).sort()).toEqual(['geo', 'text']);
});

it('external change is shown, not echoed', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	const note = $state(boardNote(seed('first')));
	render(BoardEditor, { note });
	const ed = await opened();
	await expect.poll(() => ed.getCurrentPageShapes().length).toBe(1);
	note.content = seed('other');
	await expect
		.poll(() => document.querySelector('.tl-container')?.textContent ?? '')
		.toContain('other');
	expect(document.querySelector('.tl-container')!.textContent).not.toContain('first');
	await sleep(700);
	expect(edit).not.toHaveBeenCalled();
	expect(ed.getCanUndo()).toBe(false);
});

it('leaving flushes the last change', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	const r = await render(BoardEditor, { note: boardNote(seed('hi')) });
	const ed = await opened();
	await expect.poll(() => ed.getCurrentPageShapes().length).toBe(1);
	const [s] = ed.getCurrentPageShapes();
	ed.updateShape({ id: s.id, type: s.type, x: 300, y: 200 });
	await sleep(50);
	await r.unmount();
	expect(edit).toHaveBeenCalledTimes(1);
	const moved = parseBoard(edit.mock.calls[0][1].content!).items[0];
	expect([moved.x, moved.y]).toEqual([300, 200]);
});

it('unreadable board stays read-only', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	const r = await render(BoardEditor, { note: boardNote('{"x":1}') });
	await expect.element(r.getByText('{"x":1}')).toBeVisible();
	await sleep(500);
	expect(document.querySelector('.tl-container')).toBeNull();
	expect(edit).not.toHaveBeenCalled();
});

it('newer schema stays read-only', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	// a doc as this build writes it, then claimed to come from a far newer shape schema
	const first = await render(BoardEditor, { note: boardNote(seed('later')) });
	const ed = await opened();
	ed.createShape({ type: 'geo', x: 0, y: 300, props: { w: 50, h: 50 } });
	await expect.poll(() => edit.mock.calls.length, { timeout: 2000 }).toBe(1);
	await first.unmount();
	delete (window as unknown as { __board?: Editor }).__board;
	const saved = JSON.parse(edit.mock.calls[0][1].content!);
	const seq = saved.doc.schema.sequences as Record<string, number>;
	for (const k of Object.keys(seq)) seq[k] = seq[k] + 100;
	edit.mockClear();
	const content = JSON.stringify(saved);
	const r = await render(BoardEditor, { note: boardNote(content) });
	await expect.element(r.getByRole('img', { name: 'Board' })).toBeVisible();
	await expect.element(r.getByText('later', { exact: true }).last()).toBeVisible();
	await sleep(1000);
	expect(document.querySelector('.tl-container')).toBeNull();
	expect(board()).toBeUndefined();
	expect(edit).not.toHaveBeenCalled();
});

it('pasted image is stored, not inlined', async () => {
	setImageRepo(memoryRepo());
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	render(BoardEditor, { note: boardNote(seed('pics')) });
	const ed = await opened();
	const canvas = document.createElement('canvas');
	canvas.width = 40;
	canvas.height = 30;
	canvas.getContext('2d')!.fillRect(0, 0, 40, 30);
	const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/png'));
	const file = new File([blob], 'dot.png', { type: 'image/png' });
	await ed.putExternalContent({ type: 'files', files: [file] });
	await expect
		.poll(() => edit.mock.calls.at(-1)?.[1].content ?? '', { timeout: 5000 })
		.toContain('img:');
	const content = edit.mock.calls.at(-1)![1].content!;
	expect(content).not.toContain('data:image');
	expect(
		parseBoard(content).items.some((i) => i.kind === 'image' && i.src?.startsWith('img:'))
	).toBe(true);
});

it('a seed image becomes an image shape', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	const content = seedContent([
		{ kind: 'text', doc: fromPlain('hi'), x: 0, y: 0, w: 480 },
		{ kind: 'image', src: 'img:abc', x: 520, y: 0, w: 320, h: 240 }
	]);
	await render(BoardEditor, { note: boardNote(content) });
	const ed = await opened();
	await expect
		.poll(() =>
			ed
				.getCurrentPageShapes()
				.map((s) => s.type)
				.sort()
		)
		.toEqual(['image', 'text']);
	ed.createShape({ type: 'geo', x: 0, y: 400, props: { w: 50, h: 50 } });
	await expect.poll(() => edit.mock.calls.length, { timeout: 2000 }).toBe(1);
	expect(
		parseBoard(edit.mock.calls[0][1].content!).items.find((i) => i.kind === 'image')?.src
	).toBe('img:abc');
});

it('hiding the page saves at once', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	await render(BoardEditor, { note: boardNote(seed('hi')) });
	const ed = await opened();
	ed.createShape({ type: 'geo', x: 600, y: 0, props: { w: 100, h: 80 } });
	window.dispatchEvent(new Event('pagehide'));
	expect(edit).toHaveBeenCalledTimes(1);
});

it('follows the app theme', async () => {
	vi.spyOn(app, 'editContent').mockImplementation(() => {});
	const theme = app.ui.theme;
	app.ui.theme = 'light';
	try {
		await render(BoardEditor, { note: boardNote(seed('hi')) });
		const ed = await opened();
		expect(ed.user.getIsDarkMode()).toBe(false);
		app.ui.theme = 'dark';
		await expect.poll(() => ed.user.getIsDarkMode()).toBe(true);
	} finally {
		app.ui.theme = theme;
	}
});

it('nothing from elsewhere is drawn: embeds go, remote images are emptied', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	await render(BoardEditor, { note: boardNote(seed('hi')) });
	const ed = await opened();
	ed.createShape({
		type: 'embed',
		x: 0,
		y: 300,
		props: { w: 300, h: 200, url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }
	});
	const id = AssetRecordType.createId();
	ed.createAssets([
		AssetRecordType.create({
			id,
			type: 'image',
			props: {
				name: 'x',
				src: 'https://example.com/x.png',
				w: 10,
				h: 10,
				mimeType: null,
				isAnimated: false
			}
		})
	]);
	await expect.poll(() => ed.getCurrentPageShapes().map((s) => s.type)).toEqual(['text']);
	expect(ed.getAsset(id)?.props.src).toBeNull();
	expect(await ed.resolveAssetUrl(id, { screenScale: 1 })).toBeNull();
	expect(document.querySelector('.tl-container iframe')).toBeNull();
	await expect.poll(() => edit.mock.calls.length, { timeout: 2000 }).toBeGreaterThan(0);
	expect(edit.mock.calls.at(-1)![1].content).not.toContain('example.com');
});

it('a seed image from elsewhere is left out', async () => {
	vi.spyOn(app, 'editContent').mockImplementation(() => {});
	const content = seedContent([
		{ kind: 'text', doc: fromPlain('hi'), x: 0, y: 0, w: 480 },
		{ kind: 'image', src: 'https://example.com/x.png', x: 520, y: 0, w: 320, h: 240 }
	]);
	await render(BoardEditor, { note: boardNote(content) });
	const ed = await opened();
	await sleep(300);
	expect(ed.getCurrentPageShapes().map((s) => s.type)).toEqual(['text']);
	expect(ed.getAssets()).toEqual([]);
});

it('content arriving keeps the camera', async () => {
	vi.spyOn(app, 'editContent').mockImplementation(() => {});
	const note = $state(boardNote(seed('first')));
	await render(BoardEditor, { note });
	const ed = await opened();
	ed.setCamera({ x: 123, y: 45, z: 0.5 }, { immediate: true });
	note.content = seed('other');
	await expect
		.poll(() => document.querySelector('.tl-container')?.textContent ?? '')
		.toContain('other');
	expect(ed.getCamera()).toMatchObject({ x: 123, y: 45, z: 0.5 });
});

it('a mount called off before it is ready leaves nothing behind', async () => {
	const { mountBoard } = await import('../board/editor');
	const el = document.createElement('div');
	el.style.cssText = 'width:400px;height:300px;position:relative';
	document.body.append(el);
	const ctl = new AbortController();
	const ready = mountBoard(el, {
		content: seed('x'),
		licenseKey: '',
		colorScheme: 'light',
		onChange: () => {},
		undoPast: () => false,
		onError: () => {},
		signal: ctl.signal
	});
	ctl.abort();
	await expect(ready).rejects.toBeDefined();
	await sleep(500);
	expect(el.childElementCount).toBe(0);
	el.remove();
});

it('opening a doc from another device writes nothing, and saves keep no user record', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	const first = await render(BoardEditor, { note: boardNote(seed('mine')) });
	const ed = await opened();
	ed.createShape({ type: 'geo', x: 0, y: 300, props: { w: 50, h: 50 } });
	await expect.poll(() => edit.mock.calls.length, { timeout: 2000 }).toBe(1);
	const saved = edit.mock.calls[0][1].content!;
	expect(saved).not.toContain('"typeName":"user"');
	await first.unmount();
	edit.mockClear();
	await render(BoardEditor, { note: boardNote(saved) });
	await opened();
	await sleep(1000);
	expect(edit).not.toHaveBeenCalled();
});

it('a board this build cannot read shows only its raw text', async () => {
	const r = await render(BoardEditor, { note: boardNote('{"x":1}') });
	await expect.element(r.getByText('{"x":1}')).toBeVisible();
	expect(r.container.querySelector('svg[aria-label="Board"]')).toBeNull();
	expect(r.container.textContent).not.toContain('Empty');
});
