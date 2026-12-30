/** Over this, or longer than MAX_EDGE on the long edge, an image is re-encoded smaller. */
const MAX_BYTES = 1.5 * 1024 * 1024;
const MAX_EDGE = 2560;
const WEBP = 'image/webp';

/** How images are measured and re-encoded; the browser's unless a test says otherwise. */
export type ImageIO = {
	/** The image's size, without decoding all of it; null when it is not an image this can read. */
	measure(file: Blob): Promise<{ width: number; height: number } | null>;
	/**
	 * The image at `w`×`h` as WebP (quality 0.9), or as `as` says; whatever the browser can
	 * encode instead when it cannot.
	 */
	encode(
		file: Blob,
		w: number,
		h: number,
		as?: { type: string; quality?: number }
	): Promise<Blob | null>;
	/** Whether any of the image's pixels are not fully opaque; unknown when absent. */
	transparent?(file: Blob): Promise<boolean>;
};

/**
 * The bytes to store for an image: big ones re-encoded as WebP (quality 0.9) at most 2560 px
 * long, smaller ones byte for byte. What cannot be measured here is kept as it is, and so is
 * one this browser cannot make WebP of unless it must be made shorter. `bytes` are the file's,
 * when already read.
 */
export async function prepareImage(
	file: Blob,
	bytes?: ArrayBuffer,
	io: ImageIO = browserIO
): Promise<ArrayBuffer> {
	const original = () => bytes ?? file.arrayBuffer();
	const size = await io.measure(file).catch(() => null);
	if (!size) return original();
	const long = Math.max(size.width, size.height);
	if (file.size <= MAX_BYTES && long <= MAX_EDGE) return original();
	const scale = Math.min(1, MAX_EDGE / long);
	const w = Math.max(1, Math.round(size.width * scale));
	const h = Math.max(1, Math.round(size.height * scale));
	const out = await io.encode(file, w, h).catch(() => null);
	if (!out || (out.type !== WEBP && long <= MAX_EDGE)) return original();
	return out.arrayBuffer();
}

export const browserIO: ImageIO = {
	measure: (file) =>
		new Promise((resolve) => {
			if (typeof Image !== 'function') return resolve(null);
			// loading reads the size; the pixels are only decoded when drawn
			const img = new Image();
			const url = URL.createObjectURL(file);
			const done = (size: { width: number; height: number } | null) => {
				URL.revokeObjectURL(url);
				resolve(size);
			};
			img.onload = () => done({ width: img.naturalWidth, height: img.naturalHeight });
			img.onerror = () => done(null);
			img.src = url;
		}),
	async encode(file, w, h, as = { type: WEBP, quality: 0.9 }) {
		// scaled while decoding, so a huge photo never sits in memory at full size
		const bitmap = await createImageBitmap(file, {
			resizeWidth: w,
			resizeHeight: h,
			resizeQuality: 'high',
			imageOrientation: 'from-image'
		}).catch(() => createImageBitmap(file, { imageOrientation: 'from-image' }));
		try {
			if (typeof OffscreenCanvas === 'function') {
				const c = new OffscreenCanvas(w, h);
				c.getContext('2d')?.drawImage(bitmap, 0, 0, w, h);
				return await c.convertToBlob(as);
			}
			const c = document.createElement('canvas');
			c.width = w;
			c.height = h;
			c.getContext('2d')?.drawImage(bitmap, 0, 0, w, h);
			return await new Promise<Blob | null>((resolve) => c.toBlob(resolve, as.type, as.quality));
		} finally {
			bitmap.close();
		}
	},
	async transparent(file) {
		// a small copy shows whether any pixel lets the background through
		const bitmap = await createImageBitmap(file, { resizeWidth: 256, resizeQuality: 'low' });
		try {
			const { width: w, height: h } = bitmap;
			const ctx =
				typeof OffscreenCanvas === 'function'
					? new OffscreenCanvas(w, h).getContext('2d')
					: Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext(
							'2d'
						);
			if (!ctx) return false;
			ctx.drawImage(bitmap, 0, 0);
			const px = ctx.getImageData(0, 0, w, h).data;
			for (let i = 3; i < px.length; i += 4) if (px[i] < 255) return true;
			return false;
		} finally {
			bitmap.close();
		}
	}
};
