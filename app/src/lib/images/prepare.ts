/** Over this, or longer than MAX_EDGE on the long edge, an image is re-encoded smaller. */
const MAX_BYTES = 1.5 * 1024 * 1024;
const MAX_EDGE = 2560;

/**
 * The bytes to store for an image: big ones re-encoded as WebP (quality 0.9) at most 2560 px
 * long, smaller ones byte for byte. What cannot be decoded here is kept as it is.
 */
export async function prepareImage(file: Blob): Promise<ArrayBuffer> {
	const bytes = await file.arrayBuffer();
	if (typeof createImageBitmap !== 'function') return bytes;
	let bitmap: ImageBitmap;
	try {
		bitmap = await createImageBitmap(file);
	} catch {
		return bytes;
	}
	try {
		const long = Math.max(bitmap.width, bitmap.height);
		if (file.size <= MAX_BYTES && long <= MAX_EDGE) return bytes;
		const scale = Math.min(1, MAX_EDGE / long);
		const w = Math.max(1, Math.round(bitmap.width * scale));
		const h = Math.max(1, Math.round(bitmap.height * scale));
		const webp = await encode(bitmap, w, h);
		return webp ? await webp.arrayBuffer() : bytes;
	} finally {
		bitmap.close();
	}
}

async function encode(bitmap: ImageBitmap, w: number, h: number): Promise<Blob | null> {
	const type = 'image/webp';
	const quality = 0.9;
	if (typeof OffscreenCanvas === 'function') {
		const c = new OffscreenCanvas(w, h);
		c.getContext('2d')?.drawImage(bitmap, 0, 0, w, h);
		return c.convertToBlob({ type, quality });
	}
	const c = document.createElement('canvas');
	c.width = w;
	c.height = h;
	c.getContext('2d')?.drawImage(bitmap, 0, 0, w, h);
	return new Promise((resolve) => c.toBlob(resolve, type, quality));
}
