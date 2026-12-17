import { describe, expect, it } from 'vitest';
import { prepareImage, type ImageIO } from './prepare';

const MB = 1024 * 1024;
const original = (size: number) => new Blob([new Uint8Array(size)], { type: 'image/jpeg' });

/** Measures as `w`×`h`; encodes as `type`, recording the size asked for. */
function io(w: number, h: number, type = 'image/webp') {
	const asked: [number, number][] = [];
	const fake: ImageIO = {
		measure: async () => ({ width: w, height: h }),
		encode: async (_f, ew, eh) => {
			asked.push([ew, eh]);
			return new Blob([new Uint8Array(3)], { type });
		}
	};
	return { fake, asked };
}

describe('prepareImage', () => {
	it('keeps a small image byte for byte', async () => {
		const { fake, asked } = io(2560, 1000);
		const out = await prepareImage(original(1000), undefined, fake);
		expect(out.byteLength).toBe(1000);
		expect(asked).toEqual([]);
	});

	it('shrinks a long image to 2560 px as WebP', async () => {
		const { fake, asked } = io(5120, 1000);
		const out = await prepareImage(original(1000), undefined, fake);
		expect(out.byteLength).toBe(3);
		expect(asked).toEqual([[2560, 500]]);
	});

	it('re-encodes a heavy image at its size', async () => {
		const { fake, asked } = io(2000, 1000);
		const out = await prepareImage(original(2 * MB), undefined, fake);
		expect(out.byteLength).toBe(3);
		expect(asked).toEqual([[2000, 1000]]);
	});

	it('without WebP, a heavy image within 2560 px stays as it was', async () => {
		const { fake } = io(2000, 1000, 'image/png');
		const out = await prepareImage(original(2 * MB), undefined, fake);
		expect(out.byteLength).toBe(2 * MB);
	});

	it('without WebP, a long image is still shrunk', async () => {
		const { fake, asked } = io(1000, 6000, 'image/png');
		const out = await prepareImage(original(2 * MB), undefined, fake);
		expect(out.byteLength).toBe(3);
		expect(asked).toEqual([[427, 2560]]);
	});

	it('keeps what it cannot measure', async () => {
		const out = await prepareImage(original(2 * MB), undefined, {
			measure: async () => null,
			encode: async () => null
		});
		expect(out.byteLength).toBe(2 * MB);
	});
});
