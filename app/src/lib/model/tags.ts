import type { Tag } from './types';

export const PALETTE = [
	'blue',
	'purple',
	'cyan',
	'orange',
	'pink',
	'green',
	'red',
	'yellow',
	'gray'
] as const;

/** An order after every tag. */
export const lastOrder = (tags: Tag[]): number =>
	tags.reduce((m, t) => Math.max(m, t.order + 1), 0);

export function nextColor(tags: Tag[]): string {
	const used = new Set(tags.map((t) => t.color));
	const free = PALETTE.slice(0, 8).find((c) => !used.has(c));
	return free ?? PALETTE[tags.length % 8];
}

export function cssColor(color: string): string {
	return color.startsWith('#') ? color : `var(--t-${color})`;
}
