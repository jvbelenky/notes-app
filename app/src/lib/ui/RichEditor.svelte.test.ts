import { afterEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { app } from '../state/app.svelte';
import { textOf } from '../model/rich';
import type { Note } from '../model/types';
import RichEditor from './RichEditor.svelte';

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
