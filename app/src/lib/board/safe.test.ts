import { expect, it } from 'vitest';
import { safeAsset, safeStore } from './safe';

const asset = (id: string, type: string, props: Record<string, unknown>) => ({
	id,
	typeName: 'asset',
	type,
	meta: {},
	props
});

it('keeps only images from the image store', () => {
	expect(safeAsset(asset('a', 'image', { src: 'asset:img:1' })).props.src).toBe('asset:img:1');
	for (const src of [
		'https://example.com/x.png',
		'http://x/y',
		'data:image/png;base64,AA',
		'img:1'
	])
		expect(safeAsset(asset('a', 'image', { src })).props.src, src).toBeNull();
	expect(safeAsset(asset('v', 'video', { src: 'https://x/v.mp4' })).props.src).toBeNull();
	const b = safeAsset(
		asset('b', 'bookmark', {
			src: 'https://x',
			image: 'https://x/i.png',
			favicon: 'https://x/f.ico'
		})
	);
	expect([b.props.image, b.props.favicon]).toEqual(['', '']);
});

it('drops embeds and what binds to them, and copies rather than changes', () => {
	const store = {
		'shape:e': { id: 'shape:e', typeName: 'shape', type: 'embed', props: { url: 'https://y' } },
		'shape:t': { id: 'shape:t', typeName: 'shape', type: 'text', props: {} },
		'binding:b': { id: 'binding:b', typeName: 'binding', fromId: 'shape:t', toId: 'shape:e' },
		'asset:r': asset('asset:r', 'image', { src: 'https://example.com/x.png' })
	};
	const before = JSON.stringify(store);
	const out = safeStore(store);
	expect(Object.keys(out).sort()).toEqual(['asset:r', 'shape:t']);
	expect((out['asset:r'] as { props: { src: unknown } }).props.src).toBeNull();
	expect(JSON.stringify(store)).toBe(before);
});

it('only an image-store src resolves', async () => {
	const { imageId } = await import('./safe');
	expect(imageId('asset:img:abc')).toBe('abc');
	expect(imageId('https://example.com/x.png')).toBeNull();
	expect(imageId('img:abc')).toBeNull();
	expect(imageId(null)).toBeNull();
});
