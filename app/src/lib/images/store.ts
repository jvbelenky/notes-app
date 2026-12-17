// Images on this device, by id; a note refers to one as `img:<id>`.
import type { Repo } from '../db/idb';
import { prepareImage } from './prepare';

let repo: Repo | null = null;
const urls = new Map<string, string>();
const arrived = new Set<(id: string) => void>();
// one add at a time, so the same image added twice at once is still stored once
let adding: Promise<unknown> = Promise.resolve();

/** Where images are kept: the repo the app runs on. */
export function setImageRepo(r: Repo): void {
	repo = r;
}

function stored(): Repo {
	if (!repo) throw new Error('Not saved');
	return repo;
}

const hex = (buf: ArrayBuffer) =>
	[...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Stores the image and returns its id; the same image added before keeps its id. */
export function addImage(file: Blob): Promise<string> {
	const next = adding.then(async () => {
		const r = stored();
		const bytes = await file.arrayBuffer();
		const hash = hex(await crypto.subtle.digest('SHA-256', bytes));
		const known = await r.imageByHash(hash);
		if (known) return known.id;
		const id = crypto.randomUUID();
		await r.putImage({ id, hash, bytes: await prepareImage(file, bytes), uploaded: false });
		return id;
	});
	adding = next.catch(() => {});
	return next;
}

/** Stores each image in turn: the ids of those stored, and whether every one was. */
export async function storeImages(files: Blob[]): Promise<{ ids: string[]; saved: boolean }> {
	const ids: string[] = [];
	let saved = true;
	for (const f of files) {
		try {
			ids.push(await addImage(f));
		} catch {
			saved = false;
		}
	}
	return { ids, saved };
}

/** A URL that shows the image, or null when it is not on this device (yet). */
export async function imageUrl(id: string): Promise<string | null> {
	const known = urls.get(id);
	if (known) return known;
	const img = await repo?.getImage(id);
	if (!img) return null;
	const url = urls.get(id) ?? URL.createObjectURL(new Blob([img.bytes]));
	urls.set(id, url);
	return url;
}

/** The image's bytes, or null when it is not on this device (yet). */
export async function imageBytes(id: string): Promise<ArrayBuffer | null> {
	return (await repo?.getImage(id))?.bytes ?? null;
}

/** Calls `fn` with each image id that lands on this device from elsewhere. */
export function onImageArrived(fn: (id: string) => void): () => void {
	arrived.add(fn);
	return () => arrived.delete(fn);
}

/** An image fetched from elsewhere is stored now: whatever waits for it can show it. */
export function imageArrived(id: string): void {
	for (const fn of [...arrived]) fn(id);
}

/** The image files a paste or drop carries; none when it carries text (an office app's copy). */
export function imageFiles(data: DataTransfer | null): File[] {
	if (!data || data.getData('text/plain')) return [];
	// an SVG is a document, not a picture this app can store and show
	return [...data.files].filter((f) => f.type.startsWith('image/') && f.type !== 'image/svg+xml');
}
