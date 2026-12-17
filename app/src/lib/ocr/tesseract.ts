// Tesseract in the browser, from this site's /ocr/ (scripts/ocr-assets.mjs): no CDN.
import { createWorker, type Worker } from 'tesseract.js';
import { within } from './within';

/** Longest a start may take (it downloads the language data the first time). */
const START_MS = 60_000;
/** Longest one image's read may take. */
const READ_MS = 60_000;

let worker: Promise<Worker> | null = null;

/** One worker, made on first use and kept; a start that fails or stalls is dropped for a fresh one. */
function ready(): Promise<Worker> {
	if (worker) return worker;
	// tesseract reports a failed start (the language data not fetched) only to errorHandler:
	// createWorker itself then never settles
	let fail: (e: unknown) => void = () => {};
	const failed = new Promise<never>((_, reject) => (fail = reject));
	// after the start, errorHandler also hears each failed read, which its own promise reports
	failed.catch(() => {});
	const made = createWorker('eng', undefined, {
		workerPath: '/ocr/worker.min.js',
		corePath: '/ocr/',
		langPath: '/ocr/',
		gzip: false,
		// the service worker keeps the files; no second copy in IndexedDB
		cacheMethod: 'none',
		workerBlobURL: false,
		errorHandler: (e: unknown) => fail(e)
	});
	const w = within(Promise.race([made, failed]), START_MS, 'OCR did not start');
	worker = w;
	w.catch(() => {
		if (worker === w) worker = null;
		// one that starts after all is not kept
		made.then((late) => late.terminate()).catch(() => {});
	});
	return w;
}

/**
 * The image to read: a JPEG drawn upright as its EXIF turns it (Tesseract ignores EXIF, and a
 * photo is kept byte for byte), as PNG; anything else as it is.
 */
async function upright(bytes: ArrayBuffer): Promise<Blob> {
	const blob = new Blob([bytes]);
	const head = new Uint8Array(bytes, 0, Math.min(3, bytes.byteLength));
	if (head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) return blob;
	if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') return blob;
	try {
		const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
		try {
			const c = new OffscreenCanvas(bitmap.width, bitmap.height);
			c.getContext('2d')?.drawImage(bitmap, 0, 0);
			return await c.convertToBlob({ type: 'image/png' });
		} finally {
			bitmap.close();
		}
	} catch {
		return blob;
	}
}

export async function recognize(bytes: ArrayBuffer): Promise<string> {
	const using = ready();
	const w = await using;
	try {
		const image = await upright(bytes);
		const { data } = await within(w.recognize(image), READ_MS, 'OCR took too long');
		return data.text;
	} catch (e) {
		// a worker that failed or hung may be wedged: the next read starts a fresh one
		if (worker === using) worker = null;
		w.terminate().catch(() => {});
		throw e;
	}
}
