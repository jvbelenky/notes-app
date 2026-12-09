import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../state/app.svelte';
import { visibleNotes } from '../ui/noteActions';
import { sharedText, takeShare } from './share';

const q = (s: string) => sharedText(new URLSearchParams(s));

describe('sharedText', () => {
	it('takes text', () => expect(q('text=hello')).toBe('hello'));
	it('joins title and url', () =>
		expect(q('title=Page&url=https://a.b')).toBe('Page\nhttps://a.b'));
	it('drops a part already contained', () =>
		expect(q('text=see https://a.b&url=https://a.b')).toBe('see https://a.b'));
	it('is null when blank', () => expect(q('title=&text=%20')).toBeNull());
	it('is null with no params', () => expect(q('')).toBeNull());
});

describe('takeShare', () => {
	const run = (phone: boolean, view: 'notes' | 'archive' | 'trash') => {
		vi.stubGlobal('matchMedia', () => ({ matches: phone }));
		const app = new AppState();
		app.setUi('view', view);
		app.setUi('screen', 'list');
		const replaceState = vi.fn();
		takeShare(
			app,
			{ search: '?text=hi', pathname: '/', hash: '' } as Location,
			{ replaceState, state: null } as unknown as History
		);
		return { app, replaceState };
	};
	afterEach(() => vi.unstubAllGlobals());

	it('leaves Archive for the notes view, with the note in the list', () => {
		const { app } = run(true, 'archive');
		expect(app.ui.view).toBe('notes');
		expect(visibleNotes(app).map((n) => n.id)).toContain(app.ui.currentId);
	});
	it('flushes the new note at once', () => {
		const flush = vi.spyOn(AppState.prototype, 'flush');
		run(false, 'notes');
		expect(flush).toHaveBeenCalledTimes(1);
		flush.mockRestore();
	});
	it('opens the note pane on the phone only', () => {
		expect(run(true, 'notes').app.ui.screen).toBe('note');
		expect(run(false, 'notes').app.ui.screen).toBe('list');
	});
});
