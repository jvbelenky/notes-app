import { imageBytes } from './store';

export type Sizes = (id: string) => { w: number; h: number } | undefined;

/** The natural sizes of those images that are on this device; the others are left out. */
export async function naturalSizes(ids: string[]): Promise<Sizes> {
	const known = new Map<string, { w: number; h: number }>();
	await Promise.all(
		ids.map(async (id) => {
			try {
				const bytes = await imageBytes(id);
				if (!bytes) return;
				const bmp = await createImageBitmap(new Blob([bytes]));
				known.set(id, { w: bmp.width, h: bmp.height });
				bmp.close();
			} catch {
				// not decodable here: it keeps the default shape
			}
		})
	);
	return (id) => known.get(id);
}
