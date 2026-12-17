// Tesseract in the browser, from this site's /ocr/ (scripts/ocr-assets.mjs): no CDN.
import { createWorker, type Worker } from 'tesseract.js';

/** Longest a start may take (it downloads the language data the first time). */
const START_MS = 60_000;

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
	const timer = setTimeout(() => fail(new Error('OCR did not start')), START_MS);
	const w = Promise.race([made, failed]).finally(() => clearTimeout(timer));
	worker = w;
	w.catch(() => {
		if (worker === w) worker = null;
		// one that starts after all is not kept
		made.then((late) => late.terminate()).catch(() => {});
	});
	return w;
}

export async function recognize(bytes: ArrayBuffer): Promise<string> {
	const w = await ready();
	const { data } = await w.recognize(new Blob([bytes]));
	return data.text;
}
