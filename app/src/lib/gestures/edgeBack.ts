// A finger that starts at the left edge and slides right goes back, like Android's own gesture.
/** Touches starting within this many px of the left edge may go back (a board's strip matches it). */
export const EDGE = 24;
const REACH = 80;

export function edgeBack(el: HTMLElement, onback: () => void): () => void {
	let from: { x: number; y: number } | null = null;
	const start = (e: TouchEvent) => {
		const t = e.touches[0];
		from = e.touches.length === 1 && t.clientX <= EDGE ? { x: t.clientX, y: t.clientY } : null;
	};
	const end = (e: TouchEvent) => {
		const t = e.changedTouches[0];
		const f = from;
		from = null;
		if (!f || !t) return;
		const dx = t.clientX - f.x;
		const dy = t.clientY - f.y;
		if (dx >= REACH && dx > Math.abs(dy)) onback();
	};
	const cancel = () => (from = null);
	el.addEventListener('touchstart', start, { passive: true });
	el.addEventListener('touchend', end, { passive: true });
	el.addEventListener('touchcancel', cancel, { passive: true });
	return () => {
		el.removeEventListener('touchstart', start);
		el.removeEventListener('touchend', end);
		el.removeEventListener('touchcancel', cancel);
	};
}
