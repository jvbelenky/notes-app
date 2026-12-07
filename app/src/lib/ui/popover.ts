import { pushKeyLayer } from '../keys';

/** Positions a menu under its button and closes it on Esc, outside press, or Ctrl+N. */
export function popover(menu: HTMLElement, anchor: HTMLElement, onclose: () => void): () => void {
	const r = anchor.getBoundingClientRect();
	menu.style.top = r.bottom + 6 + 'px';
	menu.style.left =
		Math.max(8, Math.min(r.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8)) + 'px';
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
