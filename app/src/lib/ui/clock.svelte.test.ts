import { expect, it } from 'vitest';
import { clock } from './clock.svelte';

it('the clock catches up when the app comes back into view', () => {
	clock.now = 0;
	document.dispatchEvent(new Event('visibilitychange'));
	expect(document.visibilityState).toBe('visible');
	expect(clock.now).toBeGreaterThan(Date.now() - 1000);
});
