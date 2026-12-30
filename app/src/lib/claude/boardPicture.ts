import { licenseFor } from '../board/license';
import type { Note } from '../model/types';
import { app } from '../state/app.svelte';
import { getEditor } from '../ui/editorHandle';
import { CLAUDE_EDGE } from './images';

const KEY = import.meta.env.PUBLIC_TLDRAW_LICENSE_KEY || undefined;
/** How long a board out of sight may take to load before its picture is given up on. */
const MOUNT_MS = 20_000;

/**
 * A picture of every shape on a board, long side at most 1568 px: the open board's own when it
 * is this one, else one made from the note on a board mounted out of sight for it. Null for an
 * empty board; throws when no picture can be made (then none should go without it).
 */
export async function boardPicture(note: Note): Promise<Blob | null> {
	const open = getEditor();
	if (open?.kind === 'board' && open.noteId === note.id && open.exportPng)
		return open.exportPng(CLAUDE_EDGE);
	const { state, key } = licenseFor(KEY, window.location);
	// tldraw would stop drawing: no picture this device can make
	if (state === 'missing') throw new Error('tldraw license key missing');
	const { mountBoard, pagePng } = await import('../board/editor');
	const el = document.createElement('div');
	el.setAttribute('aria-hidden', 'true');
	el.inert = true;
	// laid out (tldraw measures it) but off the screen, and never in the way
	el.style.cssText =
		'position:fixed;left:-10000px;top:0;width:1200px;height:900px;pointer-events:none;';
	document.body.append(el);
	let mount: Awaited<ReturnType<typeof mountBoard>> | null = null;
	try {
		mount = await mountBoard(el, {
			content: note.content,
			licenseKey: key,
			// tldraw's colour scheme preference is shared with any board open in the app
			colorScheme: app.ui.theme,
			onChange: () => {},
			undoPast: () => false,
			onError: () => {},
			signal: AbortSignal.timeout(MOUNT_MS)
		});
		return await pagePng(mount.editor, CLAUDE_EDGE);
	} finally {
		mount?.destroy();
		el.remove();
	}
}
