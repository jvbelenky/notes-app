// Text out of an image: Windows' own OCR in the desktop app, Tesseract (fetched on first use)
// in the browser.
import { isDesktop } from '../desktop';
import { within } from './within';

/** Longest Windows may take over one image. */
const READ_MS = 60_000;

type Stub = (bytes: ArrayBuffer) => Promise<string>;

async function read(bytes: ArrayBuffer): Promise<string> {
	// e2e: dev builds only
	const stub = import.meta.env.DEV
		? (globalThis as { window?: { __ocrStub?: Stub } }).window?.__ocrStub
		: undefined;
	if (stub) return stub(bytes);
	if (isDesktop()) {
		const { invoke } = await import('@tauri-apps/api/core');
		return within(invoke<string>('ocr', new Uint8Array(bytes)), READ_MS, 'OCR took too long');
	}
	// tesseract.ts bounds its own start and each read
	return (await import('./tesseract')).recognize(bytes);
}

/** The text in the image, its lines joined by `\n`; '' when there is none. */
export async function ocrImage(bytes: ArrayBuffer): Promise<string> {
	return (await read(bytes))
		.split(/\r?\n/)
		.map((l) => l.trim())
		.join('\n')
		.trim();
}
