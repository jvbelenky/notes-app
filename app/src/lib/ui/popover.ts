import { pushKeyLayer } from '../keys';

/**
 * Positions a menu under its button (over it, when there is no room below) and closes it on
 * Esc, outside press, or Ctrl+N.
 */
export function popover(
	menu: HTMLElement,
	anchor: HTMLElement,
	onclose: () => void,
	/** `start`: lined up with the anchor's left edge rather than its right. */
	align: 'end' | 'start' = 'end'
): () => void {
	const r = anchor.getBoundingClientRect();
	const below =
		r.bottom + 6 + menu.offsetHeight <= innerHeight - 8 || r.top < innerHeight - r.bottom;
	if (!below) menu.style.maxHeight = r.top - 14 + 'px';
	menu.style.top = (below ? r.bottom + 6 : r.top - 6 - menu.offsetHeight) + 'px';
	const left = align === 'start' ? r.left : r.right - menu.offsetWidth;
	menu.style.left = Math.max(8, Math.min(left, innerWidth - menu.offsetWidth - 8)) + 'px';
	const off = pushKeyLayer((e) => {
		if (e.key !== 'Escape') return false;
		onclose();
		return true;
	});
	const away = (e: PointerEvent) => {
		const t = e.target as Node;
		if (!menu.contains(t) && !anchor.contains(t)) onclose();
	};
	window.addEventListener('pointerdown', away);
	window.addEventListener('notes:closepops', onclose);
	return () => {
		off();
		window.removeEventListener('pointerdown', away);
		window.removeEventListener('notes:closepops', onclose);
	};
}
