import type { AppState } from '../state/app.svelte';
import { openNote } from '../ui/noteActions';

const KEYS = ['title', 'text', 'url'] as const;

export function sharedText(params: URLSearchParams): string | null {
	const kept: string[] = [];
	for (const k of KEYS) {
		const part = (params.get(k) ?? '').trim();
		if (part && !kept.some((p) => p.includes(part))) kept.push(part);
	}
	return kept.length ? kept.join('\n') : null;
}

export function takeShare(app: AppState, loc: Location, history: History): void {
	const params = new URLSearchParams(loc.search);
	const text = sharedText(params);
	if (text === null) return;
	app.setUi('view', 'notes');
	const n = app.createNote();
	app.editContent(n.id, { content: text });
	openNote(app, n.id);
	// The share params are stripped below, so write now: a fast reload must not lose the text.
	void app.flush();
	for (const k of KEYS) params.delete(k);
	const q = params.toString();
	history.replaceState(history.state, '', loc.pathname + (q ? '?' + q : '') + loc.hash);
}
