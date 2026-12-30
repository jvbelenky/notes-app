import { describe, expect, it, vi } from 'vitest';
import type { ImageIO } from '../images/prepare';
import { claudeImage } from './images';

const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const WEBP = [...'RIFF']
	.map((c) => c.charCodeAt(0))
	.concat(
		[0, 0, 0, 0],
		[...'WEBP'].map((c) => c.charCodeAt(0))
	);
const file = (head: number[]) => Uint8Array.from([...head, 1, 2, 3]).buffer;

function io(width: number, height: number, transparent = false) {
	return {
		measure: vi.fn(async () => ({ width, height })),
		encode: vi.fn(
			async (_f: Blob, _w: number, _h: number, as?: { type: string; quality?: number }) =>
				new Blob([new Uint8Array([9, 9])], { type: as?.type ?? 'image/webp' })
		),
		transparent: vi.fn(async () => transparent)
	} satisfies ImageIO;
}

describe('claudeImage', () => {
	it('downscales to 1568 on the long side', async () => {
		const fake = io(4000, 3000);
		const out = await claudeImage(file(JPEG), fake);
		expect(fake.encode).toHaveBeenCalledWith(expect.any(Blob), 1568, 1176, {
			type: 'image/jpeg',
			quality: 0.85
		});
		expect(out.type).toBe('image/jpeg');
		expect(new Uint8Array(out.bytes)).toEqual(new Uint8Array([9, 9]));
	});

	it('keeps small images as they are', async () => {
		const fake = io(800, 600);
		const bytes = file(PNG);
		const out = await claudeImage(bytes, fake);
		expect(fake.encode).not.toHaveBeenCalled();
		expect(out).toEqual({ bytes, type: 'image/png' });
	});

	it('a picture with transparency goes as PNG, one without as JPEG', async () => {
		const clear = io(1000, 3000, true);
		expect((await claudeImage(file(WEBP), clear)).type).toBe('image/png');
		expect(clear.encode).toHaveBeenCalledWith(expect.any(Blob), 523, 1568, { type: 'image/png' });
		const opaque = io(500, 500, false);
		expect((await claudeImage(file(WEBP), opaque)).type).toBe('image/jpeg');
	});

	it('an image that cannot be measured does not go, whatever it is', async () => {
		const blind: ImageIO = { measure: async () => null, encode: async () => null };
		await expect(claudeImage(file(JPEG), blind)).rejects.toThrow();
		const failing: ImageIO = {
			measure: async () => {
				throw new Error('no decoder');
			},
			encode: async () => null
		};
		await expect(claudeImage(file(PNG), failing)).rejects.toThrow();
		await expect(claudeImage(file(WEBP), blind)).rejects.toThrow();
		await expect(claudeImage(file([1, 2, 3]), blind)).rejects.toThrow();
	});

	it('can be asked for a PNG', async () => {
		const fake = io(100, 100);
		const out = await claudeImage(file(JPEG), fake, 'image/png');
		expect(out.type).toBe('image/png');
		expect(fake.encode).toHaveBeenCalledWith(expect.any(Blob), 100, 100, { type: 'image/png' });
	});
});
