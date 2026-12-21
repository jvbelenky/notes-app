import type { AppState } from './state/app.svelte';
import { getEditor } from './ui/editorHandle';
import { isPhone, newNote, noteOnScreen, stepOn, toggleArchive } from './ui/noteActions';

type Layer = (e: KeyboardEvent) => boolean;

const layers: Layer[] = [];

/** Layers run newest-first, before global shortcuts; returning true consumes the event. */
export function pushKeyLayer(handler: Layer): () => void {
	layers.push(handler);
	return () => {
		const i = layers.lastIndexOf(handler);
		if (i >= 0) layers.splice(i, 1);
	};
}

/** Opens find (and replace) on the open note. */
export function openFind(replace: boolean): void {
	window.dispatchEvent(new CustomEvent('notes:find', { detail: { replace } }));
}

/** A field that takes its own keys: a text field, or anywhere inside a board. */
function inTextField(t: EventTarget | null): boolean {
	const el = t as HTMLElement | null;
	return (
		!!el &&
		(el.isContentEditable ||
			['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) ||
			!!el.closest?.('[data-board]'))
	);
}

export function installShortcuts(app: AppState): () => void {
	const onKey = (e: KeyboardEvent) => {
		for (let i = layers.length - 1; i >= 0; i--) {
			if (layers[i](e)) {
				e.preventDefault();
				return;
			}
		}
		const mod = e.ctrlKey || e.metaKey;
		const k = e.key.toLowerCase();
		const id = app.ui.currentId;
		const run = (f: () => void) => {
			e.preventDefault();
			f();
		};
		if (mod && !e.altKey && e.key === '\\') run(() => app.setUi('railHidden', !app.ui.railHidden));
		else if (mod !== e.altKey && !e.shiftKey && ['n', 'e', 'd'].includes(k)) {
			if (k === 'n') run(() => newNote(app));
			else if (!id || !noteOnScreen(app.ui.screen, isPhone())) return;
			else if (k === 'e') run(() => toggleArchive(app, id));
			else if (k === 'd') run(() => stepOn(app, id));
		} else if (mod && !e.altKey && !e.shiftKey && (k === 'f' || k === 'h')) {
			// the browser's own find, except in an open plain or rich note
			const ed = getEditor();
			if (!id || !noteOnScreen(app.ui.screen, isPhone()) || ed?.noteId !== id) return;
			if (ed.kind === 'board') return;
			run(() => openFind(k === 'h'));
		} else if (
			mod &&
			!e.altKey &&
			['z', 'y'].includes(k) &&
			!inTextField(e.target) &&
			// already a board's undo (its Undo can take the board itself away, and the target with it)
			!e.defaultPrevented
		) {
			run(() => (k === 'y' || e.shiftKey ? app.redo() : app.undo()));
		} else if (e.key === 'F2') {
			run(() => {
				const ask = new CustomEvent('notes:rename', { detail: { id, handled: false } });
				window.dispatchEvent(ask);
				if (ask.detail.handled) return;
				const t = document.querySelector<HTMLInputElement>('[data-title]');
				t?.focus();
				t?.select();
			});
		}
	};
	window.addEventListener('keydown', onKey);
	return () => window.removeEventListener('keydown', onKey);
}
