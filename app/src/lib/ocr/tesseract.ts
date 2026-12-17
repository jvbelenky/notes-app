// Tesseract in the browser, from this site's /ocr/ (scripts/ocr-assets.mjs): no CDN.
import { createWorker, type Worker } from 'tesseract.js';

let worker: Promise<Worker> | null = null;

/** One worker, made on first use and kept. */
function ready(): Promise<Worker> {
	worker ??= createWorker('eng', undefined, {
		workerPath: '/ocr/worker.min.js',
		corePath: '/ocr/',
		langPath: '/ocr/',
		gzip: false,
		// the service worker keeps the files; no second copy in IndexedDB
		cacheMethod: 'none',
		workerBlobURL: false
	}).catch((e: unknown) => {
		worker = null;
		throw e;
	});
	return worker;
}

export async function recognize(bytes: ArrayBuffer): Promise<string> {
	const w = await ready();
	const { data } = await w.recognize(new Blob([bytes]));
	return data.text;
}
