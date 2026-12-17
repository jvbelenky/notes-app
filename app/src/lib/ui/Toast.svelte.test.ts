import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { app } from '../state/app.svelte';
import Toast from './Toast.svelte';
import { readImages } from './noteActions';

const ocrImage = vi.fn<(b: ArrayBuffer) => Promise<string>>();
vi.mock('../ocr', () => ({ ocrImage }));
vi.mock('../images/store', () => ({ imageBytes: async () => new ArrayBuffer(4) }));

/** An OCR that answers `text` once `answer` is called. */
function pending(text: string) {
	let answer = () => {};
	ocrImage.mockImplementation(() => new Promise<string>((r) => (answer = () => r(text))));
	return () => answer();
}

/** Until the OCR has been asked (loading it takes real time). */
async function asked() {
	while (!ocrImage.mock.calls.length) await new Promise(requestAnimationFrame);
}

const shown = () => document.querySelector('[role="status"]')?.textContent?.trim();

// loaded before the clock is faked, so reading starts at once
beforeAll(() => import('../ocr'));
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	app.toast = null;
	ocrImage.mockReset();
});
afterEach(() => vi.useRealTimers());

it('Reading… stays up through a long read, then the result shows', async () => {
	render(Toast);
	const answer = pending('');
	const done = readImages(app, ['a'], () => {});
	await asked();
	await vi.advanceTimersByTimeAsync(7000);
	expect(shown()).toBe('Reading…');
	answer();
	await done;
	await vi.advanceTimersByTimeAsync(0);
	expect(shown()).toBe('No text found');
});

it('a result still shows after the Reading… toast went away', async () => {
	ocrImage.mockRejectedValue(new Error('no'));
	const done = readImages(app, ['a'], () => {});
	app.toast = null;
	await done;
	expect(app.toast).toEqual({ text: 'Could not read' });
});

it('a newer toast stays', async () => {
	const answer = pending('');
	const done = readImages(app, ['a'], () => {});
	await asked();
	app.toast = { text: 'Copied' };
	answer();
	await done;
	expect(app.toast).toEqual({ text: 'Copied' });
});
