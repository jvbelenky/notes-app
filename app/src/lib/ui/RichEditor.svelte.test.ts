import { afterEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { app } from '../state/app.svelte';
import { textOf } from '../model/text';
import type { Note } from '../model/types';
import RichEditor from './RichEditor.svelte';
import { setPendingCaret, takePendingCaret } from './editorHandle';

const doc = (text: string) =>
	JSON.stringify({
		type: 'doc',
		content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : undefined }]
	});

const richNote = (content: string): Note => ({
	id: 'r1',
	type: 'rich',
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

const editor = () => page.getByRole('textbox', { name: 'Note' });

afterEach(() => vi.restoreAllMocks());

it('typing emits JSON', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	render(RichEditor, { note: richNote(doc('')) });
	await expect.element(editor()).toBeVisible();
	await editor().click();
	await userEvent.keyboard('hi');
	await expect.poll(() => edit.mock.calls.length).toBeGreaterThan(0);
	const [id, change] = edit.mock.calls.at(-1)!;
	expect(id).toBe('r1');
	expect(textOf({ type: 'rich', content: change.content! })).toBe('hi');
});

it('external change is shown, not echoed', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	const note = $state(richNote(doc('first')));
	render(RichEditor, { note });
	await expect.element(editor()).toHaveTextContent('first');
	note.content = doc('other');
	await expect.element(editor()).toHaveTextContent('other');
	expect(edit).not.toHaveBeenCalled();
});

const headingDoc = JSON.stringify({
	type: 'doc',
	content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] }]
});
const settle = () => new Promise((r) => setTimeout(r, 150));

it('opening is not an edit, and the next keystroke saves the whole doc', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	render(RichEditor, { note: richNote(headingDoc) });
	await expect.element(editor()).toHaveTextContent('Title');
	await editor().click();
	await userEvent.keyboard('{ArrowLeft}');
	await settle();
	expect(edit).not.toHaveBeenCalled();
	await userEvent.keyboard('x');
	await expect.poll(() => edit.mock.calls.length).toBeGreaterThan(0);
	const saved = JSON.parse(edit.mock.calls.at(-1)![1].content!);
	expect(saved.content.map((b: { type: string }) => b.type)).toEqual(['heading', 'paragraph']);
});

it('the compact editor takes the caret without an edit', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	render(RichEditor, { note: richNote(headingDoc), compact: true });
	await expect.element(editor()).toHaveFocus();
	await settle();
	expect(edit).not.toHaveBeenCalled();
});

it('content that is not a doc stays read-only text', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	await import('../rich/editor');
	render(RichEditor, { note: richNote('not json') });
	await expect.element(page.getByText('not json')).toBeVisible();
	await settle();
	expect(document.querySelector('[contenteditable="true"], textarea')).toBe(null);
	await page.getByText('not json').click();
	await userEvent.keyboard('typed');
	await settle();
	expect(edit).not.toHaveBeenCalled();
	await expect.element(page.getByText('not json')).toBeVisible();
});

it('typing over everything keeps formatting but not a link', async () => {
	const edit = vi.spyOn(app, 'editContent').mockImplementation(() => {});
	const linked = JSON.stringify({
		type: 'doc',
		content: [
			{
				type: 'paragraph',
				content: [
					{
						type: 'text',
						text: 'site',
						marks: [{ type: 'bold' }, { type: 'link', attrs: { href: 'https://x.y' } }]
					}
				]
			}
		]
	});
	render(RichEditor, { note: richNote(linked) });
	await expect.element(editor()).toHaveTextContent('site');
	await editor().click();
	await userEvent.keyboard('{Control>}a{/Control}new');
	await expect.element(editor()).toHaveTextContent('new');
	const saved = edit.mock.calls.at(-1)![1].content!;
	expect(saved).toContain('"bold"');
	expect(saved).not.toContain('"link"');
});

it('a promotion caret is not left behind when the editor cannot open', async () => {
	setPendingCaret('r1', 0);
	render(RichEditor, { note: richNote('not a doc') });
	await import('../rich/editor');
	await new Promise((r) => setTimeout(r, 50));
	expect(takePendingCaret('r1')).toBe(null);
});
