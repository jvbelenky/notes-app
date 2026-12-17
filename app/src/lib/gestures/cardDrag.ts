// The triage card under a finger or the mouse: which way it's going, how strongly
// its fate shows, and whether letting go answers.

export type Dir = 'l' | 'r' | 'u' | 'd';

/** Letting go past this distance answers (for ↑, opens the bubbles). */
export const COMMIT_PX = 100;
/** A press that never moved this far is a tap. */
export const TAP_PX = 6;
/** The stamp starts to show past this distance. */
const STAMP_FROM = 12;

export const dirOf = (dx: number, dy: number): Dir =>
	Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'l' : 'r') : dy < 0 ? 'u' : 'd';

/** 0 (no stamp) to 1 (letting go would count). */
export const stampStrength = (dist: number): number =>
	Math.min(1, Math.max(0, (dist - STAMP_FROM) / (COMMIT_PX - STAMP_FROM)));

export type Fate = {
	answer: 'snooze' | 'letGo' | 'keep' | 'tag';
	label: string;
	color: string;
	icon: string;
};

export const FATE: Record<Dir, Fate> = {
	l: { answer: 'snooze', label: 'Snooze', color: 'var(--t-purple)', icon: 'clock' },
	d: { answer: 'letGo', label: 'Let go', color: 'var(--t-red)', icon: 'archive' },
	u: { answer: 'tag', label: 'Tag', color: 'var(--t-blue)', icon: 'tag' },
	r: { answer: 'keep', label: 'Keep', color: 'var(--t-orange)', icon: 'check' }
};

/** How each answer leaves: now slides off right, snooze off left, let go sinks and fades. */
export const EXIT: Record<Dir, string> = {
	l: 'translate(-120%, 0) rotate(-14deg) scale(.9)',
	r: 'translate(120%, 0) rotate(14deg)',
	d: 'translate(0, 50%) scale(.6)',
	u: 'none'
};
