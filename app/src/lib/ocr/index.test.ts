import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
const recognize = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('./tesseract', () => ({ recognize }));

const { ocrImage } = await import('./index');

const bytes = new Uint8Array([1, 2, 3]).buffer;

describe('ocrImage', () => {
	beforeEach(() => {
		invoke.mockReset();
		recognize.mockReset();
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it('desktop uses the command', async () => {
		vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
		invoke.mockResolvedValue('from windows');
		expect(await ocrImage(bytes)).toBe('from windows');
		expect(invoke).toHaveBeenCalledWith('ocr', new Uint8Array([1, 2, 3]));
		expect(recognize).not.toHaveBeenCalled();
	});

	it('web uses tesseract', async () => {
		vi.stubGlobal('window', {});
		recognize.mockResolvedValue('from tesseract');
		expect(await ocrImage(bytes)).toBe('from tesseract');
		expect(await ocrImage(bytes)).toBe('from tesseract');
		expect(recognize).toHaveBeenCalledTimes(2);
		expect(recognize).toHaveBeenCalledWith(bytes);
		expect(invoke).not.toHaveBeenCalled();
	});

	it('trims and joins', async () => {
		vi.stubGlobal('window', {});
		recognize.mockResolvedValue('\n  first line  \r\nsecond\n\n');
		expect(await ocrImage(bytes)).toBe('first line\nsecond');
	});

	it('a desktop read that hangs fails', async () => {
		vi.useFakeTimers();
		vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
		invoke.mockReturnValue(new Promise(() => {}));
		const caught = expect(ocrImage(bytes)).rejects.toThrow();
		await vi.advanceTimersByTimeAsync(60_000);
		await caught;
	});
});
