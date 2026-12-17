import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Opts = { errorHandler?: (e: unknown) => void };
const recognize = vi.fn(async () => ({ data: { text: 'hi' } }));
const terminate = vi.fn(async () => {});
const createWorker = vi.fn<(l: string, o: unknown, opts: Opts) => Promise<unknown>>();
vi.mock('tesseract.js', () => ({ createWorker }));

const bytes = new ArrayBuffer(2);

describe('tesseract', () => {
	beforeEach(() => {
		vi.resetModules();
		createWorker.mockReset();
		recognize.mockClear();
	});
	afterEach(() => vi.useRealTimers());

	it('makes one worker and keeps it', async () => {
		createWorker.mockResolvedValue({ recognize, terminate });
		const { recognize: read } = await import('./tesseract');
		expect(await read(bytes)).toBe('hi');
		expect(await read(bytes)).toBe('hi');
		expect(createWorker).toHaveBeenCalledTimes(1);
		expect(recognize).toHaveBeenCalledTimes(2);
	});

	it('a failed start rejects, and the next read starts afresh', async () => {
		// tesseract reports a failed language load only to errorHandler; createWorker never settles
		createWorker.mockImplementationOnce((_l, _o, opts) => {
			queueMicrotask(() => opts.errorHandler?.('network error'));
			return new Promise(() => {});
		});
		createWorker.mockResolvedValueOnce({ recognize, terminate });
		const { recognize: read } = await import('./tesseract');
		await expect(read(bytes)).rejects.toBe('network error');
		expect(await read(bytes)).toBe('hi');
		expect(createWorker).toHaveBeenCalledTimes(2);
	});

	it('a start that stalls gives up', async () => {
		vi.useFakeTimers();
		createWorker.mockReturnValueOnce(new Promise(() => {}));
		const { recognize: read } = await import('./tesseract');
		const r = read(bytes);
		const caught = expect(r).rejects.toThrow();
		await vi.advanceTimersByTimeAsync(60_000);
		await caught;
	});

	it('a worker that starts after giving up is let go', async () => {
		vi.useFakeTimers();
		let started: (w: unknown) => void = () => {};
		createWorker.mockReturnValueOnce(new Promise((r) => (started = r)));
		const { recognize: read } = await import('./tesseract');
		const caught = expect(read(bytes)).rejects.toThrow();
		await vi.advanceTimersByTimeAsync(60_000);
		await caught;
		started({ recognize, terminate });
		await vi.advanceTimersByTimeAsync(0);
		expect(terminate).toHaveBeenCalled();
	});

	it('a read that hangs fails, and the next read starts afresh', async () => {
		vi.useFakeTimers();
		const hung = { recognize: vi.fn(() => new Promise(() => {})), terminate };
		createWorker.mockResolvedValueOnce(hung);
		createWorker.mockResolvedValueOnce({ recognize, terminate });
		terminate.mockClear();
		const { recognize: read } = await import('./tesseract');
		const caught = expect(read(bytes)).rejects.toThrow();
		await vi.advanceTimersByTimeAsync(60_000);
		await caught;
		expect(terminate).toHaveBeenCalled();
		expect(await read(bytes)).toBe('hi');
		expect(createWorker).toHaveBeenCalledTimes(2);
	});

	it('a failed read starts afresh next time', async () => {
		const bad = { recognize: vi.fn(async () => Promise.reject('bad image')), terminate };
		createWorker.mockResolvedValueOnce(bad);
		createWorker.mockResolvedValueOnce({ recognize, terminate });
		const { recognize: read } = await import('./tesseract');
		await expect(read(bytes)).rejects.toBe('bad image');
		expect(await read(bytes)).toBe('hi');
		expect(createWorker).toHaveBeenCalledTimes(2);
	});

	it('a JPEG is read upright, as its EXIF turns it; anything else as it is', async () => {
		createWorker.mockResolvedValue({ recognize, terminate });
		const png = new Blob(['upright']);
		const close = vi.fn();
		const bitmap = vi.fn(async () => ({ width: 3, height: 2, close }));
		const drawImage = vi.fn();
		vi.stubGlobal('createImageBitmap', bitmap);
		vi.stubGlobal(
			'OffscreenCanvas',
			class {
				constructor(
					public width: number,
					public height: number
				) {}
				getContext = () => ({ drawImage });
				convertToBlob = async () => png;
			}
		);
		try {
			const { recognize: read } = await import('./tesseract');
			const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0]).buffer;
			expect(await read(jpeg)).toBe('hi');
			expect(bitmap).toHaveBeenCalledWith(expect.any(Blob), { imageOrientation: 'from-image' });
			expect(recognize).toHaveBeenLastCalledWith(png);
			expect(close).toHaveBeenCalled();
			bitmap.mockClear();
			await read(bytes);
			expect(bitmap).not.toHaveBeenCalled();
			expect(recognize).not.toHaveBeenLastCalledWith(png);
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
