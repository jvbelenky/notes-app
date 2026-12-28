import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { app } from '../state/app.svelte';
import Toast from './Toast.svelte';
import { readImages } from './noteActions';

const ocrImage = vi.fn<(b: ArrayBuffer) => Promise<string>>();
vi.mock('../ocr', () => ({ ocrImage }));
vi.mock('../images/store', () => ({ imageBytes: async () => new ArrayBuffer(4) }));

const shown = () => document.querySelector('[role="status"]')?.textContent?.trim();

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	app.toast = null;
	ocrImage.mockReset();
});
afterEach(() => vi.useRealTimers());

it('reading shows nothing while it works, and says when no text was found', async () => {
	render(Toast);
	ocrImage.mockResolvedValue('');
	await readImages(app, ['a'], () => {});
	await vi.advanceTimersByTimeAsync(0);
	expect(shown()).toBe('No text found');
});

it('a read that fails says so', async () => {
	ocrImage.mockRejectedValue(new Error('no'));
	await readImages(app, ['a'], () => {});
	expect(app.toast).toEqual({ text: 'Could not read' });
});

it('a read with text shows no toast', async () => {
	ocrImage.mockResolvedValue('hello');
	const use = vi.fn();
	await readImages(app, ['a'], use);
	expect(use).toHaveBeenCalledWith('hello');
	expect(app.toast).toBe(null);
});

it('a toast goes after a few seconds', async () => {
	render(Toast);
	app.toast = { text: 'Not saved' };
	await vi.advanceTimersByTimeAsync(0);
	expect(shown()).toBe('Not saved');
	await vi.advanceTimersByTimeAsync(6000);
	expect(app.toast).toBe(null);
});
