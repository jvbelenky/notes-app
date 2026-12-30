import { afterEach, expect, it } from 'vitest';
import { fromPlain } from '../model/rich';
import { seedContent, type SeedItem } from '../model/board';
import type { Note } from '../model/types';
import { setEditor, type EditorHandle } from '../ui/editorHandle';
import { boardPicture } from './boardPicture';

const boardNote = (content: string, id = 'b1'): Note => ({
	id,
	type: 'whiteboard',
	content,
	title: '',
	createdAt: 0,
	editedAt: 0,
	tags: [],
	order: 1,
	archived: false,
	pinned: false,
	forClaude: true,
	trashedAt: null,
	triage: 'on',
	triageDue: 0,
	snoozeStep: 0,
	deleted: false,
	conflict: null,
	fieldTimes: {}
});

const text = (t: string, x: number, y: number): SeedItem => ({
	kind: 'text',
	doc: fromPlain(t),
	x,
	y,
	w: 300
});

const size = async (b: Blob) => {
	const bmp = await createImageBitmap(b);
	return { w: bmp.width, h: bmp.height };
};

afterEach(() => setEditor(null));

it('exports a picture of a closed board', { timeout: 30_000 }, async () => {
	const before = document.body.childElementCount;
	const pic = await boardPicture(boardNote(seedContent([text('hello', 0, 0)])));
	expect(pic?.type).toBe('image/png');
	const { w, h } = await size(pic!);
	expect(w).toBeGreaterThan(0);
	expect(h).toBeGreaterThan(0);
	// nothing left behind, nothing focused
	expect(document.body.childElementCount).toBe(before);
	expect(document.activeElement).toBe(document.body);
});

it('empty board gives null', { timeout: 30_000 }, async () => {
	expect(await boardPicture(boardNote(seedContent([])))).toBeNull();
});

it('picture is at most 1568 px long', { timeout: 30_000 }, async () => {
	const wide = seedContent([text('left', 0, 0), text('right', 6000, 0), text('low', 0, 1200)]);
	const { w, h } = await size((await boardPicture(boardNote(wide)))!);
	expect(Math.max(w, h)).toBeLessThanOrEqual(1568);
	expect(Math.max(w, h)).toBeGreaterThan(1400);
});

it("an open board's own export is used", async () => {
	const own = new Blob([new Uint8Array([1])], { type: 'image/png' });
	const asked: unknown[] = [];
	setEditor({
		noteId: 'b1',
		kind: 'board',
		exportPng: async (max?: number) => {
			asked.push(max);
			return own;
		}
	} as unknown as EditorHandle);
	expect(await boardPicture(boardNote(seedContent([text('x', 0, 0)])))).toBe(own);
	expect(asked).toEqual([1568]);
});

it('an unreadable board throws and leaves nothing behind', { timeout: 30_000 }, async () => {
	const before = document.body.childElementCount;
	await expect(boardPicture(boardNote('{"board":1,"doc":'))).rejects.toThrow();
	expect(document.body.childElementCount).toBe(before);
});
