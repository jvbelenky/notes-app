// Text out of an image: Windows' own OCR in the desktop app, Tesseract (fetched on first use)
// in the browser.
import { isDesktop } from '../desktop';

type Stub = (bytes: ArrayBuffer) => Promise<string>;

/** The text in the image, its lines joined by `\n`; '' when there is none. */
export async function ocrImage(bytes: ArrayBuffer): Promise<string> {
	// e2e: dev builds only
	const stub = import.meta.env.DEV
		? (globalThis as { window?: { __ocrStub?: Stub } }).window?.__ocrStub
		: undefined;
	const text = stub
		? await stub(bytes)
		: isDesktop()
			? await (await import('@tauri-apps/api/core')).invoke<string>('ocr', new Uint8Array(bytes))
			: await (await import('./tesseract')).recognize(bytes);
	return text
		.split(/\r?\n/)
		.map((l) => l.trim())
		.join('\n')
		.trim();
}
