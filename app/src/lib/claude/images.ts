import { browserIO, type ImageIO } from '../images/prepare';
import type { ClaudeImageType } from '../sync/client';

export type { ClaudeImageType };

/** The longest side Claude gains anything from. */
export const CLAUDE_EDGE = 1568;
const QUALITY = 0.85;

const starts = (b: Uint8Array, at: number, sig: number[] | string) =>
	[...(typeof sig === 'string' ? [...sig].map((c) => c.charCodeAt(0)) : sig)].every(
		(x, i) => b[at + i] === x
	);

/** What the bytes are, by their first few. */
function sniff(bytes: ArrayBuffer): string | null {
	const b = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength));
	if (starts(b, 0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
	if (starts(b, 0, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
	if (starts(b, 0, 'GIF8')) return 'image/gif';
	if (starts(b, 0, 'RIFF') && starts(b, 8, 'WEBP')) return 'image/webp';
	return null;
}

const sendable = (t: string | null): t is ClaudeImageType =>
	t === 'image/jpeg' || t === 'image/png';

/**
 * An image as Claude is sent it: at most 1568 px on the long side, PNG if it has transparency
 * (or `as` says so), else JPEG at quality 0.85. A JPEG or PNG small enough goes byte for byte.
 * Throws when it cannot be made into one, or its size cannot be measured.
 */
export async function claudeImage(
	bytes: ArrayBuffer,
	io: ImageIO = browserIO,
	as?: ClaudeImageType
): Promise<{ bytes: ArrayBuffer; type: ClaudeImageType }> {
	const kind = sniff(bytes);
	if (!kind) throw new Error('not an image');
	const file = new Blob([bytes], { type: kind });
	const size = await io.measure(file).catch(() => null);
	// not measured: it may be past the cap, so it does not go
	if (!size) throw new Error('not an image this browser can read');
	const fits = Math.max(size.width, size.height) <= CLAUDE_EDGE;
	if (fits && sendable(kind) && (!as || as === kind)) return { bytes, type: kind };
	const type: ClaudeImageType =
		as ??
		(kind === 'image/jpeg'
			? 'image/jpeg'
			: ((await io.transparent?.(file).catch(() => true)) ?? true)
				? 'image/png'
				: 'image/jpeg');
	const scale = Math.min(1, CLAUDE_EDGE / Math.max(size.width, size.height));
	const w = Math.max(1, Math.round(size.width * scale));
	const h = Math.max(1, Math.round(size.height * scale));
	const out = await io.encode(
		file,
		w,
		h,
		type === 'image/png' ? { type } : { type, quality: QUALITY }
	);
	if (!out || out.type !== type) throw new Error(`this browser cannot make ${type}`);
	return { bytes: await out.arrayBuffer(), type };
}
