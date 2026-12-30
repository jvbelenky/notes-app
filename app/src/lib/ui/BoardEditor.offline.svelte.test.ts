import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { fromPlain } from '../model/rich';
import { seedContent } from '../model/board';
import type { Note } from '../model/types';
import BoardEditor from './BoardEditor.svelte';

// the editor's chunk can't be fetched (offline, or a deploy replaced it)
vi.mock('../board/editor', () => {
	throw new Error('chunk failed');
});

const note: Note = {
	id: 'b1',
	type: 'whiteboard',
	content: seedContent([{ kind: 'text', doc: fromPlain('still here'), x: 0, y: 0, w: 480 }]),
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
};

it('a board whose editor cannot load stays read-only', async () => {
	render(BoardEditor, { note });
	await expect.element(page.getByText('still here').last()).toBeVisible();
	await new Promise((r) => setTimeout(r, 500));
	await expect.element(page.getByText('still here').last()).toBeVisible();
});
