import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { fromPlain } from '../model/rich';
import { seedContent } from '../model/board';
import BoardThumb from './BoardThumb.svelte';

it('draws cards and images at their places', async () => {
	const content = seedContent([
		{ kind: 'text', doc: fromPlain('plan'), x: 0, y: 0, w: 480 },
		{ kind: 'image', src: 'img:nope', x: 520, y: 0, w: 320, h: 240 }
	]);
	const r = await render(BoardThumb, { content });
	const svg = r.container.querySelector('svg[aria-label="Board"]')!;
	expect(svg.getAttribute('role')).toBe('img');
	const cards = svg.querySelectorAll('rect[data-card]');
	expect(cards).toHaveLength(1);
	expect(svg.textContent).toContain('plan');
	// the image isn't on this device: a grey rect stands in, to the right of the card
	const img = svg.querySelector('[data-image]')!;
	expect(Number(img.getAttribute('x'))).toBeGreaterThan(
		Number(cards[0].getAttribute('x')) + Number(cards[0].getAttribute('width'))
	);
	expect(svg.querySelector('image')).toBeNull();
});

it('empty board', async () => {
	const r = await render(BoardThumb, { content: seedContent([]) });
	await expect.element(r.getByText('Empty')).toBeVisible();
});
