// Nothing on a board loads from outside the app: images come only from the image store, and
// shapes that would fetch or frame another site are left out. Pure, so it runs without tldraw.

/** How a board's doc holds image `<id>` from the image store (tldraw only takes some schemes). */
export const IMG = 'asset:img:';

type Rec = { id: string; typeName?: string; type?: string; props?: Record<string, unknown> };

/** The image-store id an asset src names, or null for anything else. */
export function imageId(src: unknown): string | null {
	return typeof src === 'string' && src.startsWith(IMG) && src.length > IMG.length
		? src.slice(IMG.length)
		: null;
}

/** The asset with every URL that isn't the image store's emptied; a copy when anything changes. */
export function safeAsset<T extends Rec>(a: T): T {
	const props = a.props ?? {};
	if (a.type === 'bookmark') {
		if (!props.image && !props.favicon) return a;
		return { ...a, props: { ...props, image: '', favicon: '' } };
	}
	if (!('src' in props) || props.src === null || imageId(props.src)) return a;
	return { ...a, props: { ...props, src: null } };
}

/** Shapes that show another site in a frame. */
export const REMOTE_SHAPES: ReadonlySet<string> = new Set(['embed']);

/** A copy of a doc's records that loads nothing from elsewhere (the stored doc is untouched). */
export function safeStore(store: Record<string, unknown>): Record<string, unknown> {
	const dropped = new Set<string>();
	for (const [k, r] of Object.entries(store)) {
		const rec = r as Rec;
		if (rec?.typeName === 'shape' && REMOTE_SHAPES.has(rec.type ?? '')) dropped.add(k);
	}
	const out: Record<string, unknown> = {};
	for (const [k, r] of Object.entries(store)) {
		if (dropped.has(k)) continue;
		const rec = r as Rec & { fromId?: string; toId?: string };
		if (
			rec?.typeName === 'binding' &&
			(dropped.has(rec.fromId ?? '') || dropped.has(rec.toId ?? ''))
		)
			continue;
		out[k] = rec?.typeName === 'asset' ? safeAsset(rec) : r;
	}
	return out;
}
